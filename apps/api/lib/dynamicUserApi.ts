
import {
  extractCredentials,
  type DynamicVerifiedCredential,
  type DynamicVerifiedIdentity,
  type DynamicCredentialHashBuckets,
} from "@/lib/dynamicJwt";

const DEFAULT_API_HOST = "https://app.dynamicauth.com";
const FETCH_TIMEOUT_MS = 8000;
const RETRY_BACKOFF_MS = [300, 700];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type DynamicCredentialErrorCode =
  | "config_missing"
  | "not_found"
  | "api_error"
  | "credential_mismatch";

export class DynamicCredentialError extends Error {
  code: DynamicCredentialErrorCode;
  constructor(code: DynamicCredentialErrorCode, message: string) {
    super(message);
    this.name = "DynamicCredentialError";
    this.code = code;
  }
}

const FORMAT_FOR_BUCKET: Record<keyof DynamicCredentialHashBuckets, string> = {
  blockchain: "blockchain",
  email: "email",
  oauth: "oauth",
  phoneNumber: "phoneNumber",
  externalUser: "externalUser",
};

function assertHashBucketsCovered(
  buckets: DynamicCredentialHashBuckets | null,
  credentials: DynamicVerifiedCredential[],
): void {
  if (!buckets) return;
  const formats = new Set(
    credentials.map((c) => c.format).filter((f): f is string => Boolean(f)),
  );
  for (const bucket of Object.keys(buckets) as (keyof DynamicCredentialHashBuckets)[]) {
    const fmt = FORMAT_FOR_BUCKET[bucket];
    if (fmt && !formats.has(fmt)) {
      throw new DynamicCredentialError(
        "credential_mismatch",
        "Verified credentials from the Dynamic API do not match the verified token.",
      );
    }
  }
}

class RetryableApiError extends Error {}

async function fetchVerifiedCredentialsAttempt(
  url: string,
  token: string,
  fetchImpl: typeof fetch,
): Promise<DynamicVerifiedCredential[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: controller.signal,
    });
  } catch {
    throw new RetryableApiError("Could not call the Dynamic API.");
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 404) {
    throw new DynamicCredentialError("not_found", "Dynamic user does not exist.");
  }
  if (res.status === 429 || res.status >= 500) {
    throw new RetryableApiError(`Dynamic API returned ${res.status}.`);
  }
  if (!res.ok) {
    throw new DynamicCredentialError("api_error", `Dynamic API returned ${res.status}.`);
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new DynamicCredentialError("api_error", "Dynamic API returned an invalid response body.");
  }
  const raw = (body as { user?: { verifiedCredentials?: unknown } })?.user
    ?.verifiedCredentials;
  return extractCredentials(raw);
}

async function fetchVerifiedCredentialsBySubject(
  subject: string,
  environmentId: string,
  token: string,
  fetchImpl: typeof fetch,
): Promise<DynamicVerifiedCredential[]> {
  const base = process.env.DYNAMIC_API_BASE_URL?.trim() || DEFAULT_API_HOST;
  const url =
    `${base}/api/v0/environments/${encodeURIComponent(environmentId)}` +
    `/users/${encodeURIComponent(subject)}`;

  const maxAttempts = RETRY_BACKOFF_MS.length + 1;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await fetchVerifiedCredentialsAttempt(url, token, fetchImpl);
    } catch (err) {
      if (!(err instanceof RetryableApiError) || attempt === maxAttempts - 1) {
        if (err instanceof RetryableApiError) {
          throw new DynamicCredentialError("api_error", err.message);
        }
        throw err;
      }
      await sleep(RETRY_BACKOFF_MS[attempt]);
    }
  }
  throw new DynamicCredentialError("api_error", "Could not call the Dynamic API.");
}

export async function resolveVerifiedCredentials(
  identity: DynamicVerifiedIdentity,
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<DynamicVerifiedCredential[]> {
  if (identity.verifiedCredentials.length > 0) {
    return identity.verifiedCredentials;
  }

  const token = process.env.DYNAMIC_API_TOKEN?.trim();
  if (!token) {
    throw new DynamicCredentialError(
      "config_missing",
      "Missing DYNAMIC_API_TOKEN — verified credentials cannot be loaded (fail closed).",
    );
  }

  const credentials = await fetchVerifiedCredentialsBySubject(
    identity.subject,
    identity.environmentId,
    token,
    opts.fetchImpl ?? fetch,
  );
  assertHashBucketsCovered(identity.verifiedCredentialsHashes, credentials);
  return credentials;
}
