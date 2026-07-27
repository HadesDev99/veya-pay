import { NextRequest, NextResponse } from "next/server";
import { AliasType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import {
  CLAIM_TTL_HOURS,
  blindIndex,
  canonicalizeEmail,
  encryptAlias,
  getEscrowAddress,
  getUsdcAddress,
  isValidEmailFormat,
  randomClaimId,
} from "@/lib/claims";


const AMOUNT_ATOMIC_REGEX = /^[0-9]+$/;
const MAX_UINT128 = BigInt("340282366920938463463374607431768211455");

export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in to send funds." }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const rawEmail = typeof body?.email === "string" ? body.email : null;
    const amountAtomic = typeof body?.amountAtomic === "string" ? body.amountAtomic : null;

    if (!rawEmail) {
      return NextResponse.json({ error: "Recipient email is required." }, { status: 400 });
    }
    if (!amountAtomic || !AMOUNT_ATOMIC_REGEX.test(amountAtomic)) {
      return NextResponse.json({ error: "Invalid amount." }, { status: 400 });
    }

    const amount = BigInt(amountAtomic);
    if (amount <= BigInt(0) || amount > MAX_UINT128) {
      return NextResponse.json(
        { error: "The amount must be greater than 0 and within the allowed limit." },
        { status: 400 },
      );
    }

    let canonicalEmail: string;
    try {
      canonicalEmail = canonicalizeEmail(rawEmail);
    } catch {
      return NextResponse.json({ error: "Invalid email address." }, { status: 400 });
    }
    if (!isValidEmailFormat(canonicalEmail)) {
      return NextResponse.json({ error: "Invalid email address." }, { status: 400 });
    }

    const emailBlindIndex = await blindIndex(canonicalEmail);

    const existingVerifiedAlias = await prisma.alias.findFirst({
      where: {
        type: AliasType.email,
        blindIndex: emailBlindIndex,
        verifiedAt: { not: null },
        revokedAt: null,
      },
      select: { id: true },
    });
    if (existingVerifiedAlias) {
      return NextResponse.json(
        {
          error:
            "This email is verified for a VeyaPay account — use a direct transfer (@username); this flow does not have a UI yet.",
        },
        { status: 409 },
      );
    }

    const claimId = randomClaimId();
    const expiresAt = new Date(Date.now() + CLAIM_TTL_HOURS * 60 * 60 * 1000);
    const encryptedAlias = await encryptAlias(canonicalEmail);

    const claimPayment = await prisma.claimPayment.create({
      data: {
        chainClaimId: claimId,
        senderAddress: session.smartAccountAddress,
        aliasType: AliasType.email,
        encryptedAlias,
        aliasBlindIndex: emailBlindIndex,
        amountAtomic: amount.toString(),
        expiresAt,
        status: "awaiting_deposit",
      },
    });

    return NextResponse.json({
      id: claimPayment.id,
      claimId,
      escrowAddress: getEscrowAddress(),
      usdcAddress: getUsdcAddress(),
      amountAtomic: claimPayment.amountAtomic,
      expiresAtUnix: Math.floor(expiresAt.getTime() / 1000),
    });
  } catch (err) {
    console.error(
      "POST /api/claims/prepare failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Could not create the claim. Try again." }, { status: 500 });
  }
}
