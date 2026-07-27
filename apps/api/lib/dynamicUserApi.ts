// Server-only. Nạp verified credentials của 1 Dynamic user từ Dynamic backend
// (D-011 G4-3). Access token Dynamic THẬT bị MINIFY: payload chỉ có
// `verifiedCredentialsHashes` (hash id credential theo format), KHÔNG có mảng
// `verified_credentials` (địa chỉ ví embedded + ví ngoài + provider). Vì vậy sau
// khi VERIFY JWT (lib/dynamicJwt), server lấy verified credentials từ nguồn TIN
// CẬY: Dynamic REST API, xác thực bằng server API token, keyed theo `sub` ĐÃ
// verify — KHÔNG tin address client khai.
//
// Endpoint: GET /api/v0/environments/{environmentId}/users/{userId}
//   Authorization: Bearer <DYNAMIC_API_TOKEN>
//   (docs: api-reference/users/get-a-user-by-id)
//
// BẤT BIẾN:
//  - DYNAMIC_API_TOKEN là secret mạnh (đọc/sửa user) ⇒ CHỈ server, KHÔNG
//    NEXT_PUBLIC, KHÔNG log token/URL/response body (chứa email/PII).
//  - Chỉ trả DynamicVerifiedCredential rút gọn (địa chỉ ví public + nhãn method),
//    bỏ hoàn toàn email/oauth username/display name/PII (extractCredentials lo).
//  - Fail-closed: thiếu token / API lỗi / credential không khớp token ⇒ ném lỗi,
//    KHÔNG bao giờ trả credential chưa chứng minh.

import {
  extractCredentials,
  type DynamicVerifiedCredential,
  type DynamicVerifiedIdentity,
  type DynamicCredentialHashBuckets,
} from "@/lib/dynamicJwt";

const DEFAULT_API_HOST = "https://app.dynamicauth.com";
const FETCH_TIMEOUT_MS = 8000;
// Retry nhẹ cho lỗi TẠM THỜI (rate-limit / lỗi server phía Dynamic) — tối đa 2
// lần retry (3 lần gọi tổng) với backoff tăng dần. 404 không nằm trong diện này
// (not_found là kết quả hợp lệ, không phải lỗi tạm thời) ⇒ ném ngay, không retry.
const RETRY_BACKOFF_MS = [300, 700];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Mã lỗi ổn định để route map status, không rò payload. */
export type DynamicCredentialErrorCode =
  | "config_missing" // thiếu DYNAMIC_API_TOKEN phía server
  | "not_found" // Dynamic user không tồn tại (404)
  | "api_error" // network / non-2xx / body hỏng
  | "credential_mismatch"; // credential API không khớp hash bucket trong JWT

export class DynamicCredentialError extends Error {
  code: DynamicCredentialErrorCode;
  constructor(code: DynamicCredentialErrorCode, message: string) {
    super(message);
    this.name = "DynamicCredentialError";
    this.code = code;
  }
}

/** bucket hash (format trong JWT) ⇒ format của credential phải tồn tại. */
const FORMAT_FOR_BUCKET: Record<keyof DynamicCredentialHashBuckets, string> = {
  blockchain: "blockchain",
  email: "email",
  oauth: "oauth",
  phoneNumber: "phoneNumber",
  externalUser: "externalUser",
};

/** Cross-check defense-in-depth: mọi format bucket JWT khai PHẢI có ≥1 credential
 *  format tương ứng trong tập nạp từ API (subset — cho phép API có thêm credential
 *  mới hơn). Lệch ⇒ API trả nhầm user/không khớp session ⇒ từ chối. */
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
        "Verified credentials từ Dynamic API không khớp token đã verify.",
      );
    }
  }
}

/** 1 lần gọi Dynamic API. Ném lỗi retryable riêng để vòng lặp gọi phân biệt được
 *  với lỗi chung thẩm (404 not_found, non-2xx khác, body hỏng). */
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
    // KHÔNG log url/token; message không chứa PII. fetch throw ⇒ coi như lỗi
    // tạm thời (network/timeout) ⇒ retryable.
    throw new RetryableApiError("Không gọi được Dynamic API.");
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 404) {
    // 404 là kết quả hợp lệ (user không tồn tại) — KHÔNG retry.
    throw new DynamicCredentialError("not_found", "Dynamic user không tồn tại.");
  }
  if (res.status === 429 || res.status >= 500) {
    throw new RetryableApiError(`Dynamic API trả ${res.status}.`);
  }
  if (!res.ok) {
    throw new DynamicCredentialError("api_error", `Dynamic API trả ${res.status}.`);
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new DynamicCredentialError("api_error", "Dynamic API trả body không hợp lệ.");
  }
  const raw = (body as { user?: { verifiedCredentials?: unknown } })?.user
    ?.verifiedCredentials;
  return extractCredentials(raw);
}

/** Retry nhẹ cho lỗi TẠM THỜI (429/5xx/fetch throw): tối đa 2 retry (3 lần gọi),
 *  backoff RETRY_BACKOFF_MS. Hết lượt vẫn lỗi ⇒ ném api_error (fail-closed). */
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
  // Không thể tới đây (loop luôn return hoặc throw), giữ để TypeScript hài lòng.
  throw new DynamicCredentialError("api_error", "Không gọi được Dynamic API.");
}

/**
 * Trả verified credentials cho identity ĐÃ verify.
 *  - Token đầy đủ (mảng đã có trong JWT) ⇒ dùng luôn (không gọi mạng; tests + token
 *    không minify).
 *  - Token minify (mảng rỗng) ⇒ nạp từ Dynamic API bằng DYNAMIC_API_TOKEN, keyed
 *    theo sub đã verify, rồi cross-check hash bucket.
 * `opts.fetchImpl` chỉ để test (mặc định global fetch).
 */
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
      "Thiếu DYNAMIC_API_TOKEN — không nạp được verified credentials (fail-closed).",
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
