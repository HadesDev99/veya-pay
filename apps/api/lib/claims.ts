// Server-only helpers cho luồng email-claim (M4). KHÔNG import file này từ
// client component — chứa key mã hoá alias + token bí mật, lộ vào bundle là
// vi phạm bất biến PII (SPEC.md §5, docs/SECURITY_PRIVACY.md §4).
//
// Style HMAC/base64url giống lib/session.ts (Web Crypto, chạy được cả Edge
// lẫn Node runtime), nhưng dùng key riêng cho từng mục đích (mã hoá alias,
// blind index, claim token) — không tái dùng SESSION_SECRET.

import type { Address, Hex } from "viem";

// Hạn claim (giờ): recipient claim được trong khoảng này; quá hạn thì sender
// refundExpired. Đọc từ env để có thể hạ tạm khi demo refund (vd 0.05 = 3 phút)
// rồi khôi phục 24h bằng restart, không cần rebuild. Fallback 24 nếu env thiếu/sai.
const CLAIM_TTL_HOURS_ENV = Number(process.env.CLAIM_TTL_HOURS);
export const CLAIM_TTL_HOURS =
  Number.isFinite(CLAIM_TTL_HOURS_ENV) && CLAIM_TTL_HOURS_ENV > 0 ? CLAIM_TTL_HOURS_ENV : 24;

const CLAIM_VERIFY_TTL_SECONDS = 30 * 60; // 30 phút — hạn magic-link trong email
const RECIPIENT_AUTH_TTL_SECONDS = 10 * 60; // 10 phút — hạn token sau khi verify email
const ALIAS_EMAIL_VERIFY_TTL_SECONDS = 30 * 60; // 30 phút, hạn magic-link verify email (M6)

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
    throw new Error("Key hex không hợp lệ.");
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
    throw new Error(`Thiếu ${name} trong env — xem apps/api/.env.example.`);
  }
  return value;
}

// ---------------------------------------------------------------------------
// Alias canonicalization + redaction (docs/TECHNICAL_SPEC.md §4)
// ---------------------------------------------------------------------------

/** Trim khoảng trắng + lowercase phần domain (giữ nguyên case local-part,
 * không normalize dot/plus-address) đúng theo TECHNICAL_SPEC.md §4. */
export function canonicalizeEmail(raw: string): string {
  const trimmed = raw.trim();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) {
    throw new Error("Địa chỉ email không hợp lệ.");
  }
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1).toLowerCase();
  return `${local}@${domain}`;
}

/** Basic format check — không thay cho việc verify thật qua email. */
const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailFormat(canonicalEmail: string): boolean {
  return EMAIL_FORMAT_REGEX.test(canonicalEmail);
}

/** 'alice@veyapay.demo' -> 'a***@veyapay.demo'. Không bao giờ trả về giá trị
 * gốc — dùng cho mọi response public (GET /api/claims/:id). */
export function redact(canonicalEmail: string): string {
  const at = canonicalEmail.lastIndexOf("@");
  if (at <= 0) return "***";
  const local = canonicalEmail.slice(0, at);
  const domain = canonicalEmail.slice(at + 1);
  return `${local[0]}***@${domain}`;
}

// ---------------------------------------------------------------------------
// Alias encryption at rest (AES-256-GCM) + blind index (HMAC-SHA256)
// ---------------------------------------------------------------------------

async function getAesKey(): Promise<CryptoKey> {
  const keyHex = requireEnv("ALIAS_ENCRYPTION_KEY");
  const keyBytes = hexToBytes(keyHex);
  if (keyBytes.length !== 32) {
    throw new Error("ALIAS_ENCRYPTION_KEY phải là 32 byte (64 ký tự hex).");
  }
  return globalThis.crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/** Mã hoá plaintext alias -> `<iv base64url>.<ciphertext base64url>`. */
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

/** Giải mã giá trị do encryptAlias tạo ra. Throw nếu tag AES-GCM không khớp
 * (dữ liệu bị sửa) hoặc format sai. */
export async function decryptAlias(encoded: string): Promise<string> {
  const parts = encoded.split(".");
  if (parts.length !== 2) {
    throw new Error("Định dạng alias mã hoá không hợp lệ.");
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

/** HMAC-SHA256(canonicalValue) keyed bằng ALIAS_INDEX_SECRET, hex-encoded —
 * dùng để lookup theo alias mà không lưu plaintext/hash không có salt
 * (docs/SECURITY_PRIVACY.md §2 "SHA256(phone) is not sufficient"). */
export async function blindIndex(canonicalValue: string): Promise<string> {
  const key = await getIndexHmacKey();
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(canonicalValue),
  );
  return bytesToHex(new Uint8Array(signature));
}

// ---------------------------------------------------------------------------
// Amount: USDC người-đọc -> atomic string (6 decimals)
// ---------------------------------------------------------------------------

const MAX_UINT128 = BigInt("340282366920938463463374607431768211455"); // 2**128 - 1

/** '12.34' -> '12340000' (atomic, 6 decimals). BigInt only, không dùng float
 * (giống parse trong mobile send flow). Throw nếu format sai / <= 0 /
 * vượt uint128. Dùng cho Agent API nhận amountUsdc dạng người-đọc. */
export function usdcToAtomic(human: string): string {
  const trimmed = human.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) {
    throw new Error("Số tiền không hợp lệ — nhập dạng 12.34, tối đa 6 số thập phân.");
  }
  const [wholePart, fracPart = ""] = trimmed.split(".");
  const paddedFrac = (fracPart + "000000").slice(0, 6);
  const atomic = BigInt(wholePart || "0") * BigInt(1_000_000) + BigInt(paddedFrac);
  if (atomic <= BigInt(0)) {
    throw new Error("Số tiền phải lớn hơn 0.");
  }
  if (atomic > MAX_UINT128) {
    throw new Error("Số tiền vượt giới hạn cho phép.");
  }
  return atomic.toString();
}

// ---------------------------------------------------------------------------
// Claim ID
// ---------------------------------------------------------------------------

/** bytes32 ngẫu nhiên (32 byte, `0x`-prefixed 64 hex char) dùng làm on-chain
 * claimId. Không derive từ alias/email — tránh rò rỉ thông tin qua claimId. */
export function randomClaimId(): Hex {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return `0x${bytesToHex(bytes)}` as Hex;
}

// ---------------------------------------------------------------------------
// Claim tokens: claim-verify (magic-link trong email) + recipient-auth
// ---------------------------------------------------------------------------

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

/** Token nhúng vào claim link gửi qua email (?t=), chứng minh người bấm link
 * có quyền truy cập hộp thư đó. TTL 30 phút. */
export function signClaimVerifyToken(id: string): Promise<string> {
  return signClaimToken("claim-verify", id, CLAIM_VERIFY_TTL_SECONDS);
}

export function verifyClaimVerifyToken(
  token: string | undefined | null,
  id: string,
): Promise<boolean> {
  return verifyClaimToken("claim-verify", token, id);
}

/** Token ngắn hạn phát ra sau khi verify-recipient thành công, uỷ quyền cho
 * bước authorize (tạo passkey + claim). TTL 10 phút. */
export function signRecipientAuthToken(id: string): Promise<string> {
  return signClaimToken("claim-recipient-auth", id, RECIPIENT_AUTH_TTL_SECONDS);
}

export function verifyRecipientAuthToken(
  token: string | undefined | null,
  id: string,
): Promise<boolean> {
  return verifyClaimToken("claim-recipient-auth", token, id);
}

// ---------------------------------------------------------------------------
// Alias email verification token (M6 onboarding)
// ---------------------------------------------------------------------------

/** Token magic-link verify email lúc onboarding, bind theo `aliasId` chứ
 * KHÔNG chứa email: link nằm trong URL nên sẽ lọt vào browser history,
 * Referer, access log. Chỉ id (cuid vô nghĩa) là an toàn để lộ, còn email trần
 * thì không (SPEC.md §5). TTL 30 phút. Purpose tách khỏi claim-verify để token
 * của luồng này không dùng chéo được sang luồng claim. */
export function signAliasEmailVerifyToken(aliasId: string): Promise<string> {
  return signClaimToken("alias-email-verify", aliasId, ALIAS_EMAIL_VERIFY_TTL_SECONDS);
}

export function verifyAliasEmailVerifyToken(
  token: string | undefined | null,
  aliasId: string,
): Promise<boolean> {
  return verifyClaimToken("alias-email-verify", token, aliasId);
}

// ---------------------------------------------------------------------------
// Onchain addresses + ABI dùng nội bộ API (prepare/notify/authorize routes,
// lib/verifier.ts). Mobile định nghĩa ABI riêng và không import module server.
// ---------------------------------------------------------------------------

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export function getEscrowAddress(): Address {
  const address =
    process.env.ESCROW_ADDRESS?.trim() || requireEnv("NEXT_PUBLIC_ESCROW_ADDRESS");
  if (!ADDRESS_REGEX.test(address)) {
    throw new Error("ESCROW_ADDRESS không hợp lệ.");
  }
  return address as Address;
}

export function getUsdcAddress(): Address {
  const address = process.env.USDC_ADDRESS?.trim() || requireEnv("NEXT_PUBLIC_USDC_ADDRESS");
  if (!ADDRESS_REGEX.test(address)) {
    throw new Error("USDC_ADDRESS không hợp lệ.");
  }
  return address as Address;
}

/** Khớp y hệt contracts/src/ClaimEscrow.sol (functions dùng ở server + event
 * ClaimCreated để decode receipt log ở notify route + các custom error để
 * lib/verifier.ts map revert sang lỗi thân thiện). */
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
      // ClaimStatus enum: 0 None, 1 Pending, 2 Claimed, 3 Refunded.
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
