// Unit tests cho resolveVerifiedCredentials (D-011 G4-3). Mock fetch (không gọi
// mạng, không DB). File import "@/lib/dynamicJwt" (alias) nên cần alias loader
// khi chạy trực tiếp bằng node --test. Chạy:
//   cd apps/api && node --test --experimental-strip-types --loader <alias-loader.mjs> \
//     lib/dynamicUserApi.test.ts
// (Node >= 22 tự strip type; file bị loại khỏi next build qua tsconfig exclude.
//  2 test retry cố ý mất ~300ms-1s do backoff thật, không mock timer.)

import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveVerifiedCredentials, DynamicCredentialError } from "./dynamicUserApi.ts";
import type {
  DynamicVerifiedIdentity,
  DynamicVerifiedCredential,
  DynamicCredentialHashBuckets,
} from "./dynamicJwt.ts";

function identity(
  over: Partial<DynamicVerifiedIdentity> = {},
): DynamicVerifiedIdentity {
  return {
    subject: "dyn-user-123",
    sessionId: null,
    scopes: ["user:basic"],
    environmentId: "env-1",
    verifiedCredentials: [],
    verifiedCredentialsHashes: null,
    ...over,
  };
}

// Response-like tối thiểu (chỉ ok/status/json được dùng).
function fetchReturning(status: number, body: unknown): typeof fetch {
  return (async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })) as unknown as typeof fetch;
}

const throwingFetch: typeof fetch = (() => {
  throw new Error("fetch must not be called");
}) as unknown as typeof fetch;

// API thật trả snake_case; extractCredentials chấp cả snake/camel.
const apiUser = {
  user: {
    id: "dyn-user-123",
    verifiedCredentials: [
      {
        id: "vc-embedded",
        format: "blockchain",
        address: "0xAAaa000000000000000000000000000000000001",
        chain: "EVM",
        wallet_provider: "embeddedWallet",
        embedded_wallet_id: "ew-1",
        email: "secret@example.com", // PII — phải bị bỏ
      },
      {
        id: "vc-email",
        format: "email",
        email: "secret@example.com",
        public_identifier: "secret@example.com",
      },
    ],
  },
};

test("token đầy đủ (creds có sẵn trong JWT) ⇒ dùng luôn, KHÔNG gọi API", async () => {
  const inline: DynamicVerifiedCredential[] = [
    {
      address: "0xbbbb000000000000000000000000000000000002",
      chain: "EVM",
      format: "blockchain",
      walletProvider: "embeddedWallet",
      oauthProvider: null,
      embeddedWalletId: "ew-9",
    },
  ];
  const creds = await resolveVerifiedCredentials(
    identity({ verifiedCredentials: inline }),
    { fetchImpl: throwingFetch },
  );
  assert.equal(creds, inline);
});

test("token minify ⇒ nạp từ Dynamic API, map credential, BỎ PII", async () => {
  process.env.DYNAMIC_API_TOKEN = "test-api-token";
  const creds = await resolveVerifiedCredentials(
    identity({
      verifiedCredentialsHashes: { blockchain: "h1", email: "h2" } as DynamicCredentialHashBuckets,
    }),
    { fetchImpl: fetchReturning(200, apiUser) },
  );
  assert.equal(creds.length, 2);
  const embedded = creds.find((c) => c.embeddedWalletId);
  assert.equal(embedded?.address, "0xAAaa000000000000000000000000000000000001");
  assert.equal(embedded?.walletProvider, "embeddedWallet");
  assert.equal(embedded?.format, "blockchain");
  // Không rò email/PII vào credential rút gọn.
  const serialized = JSON.stringify(creds);
  assert.ok(!serialized.includes("secret@example.com"), "email leaked");
});

test("thiếu DYNAMIC_API_TOKEN ⇒ config_missing (fail-closed)", async () => {
  const saved = process.env.DYNAMIC_API_TOKEN;
  delete process.env.DYNAMIC_API_TOKEN;
  try {
    await assert.rejects(
      () => resolveVerifiedCredentials(identity(), { fetchImpl: throwingFetch }),
      (err: unknown) =>
        err instanceof DynamicCredentialError && err.code === "config_missing",
    );
  } finally {
    if (saved !== undefined) process.env.DYNAMIC_API_TOKEN = saved;
  }
});

test("hash bucket JWT khai nhưng API thiếu format ⇒ credential_mismatch", async () => {
  process.env.DYNAMIC_API_TOKEN = "test-api-token";
  // JWT khai có email bucket, nhưng API chỉ trả blockchain ⇒ lệch.
  const blockchainOnly = {
    user: { verifiedCredentials: [apiUser.user.verifiedCredentials[0]] },
  };
  await assert.rejects(
    () =>
      resolveVerifiedCredentials(
        identity({
          verifiedCredentialsHashes: { blockchain: "h1", email: "h2" } as DynamicCredentialHashBuckets,
        }),
        { fetchImpl: fetchReturning(200, blockchainOnly) },
      ),
    (err: unknown) =>
      err instanceof DynamicCredentialError && err.code === "credential_mismatch",
  );
});

test("Dynamic API 404 ⇒ not_found", async () => {
  process.env.DYNAMIC_API_TOKEN = "test-api-token";
  await assert.rejects(
    () =>
      resolveVerifiedCredentials(identity(), {
        fetchImpl: fetchReturning(404, { error: "not found" }),
      }),
    (err: unknown) => err instanceof DynamicCredentialError && err.code === "not_found",
  );
});

// 5xx/429 giờ retry 2 lần (backoff 300ms/700ms) trước khi ném api_error ⇒ test
// này mất ~1s (chấp nhận được cho unit test, không mock timer).
test("Dynamic API 5xx liên tục ⇒ retry hết lượt rồi mới api_error", async () => {
  process.env.DYNAMIC_API_TOKEN = "test-api-token";
  let calls = 0;
  const alwaysFails: typeof fetch = (async () => {
    calls += 1;
    return { ok: false, status: 500, json: async () => ({ error: "boom" }) };
  }) as unknown as typeof fetch;
  await assert.rejects(
    () => resolveVerifiedCredentials(identity(), { fetchImpl: alwaysFails }),
    (err: unknown) => err instanceof DynamicCredentialError && err.code === "api_error",
  );
  assert.equal(calls, 3, "phải thử tối đa 3 lần (1 + 2 retry)");
});

test("429 thoáng qua rồi 200 ⇒ retry thành công, không ném lỗi", async () => {
  process.env.DYNAMIC_API_TOKEN = "test-api-token";
  let calls = 0;
  const flaky: typeof fetch = (async () => {
    calls += 1;
    if (calls < 2) {
      return { ok: false, status: 429, json: async () => ({ error: "rate limited" }) };
    }
    return { ok: true, status: 200, json: async () => apiUser };
  }) as unknown as typeof fetch;
  const creds = await resolveVerifiedCredentials(identity(), { fetchImpl: flaky });
  assert.equal(calls, 2, "phải retry đúng 1 lần rồi thành công");
  assert.equal(creds.length, 2);
});

test("404 KHÔNG retry ⇒ not_found ngay lần gọi đầu", async () => {
  process.env.DYNAMIC_API_TOKEN = "test-api-token";
  let calls = 0;
  const notFound: typeof fetch = (async () => {
    calls += 1;
    return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
  }) as unknown as typeof fetch;
  await assert.rejects(
    () => resolveVerifiedCredentials(identity(), { fetchImpl: notFound }),
    (err: unknown) => err instanceof DynamicCredentialError && err.code === "not_found",
  );
  assert.equal(calls, 1, "404 không được retry");
});

test("fetch throw (network) thoáng qua rồi thành công ⇒ retry, không lỗi", async () => {
  process.env.DYNAMIC_API_TOKEN = "test-api-token";
  let calls = 0;
  const flakyNetwork: typeof fetch = (async () => {
    calls += 1;
    if (calls < 2) throw new Error("ECONNRESET");
    return { ok: true, status: 200, json: async () => apiUser };
  }) as unknown as typeof fetch;
  const creds = await resolveVerifiedCredentials(identity(), { fetchImpl: flakyNetwork });
  assert.equal(calls, 2);
  assert.equal(creds.length, 2);
});
