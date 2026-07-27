import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { decryptAlias, redact } from "@/lib/claims";

// GET (public — trang /claim/[id] không có session). Chỉ trả thông tin an
// toàn để hiển thị: KHÔNG BAO GIỜ trả encryptedAlias/blindIndex/email thật,
// chỉ redactedAlias tính tạm thời từ giải mã (SPEC.md §5).

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Không tìm thấy claim." }, { status: 404 });
    }

    let redactedAlias = "***";
    try {
      const canonicalEmail = await decryptAlias(claimPayment.encryptedAlias);
      redactedAlias = redact(canonicalEmail);
    } catch {
      // Không để lộ chi tiết giải mã thất bại — giữ giá trị mặc định đã redact sẵn.
    }

    return NextResponse.json({
      status: claimPayment.status,
      amountAtomic: claimPayment.amountAtomic,
      aliasType: claimPayment.aliasType,
      redactedAlias,
      expiresAt: claimPayment.expiresAt.toISOString(),
      settlementTxHash: claimPayment.settlementTxHash,
      // chainClaimId là bytes32 ngẫu nhiên, đã public onchain trong events,
      // KHÔNG phải PII. Client cần nó để gọi refundExpired(claimId) khi hoàn tiền (M5).
      chainClaimId: claimPayment.chainClaimId,
    });
  } catch (err) {
    console.error(
      "GET /api/claims/[id] failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Không tải được thông tin claim." }, { status: 500 });
  }
}
