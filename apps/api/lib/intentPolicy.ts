
import { getAbiItem, toFunctionSelector, type Address, type Hex } from "viem";
import { arcTestnet } from "viem/chains";
import { claimEscrowAbi, getEscrowAddress, getUsdcAddress } from "@/lib/claims";

export type IntentOperation =
  | "claim_refund"
  | "claim_settle"
  | "direct_transfer"
  | "claim_deposit";

export interface AuthorizedIntent {
  userId: string;
  operation: IntentOperation;
  sourceAddress: Address;
  destinationAddress: Address;
  tokenAddress: Address;
  amountAtomic: string;
  chainId: number;
  expiresAtUnix: number;
  idempotencyKey: string;
  ref: string;
}

export type PolicyErrorCode =
  | "chain_mismatch"
  | "source_mismatch"
  | "destination_mismatch"
  | "amount_mismatch"
  | "token_mismatch"
  | "expired_intent"
  | "not_allowlisted";

export class PolicyError extends Error {
  readonly code: PolicyErrorCode;

  constructor(code: PolicyErrorCode, message: string) {
    super(message);
    this.name = "PolicyError";
    this.code = code;
  }
}


const ESCROW_FUNCTION_NAMES = ["createClaim", "claim", "refundExpired"] as const;

const ESCROW_SELECTORS: ReadonlySet<Hex> = new Set(
  ESCROW_FUNCTION_NAMES.map((name) =>
    toFunctionSelector(getAbiItem({ abi: claimEscrowAbi, name })),
  ),
);


export function assertAllowlistedCall(target: Address, selector: Hex): void {
  if (target.toLowerCase() !== getEscrowAddress().toLowerCase()) {
    throw new PolicyError(
      "not_allowlisted",
      "The destination contract is not in the D-012 allowlist.",
    );
  }

  if (!ESCROW_SELECTORS.has(selector.toLowerCase() as Hex)) {
    throw new PolicyError(
      "not_allowlisted",
      `Selector '${selector}' is not in the ClaimEscrow allowlist.`,
    );
  }
}


export interface IntentSessionFacts {
  userId: string;
  smartAccountAddress: string;
}

export interface IntentDbFacts {
  destinationAddress: string;
  amountAtomic: string;
}

export interface RequestedIntent {
  operation: IntentOperation;
  sourceAddress: string;
  destinationAddress: string;
  tokenAddress: string;
  amountAtomic: string;
  chainId: number;
  expiresAtUnix: number;
  ref: string;
}

export const INTENT_MAX_TTL_SECONDS = 120;

export function validateIntent(
  session: IntentSessionFacts,
  requested: RequestedIntent,
  dbFacts: IntentDbFacts,
  nowUnix: number = Math.floor(Date.now() / 1000),
): Omit<AuthorizedIntent, "idempotencyKey"> {
  if (requested.chainId !== arcTestnet.id) {
    throw new PolicyError(
      "chain_mismatch",
      `The intent must target Arc Testnet (chainId ${arcTestnet.id}).`,
    );
  }

  const source = requested.sourceAddress.toLowerCase();
  if (source !== session.smartAccountAddress.toLowerCase()) {
    throw new PolicyError(
      "source_mismatch",
      "The intent source does not match the signed-in smart account.",
    );
  }

  const destination = requested.destinationAddress.toLowerCase();
  if (destination !== dbFacts.destinationAddress.toLowerCase()) {
    throw new PolicyError(
      "destination_mismatch",
      "The intent destination does not match the recorded data.",
    );
  }

  if (requested.amountAtomic !== dbFacts.amountAtomic) {
    throw new PolicyError("amount_mismatch", "The intent amount does not match the recorded data.");
  }

  const token = requested.tokenAddress.toLowerCase();
  if (token !== getUsdcAddress().toLowerCase()) {
    throw new PolicyError("token_mismatch", "The intent supports only the configured USDC token.");
  }

  if (
    !Number.isFinite(requested.expiresAtUnix) ||
    requested.expiresAtUnix <= nowUnix ||
    requested.expiresAtUnix > nowUnix + INTENT_MAX_TTL_SECONDS
  ) {
    throw new PolicyError(
      "expired_intent",
      `The intent expiry must be within the next ${INTENT_MAX_TTL_SECONDS} seconds.`,
    );
  }

  return {
    userId: session.userId,
    operation: requested.operation,
    sourceAddress: source as Address,
    destinationAddress: destination as Address,
    tokenAddress: token as Address,
    amountAtomic: requested.amountAtomic,
    chainId: requested.chainId,
    expiresAtUnix: requested.expiresAtUnix,
    ref: requested.ref,
  };
}


export type IdempotencyKeyInput = Pick<
  AuthorizedIntent,
  "operation" | "userId" | "ref" | "amountAtomic" | "destinationAddress" | "chainId"
>;

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error(
      "Missing SESSION_SECRET; cannot derive the idempotency key. See apps/api/.env.example.",
    );
  }
  return secret;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const IDEMPOTENCY_DOMAIN = "veyapay-intent-idempotency-v1|";

function canonicalIntentString(input: IdempotencyKeyInput): string {
  return [
    IDEMPOTENCY_DOMAIN + input.operation,
    input.userId,
    input.ref,
    input.amountAtomic,
    input.destinationAddress.toLowerCase(),
    String(input.chainId),
  ].join("|");
}

export async function deriveIdempotencyKey(input: IdempotencyKeyInput): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(getSessionSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(canonicalIntentString(input)),
  );
  return bytesToHex(new Uint8Array(signature));
}
