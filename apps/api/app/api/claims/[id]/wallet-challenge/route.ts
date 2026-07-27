import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { issueWalletChallenge } from "@/lib/walletProof";

// POST (public). F4: người nhận chọn "Dùng ví tôi đang có" -> gửi address ví
// ngoài, server phát 1 challenge (nonce dùng-1-lần, TTL ngắn, bind claimId) để
// client ký chứng minh sở hữu. Verify chữ ký nằm ở /authorize (walletProof).
// Chỉ phát khi claim đang pending (chưa nhận, chưa hết hạn).

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => null);
    const address = typeof body?.address === "string" ? body.address : null;
    if (!address || !ADDRESS_REGEX.test(address)) {
      return NextResponse.json({ error: "Địa chỉ ví không hợp lệ." }, { status: 400 });
    }

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Không tìm thấy claim." }, { status: 404 });
    }
    if (claimPayment.status === "awaiting_deposit") {
      return NextResponse.json(
        { error: "Người gửi chưa hoàn tất chuyển tiền vào escrow." },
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

    const challenge = issueWalletChallenge({ purpose: "claim", ref: params.id, address });
    return NextResponse.json({
      message: challenge.message,
      nonce: challenge.nonce,
      expiresAt: challenge.expiresAt,
    });
  } catch (err) {
    console.error(
      "POST /api/claims/[id]/wallet-challenge failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Không tạo được yêu cầu ký, thử lại." }, { status: 500 });
  }
}
