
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
        email: "secret@example.com",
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

test("a complete token uses JWT credentials without calling the API", async () => {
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

test("a minimized token loads Dynamic API credentials, maps them, and removes PII", async () => {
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
  const serialized = JSON.stringify(creds);
  assert.ok(!serialized.includes("secret@example.com"), "email leaked");
});

test("missing DYNAMIC_API_TOKEN returns config_missing and fails closed", async () => {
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

test("a JWT hash bucket missing from the API response returns credential_mismatch", async () => {
  process.env.DYNAMIC_API_TOKEN = "test-api-token";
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

test("persistent Dynamic API 5xx responses exhaust retries before api_error", async () => {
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
  assert.equal(calls, 3, "must attempt at most 3 calls (1 initial + 2 retries)");
});

test("a transient 429 followed by 200 retries successfully", async () => {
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
  assert.equal(calls, 2, "must retry exactly once before succeeding");
  assert.equal(creds.length, 2);
});

test("a 404 is not retried and returns not_found on the first call", async () => {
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
  assert.equal(calls, 1, "404 must not be retried");
});

test("a transient network fetch error retries and then succeeds", async () => {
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
