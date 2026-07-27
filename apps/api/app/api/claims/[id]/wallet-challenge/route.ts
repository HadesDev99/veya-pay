import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { issueWalletChallenge } from "@/lib/walletProof";


const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => null);
    const address = typeof body?.address === "string" ? body.address : null;
    if (!address || !ADDRESS_REGEX.test(address)) {
      return NextResponse.json({ error: "Invalid wallet address." }, { status: 400 });
    }

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Claim not found." }, { status: 404 });
    }
    if (claimPayment.status === "awaiting_deposit") {
      return NextResponse.json(
        { error: "The sender has not finished funding escrow." },
        { status: 409 },
      );
    }
    if (claimPayment.status !== "pending") {
      return NextResponse.json(
        { error: "This claim can no longer be claimed." },
        { status: 409 },
      );
    }
    if (claimPayment.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: "The claim has expired." }, { status: 409 });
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
    return NextResponse.json({ error: "Could not create the signing request. Try again." }, { status: 500 });
  }
}
