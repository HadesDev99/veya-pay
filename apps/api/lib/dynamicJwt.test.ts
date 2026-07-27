// Unit tests cho verifyDynamicAccessToken — mock JWKS bằng cặp khoá RSA local
// (jose.createLocalJWKSet), KHÔNG gọi mạng, KHÔNG cần DB. Chạy:
//   cd apps/api && node --test lib/dynamicJwt.test.ts
// (Node >= 22 tự strip type; file này bị loại khỏi next build qua tsconfig
//  exclude "**/*.test.ts" nên không ảnh hưởng type-check production.)

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateKeyPair,
  exportJWK,
  createLocalJWKSet,
  SignJWT,
  type JWK,
  type CryptoKey,
} from "jose";

import { verifyDynamicAccessToken, DynamicJwtError } from "./dynamicJwt.ts";

const ENV_ID = "fb6dd9d1-09f5-43c3-8a8c-eab6e44c37f9";
const ISSUER = `app.dynamicauth.com/${ENV_ID}`;
const AUDIENCE = "https://veyapay.app";
const KID = "test-key-1";

// Config bắt buộc (fail-closed): issuer + audience enforce exact.
process.env.NEXT_PUBLIC_DYNAMIC_ENVIRONMENT_ID = ENV_ID;
process.env.DYNAMIC_JWT_ISSUER = ISSUER;
process.env.DYNAMIC_JWT_AUDIENCE = AUDIENCE;

// ─── Fixtures: 1 khoá "hợp lệ" (nằm trong JWKS) + 1 khoá "lạ" (không nằm) ──────
const valid = await generateKeyPair("RS256", { extractable: true });
const foreign = await generateKeyPair("RS256", { extractable: true });

const validPublicJwk: JWK = { ...(await exportJWK(valid.publicKey)), kid: KID, alg: "RS256" };
const keySet = createLocalJWKSet({ keys: [validPublicJwk] });

interface MintOpts {
  key?: CryptoKey;
  kid?: string;
  issuer?: string;
  subject?: string | null;
  scope?: string | null;
  audience?: string;
  environmentId?: string;
  expSecondsFromNow?: number;
  nbfSecondsFromNow?: number;
  extra?: Record<string, unknown>;
}

async function mint(opts: MintOpts = {}): Promise<string> {
  const nowSec = 1_700_000_000; // thời điểm cố định để test tất định
  const claims: Record<string, unknown> = {
    scope: opts.scope === null ? undefined : (opts.scope ?? "user:basic"),
    environment_id: opts.environmentId ?? ENV_ID,
    ...opts.extra,
  };
  let jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: opts.kid ?? KID })
    .setIssuedAt(nowSec)
    .setIssuer(opts.issuer ?? ISSUER);
  if (opts.subject !== null) jwt = jwt.setSubject(opts.subject ?? "dyn-user-123");
  jwt = jwt.setAudience(opts.audience ?? AUDIENCE);
  jwt = jwt.setExpirationTime(nowSec + (opts.expSecondsFromNow ?? 3600));
  if (opts.nbfSecondsFromNow !== undefined) jwt = jwt.setNotBefore(nowSec + opts.nbfSecondsFromNow);
  return jwt.sign(opts.key ?? valid.privateKey);
}

const NOW = new Date(1_700_000_100 * 1000); // 100s sau iat, trong hạn

async function expectReject(token: string, code: string, now = NOW) {
  await assert.rejects(
    () => verifyDynamicAccessToken(token, { keySet, now }),
    (err: unknown) => {
      assert.ok(err instanceof DynamicJwtError, `expected DynamicJwtError, got ${err}`);
      assert.equal(err.code, code, `expected code ${code}, got ${(err as DynamicJwtError).code}`);
      return true;
    },
  );
}

// ── 1. JWT hợp lệ → ra đúng subject immutable ─────────────────────────────────
test("valid token resolves to immutable subject", async () => {
  const token = await mint({ subject: "dyn-user-abc" });
  const id = await verifyDynamicAccessToken(token, { keySet, now: NOW });
  assert.equal(id.subject, "dyn-user-abc");
  assert.equal(id.environmentId, ENV_ID);
  assert.ok(id.scopes.includes("user:basic"));
});

// ── 2. Cùng subject login lại → cùng subject key (map ổn định) ─────────────────
test("same subject across two tokens yields the same identity key", async () => {
  const a = await verifyDynamicAccessToken(await mint({ subject: "stable-sub" }), { keySet, now: NOW });
  const b = await verifyDynamicAccessToken(
    await mint({ subject: "stable-sub", extra: { sid: "another-session" } }),
    { keySet, now: NOW },
  );
  assert.equal(a.subject, b.subject);
});

// ── 3. Chữ ký sai (ký bằng khoá lạ / kid lạ) → reject ─────────────────────────
test("rejects a token signed by an unknown key", async () => {
  const token = await mint({ key: foreign.privateKey, kid: "foreign-kid" });
  await expectReject(token, "signature");
});

test("rejects a token whose kid matches but signature does not", async () => {
  const token = await mint({ key: foreign.privateKey, kid: KID });
  await expectReject(token, "signature");
});

// ── 4. Issuer sai → reject ────────────────────────────────────────────────────
test("rejects a token with the wrong issuer", async () => {
  const token = await mint({ issuer: "app.dynamicauth.com/some-other-env" });
  await expectReject(token, "issuer");
});

// ── 5. Audience sai → reject; aud đúng → pass ─────────────────────────────────
test("rejects a wrong audience, accepts the configured audience", async () => {
  await expectReject(await mint({ audience: "https://evil.example" }), "audience");
  const ok = await mint({ audience: AUDIENCE });
  const id = await verifyDynamicAccessToken(ok, { keySet, now: NOW });
  assert.equal(id.subject, "dyn-user-123");
});

// ── 5b. Fail-closed khi thiếu config issuer / audience → config_missing ────────
test("fails closed when DYNAMIC_JWT_AUDIENCE is missing (never skips aud)", async () => {
  const token = await mint();
  const saved = process.env.DYNAMIC_JWT_AUDIENCE;
  delete process.env.DYNAMIC_JWT_AUDIENCE;
  try {
    await expectReject(token, "config_missing");
  } finally {
    process.env.DYNAMIC_JWT_AUDIENCE = saved;
  }
});

test("fails closed when DYNAMIC_JWT_ISSUER is missing", async () => {
  const token = await mint();
  const saved = process.env.DYNAMIC_JWT_ISSUER;
  delete process.env.DYNAMIC_JWT_ISSUER;
  try {
    await expectReject(token, "config_missing");
  } finally {
    process.env.DYNAMIC_JWT_ISSUER = saved;
  }
});

// ── 6. Hết hạn / chưa hiệu lực → reject ───────────────────────────────────────
test("rejects an expired token", async () => {
  const token = await mint({ expSecondsFromNow: 10 }); // exp = iat+10
  await expectReject(token, "expired", new Date(1_700_010_000 * 1000)); // rất trễ
});

test("rejects a not-yet-valid token (nbf in the future)", async () => {
  const token = await mint({ nbfSecondsFromNow: 5000 });
  await expectReject(token, "expired");
});

// ── 7. Thiếu subject → reject ─────────────────────────────────────────────────
test("rejects a token missing the subject claim", async () => {
  const token = await mint({ subject: null });
  await expectReject(token, "missing_subject");
});

// ── 8. Thiếu scope user:basic (vd MFA pending) → reject ───────────────────────
test("rejects a token whose scope lacks user:basic", async () => {
  await expectReject(await mint({ scope: "requiresAdditionalAuth" }), "incomplete_auth");
  await expectReject(await mint({ scope: null }), "incomplete_auth");
});

// ── 9. environment_id claim khác env server → reject ──────────────────────────
test("rejects a token from a different environment_id", async () => {
  const token = await mint({ environmentId: "00000000-0000-0000-0000-000000000000" });
  await expectReject(token, "environment_mismatch");
});

// ── 10. Token rỗng / rác → reject malformed ───────────────────────────────────
test("rejects malformed input", async () => {
  await expectReject("", "malformed");
  await expectReject("not-a-jwt", "malformed");
});

// ── 11. Không rò email/PII trong identity trả về ──────────────────────────────
test("verified identity never surfaces email/PII text", async () => {
  const token = await mint({
    subject: "dyn-user-pii",
    extra: {
      email: "secret@example.com",
      given_name: "Secret",
      verified_credentials: [
        { address: "0xabc0000000000000000000000000000000000001", chain: "eip155", format: "blockchain", wallet_provider: "embeddedWallet", email: "secret@example.com" },
      ],
    },
  });
  const id = await verifyDynamicAccessToken(token, { keySet, now: NOW });
  const serialized = JSON.stringify(id);
  assert.ok(!serialized.includes("secret@example.com"), "email leaked into identity");
  assert.ok(!serialized.includes("Secret"), "name leaked into identity");
  // nhưng địa chỉ ví (public) vẫn được rút ra để bind canonical signer
  assert.equal(id.verifiedCredentials[0]?.address, "0xabc0000000000000000000000000000000000001");
  assert.equal(id.verifiedCredentials[0]?.walletProvider, "embeddedWallet");
});
