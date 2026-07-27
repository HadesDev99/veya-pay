// Server-only. Verify Dynamic-issued ACCESS token (minJwt) cho luồng multi-auth
// D-011 Phase 3. KHÔNG decode-rồi-trust: mọi claim chỉ được tin sau khi chữ ký
// RS256 đã verify qua JWKS chính thức của Dynamic + iss/aud/exp/nbf hợp lệ +
// scope có user:basic (theo docs Dynamic "Tokens > Verifying the JWT").
//
// Contract Dynamic (đã tra docs chính thức + probe JWKS live 2026-07-21):
//   - alg: RS256, signing key theo environment (JWKS có `kid`).
//   - JWKS host = app.dynamicauth.com  (đã xác nhận HTTP 200 + kid khớp cho env
//     thật; app.dynamic.xyz phục vụ CÙNG JWKS nhưng là host dashboard, host
//     chuẩn theo docs là app.dynamicauth.com).
//   - iss / aud: KHÔNG hardcode trong code. Docs nêu iss dạng
//     `app.dynamicauth.com/<environmentId>` nhưng vì Dynamic có 2 hostname và aud
//     tuỳ môi trường, cả hai được ENFORCE EXACT qua env `DYNAMIC_JWT_ISSUER` /
//     `DYNAMIC_JWT_AUDIENCE` do T khoá lại theo 1 live token. Thiếu env ⇒
//     fail-closed (từ chối), KHÔNG bao giờ bỏ qua kiểm tra.
//   - sub: Dynamic user id — IMMUTABLE, đây là identity key duy nhất (không email).
//   - scope: space-separated, phải chứa `user:basic`.
//
// BOUNDARY môi trường = (iss exact vốn chứa envId) + JWKS per-environment. Claim
// `environment_id` chỉ là defense-in-depth (nếu có mà lệch ⇒ từ chối).
//
// BẤT BIẾN: hàm này KHÔNG log raw JWT, email, OTP, key material hay full payload.

import {
  createRemoteJWKSet,
  jwtVerify,
  errors as joseErrors,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";

const DEFAULT_JWKS_HOST = "https://app.dynamicauth.com";

/** Mã lỗi ổn định để route/tests phân biệt lý do từ chối, không rò payload. */
export type DynamicJwtErrorCode =
  | "config_missing" // thiếu env cấu hình phía server (issuer/audience/envId)
  | "malformed" // token rỗng/không phải JWT
  | "signature" // chữ ký không khớp JWKS
  | "issuer" // iss sai
  | "audience" // aud sai
  | "expired" // exp đã qua / nbf chưa tới
  | "missing_subject" // thiếu sub immutable
  | "environment_mismatch" // environment_id claim != env server
  | "incomplete_auth" // scope thiếu user:basic (vd MFA pending)
  | "invalid"; // các lỗi verify khác

export class DynamicJwtError extends Error {
  code: DynamicJwtErrorCode;
  constructor(code: DynamicJwtErrorCode, message: string) {
    super(message);
    this.name = "DynamicJwtError";
    this.code = code;
  }
}

/** Verified-credential đã rút gọn: chỉ giữ dữ liệu ví Dynamic attest (địa chỉ ví
 * là public onchain) + nhãn phương thức (format, oauthProvider — CHỈ tên provider
 * như "google", KHÔNG phải PII). KHÔNG giữ email/oauth username/display name/
 * account id — những trường đó là PII và bị bỏ hoàn toàn. */
export interface DynamicVerifiedCredential {
  address: string | null;
  chain: string | null;
  /** JwtVerifiedCredentialFormatEnum: blockchain | email | oauth | passkey | ... */
  format: string | null;
  walletProvider: string | null;
  /** SocialSignInProviderEnum: google | apple | ... — nhãn provider, KHÔNG PII. */
  oauthProvider: string | null;
  embeddedWalletId: string | null;
}

/** Bucket hash (theo format) trong JWT đã verify. Dynamic hash CHUỖI id credential
 *  nối theo format (KHÔNG chứa địa chỉ). Ta CHỈ dùng để cross-check TỒN TẠI bucket
 *  (defense-in-depth khi nạp credential từ Dynamic API), KHÔNG tái tạo hash. */
export type DynamicCredentialHashBuckets = Partial<
  Record<"blockchain" | "email" | "oauth" | "phoneNumber" | "externalUser", string>
>;

export interface DynamicVerifiedIdentity {
  /** sub — immutable Dynamic user id. Identity key duy nhất, KHÔNG dùng email. */
  subject: string;
  /** sid — Dynamic session id nếu có. */
  sessionId: string | null;
  scopes: string[];
  environmentId: string;
  /** Credential rút từ CHÍNH JWT (token đầy đủ). Token thật bị MINIFY nên mảng này
   *  rỗng — khi đó caller nạp từ Dynamic API (lib/dynamicUserApi). */
  verifiedCredentials: DynamicVerifiedCredential[];
  /** Hash bucket theo format từ JWT đã verify (nếu có). Dùng cross-check credential
   *  nạp từ Dynamic API thuộc đúng session này. null nếu token không mang. */
  verifiedCredentialsHashes: DynamicCredentialHashBuckets | null;
}

export interface VerifyDynamicOptions {
  /** Override key resolver để test (mock JWKS). Prod dùng remote JWKS. */
  keySet?: JWTVerifyGetKey;
  /** Override thời điểm hiện tại để test exp/nbf. */
  now?: Date;
  /** Override environment id (mặc định lấy từ env). */
  environmentId?: string;
}

function requiredEnv(name: string, override?: string): string {
  const value = override ?? process.env[name];
  if (!value || value.trim() === "") {
    throw new DynamicJwtError(
      "config_missing",
      `Thiếu env ${name} — không verify được Dynamic JWT (fail-closed).`,
    );
  }
  return value.trim();
}

function resolveEnvironmentId(override?: string): string {
  return requiredEnv(
    "DYNAMIC_ENVIRONMENT_ID",
    override ??
      process.env.DYNAMIC_ENVIRONMENT_ID ??
      process.env.NEXT_PUBLIC_DYNAMIC_ENVIRONMENT_ID,
  );
}

/** iss ENFORCE EXACT. Không hardcode hostname; T khoá value theo 1 live token. */
function resolveIssuer(): string {
  return requiredEnv("DYNAMIC_JWT_ISSUER");
}

/** aud ENFORCE EXACT, fail-closed: thiếu env ⇒ từ chối, KHÔNG bỏ qua aud. */
function resolveAudience(): string {
  return requiredEnv("DYNAMIC_JWT_AUDIENCE");
}

// Cache remote JWKS theo URL. createRemoteJWKSet tự cache key theo kid + refetch
// khi gặp kid lạ (khuyến nghị "cache JWKS, refresh on unknown kid" của Dynamic).
const remoteJwksCache = new Map<string, JWTVerifyGetKey>();
function remoteJwksFor(environmentId: string): JWTVerifyGetKey {
  const url =
    process.env.DYNAMIC_JWKS_URL?.trim() ||
    `${DEFAULT_JWKS_HOST}/api/v0/sdk/${environmentId}/.well-known/jwks`;
  let cached = remoteJwksCache.get(url);
  if (!cached) {
    cached = createRemoteJWKSet(new URL(url));
    remoteJwksCache.set(url, cached);
  }
  return cached;
}

/** Map mảng credential thô (JWT hoặc Dynamic API — chấp cả snake_case lẫn camelCase)
 *  sang DynamicVerifiedCredential rút gọn. Bỏ hoàn toàn email/oauth username/PII. */
export function extractCredentials(raw: unknown): DynamicVerifiedCredential[] {
  if (!Array.isArray(raw)) return [];
  const out: DynamicVerifiedCredential[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const vc = item as Record<string, unknown>;
    out.push({
      address: typeof vc.address === "string" ? vc.address : null,
      chain: typeof vc.chain === "string" ? vc.chain : null,
      format: typeof vc.format === "string" ? vc.format : null,
      walletProvider:
        typeof vc.wallet_provider === "string"
          ? vc.wallet_provider
          : typeof vc.walletProvider === "string"
            ? vc.walletProvider
            : null,
      // JWT payload dùng snake_case (oauth_provider); SDK object dùng camelCase.
      // Chỉ tên provider ("google"), KHÔNG lấy oauth_username/display_name/email.
      oauthProvider:
        typeof vc.oauth_provider === "string"
          ? vc.oauth_provider
          : typeof vc.oauthProvider === "string"
            ? vc.oauthProvider
            : null,
      embeddedWalletId:
        typeof vc.embedded_wallet_id === "string"
          ? vc.embedded_wallet_id
          : typeof vc.embeddedWalletId === "string"
            ? vc.embeddedWalletId
            : null,
    });
  }
  return out;
}

/** Rút hash bucket theo format từ JWT (chỉ giữ value string, không tái tạo hash). */
function extractHashBuckets(raw: unknown): DynamicCredentialHashBuckets | null {
  if (typeof raw !== "object" || raw === null) return null;
  const src = raw as Record<string, unknown>;
  const out: DynamicCredentialHashBuckets = {};
  for (const key of ["blockchain", "email", "oauth", "phoneNumber", "externalUser"] as const) {
    const v = src[key];
    if (typeof v === "string" && v.trim() !== "") out[key] = v;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Verify Dynamic access token đầy đủ (chữ ký JWKS + iss + aud + exp/nbf + scope).
 * Ném DynamicJwtError với code ổn định khi bất kỳ bước nào thất bại; KHÔNG bao
 * giờ trả về identity chưa được chứng minh. KHÔNG log token/PII.
 */
export async function verifyDynamicAccessToken(
  token: string | undefined | null,
  opts: VerifyDynamicOptions = {},
): Promise<DynamicVerifiedIdentity> {
  if (!token || typeof token !== "string" || token.split(".").length !== 3) {
    throw new DynamicJwtError("malformed", "Token Dynamic rỗng hoặc sai định dạng.");
  }

  // Config resolve TRƯỚC khi verify: thiếu issuer/audience ⇒ fail-closed.
  const environmentId = resolveEnvironmentId(opts.environmentId);
  const issuer = resolveIssuer();
  const audience = resolveAudience();
  const keySet = opts.keySet ?? remoteJwksFor(environmentId);

  let payload: JWTPayload;
  try {
    const result = await jwtVerify(token, keySet, {
      issuer,
      audience,
      algorithms: ["RS256"],
      clockTolerance: 5,
      currentDate: opts.now,
    });
    payload = result.payload;
  } catch (err) {
    if (
      err instanceof joseErrors.JWTExpired ||
      (err instanceof joseErrors.JWTClaimValidationFailed &&
        (err.claim === "exp" || err.claim === "nbf" || err.claim === "iat"))
    ) {
      throw new DynamicJwtError("expired", "Dynamic JWT đã hết hạn hoặc chưa hiệu lực.");
    }
    if (err instanceof joseErrors.JWTClaimValidationFailed && err.claim === "iss") {
      throw new DynamicJwtError("issuer", "Dynamic JWT sai issuer.");
    }
    if (err instanceof joseErrors.JWTClaimValidationFailed && err.claim === "aud") {
      throw new DynamicJwtError("audience", "Dynamic JWT sai audience.");
    }
    if (
      err instanceof joseErrors.JWSSignatureVerificationFailed ||
      err instanceof joseErrors.JWKSNoMatchingKey ||
      err instanceof joseErrors.JWSInvalid
    ) {
      throw new DynamicJwtError("signature", "Chữ ký Dynamic JWT không hợp lệ.");
    }
    throw new DynamicJwtError("invalid", "Dynamic JWT không verify được.");
  }

  const sub = payload.sub;
  if (typeof sub !== "string" || sub.trim() === "") {
    throw new DynamicJwtError("missing_subject", "Dynamic JWT thiếu subject immutable.");
  }

  // Defense-in-depth: environment_id claim (nếu có) phải khớp env server. Boundary
  // chính vẫn là iss exact (chứa envId) + JWKS per-environment; claim này chỉ bồi.
  const envClaim = payload.environment_id;
  if (typeof envClaim === "string" && envClaim !== environmentId) {
    throw new DynamicJwtError(
      "environment_mismatch",
      "Dynamic JWT thuộc environment khác.",
    );
  }

  const scopes =
    typeof payload.scope === "string"
      ? payload.scope.split(" ").filter(Boolean)
      : [];
  if (!scopes.includes("user:basic")) {
    throw new DynamicJwtError(
      "incomplete_auth",
      "Dynamic JWT chưa hoàn tất auth (thiếu scope user:basic).",
    );
  }

  return {
    subject: sub,
    sessionId: typeof payload.sid === "string" ? payload.sid : null,
    scopes,
    environmentId,
    verifiedCredentials: extractCredentials(payload.verified_credentials),
    verifiedCredentialsHashes: extractHashBuckets(payload.verifiedCredentialsHashes),
  };
}
