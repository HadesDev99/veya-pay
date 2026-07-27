import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authenticateAgent } from "@/lib/agentAuth";
import { verifyDepositAndInvite } from "@/lib/claimNotify";
import { takeAgentNote } from "@/lib/agentNotes";


export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await authenticateAgent(request);
  if (!auth.ok) {
    return NextResponse.json({ error: "Unauthorized." }, { status: auth.status });
  }

  try {
    const body = await request.json().catch(() => null);
    const depositTxHash = typeof body?.txHash === "string" ? body.txHash : null;
    if (!depositTxHash) {
      return NextResponse.json({ error: "Missing or invalid txHash." }, { status: 400 });
    }

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Claim not found." }, { status: 404 });
    }
    if (claimPayment.senderAddress.toLowerCase() !== auth.walletAddress.toLowerCase()) {
      return NextResponse.json({ error: "The wallet address does not match this claim." }, { status: 403 });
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
    return NextResponse.json({ error: "Could not confirm the transaction. Try again." }, { status: 500 });
  }
}
