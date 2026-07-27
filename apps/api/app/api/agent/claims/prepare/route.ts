import { NextRequest, NextResponse } from "next/server";
import { AliasType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  CLAIM_TTL_HOURS,
  blindIndex,
  canonicalizeEmail,
  encryptAlias,
  getEscrowAddress,
  getUsdcAddress,
  isValidEmailFormat,
  randomClaimId,
  usdcToAtomic,
} from "@/lib/claims";
import { authenticateAgent, getAgentMaxAmountUsdc, getAgentMaxPending } from "@/lib/agentAuth";
import { setAgentNote } from "@/lib/agentNotes";


const MAX_NOTE_LENGTH = 280;

class PendingLimitError extends Error {}

export async function POST(request: NextRequest) {
  const auth = await authenticateAgent(request);
  if (!auth.ok) {
    return NextResponse.json({ error: "Unauthorized." }, { status: auth.status });
  }

  try {
    const body = await request.json().catch(() => null);
    const rawEmail = typeof body?.email === "string" ? body.email : null;
    const rawAmount = typeof body?.amountUsdc === "string" || typeof body?.amountUsdc === "number"
      ? String(body.amountUsdc)
      : null;
    const rawNote = typeof body?.note === "string" ? body.note : null;

    if (!rawEmail) {
      return NextResponse.json({ error: "Recipient email is required." }, { status: 400 });
    }
    if (!rawAmount) {
      return NextResponse.json({ error: "Amount is required." }, { status: 400 });
    }
    if (rawNote !== null && rawNote.length > MAX_NOTE_LENGTH) {
      return NextResponse.json(
        { error: `The note is too long (maximum ${MAX_NOTE_LENGTH} characters).` },
        { status: 400 },
      );
    }

    let amountAtomic: string;
    try {
      amountAtomic = usdcToAtomic(rawAmount);
    } catch {
      return NextResponse.json({ error: "Invalid amount." }, { status: 400 });
    }
    const maxAtomic = BigInt(Math.round(getAgentMaxAmountUsdc() * 1_000_000));
    if (BigInt(amountAtomic) > maxAtomic) {
      return NextResponse.json(
        { error: `The per-transaction limit was exceeded (maximum ${getAgentMaxAmountUsdc()} USDC).` },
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
        { error: "This email already has a VeyaPay account — use a direct transfer instead of creating a claim." },
        { status: 409 },
      );
    }

    const claimId = randomClaimId();
    const expiresAt = new Date(Date.now() + CLAIM_TTL_HOURS * 60 * 60 * 1000);
    const encryptedAlias = await encryptAlias(canonicalEmail);

    let claimPayment;
    try {
      claimPayment = await prisma.$transaction(
        async (tx) => {
          const openCount = await tx.claimPayment.count({
            where: {
              senderAddress: auth.walletAddress,
              status: { in: ["awaiting_deposit", "pending"] },
            },
          });
          if (openCount >= getAgentMaxPending()) {
            throw new PendingLimitError();
          }
          return tx.claimPayment.create({
            data: {
              chainClaimId: claimId,
              senderAddress: auth.walletAddress,
              aliasType: AliasType.email,
              encryptedAlias,
              aliasBlindIndex: emailBlindIndex,
              amountAtomic,
              expiresAt,
              status: "awaiting_deposit",
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (txErr) {
      if (txErr instanceof PendingLimitError) {
        return NextResponse.json(
          { error: "Too many claims are pending. Process some of them and try again." },
          { status: 429 },
        );
      }
      if (txErr instanceof Prisma.PrismaClientKnownRequestError && txErr.code === "P2034") {
        return NextResponse.json({ error: "The system is busy. Try again." }, { status: 429 });
      }
      throw txErr;
    }

    if (rawNote && rawNote.trim().length > 0) {
      setAgentNote(claimPayment.id, rawNote);
    }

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
      "POST /api/agent/claims/prepare failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Could not create the claim. Try again." }, { status: 500 });
  }
}
