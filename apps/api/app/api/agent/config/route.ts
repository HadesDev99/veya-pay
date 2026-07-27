import { NextRequest, NextResponse } from "next/server";
import { arcTestnet } from "viem/chains";
import { getEscrowAddress, getUsdcAddress } from "@/lib/claims";
import { authenticateAgent, getAgentMaxAmountUsdc } from "@/lib/agentAuth";

export const dynamic = "force-dynamic";


export async function GET(request: NextRequest) {
  const auth = await authenticateAgent(request);
  if (!auth.ok) {
    return NextResponse.json({ error: "Unauthorized." }, { status: auth.status });
  }

  try {
    return NextResponse.json({
      chainId: arcTestnet.id,
      escrowAddress: getEscrowAddress(),
      usdcAddress: getUsdcAddress(),
      agentWalletAddress: auth.walletAddress,
      maxAmountUsdc: getAgentMaxAmountUsdc(),
    });
  } catch (err) {
    console.error(
      "GET /api/agent/config failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Could not load the configuration." }, { status: 500 });
  }
}
