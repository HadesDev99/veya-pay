
import type { Address, Hex } from "viem";

const CLAIM_TTL_HOURS_ENV = Number(process.env.CLAIM_TTL_HOURS);
export const CLAIM_TTL_HOURS =
  Number.isFinite(CLAIM_TTL_HOURS_ENV) && CLAIM_TTL_HOURS_ENV > 0 ? CLAIM_TTL_HOURS_ENV : 24;

const CLAIM_VERIFY_TTL_SECONDS = 30 * 60;
const RECIPIENT_AUTH_TTL_SECONDS = 10 * 60;
const ALIAS_EMAIL_VERIFY_TTL_SECONDS = 30 * 60;

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return Buffer.from(binary, "binary")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const binary = Buffer.from(padded + padding, "base64").toString("binary");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length === 0 || clean.length % 2 !== 0) {
    throw new Error("Invalid hex key.");
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name} in the environment — see apps/api/.env.example.`);
  }
  return value;
}


export function canonicalizeEmail(raw: string): string {
  const trimmed = raw.trim();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) {
    throw new Error("Invalid email address.");
  }
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1).toLowerCase();
  return `${local}@${domain}`;
}

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailFormat(canonicalEmail: string): boolean {
  return EMAIL_FORMAT_REGEX.test(canonicalEmail);
}

export function redact(canonicalEmail: string): string {
  const at = canonicalEmail.lastIndexOf("@");
  if (at <= 0) return "***";
  const local = canonicalEmail.slice(0, at);
  const domain = canonicalEmail.slice(at + 1);
  return `${local[0]}***@${domain}`;
}


async function getAesKey(): Promise<CryptoKey> {
  const keyHex = requireEnv("ALIAS_ENCRYPTION_KEY");
  const keyBytes = hexToBytes(keyHex);
  if (keyBytes.length !== 32) {
    throw new Error("ALIAS_ENCRYPTION_KEY must be 32 bytes (64 hex characters).");
  }
  return globalThis.crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptAlias(plaintext: string): Promise<string> {
  const key = await getAesKey();
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  return `${base64UrlEncode(iv)}.${base64UrlEncode(new Uint8Array(ciphertext))}`;
}

export async function decryptAlias(encoded: string): Promise<string> {
  const parts = encoded.split(".");
  if (parts.length !== 2) {
    throw new Error("Invalid encrypted alias format.");
  }
  const [ivEncoded, ciphertextEncoded] = parts;
  const key = await getAesKey();
  const plaintext = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64UrlDecode(ivEncoded) },
    key,
    base64UrlDecode(ciphertextEncoded),
  );
  return new TextDecoder().decode(plaintext);
}

async function getIndexHmacKey(): Promise<CryptoKey> {
  const secret = requireEnv("ALIAS_INDEX_SECRET");
  return globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

export async function blindIndex(canonicalValue: string): Promise<string> {
  const key = await getIndexHmacKey();
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(canonicalValue),
  );
  return bytesToHex(new Uint8Array(signature));
}


const MAX_UINT128 = BigInt("340282366920938463463374607431768211455");

export function usdcToAtomic(human: string): string {
  const trimmed = human.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) {
    throw new Error("Invalid amount — use a format like 12.34 with up to 6 decimal places.");
  }
  const [wholePart, fracPart = ""] = trimmed.split(".");
  const paddedFrac = (fracPart + "000000").slice(0, 6);
  const atomic = BigInt(wholePart || "0") * BigInt(1_000_000) + BigInt(paddedFrac);
  if (atomic <= BigInt(0)) {
    throw new Error("Amount must be greater than 0.");
  }
  if (atomic > MAX_UINT128) {
    throw new Error("The amount exceeds the allowed limit.");
  }
  return atomic.toString();
}


export function randomClaimId(): Hex {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return `0x${bytesToHex(bytes)}` as Hex;
}


interface ClaimTokenPayload {
  purpose: "claim-verify" | "claim-recipient-auth" | "alias-email-verify";
  id: string;
  iat: number;
  exp: number;
}

async function getClaimTokenHmacKey(): Promise<CryptoKey> {
  const secret = requireEnv("CLAIM_TOKEN_SECRET");
  return globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function signClaimToken(
  purpose: ClaimTokenPayload["purpose"],
  id: string,
  ttlSeconds: number,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: ClaimTokenPayload = { purpose, id, iat: now, exp: now + ttlSeconds };
  const payloadEncoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await getClaimTokenHmacKey();
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payloadEncoded),
  );
  return `${payloadEncoded}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function verifyClaimToken(
  purpose: ClaimTokenPayload["purpose"],
  token: string | undefined | null,
  id: string,
): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payloadEncoded, signatureEncoded] = parts;

  try {
    const key = await getClaimTokenHmacKey();
    const valid = await globalThis.crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(signatureEncoded),
      new TextEncoder().encode(payloadEncoded),
    );
    if (!valid) return false;

    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(payloadEncoded)),
    ) as ClaimTokenPayload;

    if (payload.purpose !== purpose) return false;
    if (payload.id !== id) return false;
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function signClaimVerifyToken(id: string): Promise<string> {
  return signClaimToken("claim-verify", id, CLAIM_VERIFY_TTL_SECONDS);
}

export function verifyClaimVerifyToken(
  token: string | undefined | null,
  id: string,
): Promise<boolean> {
  return verifyClaimToken("claim-verify", token, id);
}

export function signRecipientAuthToken(id: string): Promise<string> {
  return signClaimToken("claim-recipient-auth", id, RECIPIENT_AUTH_TTL_SECONDS);
}

export function verifyRecipientAuthToken(
  token: string | undefined | null,
  id: string,
): Promise<boolean> {
  return verifyClaimToken("claim-recipient-auth", token, id);
}


export function signAliasEmailVerifyToken(aliasId: string): Promise<string> {
  return signClaimToken("alias-email-verify", aliasId, ALIAS_EMAIL_VERIFY_TTL_SECONDS);
}

export function verifyAliasEmailVerifyToken(
  token: string | undefined | null,
  aliasId: string,
): Promise<boolean> {
  return verifyClaimToken("alias-email-verify", token, aliasId);
}


const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export function getEscrowAddress(): Address {
  const address =
    process.env.ESCROW_ADDRESS?.trim() || requireEnv("NEXT_PUBLIC_ESCROW_ADDRESS");
  if (!ADDRESS_REGEX.test(address)) {
    throw new Error("Invalid ESCROW_ADDRESS.");
  }
  return address as Address;
}

export function getUsdcAddress(): Address {
  const address = process.env.USDC_ADDRESS?.trim() || requireEnv("NEXT_PUBLIC_USDC_ADDRESS");
  if (!ADDRESS_REGEX.test(address)) {
    throw new Error("Invalid USDC_ADDRESS.");
  }
  return address as Address;
}

export const claimEscrowAbi = [
  {
    type: "function",
    name: "createClaim",
    stateMutability: "nonpayable",
    inputs: [
      { name: "claimId", type: "bytes32" },
      { name: "amount", type: "uint128" },
      { name: "expiresAt", type: "uint64" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "claim",
    stateMutability: "nonpayable",
    inputs: [
      { name: "claimId", type: "bytes32" },
      { name: "recipient", type: "address" },
      { name: "authorizationDeadline", type: "uint64" },
      { name: "authorizationNonce", type: "uint256" },
      { name: "verifierSignature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "refundExpired",
    stateMutability: "nonpayable",
    inputs: [{ name: "claimId", type: "bytes32" }],
    outputs: [],
  },
  {
    type: "function",
    name: "claims",
    stateMutability: "view",
    inputs: [{ name: "claimId", type: "bytes32" }],
    outputs: [
      { name: "sender", type: "address" },
      { name: "amount", type: "uint128" },
      { name: "expiresAt", type: "uint64" },
      { name: "status", type: "uint8" },
    ],
  },
  {
    type: "event",
    name: "ClaimCreated",
    inputs: [
      { name: "claimId", type: "bytes32", indexed: true },
      { name: "sender", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "expiresAt", type: "uint64", indexed: false },
    ],
  },
  {
    type: "event",
    name: "ClaimSettled",
    inputs: [
      { name: "claimId", type: "bytes32", indexed: true },
      { name: "recipient", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "ClaimRefunded",
    inputs: [
      { name: "claimId", type: "bytes32", indexed: true },
      { name: "sender", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  { type: "error", name: "ZeroAddress", inputs: [] },
  { type: "error", name: "ZeroAmount", inputs: [] },
  { type: "error", name: "InvalidExpiry", inputs: [] },
  { type: "error", name: "ClaimAlreadyExists", inputs: [] },
  { type: "error", name: "ClaimNotPending", inputs: [] },
  { type: "error", name: "ClaimExpired", inputs: [] },
  { type: "error", name: "ClaimNotExpired", inputs: [] },
  { type: "error", name: "AuthorizationExpired", inputs: [] },
  { type: "error", name: "InvalidSignature", inputs: [] },
  { type: "error", name: "TransferFailed", inputs: [] },
] as const;
