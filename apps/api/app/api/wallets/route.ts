import { NextRequest, NextResponse } from "next/server";
import { getAddress } from "viem";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { consumeWalletProof } from "@/lib/walletProof";

// F4 /settings/wallets backend (session-guarded qua middleware + verify lại ở
// đây). GET: list ví đã link của user. POST: thêm ví mới sau khi user connect +
// ký chứng minh sở hữu (walletProof purpose=link, bind userId, chống replay).
// canControlFunds LUÔN false (bất biến §10); ví ngoài chỉ là withdrawal
// destination, KHÔNG đổi alias resolution.

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const MAX_LABEL_LENGTH = 40;

async function sessionUserId(request: NextRequest): Promise<string | null> {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(token);
  return session?.userId ?? null;
}

export async function GET(request: NextRequest) {
  try {
    const userId = await sessionUserId(request);
    if (!userId) return NextResponse.json({ error: "Cần đăng nhập." }, { status: 401 });

    const wallets = await prisma.linkedWallet.findMany({
      where: { userId },
      orderBy: { verifiedAt: "desc" },
      select: {
        id: true,
        address: true,
        label: true,
        canWithdrawTo: true,
        canControlFunds: true,
        verifiedAt: true,
        revokedAt: true,
      },
    });
    return NextResponse.json({ wallets });
  } catch (err) {
    console.error("GET /api/wallets failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Không tải được danh sách ví." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = await sessionUserId(request);
    if (!userId) return NextResponse.json({ error: "Cần đăng nhập." }, { status: 401 });

    const body = await request.json().catch(() => null);
    const address = typeof body?.address === "string" ? body.address : null;
    const nonce = typeof body?.nonce === "string" ? body.nonce : null;
    const signature = typeof body?.signature === "string" ? body.signature : null;
    const rawLabel = typeof body?.label === "string" ? body.label.trim() : "";
    const label = rawLabel.length > 0 ? rawLabel.slice(0, MAX_LABEL_LENGTH) : null;

    if (!address || !ADDRESS_REGEX.test(address)) {
      return NextResponse.json({ error: "Địa chỉ ví không hợp lệ." }, { status: 400 });
    }
    if (!nonce || !signature) {
      return NextResponse.json({ error: "Thiếu chữ ký chứng minh sở hữu ví." }, { status: 400 });
    }

    const proofOk = await consumeWalletProof({
      purpose: "link",
      ref: userId,
      address,
      nonce,
      signature,
    });
    if (!proofOk) {
      return NextResponse.json(
        { error: "Chứng minh sở hữu ví không hợp lệ hoặc đã hết hạn, ký lại." },
        { status: 401 },
      );
    }

    const normalized = getAddress(address);
    // upsert theo unique (userId, address) — race-safe, không tạo dòng trùng.
    const wallet = await prisma.linkedWallet.upsert({
      where: { userId_address: { userId, address: normalized } },
      update: {
        verifiedAt: new Date(),
        revokedAt: null,
        canWithdrawTo: true,
        canControlFunds: false,
        ...(label !== null ? { label } : {}),
      },
      create: {
        userId,
        address: normalized,
        label,
        canWithdrawTo: true,
        canControlFunds: false,
        canLogin: false,
        verifiedAt: new Date(),
      },
      select: { id: true, address: true, label: true, canWithdrawTo: true, verifiedAt: true, revokedAt: true },
    });

    return NextResponse.json({ wallet });
  } catch (err) {
    console.error("POST /api/wallets failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Không thêm được ví, thử lại." }, { status: 500 });
  }
}
