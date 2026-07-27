import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authenticateAgent } from "@/lib/agentAuth";
import { verifyDepositAndInvite } from "@/lib/claimNotify";
import { takeAgentNote } from "@/lib/agentNotes";

// POST (x-api-key): bước 2 luồng agent. Agent đã tự ký approve+createClaim bằng
// ví EOA riêng và có depositTxHash. Dùng chung verifyDepositAndInvite với M4:
// verify onchain có ClaimCreated đúng claimId/sender/amount rồi gửi email mời
// (kèm note đã lưu ở bước prepare). Idempotent theo depositTxHash.

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await authenticateAgent(request);
  if (!auth.ok) {
    return NextResponse.json({ error: "Không được phép." }, { status: auth.status });
  }

  try {
    const body = await request.json().catch(() => null);
    const depositTxHash = typeof body?.txHash === "string" ? body.txHash : null;
    if (!depositTxHash) {
      return NextResponse.json({ error: "Thiếu hoặc sai định dạng txHash." }, { status: 400 });
    }

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Không tìm thấy claim." }, { status: 404 });
    }
    // Chỉ agent (đúng ví) mới notify được claim của chính nó.
    if (claimPayment.senderAddress.toLowerCase() !== auth.walletAddress.toLowerCase()) {
      return NextResponse.json({ error: "Địa chỉ ví không khớp claim này." }, { status: 403 });
    }

    const note = takeAgentNote(claimPayment.id);
    const result = await verifyDepositAndInvite({ claimPayment, depositTxHash, note });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(
      "POST /api/agent/claims/[id]/notify failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Không xác nhận được giao dịch, thử lại." }, { status: 500 });
  }
}
