import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { signRecipientAuthToken, verifyClaimVerifyToken } from "@/lib/claims";

// POST (public). Verify token magic-link (?t=) từ email — chứng minh người
// bấm link có quyền truy cập hộp thư đó. Không ghi DB (schema hiện tại không
// có cột "verified" cho ClaimPayment) — chỉ phát recipientAuthToken ngắn hạn
// để bước /authorize dùng tiếp sau khi có địa chỉ ví (passkey).

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => null);
    const token = typeof body?.token === "string" ? body.token : null;
    if (!token) {
      return NextResponse.json({ error: "Thiếu token xác thực từ link email." }, { status: 400 });
    }

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Không tìm thấy claim." }, { status: 404 });
    }

    const isValid = await verifyClaimVerifyToken(token, params.id);
    if (!isValid) {
      return NextResponse.json(
        { error: "Link xác thực không hợp lệ hoặc đã hết hạn." },
        { status: 401 },
      );
    }

    if (claimPayment.status === "awaiting_deposit") {
      return NextResponse.json(
        { error: "Người gửi chưa hoàn tất chuyển tiền vào escrow, thử lại sau." },
        { status: 409 },
      );
    }
    if (claimPayment.status !== "pending") {
      return NextResponse.json(
        { error: "Claim này không còn ở trạng thái có thể nhận." },
        { status: 409 },
      );
    }
    if (claimPayment.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: "Claim đã hết hạn." }, { status: 409 });
    }

    const recipientAuthToken = await signRecipientAuthToken(params.id);
    return NextResponse.json({ recipientAuthToken });
  } catch (err) {
    console.error(
      "POST /api/claims/[id]/verify-recipient failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Không xác thực được, thử lại." }, { status: 500 });
  }
}
