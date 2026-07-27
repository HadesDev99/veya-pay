import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { issueWalletChallenge } from "@/lib/walletProof";

// POST (session). F4 /settings/wallets: phát challenge để user ký chứng minh sở
// hữu ví ngoài trước khi link (purpose=link, bind userId, nonce dùng-1-lần).

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export async function POST(request: NextRequest) {
  try {
    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(token);
    if (!session) return NextResponse.json({ error: "Cần đăng nhập." }, { status: 401 });

    const body = await request.json().catch(() => null);
    const address = typeof body?.address === "string" ? body.address : null;
    if (!address || !ADDRESS_REGEX.test(address)) {
      return NextResponse.json({ error: "Địa chỉ ví không hợp lệ." }, { status: 400 });
    }

    const challenge = issueWalletChallenge({ purpose: "link", ref: session.userId, address });
    return NextResponse.json({
      message: challenge.message,
      nonce: challenge.nonce,
      expiresAt: challenge.expiresAt,
    });
  } catch (err) {
    console.error("POST /api/wallets/challenge failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Không tạo được yêu cầu ký, thử lại." }, { status: 500 });
  }
}
