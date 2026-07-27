import { NextRequest, NextResponse } from "next/server";
import { AliasType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import {
  CLAIM_TTL_HOURS,
  blindIndex,
  canonicalizeEmail,
  encryptAlias,
  getEscrowAddress,
  getUsdcAddress,
  isValidEmailFormat,
  randomClaimId,
} from "@/lib/claims";

// POST (cần session): bước 1 của luồng gửi email-claim (M4). Tạo claimId +
// hàng ClaimPayment(status=awaiting_deposit) trong DB, KHÔNG động chạm chain
// ở đây — client tự ký approve+createClaim rồi gọi /notify sau khi có
// depositTxHash (xem mobile send flow). Alias chỉ lưu dạng
// encrypted+blind-index (SPEC.md §5), không bao giờ log.

const AMOUNT_ATOMIC_REGEX = /^[0-9]+$/;
const MAX_UINT128 = BigInt("340282366920938463463374607431768211455"); // 2**128 - 1

export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Cần đăng nhập để gửi tiền." }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const rawEmail = typeof body?.email === "string" ? body.email : null;
    const amountAtomic = typeof body?.amountAtomic === "string" ? body.amountAtomic : null;

    if (!rawEmail) {
      return NextResponse.json({ error: "Thiếu email người nhận." }, { status: 400 });
    }
    if (!amountAtomic || !AMOUNT_ATOMIC_REGEX.test(amountAtomic)) {
      return NextResponse.json({ error: "Số tiền không hợp lệ." }, { status: 400 });
    }

    const amount = BigInt(amountAtomic);
    if (amount <= BigInt(0) || amount > MAX_UINT128) {
      return NextResponse.json(
        { error: "Số tiền phải lớn hơn 0 và trong giới hạn cho phép." },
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

    // M3 (resolve @username) chưa build — nếu email này đã verified thuộc 1
    // tài khoản, đây phải là direct transfer chứ không phải claim. Chưa có
    // UI M3 để redirect nên chỉ báo lỗi rõ (đúng kế hoạch M4, rủi ro đã ghi).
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
        {
          error:
            "Email này đã xác thực với 1 tài khoản VeyaPay — cần gửi bằng direct transfer (@username), tính năng này chưa có UI.",
        },
        { status: 409 },
      );
    }

    const claimId = randomClaimId();
    const expiresAt = new Date(Date.now() + CLAIM_TTL_HOURS * 60 * 60 * 1000);
    const encryptedAlias = await encryptAlias(canonicalEmail);

    const claimPayment = await prisma.claimPayment.create({
      data: {
        chainClaimId: claimId,
        senderAddress: session.smartAccountAddress,
        aliasType: AliasType.email,
        encryptedAlias,
        aliasBlindIndex: emailBlindIndex,
        amountAtomic: amount.toString(),
        expiresAt,
        status: "awaiting_deposit",
      },
    });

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
      "POST /api/claims/prepare failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Không tạo được claim, thử lại." }, { status: 500 });
  }
}
