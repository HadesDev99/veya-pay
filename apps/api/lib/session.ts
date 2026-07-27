// Session cookie ký bằng Web Crypto (HMAC-SHA256), KHÔNG dùng node:crypto vì
// middleware.ts chạy Edge runtime (không hỗ trợ node:crypto) còn Web Crypto
// (globalThis.crypto.subtle) chạy được ở cả Edge lẫn Node. Xem M2 plan.

export const SESSION_COOKIE_NAME = "veyapay_session";

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 ngày
const CHALLENGE_TTL_SECONDS = 5 * 60; // 5 phút, đủ 1 lần ký passkey rồi hết hạn

export interface SessionPayload {
  userId: string;
  smartAccountAddress: string;
  iat: number;
  exp: number;
}

interface AuthChallengePayload {
  purpose: "veyapay-auth-challenge";
  smartAccountAddress: string;
  nonce: string;
  iat: number;
  exp: number;
}

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error(
      "Thiếu SESSION_SECRET trong env — không thể tạo/verify session. Xem apps/api/.env.example.",
    );
  }
  return secret;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 =
    typeof btoa === "function"
      ? btoa(binary)
      : Buffer.from(binary, "binary").toString("base64");
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const base64 = padded + padding;
  const binary =
    typeof atob === "function"
      ? atob(base64)
      : Buffer.from(base64, "base64").toString("binary");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getHmacKey(): Promise<CryptoKey> {
  const secret = getSessionSecret();
  const keyData = new TextEncoder().encode(secret);
  return globalThis.crypto.subtle.importKey(
    "raw",
    keyData,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/** Tạo session token dạng `<payload base64url>.<signature base64url>`. */
export async function createSessionToken(params: {
  userId: string;
  smartAccountAddress: string;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    userId: params.userId,
    smartAccountAddress: params.smartAccountAddress,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };

  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadEncoded = base64UrlEncode(payloadBytes);

  const key = await getHmacKey();
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payloadEncoded),
  );
  const signatureEncoded = base64UrlEncode(new Uint8Array(signature));

  return `${payloadEncoded}.${signatureEncoded}`;
}

/** Message người dùng thực sự ký bằng passkey, derive tất định từ payload đã
 * xác thực HMAC, server không bao giờ trust message do client tự gửi lên. */
function buildChallengeMessage(payload: AuthChallengePayload): string {
  return [
    "VeyaPay đăng nhập",
    `Địa chỉ: ${payload.smartAccountAddress}`,
    `Nonce: ${payload.nonce}`,
    `Hết hạn: ${payload.exp}`,
  ].join("\n");
}

/** Phát challenge (HMAC-signed, không lưu DB) ràng buộc theo 1 địa chỉ smart
 * account cụ thể + hết hạn ngắn, chống replay/đoán address. */
export async function createAuthChallenge(
  smartAccountAddress: string,
): Promise<{ challenge: string; message: string }> {
  const now = Math.floor(Date.now() / 1000);
  const nonceBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(nonceBytes);

  const payload: AuthChallengePayload = {
    purpose: "veyapay-auth-challenge",
    smartAccountAddress: smartAccountAddress.toLowerCase(),
    nonce: base64UrlEncode(nonceBytes),
    iat: now,
    exp: now + CHALLENGE_TTL_SECONDS,
  };

  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadEncoded = base64UrlEncode(payloadBytes);

  const key = await getHmacKey();
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payloadEncoded),
  );
  const signatureEncoded = base64UrlEncode(new Uint8Array(signature));

  return {
    challenge: `${payloadEncoded}.${signatureEncoded}`,
    message: buildChallengeMessage(payload),
  };
}

/** Verify challenge token (chữ ký HMAC + hạn + đúng address). Trả về message
 * tất định mà chữ ký passkey phải khớp, null nếu challenge không hợp lệ. */
export async function verifyAuthChallenge(
  challenge: string | undefined | null,
  smartAccountAddress: string,
): Promise<string | null> {
  if (!challenge) return null;

  const parts = challenge.split(".");
  if (parts.length !== 2) return null;
  const [payloadEncoded, signatureEncoded] = parts;

  try {
    const key = await getHmacKey();
    const valid = await globalThis.crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(signatureEncoded),
      new TextEncoder().encode(payloadEncoded),
    );
    if (!valid) return null;

    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(payloadEncoded)),
    ) as AuthChallengePayload;

    if (payload.purpose !== "veyapay-auth-challenge") return null;
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (payload.smartAccountAddress !== smartAccountAddress.toLowerCase()) return null;

    return buildChallengeMessage(payload);
  } catch {
    return null;
  }
}

/** Verify session token; trả về payload nếu hợp lệ + chưa hết hạn, null nếu không. */
export async function verifySessionToken(
  token: string | undefined | null,
): Promise<SessionPayload | null> {
  if (!token) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadEncoded, signatureEncoded] = parts;

  try {
    const key = await getHmacKey();
    const expectedValid = await globalThis.crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(signatureEncoded),
      new TextEncoder().encode(payloadEncoded),
    );
    if (!expectedValid) return null;

    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(payloadEncoded)),
    ) as SessionPayload;

    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (!payload.userId || !payload.smartAccountAddress) return null;

    return payload;
  } catch {
    return null;
  }
}
