import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { decryptAlias, redact } from "@/lib/claims";
import { authenticateAgent } from "@/lib/agentAuth";

// GET (x-api-key): trạng thái 1 claim của agent. Chỉ trả alias ĐÃ redact
// (a***@domain), KHÔNG BAO GIỜ email trần (SPEC.md §5). Giới hạn về claim do
// chính ví agent tạo.

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await authenticateAgent(request);
  if (!auth.ok) {
    return NextResponse.json({ error: "Không được phép." }, { status: auth.status });
  }

  try {
    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (
      !claimPayment ||
      claimPayment.senderAddress.toLowerCase() !== auth.walletAddress.toLowerCase()
    ) {
      return NextResponse.json({ error: "Không tìm thấy claim." }, { status: 404 });
    }

    let redactedAlias = "***";
    try {
      redactedAlias = redact(await decryptAlias(claimPayment.encryptedAlias));
    } catch {
      // Giữ giá trị đã redact mặc định, không lộ chi tiết lỗi giải mã.
    }

    return NextResponse.json({
      id: claimPayment.id,
      status: claimPayment.status,
      amountAtomic: claimPayment.amountAtomic,
      aliasType: claimPayment.aliasType,
      redactedAlias,
      expiresAt: claimPayment.expiresAt.toISOString(),
      depositTxHash: claimPayment.depositTxHash,
      settlementTxHash: claimPayment.settlementTxHash,
      chainClaimId: claimPayment.chainClaimId,
    });
  } catch (err) {
    console.error(
      "GET /api/agent/claims/[id] failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Không tải được thông tin claim." }, { status: 500 });
  }
}
