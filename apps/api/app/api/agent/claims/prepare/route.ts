import { NextRequest, NextResponse } from "next/server";
import { AliasType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  CLAIM_TTL_HOURS,
  blindIndex,
  canonicalizeEmail,
  encryptAlias,
  getEscrowAddress,
  getUsdcAddress,
  isValidEmailFormat,
  randomClaimId,
  usdcToAtomic,
} from "@/lib/claims";
import { authenticateAgent, getAgentMaxAmountUsdc, getAgentMaxPending } from "@/lib/agentAuth";
import { setAgentNote } from "@/lib/agentNotes";

// POST (x-api-key): bước 1 luồng agent gửi email-claim (F2). Tạo claimId +
// ClaimPayment(awaiting_deposit) với sender = AGENT_WALLET_ADDRESS. KHÔNG động
// chạm chain — agent client tự ký approve+createClaim bằng ví EOA riêng
// rồi gọi /notify. Alias chỉ lưu encrypted + blind-index (SPEC.md §5), KHÔNG log.
// note (nếu có) chỉ để chèn vào email mời, giữ in-memory tới bước notify.

const MAX_NOTE_LENGTH = 280;

/** Vượt trần pending — ném trong transaction để rollback create rồi map sang 429. */
class PendingLimitError extends Error {}

export async function POST(request: NextRequest) {
  const auth = await authenticateAgent(request);
  if (!auth.ok) {
    return NextResponse.json({ error: "Không được phép." }, { status: auth.status });
  }

  try {
    const body = await request.json().catch(() => null);
    const rawEmail = typeof body?.email === "string" ? body.email : null;
    const rawAmount = typeof body?.amountUsdc === "string" || typeof body?.amountUsdc === "number"
      ? String(body.amountUsdc)
      : null;
    const rawNote = typeof body?.note === "string" ? body.note : null;

    if (!rawEmail) {
      return NextResponse.json({ error: "Thiếu email người nhận." }, { status: 400 });
    }
    if (!rawAmount) {
      return NextResponse.json({ error: "Thiếu số tiền." }, { status: 400 });
    }
    if (rawNote !== null && rawNote.length > MAX_NOTE_LENGTH) {
      return NextResponse.json(
        { error: `Lời nhắn quá dài (tối đa ${MAX_NOTE_LENGTH} ký tự).` },
        { status: 400 },
      );
    }

    // Số tiền: người-đọc -> atomic + chặn trần agent (F2 §4).
    let amountAtomic: string;
    try {
      amountAtomic = usdcToAtomic(rawAmount);
    } catch {
      return NextResponse.json({ error: "Số tiền không hợp lệ." }, { status: 400 });
    }
    const maxAtomic = BigInt(Math.round(getAgentMaxAmountUsdc() * 1_000_000));
    if (BigInt(amountAtomic) > maxAtomic) {
      return NextResponse.json(
        { error: `Vượt hạn mức mỗi lần (tối đa ${getAgentMaxAmountUsdc()} USDC).` },
        { status: 400 },
      );
    }

    let canonicalEmail: string;
    try {
      canonicalEmail = canonicalizeEmail(rawEmail);
    } catch {
      return NextResponse.json({ error: "Địa chỉ email không hợp lệ." }, { status: 400 });
    }
    if (!isValidEmailFormat(canonicalEmail)) {
      return NextResponse.json({ error: "Địa chỉ email không hợp lệ." }, { status: 400 });
    }

    const emailBlindIndex = await blindIndex(canonicalEmail);

    // Email đã verified thuộc 1 tài khoản → phải là direct transfer, không phải
    // claim (giống M4 prepare). Báo lỗi rõ, không tạo escrow claim.
    const existingVerifiedAlias = await prisma.alias.findFirst({
      where: {
        type: AliasType.email,
        blindIndex: emailBlindIndex,
        verifiedAt: { not: null },
        revokedAt: null,
      },
      select: { id: true },
    });
    if (existingVerifiedAlias) {
      return NextResponse.json(
        { error: "Email này đã có tài khoản VeyaPay — dùng direct transfer, không tạo claim." },
        { status: 409 },
      );
    }

    const claimId = randomClaimId();
    const expiresAt = new Date(Date.now() + CLAIM_TTL_HOURS * 60 * 60 * 1000);
    const encryptedAlias = await encryptAlias(canonicalEmail);

    // Rate limit chống vòng lặp điên (F2 §4): count + create phải ATOMIC. Nếu
    // tách rời, 2 request song song cùng đọc count < N rồi cùng create sẽ vượt
    // trần. Bọc trong transaction Serializable: Postgres SSI phát hiện xung đột
    // đọc-ghi trên predicate count -> abort 1 trong 2 (P2034) -> trả 429.
    let claimPayment;
    try {
      claimPayment = await prisma.$transaction(
        async (tx) => {
          const openCount = await tx.claimPayment.count({
            where: {
              senderAddress: auth.walletAddress,
              status: { in: ["awaiting_deposit", "pending"] },
            },
          });
          if (openCount >= getAgentMaxPending()) {
            throw new PendingLimitError();
          }
          return tx.claimPayment.create({
            data: {
              chainClaimId: claimId,
              senderAddress: auth.walletAddress,
              aliasType: AliasType.email,
              encryptedAlias,
              aliasBlindIndex: emailBlindIndex,
              amountAtomic,
              expiresAt,
              status: "awaiting_deposit",
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (txErr) {
      if (txErr instanceof PendingLimitError) {
        return NextResponse.json(
          { error: "Quá nhiều claim đang chờ, xử lý bớt rồi thử lại." },
          { status: 429 },
        );
      }
      // Xung đột serialize (2 request đua nhau) -> coi như bận, agent thử lại.
      if (txErr instanceof Prisma.PrismaClientKnownRequestError && txErr.code === "P2034") {
        return NextResponse.json({ error: "Hệ thống đang bận, thử lại." }, { status: 429 });
      }
      throw txErr;
    }

    if (rawNote && rawNote.trim().length > 0) {
      setAgentNote(claimPayment.id, rawNote);
    }

    return NextResponse.json({
      id: claimPayment.id,
      claimId,
      escrowAddress: getEscrowAddress(),
      usdcAddress: getUsdcAddress(),
      amountAtomic: claimPayment.amountAtomic,
      expiresAtUnix: Math.floor(expiresAt.getTime() / 1000),
    });
  } catch (err) {
    console.error(
      "POST /api/agent/claims/prepare failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Không tạo được claim, thử lại." }, { status: 500 });
  }
}
