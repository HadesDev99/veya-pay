import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { decryptAlias, redact } from "@/lib/claims";


export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Claim not found." }, { status: 404 });
    }

    let redactedAlias = "***";
    try {
      const canonicalEmail = await decryptAlias(claimPayment.encryptedAlias);
      redactedAlias = redact(canonicalEmail);
    } catch {
    }

    return NextResponse.json({
      status: claimPayment.status,
      amountAtomic: claimPayment.amountAtomic,
      aliasType: claimPayment.aliasType,
      redactedAlias,
      expiresAt: claimPayment.expiresAt.toISOString(),
      settlementTxHash: claimPayment.settlementTxHash,
      chainClaimId: claimPayment.chainClaimId,
    });
  } catch (err) {
    console.error(
      "GET /api/claims/[id] failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Could not load claim details." }, { status: 500 });
  }
}
