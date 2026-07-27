
import {
  createRemoteJWKSet,
  jwtVerify,
  errors as joseErrors,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";

const DEFAULT_JWKS_HOST = "https://app.dynamicauth.com";

export type DynamicJwtErrorCode =
  | "config_missing"
  | "malformed"
  | "signature"
  | "issuer"
  | "audience"
  | "expired"
  | "missing_subject"
  | "environment_mismatch"
  | "incomplete_auth"
  | "invalid";

export class DynamicJwtError extends Error {
  code: DynamicJwtErrorCode;
  constructor(code: DynamicJwtErrorCode, message: string) {
    super(message);
    this.name = "DynamicJwtError";
    this.code = code;
  }
}

export interface DynamicVerifiedCredential {
  address: string | null;
  chain: string | null;
  format: string | null;
  walletProvider: string | null;
  oauthProvider: string | null;
  embeddedWalletId: string | null;
}

export type DynamicCredentialHashBuckets = Partial<
  Record<"blockchain" | "email" | "oauth" | "phoneNumber" | "externalUser", string>
>;

export interface DynamicVerifiedIdentity {
  subject: string;
  sessionId: string | null;
  scopes: string[];
  environmentId: string;
  verifiedCredentials: DynamicVerifiedCredential[];
  verifiedCredentialsHashes: DynamicCredentialHashBuckets | null;
}

export interface VerifyDynamicOptions {
  keySet?: JWTVerifyGetKey;
  now?: Date;
  environmentId?: string;
}

function requiredEnv(name: string, override?: string): string {
  const value = override ?? process.env[name];
  if (!value || value.trim() === "") {
    throw new DynamicJwtError(
      "config_missing",
      `Missing env ${name} — the Dynamic JWT cannot be verified (fail closed).`,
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

function resolveIssuer(): string {
  return requiredEnv("DYNAMIC_JWT_ISSUER");
}

function resolveAudience(): string {
  return requiredEnv("DYNAMIC_JWT_AUDIENCE");
}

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

export async function verifyDynamicAccessToken(
  token: string | undefined | null,
  opts: VerifyDynamicOptions = {},
): Promise<DynamicVerifiedIdentity> {
  if (!token || typeof token !== "string" || token.split(".").length !== 3) {
    throw new DynamicJwtError("malformed", "The Dynamic token is empty or malformed.");
  }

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
      throw new DynamicJwtError("expired", "The Dynamic JWT is expired or not active yet.");
    }
    if (err instanceof joseErrors.JWTClaimValidationFailed && err.claim === "iss") {
      throw new DynamicJwtError("issuer", "The Dynamic JWT has an invalid issuer.");
    }
    if (err instanceof joseErrors.JWTClaimValidationFailed && err.claim === "aud") {
      throw new DynamicJwtError("audience", "The Dynamic JWT has an invalid audience.");
    }
    if (
      err instanceof joseErrors.JWSSignatureVerificationFailed ||
      err instanceof joseErrors.JWKSNoMatchingKey ||
      err instanceof joseErrors.JWSInvalid
    ) {
      throw new DynamicJwtError("signature", "The Dynamic JWT signature is invalid.");
    }
    throw new DynamicJwtError("invalid", "The Dynamic JWT could not be verified.");
  }

  const sub = payload.sub;
  if (typeof sub !== "string" || sub.trim() === "") {
    throw new DynamicJwtError("missing_subject", "The Dynamic JWT is missing its immutable subject.");
  }

  const envClaim = payload.environment_id;
  if (typeof envClaim === "string" && envClaim !== environmentId) {
    throw new DynamicJwtError(
      "environment_mismatch",
      "The Dynamic JWT belongs to a different environment.",
    );
  }

  const scopes =
    typeof payload.scope === "string"
      ? payload.scope.split(" ").filter(Boolean)
      : [];
  if (!scopes.includes("user:basic")) {
    throw new DynamicJwtError(
      "incomplete_auth",
      "Dynamic authentication is incomplete (missing user:basic scope).",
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
