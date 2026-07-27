import { NextRequest, NextResponse } from "next/server";
import { getAddress, type Address, type Hex } from "viem";
import { prisma } from "@/lib/prisma";
import { verifyRecipientAuthToken } from "@/lib/claims";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { consumeWalletProof } from "@/lib/walletProof";
import { auditIntent } from "@/lib/intentAudit";
import { PolicyError } from "@/lib/intentPolicy";
import { assertOperationAllowlisted } from "@/lib/serviceSigner";
import { reconcileClaimFromChain, relayClaim, signClaimAuthorization } from "@/lib/verifier";


const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const AUTHORIZATION_DEADLINE_SECONDS = 5 * 60;

const AUDIT_USER_PUBLIC_RECIPIENT = "public-recipient";
const AUDIT_NO_IDEMPOTENCY_KEY = "-";

function randomNonce(): bigint {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let hex = "0x";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return BigInt(hex);
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => null);
    const recipientAuthToken =
      typeof body?.recipientAuthToken === "string" ? body.recipientAuthToken : null;
    const recipientAddress =
      typeof body?.recipientAddress === "string" ? body.recipientAddress : null;

    if (!recipientAuthToken) {
      return NextResponse.json({ error: "Verification token is required." }, { status: 400 });
    }
    if (!recipientAddress || !ADDRESS_REGEX.test(recipientAddress)) {
      return NextResponse.json({ error: "Recipient wallet address is invalid." }, { status: 400 });
    }

    const proofNonce =
      typeof body?.walletProof?.nonce === "string" ? body.walletProof.nonce : null;
    const proofSignature =
      typeof body?.walletProof?.signature === "string" ? body.walletProof.signature : null;

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Claim not found." }, { status: 404 });
    }

    if (claimPayment.status === "claimed") {
      return NextResponse.json({
        ok: true,
        settlementTxHash: claimPayment.settlementTxHash,
      });
    }

    const isValid = await verifyRecipientAuthToken(recipientAuthToken, params.id);
    if (!isValid) {
      return NextResponse.json(
        { error: "The verification token is invalid or expired. Verify the email again." },
        { status: 401 },
      );
    }

    if (claimPayment.status === "awaiting_deposit") {
      return NextResponse.json(
        { error: "The sender has not completed the escrow deposit." },
        { status: 409 },
      );
    }
    if (claimPayment.status !== "pending") {
      return NextResponse.json(
        { error: "This claim is no longer available to receive." },
        { status: 409 },
      );
    }
    if (claimPayment.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: "The claim has expired." }, { status: 409 });
    }

    if (!proofNonce || !proofSignature) {
      return NextResponse.json(
        { error: "A recipient-wallet ownership signature is required." },
        { status: 400 },
      );
    }
    const proofOk = await consumeWalletProof({
      purpose: "claim",
      ref: params.id,
      address: recipientAddress,
      nonce: proofNonce,
      signature: proofSignature,
    });
    if (!proofOk) {
      return NextResponse.json(
        { error: "The wallet-ownership proof is invalid or expired. Sign again." },
        { status: 401 },
      );
    }

    const claimId = claimPayment.chainClaimId as Hex;
    const recipient = recipientAddress as Address;

    const reconciled = await reconcileClaimFromChain(claimId);
    if (reconciled.settled) {
      await healClaimedDb(claimPayment.id, params.id, reconciled.recipient, reconciled.settlementTxHash);
      return NextResponse.json({ ok: true, settlementTxHash: reconciled.settlementTxHash });
    }

    try {
      assertOperationAllowlisted("claim_settle");
    } catch (policyErr) {
      auditIntent({
        outcome: "rejected",
        operation: "claim_settle",
        userId: AUDIT_USER_PUBLIC_RECIPIENT,
        idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
        ref: claimPayment.id,
        reason: policyErr instanceof PolicyError ? policyErr.code : "policy_error",
      });
      throw policyErr;
    }

    const deadline = BigInt(Math.floor(Date.now() / 1000) + AUTHORIZATION_DEADLINE_SECONDS);
    const nonce = randomNonce();

    const signature = await signClaimAuthorization({ claimId, recipient, deadline, nonce });

    let receipt;
    try {
      receipt = await relayClaim({ claimId, recipient, deadline, nonce, signature });
    } catch (relayErr) {
      const afterFail = await reconcileClaimFromChain(claimId).catch(
        () => ({ settled: false }) as const,
      );
      if (afterFail.settled) {
        auditIntent({
          outcome: "already_final",
          operation: "claim_settle",
          userId: AUDIT_USER_PUBLIC_RECIPIENT,
          idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
          ref: claimPayment.id,
          txHash: afterFail.settlementTxHash,
          reason: "chain_already_settled",
        });
        await healClaimedDb(claimPayment.id, params.id, afterFail.recipient, afterFail.settlementTxHash);
        return NextResponse.json({ ok: true, settlementTxHash: afterFail.settlementTxHash });
      }
      auditIntent({
        outcome: "rejected",
        operation: "claim_settle",
        userId: AUDIT_USER_PUBLIC_RECIPIENT,
        idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
        ref: claimPayment.id,
        reason: "relay_failed",
      });
      console.error(`POST /api/claims/${params.id}/authorize relay failed:`, relayErr);
      const message =
        relayErr instanceof Error ? relayErr.message : "Could not receive the funds. Try again later.";
      return NextResponse.json({ error: message }, { status: 502 });
    }

    const settlementTxHash = receipt.transactionHash;

    auditIntent({
      outcome: "accepted",
      operation: "claim_settle",
      userId: AUDIT_USER_PUBLIC_RECIPIENT,
      idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
      ref: claimPayment.id,
      txHash: settlementTxHash,
      actor: "relayer",
    });

    try {
      await prisma.claimPayment.update({
        where: { id: claimPayment.id },
        data: {
          status: "claimed",
          recipientAddress: recipient,
          settlementTxHash,
        },
      });
    } catch (dbErr) {
      console.error(
        `[authorize] relay succeeded tx=${settlementTxHash} but DB update failed for claim ${params.id}:`,
        dbErr,
      );
    }

    await linkExternalWalletIfLoggedIn(request, recipient).catch((linkErr) =>
      console.error(`[authorize] link wallet skipped for claim ${params.id}:`, linkErr),
    );

    return NextResponse.json({ ok: true, settlementTxHash });
  } catch (err) {
    console.error(`POST /api/claims/${params.id}/authorize failed:`, err);
    return NextResponse.json({ error: "Could not receive the funds. Try again later." }, { status: 500 });
  }
}

async function linkExternalWalletIfLoggedIn(
  request: NextRequest,
  address: Address,
): Promise<void> {
  const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(sessionToken);
  if (!session) return;

  if (session.smartAccountAddress.toLowerCase() === address.toLowerCase()) return;

  const user = await prisma.user.findUnique({
    where: { smartAccountAddress: session.smartAccountAddress },
    select: { id: true },
  });
  if (!user) return;

  const normalized = getAddress(address);
  await prisma.linkedWallet.upsert({
    where: { userId_address: { userId: user.id, address: normalized } },
    update: { verifiedAt: new Date(), revokedAt: null, canWithdrawTo: true, canControlFunds: false },
    create: {
      userId: user.id,
      address: normalized,
      canWithdrawTo: true,
      canControlFunds: false,
      canLogin: false,
      verifiedAt: new Date(),
    },
  });
}

async function healClaimedDb(
  claimPaymentId: string,
  routeId: string,
  recipient: Address,
  settlementTxHash: Hex,
): Promise<void> {
  try {
    await prisma.claimPayment.update({
      where: { id: claimPaymentId },
      data: { status: "claimed", recipientAddress: recipient, settlementTxHash },
    });
  } catch (healErr) {
    console.error(
      `[authorize] chain settled tx=${settlementTxHash} but DB heal failed for claim ${routeId}:`,
      healErr,
    );
  }
}
