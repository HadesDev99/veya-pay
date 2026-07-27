
import { createPublicClient, getAddress, http, type Address, type Hex } from "viem";
import { arcTestnet } from "viem/chains";
import { isCircleMscaOwnedBy } from "@/lib/circleAccountAddress";
import { recoverCircleOwnerSignature } from "@/lib/circleOwnerSignature";

export type ProofPurpose = "claim" | "link";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const PROOF_CHAIN_ID = arcTestnet.id;
const PROOF_DOMAIN = "veyapay";

interface StoredChallenge {
  purpose: ProofPurpose;
  ref: string;
  address: string;
  nonce: string;
  expiresAt: number;
}

const globalForProof = globalThis as unknown as {
  walletProofChallenges?: Map<string, StoredChallenge>;
};
const store: Map<string, StoredChallenge> = globalForProof.walletProofChallenges ?? new Map();
if (!globalForProof.walletProofChallenges) {
  globalForProof.walletProofChallenges = store;
}

function sweep(now: number): void {
  const expired: string[] = [];
  store.forEach((value, key) => {
    if (value.expiresAt <= now) expired.push(key);
  });
  expired.forEach((key) => store.delete(key));
}

function randomNonce(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let hex = "0x";
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0");
  return hex;
}

export function buildProofMessage(c: {
  purpose: ProofPurpose;
  ref: string;
  address: string;
  nonce: string;
  expiresAt: number;
}): string {
  return [
    "VeyaPay — prove wallet ownership",
    `domain: ${PROOF_DOMAIN}`,
    `chainId: ${PROOF_CHAIN_ID}`,
    `purpose: ${c.purpose}`,
    `ref: ${c.ref}`,
    `address: ${c.address.toLowerCase()}`,
    `nonce: ${c.nonce}`,
    `expires: ${c.expiresAt}`,
  ].join("\n");
}

export function issueWalletChallenge(params: {
  purpose: ProofPurpose;
  ref: string;
  address: string;
}): { message: string; nonce: string; expiresAt: number } {
  const now = Date.now();
  sweep(now);
  const address = getAddress(params.address);
  const nonce = randomNonce();
  const expiresAt = now + CHALLENGE_TTL_MS;
  store.set(nonce, {
    purpose: params.purpose,
    ref: params.ref,
    address: address.toLowerCase(),
    nonce,
    expiresAt,
  });
  const message = buildProofMessage({
    purpose: params.purpose,
    ref: params.ref,
    address,
    nonce,
    expiresAt,
  });
  return { message, nonce, expiresAt };
}

export async function consumeWalletProof(params: {
  purpose: ProofPurpose;
  ref: string;
  address: string;
  nonce: string;
  signature: string;
}): Promise<boolean> {
  const now = Date.now();
  const entry = store.get(params.nonce);
  if (entry) store.delete(params.nonce);
  if (!entry) return false;
  if (entry.expiresAt <= now) return false;
  if (entry.purpose !== params.purpose) return false;
  if (entry.ref !== params.ref) return false;

  let candidate: string;
  try {
    candidate = getAddress(params.address).toLowerCase();
  } catch {
    return false;
  }
  if (entry.address !== candidate) return false;

  const message = buildProofMessage({
    purpose: entry.purpose,
    ref: entry.ref,
    address: entry.address,
    nonce: entry.nonce,
    expiresAt: entry.expiresAt,
  });

  const method = await verifyWalletProofSignature({
    address: entry.address,
    message,
    signature: params.signature,
  });
  if (method === null) {
    console.warn(
      `[walletProof] REJECTED purpose=${entry.purpose} ref=${entry.ref} address=${entry.address}`,
    );
    return false;
  }
  console.info(
    `[walletProof] OK method=${method} purpose=${entry.purpose} ref=${entry.ref} address=${entry.address}`,
  );
  return true;
}

export type WalletProofMethod = "eoa" | "circle_msca" | "onchain_1271";

export async function verifyWalletProofSignature(params: {
  address: string;
  message: string;
  signature: string;
}): Promise<WalletProofMethod | null> {
  let declared: string;
  try {
    declared = getAddress(params.address).toLowerCase();
  } catch {
    return null;
  }
  const signature = params.signature as Hex;

  const recovered = await recoverCircleOwnerSignature({
    mscaAddress: declared as Address,
    message: params.message,
    signature,
  });

  if (recovered.plain !== null && recovered.plain === declared) return "eoa";

  for (const owner of [recovered.replaySafe, recovered.prefixedReplaySafe, recovered.plain]) {
    if (owner !== null && isCircleMscaOwnedBy(declared, owner)) return "circle_msca";
  }

  const rpcUrl = process.env.ARC_TESTNET_RPC;
  if (!rpcUrl) {
    console.warn(
      `[walletProof] local verification failed and ARC_TESTNET_RPC is missing => skipping onchain fallback; address=${declared}`,
    );
    return null;
  }
  console.warn(
    `[walletProof] local verification failed; trying onchain; address=${declared} recovered=${JSON.stringify(recovered)}`,
  );
  try {
    const publicClient = createPublicClient({ chain: arcTestnet, transport: http(rpcUrl) });
    const ok = await publicClient.verifyMessage({
      address: getAddress(declared) as Address,
      message: params.message,
      signature,
    });
    return ok ? "onchain_1271" : null;
  } catch (err) {
    console.warn(
      `[walletProof] onchain fallback RPC error: ${err instanceof Error ? err.message : "unknown"}`,
    );
    return null;
  }
}
