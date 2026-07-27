import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { signRecipientAuthToken, verifyClaimVerifyToken } from "@/lib/claims";


export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => null);
    const token = typeof body?.token === "string" ? body.token : null;
    if (!token) {
      return NextResponse.json({ error: "The email link is missing its verification token." }, { status: 400 });
    }

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Claim not found." }, { status: 404 });
    }

    const isValid = await verifyClaimVerifyToken(token, params.id);
    if (!isValid) {
      return NextResponse.json(
        { error: "The verification link is invalid or expired." },
        { status: 401 },
      );
    }

    if (claimPayment.status === "awaiting_deposit") {
      return NextResponse.json(
        { error: "The sender has not finished funding escrow. Try again later." },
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

    const recipientAuthToken = await signRecipientAuthToken(params.id);
    return NextResponse.json({ recipientAuthToken });
  } catch (err) {
    console.error(
      "POST /api/claims/[id]/verify-recipient failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Could not verify the request. Try again." }, { status: 500 });
  }
}
