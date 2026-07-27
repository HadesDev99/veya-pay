import { NextRequest, NextResponse } from "next/server";
import { getAddress } from "viem";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { consumeWalletProof } from "@/lib/walletProof";


const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const MAX_LABEL_LENGTH = 40;

async function sessionUserId(request: NextRequest): Promise<string | null> {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(token);
  return session?.userId ?? null;
}

export async function GET(request: NextRequest) {
  try {
    const userId = await sessionUserId(request);
    if (!userId) return NextResponse.json({ error: "Sign in is required." }, { status: 401 });

    const wallets = await prisma.linkedWallet.findMany({
      where: { userId },
      orderBy: { verifiedAt: "desc" },
      select: {
        id: true,
        address: true,
        label: true,
        canWithdrawTo: true,
        canControlFunds: true,
        verifiedAt: true,
        revokedAt: true,
      },
    });
    return NextResponse.json({ wallets });
  } catch (err) {
    console.error("GET /api/wallets failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Could not load the wallet list." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = await sessionUserId(request);
    if (!userId) return NextResponse.json({ error: "Sign in is required." }, { status: 401 });

    const body = await request.json().catch(() => null);
    const address = typeof body?.address === "string" ? body.address : null;
    const nonce = typeof body?.nonce === "string" ? body.nonce : null;
    const signature = typeof body?.signature === "string" ? body.signature : null;
    const rawLabel = typeof body?.label === "string" ? body.label.trim() : "";
    const label = rawLabel.length > 0 ? rawLabel.slice(0, MAX_LABEL_LENGTH) : null;

    if (!address || !ADDRESS_REGEX.test(address)) {
      return NextResponse.json({ error: "Invalid wallet address." }, { status: 400 });
    }
    if (!nonce || !signature) {
      return NextResponse.json({ error: "A wallet ownership signature is required." }, { status: 400 });
    }

    const proofOk = await consumeWalletProof({
      purpose: "link",
      ref: userId,
      address,
      nonce,
      signature,
    });
    if (!proofOk) {
      return NextResponse.json(
        { error: "The wallet ownership proof is invalid or expired. Sign again." },
        { status: 401 },
      );
    }

    const normalized = getAddress(address);
    const wallet = await prisma.linkedWallet.upsert({
      where: { userId_address: { userId, address: normalized } },
      update: {
        verifiedAt: new Date(),
        revokedAt: null,
        canWithdrawTo: true,
        canControlFunds: false,
        ...(label !== null ? { label } : {}),
      },
      create: {
        userId,
        address: normalized,
        label,
        canWithdrawTo: true,
        canControlFunds: false,
        canLogin: false,
        verifiedAt: new Date(),
      },
      select: { id: true, address: true, label: true, canWithdrawTo: true, verifiedAt: true, revokedAt: true },
    });

    return NextResponse.json({ wallet });
  } catch (err) {
    console.error("POST /api/wallets failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Could not add the wallet. Try again." }, { status: 500 });
  }
}
