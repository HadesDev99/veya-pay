import { NextRequest, NextResponse } from "next/server";
import { BaseError, type Hex } from "viem";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { auditIntent } from "@/lib/intentAudit";
import { InFlightError, withIntentLock } from "@/lib/intentLock";
import {
  PolicyError,
  deriveIdempotencyKey,
  validateIntent,
  type AuthorizedIntent,
  type RequestedIntent,
} from "@/lib/intentPolicy";
import {
  ChainExecutionError,
  SignerDisabledError,
  executeAllowlistedCall,
  isBackendSignerEnabled,
} from "@/lib/serviceSigner";
import { reconcileRefundFromChain } from "@/lib/verifier";

export const dynamic = "force-dynamic";


const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const ATOMIC_REGEX = /^[0-9]+$/;

const OPERATION = "claim_refund" as const;
const LOCK_TTL_MS = 120_000;
const ARCSCAN_TX_BASE = "https://testnet.arcscan.app/tx";

function fail(status: number, code: string, error: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, code, error, ...extra }, { status });
}

function rpcErrorLabel(err: unknown): string {
  return err instanceof BaseError ? err.shortMessage : String(err);
}

interface ParsedBody {
  claimPaymentId: string;
  destination: string;
  token: string;
  amountAtomic: string;
  chainId: number;
  expiresAtUnix: number;
}

function parseBody(raw: unknown): ParsedBody | null {
  if (typeof raw !== "object" || raw === null) return null;
  const body = raw as Record<string, unknown>;

  const { claimPaymentId, destination, token, amountAtomic, chainId, expiresAtUnix } = body;

  if (typeof claimPaymentId !== "string" || claimPaymentId.length === 0) return null;
  if (typeof destination !== "string" || !ADDRESS_REGEX.test(destination)) return null;
  if (typeof token !== "string" || !ADDRESS_REGEX.test(token)) return null;
  if (typeof amountAtomic !== "string" || !ATOMIC_REGEX.test(amountAtomic)) return null;
  if (typeof chainId !== "number" || !Number.isInteger(chainId)) return null;
  if (typeof expiresAtUnix !== "number" || !Number.isInteger(expiresAtUnix)) return null;

  return { claimPaymentId, destination, token, amountAtomic, chainId, expiresAtUnix };
}

export async function POST(request: NextRequest) {
  try {
    const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value);
    if (!session) {
      return fail(401, "unauthorized", "Sign in to perform this action.");
    }

    if (!isBackendSignerEnabled()) {
      return fail(503, "signer_disabled", "Automatic refunds are temporarily disabled.");
    }

    const parsed = parseBody(await request.json().catch(() => null));
    if (!parsed) {
      return fail(400, "malformed", "The request data is invalid.");
    }

    const claimPayment = await prisma.claimPayment.findUnique({
      where: { id: parsed.claimPaymentId },
    });
    if (!claimPayment) {
      return fail(404, "not_found", "Claim not found.");
    }

    if (
      claimPayment.senderAddress.toLowerCase() !== session.smartAccountAddress.toLowerCase()
    ) {
      return fail(403, "source_mismatch", "You are not the sender of this claim.");
    }

    if (claimPayment.status === "refunded" || claimPayment.status === "claimed") {
      return fail(
        409,
        "already_final",
        claimPayment.status === "refunded"
          ? "This claim has already been refunded."
          : "This claim has already been received and cannot be refunded.",
        { status: claimPayment.status, txHash: claimPayment.settlementTxHash ?? null },
      );
    }

    if (claimPayment.status !== "pending") {
      return fail(
        409,
        "not_expired",
        `Claim status '${claimPayment.status}' is not eligible for a refund.`,
      );
    }
    if (claimPayment.expiresAt.getTime() > Date.now()) {
      return fail(409, "not_expired", "The claim has not expired and cannot be refunded yet.");
    }

    const requested: RequestedIntent = {
      operation: OPERATION,
      sourceAddress: session.smartAccountAddress,
      destinationAddress: parsed.destination,
      tokenAddress: parsed.token,
      amountAtomic: parsed.amountAtomic,
      chainId: parsed.chainId,
      expiresAtUnix: parsed.expiresAtUnix,
      ref: claimPayment.id,
    };

    let validated: Omit<AuthorizedIntent, "idempotencyKey">;
    try {
      validated = validateIntent(
        { userId: session.userId, smartAccountAddress: session.smartAccountAddress },
        requested,
        {
          destinationAddress: claimPayment.senderAddress,
          amountAtomic: claimPayment.amountAtomic,
        },
      );
    } catch (err) {
      if (err instanceof PolicyError) {
        auditIntent({
          outcome: "rejected",
          operation: OPERATION,
          userId: session.userId,
          idempotencyKey: "-",
          ref: claimPayment.id,
          reason: err.code,
        });
        return fail(403, "policy_rejected", err.message, { reason: err.code });
      }
      throw err;
    }

    const idempotencyKey = await deriveIdempotencyKey(validated);
    const intent: AuthorizedIntent = { ...validated, idempotencyKey };

    try {
      return await withIntentLock(idempotencyKey, LOCK_TTL_MS, async () => {
        const chainClaimId = claimPayment.chainClaimId as Hex;

        let before: Awaited<ReturnType<typeof reconcileRefundFromChain>>;
        try {
          before = await reconcileRefundFromChain(chainClaimId);
        } catch (rpcErr) {
          console.error(
            `[intent-claim-refund] pre-sign reconciliation failed: ${rpcErrorLabel(rpcErr)}`,
          );
          throw new ChainExecutionError(
            "Could not read the onchain claim state. Try again in a few seconds.",
          );
        }
        if (before.refunded) {
          if (
            before.sender.toLowerCase() !== claimPayment.senderAddress.toLowerCase()
          ) {
            console.error(
              `[intent-claim-refund] onchain sender ${before.sender} != recorded ` +
                `${claimPayment.senderAddress} for claim ${claimPayment.id} (before signing)`,
            );
            auditIntent({
              outcome: "rejected",
              operation: OPERATION,
              userId: session.userId,
              idempotencyKey,
              ref: claimPayment.id,
              reason: "sender_mismatch",
            });
            return fail(409, "sender_mismatch", "Refund data does not match. Contact support.");
          }

          await healRefundedInDb(claimPayment.id, before.refundTxHash);
          auditIntent({
            outcome: "already_final",
            operation: OPERATION,
            userId: session.userId,
            idempotencyKey,
            ref: claimPayment.id,
            txHash: before.refundTxHash,
            reason: "chain_already_refunded",
          });
          return NextResponse.json({
            ok: true,
            operation: OPERATION,
            status: "already_final",
            txHash: before.refundTxHash,
            arcscanUrl: `${ARCSCAN_TX_BASE}/${before.refundTxHash}`,
          });
        }

        const executed = await executeAllowlistedCall(intent, {
          operation: OPERATION,
          chainClaimId,
        });

        let after: Awaited<ReturnType<typeof reconcileRefundFromChain>> = { refunded: false };
        try {
          after = await reconcileRefundFromChain(chainClaimId);
        } catch (rpcErr) {
          console.error(
            `[intent-claim-refund] post-sign reconciliation failed (tx=${executed.txHash}, ` +
              `transaction succeeded onchain): ${rpcErrorLabel(rpcErr)}`,
          );
        }
        const txHash = after.refunded ? after.refundTxHash : executed.txHash;

        if (
          after.refunded &&
          after.sender.toLowerCase() !== claimPayment.senderAddress.toLowerCase()
        ) {
          console.error(
            `[intent-claim-refund] onchain sender ${after.sender} != recorded ` +
              `${claimPayment.senderAddress} for claim ${claimPayment.id}`,
          );
          return fail(502, "chain_failed", "Refund data does not match. Contact support.", {
            txHash,
          });
        }

        await healRefundedInDb(claimPayment.id, txHash);

        auditIntent({
          outcome: "accepted",
          operation: OPERATION,
          userId: session.userId,
          idempotencyKey,
          ref: claimPayment.id,
          txHash,
          actor: executed.signerAddress,
        });

        return NextResponse.json({
          ok: true,
          operation: OPERATION,
          status: "executed",
          txHash,
          arcscanUrl: `${ARCSCAN_TX_BASE}/${txHash}`,
        });
      });
    } catch (err) {
      if (err instanceof InFlightError) {
        return fail(409, "in_flight", err.message);
      }
      if (err instanceof SignerDisabledError) {
        auditIntent({
          outcome: "rejected",
          operation: OPERATION,
          userId: session.userId,
          idempotencyKey,
          ref: parsed.claimPaymentId,
          reason: "signer_disabled",
        });
        return fail(503, "signer_disabled", "Automatic refunds are temporarily disabled.");
      }
      if (err instanceof ChainExecutionError) {
        auditIntent({
          outcome: "rejected",
          operation: OPERATION,
          userId: session.userId,
          idempotencyKey,
          ref: parsed.claimPaymentId,
          reason: "chain_failed",
        });
        return fail(502, "chain_failed", err.message);
      }
      if (err instanceof PolicyError) {
        auditIntent({
          outcome: "rejected",
          operation: OPERATION,
          userId: session.userId,
          idempotencyKey,
          ref: parsed.claimPaymentId,
          reason: err.code,
        });
        return fail(403, "policy_rejected", err.message, { reason: err.code });
      }
      throw err;
    }
  } catch (err) {
    console.error(
      "POST /api/intents/claim-refund failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return fail(500, "internal_error", "Could not process the request. Try again.");
  }
}

async function healRefundedInDb(claimPaymentId: string, txHash: Hex): Promise<void> {
  try {
    await prisma.claimPayment.updateMany({
      where: { id: claimPaymentId, status: "pending" },
      data: { status: "refunded", settlementTxHash: txHash },
    });
  } catch (dbErr) {
    console.error(
      `[intent-claim-refund] chain refunded tx=${txHash} but DB update failed for ` +
        `claim ${claimPaymentId}:`,
      dbErr,
    );
  }
}
