import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { issueWalletChallenge } from "@/lib/walletProof";


const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export async function POST(request: NextRequest) {
  try {
    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(token);
    if (!session) return NextResponse.json({ error: "Sign in is required." }, { status: 401 });

    const body = await request.json().catch(() => null);
    const address = typeof body?.address === "string" ? body.address : null;
    if (!address || !ADDRESS_REGEX.test(address)) {
      return NextResponse.json({ error: "Invalid wallet address." }, { status: 400 });
    }

    const challenge = issueWalletChallenge({ purpose: "link", ref: session.userId, address });
    return NextResponse.json({
      message: challenge.message,
      nonce: challenge.nonce,
      expiresAt: challenge.expiresAt,
    });
  } catch (err) {
    console.error("POST /api/wallets/challenge failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Could not create the signing request. Try again." }, { status: 500 });
  }
}
