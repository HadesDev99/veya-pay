import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";

// POST (session). F4: revoke 1 ví đã link (set revokedAt). Chỉ chủ ví (đúng
// userId) revoke được ví của mình. Idempotent: revoke lại trả ok.

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(token);
    if (!session) return NextResponse.json({ error: "Cần đăng nhập." }, { status: 401 });

    const wallet = await prisma.linkedWallet.findUnique({ where: { id: params.id } });
    if (!wallet || wallet.userId !== session.userId) {
      return NextResponse.json({ error: "Không tìm thấy ví." }, { status: 404 });
    }

    if (!wallet.revokedAt) {
      await prisma.linkedWallet.update({
        where: { id: params.id },
        data: { revokedAt: new Date(), canWithdrawTo: false },
      });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("POST /api/wallets/[id]/revoke failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Không thu hồi được ví, thử lại." }, { status: 500 });
  }
}
