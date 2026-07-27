import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { decryptAlias, redact } from "@/lib/claims";
import { authenticateAgent } from "@/lib/agentAuth";


export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await authenticateAgent(request);
  if (!auth.ok) {
    return NextResponse.json({ error: "Unauthorized." }, { status: auth.status });
  }

  try {
    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (
      !claimPayment ||
      claimPayment.senderAddress.toLowerCase() !== auth.walletAddress.toLowerCase()
    ) {
      return NextResponse.json({ error: "Claim not found." }, { status: 404 });
    }

    let redactedAlias = "***";
    try {
      redactedAlias = redact(await decryptAlias(claimPayment.encryptedAlias));
    } catch {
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
    return NextResponse.json({ error: "Could not load claim details." }, { status: 500 });
  }
}
