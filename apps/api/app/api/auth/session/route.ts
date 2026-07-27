import { NextRequest, NextResponse } from "next/server";
import { createPublicClient, http, type Address, type Hex } from "viem";
import { arcTestnet } from "viem/chains";
import { prisma } from "@/lib/prisma";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  verifyAuthChallenge,
} from "@/lib/session";


const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const address = typeof body?.address === "string" ? body.address : null;
    const challenge = typeof body?.challenge === "string" ? body.challenge : null;
    const signature = typeof body?.signature === "string" ? body.signature : null;

    if (!address || !ADDRESS_REGEX.test(address)) {
      return NextResponse.json(
        { error: "Invalid smart account address." },
        { status: 400 },
      );
    }
    if (!challenge || !signature) {
      return NextResponse.json(
        { error: "Missing passkey challenge or signature." },
        { status: 400 },
      );
    }

    const smartAccountAddress = address.toLowerCase();

    const message = await verifyAuthChallenge(challenge, smartAccountAddress);
    if (!message) {
      return NextResponse.json(
        { error: "The challenge is invalid or expired." },
        { status: 401 },
      );
    }

    const rpcUrl = process.env.ARC_TESTNET_RPC;
    if (!rpcUrl) {
      throw new Error("Missing ARC_TESTNET_RPC in the environment — the signature cannot be verified.");
    }
    const publicClient = createPublicClient({
      chain: arcTestnet,
      transport: http(rpcUrl),
    });

    const isValidSignature = await publicClient
      .verifyMessage({
        address: address as Address,
        message,
        signature: signature as Hex,
      })
      .catch(() => false);

    if (!isValidSignature) {
      return NextResponse.json(
        { error: "The passkey signature does not match the smart account address." },
        { status: 401 },
      );
    }

    const user = await prisma.user.upsert({
      where: { smartAccountAddress },
      create: {
        smartAccountAddress,
        displayName: `User ${smartAccountAddress.slice(0, 6)}`,
      },
      update: {},
    });

    const token = await createSessionToken({
      userId: user.id,
      smartAccountAddress: user.smartAccountAddress,
    });

    const response = NextResponse.json({
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        smartAccountAddress: user.smartAccountAddress,
      },
    });

    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
    });

    return response;
  } catch (err) {
    console.error("POST /api/auth/session failed:", err);
    return NextResponse.json(
      { error: "Could not create the session. Try again." },
      { status: 500 },
    );
  }
}

export async function DELETE() {
  try {
    const response = NextResponse.json({ ok: true });
    response.cookies.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not sign out.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
