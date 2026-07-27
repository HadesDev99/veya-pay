
import { test } from "node:test";
import assert from "node:assert/strict";
import { toFunctionSelector } from "viem";
import { arcTestnet } from "viem/chains";
import {
  PolicyError,
  assertAllowlistedCall,
  validateIntent,
  deriveIdempotencyKey,
  INTENT_MAX_TTL_SECONDS,
  type RequestedIntent,
} from "./intentPolicy.ts";

process.env.SESSION_SECRET ??= "test-secret";
process.env.ESCROW_ADDRESS = "0xEeee000000000000000000000000000000000001";
process.env.USDC_ADDRESS = "0xdddd000000000000000000000000000000000002";

const ARC_TESTNET_ID = arcTestnet.id;

const ESCROW = "0xEeee000000000000000000000000000000000001";
const USDC = "0xdddd000000000000000000000000000000000002";
const SENDER = "0xAAaa000000000000000000000000000000000003";
const STRANGER = "0xBBbb000000000000000000000000000000000004";

const NOW = 1_800_000_000;

const SESSION = { userId: "user-1", smartAccountAddress: SENDER };
const DB_FACTS = { destinationAddress: SENDER, amountAtomic: "25000000" };

function baseIntent(overrides: Partial<RequestedIntent> = {}): RequestedIntent {
  return {
    operation: "claim_refund",
    sourceAddress: SENDER,
    destinationAddress: SENDER,
    tokenAddress: USDC,
    amountAtomic: "25000000",
    chainId: ARC_TESTNET_ID,
    expiresAtUnix: NOW + 60,
    ref: "claim-1",
    ...overrides,
  };
}

function assertRejects(intent: RequestedIntent, code: string): void {
  assert.throws(
    () => validateIntent(SESSION, intent, DB_FACTS, NOW),
    (err: unknown) => {
      assert.ok(err instanceof PolicyError, `expected PolicyError, received ${String(err)}`);
      assert.equal(err.code, code);
      return true;
    },
  );
}


test("a valid intent passes and is normalized to lowercase", () => {
  const result = validateIntent(SESSION, baseIntent(), DB_FACTS, NOW);
  assert.equal(result.userId, "user-1");
  assert.equal(result.operation, "claim_refund");
  assert.equal(result.sourceAddress, SENDER.toLowerCase());
  assert.equal(result.destinationAddress, SENDER.toLowerCase());
  assert.equal(result.tokenAddress, USDC.toLowerCase());
  assert.equal(result.amountAtomic, "25000000");
  assert.equal(result.ref, "claim-1");
});

test("address casing does not cause an intent to be rejected", () => {
  const result = validateIntent(
    SESSION,
    baseIntent({ sourceAddress: SENDER.toLowerCase(), tokenAddress: USDC.toUpperCase().replace("0X", "0x") }),
    DB_FACTS,
    NOW,
  );
  assert.equal(result.sourceAddress, SENDER.toLowerCase());
});


test("chain_mismatch: a chain other than Arc Testnet is rejected", () => {
  assertRejects(baseIntent({ chainId: 1 }), "chain_mismatch");
  assertRejects(baseIntent({ chainId: ARC_TESTNET_ID + 1 }), "chain_mismatch");
});

test("source_mismatch: a source different from the session smart account is rejected", () => {
  assertRejects(baseIntent({ sourceAddress: STRANGER }), "source_mismatch");
});

test("destination_mismatch: a destination different from database data is rejected", () => {
  assertRejects(baseIntent({ destinationAddress: STRANGER }), "destination_mismatch");
});

test("amount_mismatch: even a one-atomic-unit difference is rejected", () => {
  assertRejects(baseIntent({ amountAtomic: "25000001" }), "amount_mismatch");
  assertRejects(baseIntent({ amountAtomic: "24999999" }), "amount_mismatch");
  assertRejects(baseIntent({ amountAtomic: "025000000" }), "amount_mismatch");
});

test("token_mismatch: an unknown token is rejected", () => {
  assertRejects(baseIntent({ tokenAddress: STRANGER }), "token_mismatch");
});

test("expired_intent: a deadline in the past is rejected", () => {
  assertRejects(baseIntent({ expiresAtUnix: NOW - 1 }), "expired_intent");
  assertRejects(baseIntent({ expiresAtUnix: NOW }), "expired_intent");
});

test("expired_intent: a deadline beyond the maximum TTL is rejected", () => {
  assertRejects(
    baseIntent({ expiresAtUnix: NOW + INTENT_MAX_TTL_SECONDS + 1 }),
    "expired_intent",
  );
  assertRejects(baseIntent({ expiresAtUnix: NOW + 86400 }), "expired_intent");
  assert.ok(
    validateIntent(SESSION, baseIntent({ expiresAtUnix: NOW + INTENT_MAX_TTL_SECONDS }), DB_FACTS, NOW),
  );
});

test("validation order reports an invalid chain before other errors", () => {
  assertRejects(
    baseIntent({ chainId: 1, sourceAddress: STRANGER, amountAtomic: "1" }),
    "chain_mismatch",
  );
});


const SEL = {
  createClaim: toFunctionSelector("createClaim(bytes32,uint128,uint64)"),
  claim: toFunctionSelector("claim(bytes32,address,uint64,uint256,bytes)"),
  refundExpired: toFunctionSelector("refundExpired(bytes32)"),
  transfer: toFunctionSelector("transfer(address,uint256)"),
  approve: toFunctionSelector("approve(address,uint256)"),
  transferFrom: toFunctionSelector("transferFrom(address,address,uint256)"),
  withdraw: toFunctionSelector("withdraw()"),
  transferOwnership: toFunctionSelector("transferOwnership(address)"),
};

test("escrow selectors match the pinned onchain signatures", () => {
  assert.equal(SEL.refundExpired, "0xcc3e049b");
  assert.equal(SEL.claim, "0x7b8565d1");
  assert.equal(SEL.createClaim, "0x7b0a0b97");
});

test("allowlist permits all three escrow selectors", () => {
  for (const selector of [SEL.createClaim, SEL.claim, SEL.refundExpired]) {
    assert.doesNotThrow(() => assertAllowlistedCall(ESCROW as `0x${string}`, selector));
  }
  assert.doesNotThrow(() =>
    assertAllowlistedCall(ESCROW.toLowerCase() as `0x${string}`, SEL.refundExpired),
  );
  assert.doesNotThrow(() =>
    assertAllowlistedCall(ESCROW as `0x${string}`, SEL.refundExpired.toUpperCase().replace("0X", "0x") as `0x${string}`),
  );
});

test("not_allowlisted rejects an unknown contract even with a valid selector", () => {
  assert.throws(
    () => assertAllowlistedCall(STRANGER as `0x${string}`, SEL.refundExpired),
    (err: unknown) => err instanceof PolicyError && err.code === "not_allowlisted",
  );
});

test("not_allowlisted blocks USDC completely after transfer and approve were removed", () => {
  for (const selector of [SEL.transfer, SEL.approve, SEL.transferFrom]) {
    assert.throws(
      () => assertAllowlistedCall(USDC as `0x${string}`, selector),
      (err: unknown) => err instanceof PolicyError && err.code === "not_allowlisted",
      `selector ${selector} should be blocked on USDC`,
    );
  }
});

test("not_allowlisted rejects an unlisted selector on escrow", () => {
  const bad = [
    SEL.withdraw,
    SEL.transferOwnership,
    SEL.transfer,
    "0x00000000",
    "0xdeadbeef",
  ];
  for (const selector of bad) {
    assert.throws(
      () => assertAllowlistedCall(ESCROW as `0x${string}`, selector as `0x${string}`),
      (err: unknown) => err instanceof PolicyError && err.code === "not_allowlisted",
      `selector '${selector}' should be blocked on escrow`,
    );
  }
});


const KEY_INPUT = {
  operation: "claim_refund" as const,
  userId: "user-1",
  ref: "claim-1",
  amountAtomic: "25000000",
  destinationAddress: SENDER as `0x${string}`,
  chainId: ARC_TESTNET_ID,
};

test("deriveIdempotencyKey is deterministic and returns 64 hex characters", async () => {
  const a = await deriveIdempotencyKey(KEY_INPUT);
  const b = await deriveIdempotencyKey({ ...KEY_INPUT });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test("deriveIdempotencyKey ignores destination address casing", async () => {
  const a = await deriveIdempotencyKey(KEY_INPUT);
  const b = await deriveIdempotencyKey({
    ...KEY_INPUT,
    destinationAddress: SENDER.toLowerCase() as `0x${string}`,
  });
  assert.equal(a, b);
});

test("deriveIdempotencyKey changes when any field changes", async () => {
  const base = await deriveIdempotencyKey(KEY_INPUT);
  const variants = [
    { ...KEY_INPUT, operation: "claim_settle" as const },
    { ...KEY_INPUT, userId: "user-2" },
    { ...KEY_INPUT, ref: "claim-2" },
    { ...KEY_INPUT, amountAtomic: "25000001" },
    { ...KEY_INPUT, destinationAddress: STRANGER as `0x${string}` },
    { ...KEY_INPUT, chainId: 1 },
  ];
  const keys = await Promise.all(variants.map(deriveIdempotencyKey));
  for (const key of keys) {
    assert.notEqual(key, base);
  }
  assert.equal(new Set([base, ...keys]).size, keys.length + 1);
});

test("deriveIdempotencyKey includes a domain-separation prefix with a pinned digest", async () => {
  const original = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "test-secret";
  try {
    const key = await deriveIdempotencyKey(KEY_INPUT);
    assert.equal(
      key,
      "f63a3f94cdc6118c4b0428e50c3fcbac98574c36a9ef59683b2d6c961dd1156c",
    );
  } finally {
    process.env.SESSION_SECRET = original;
  }
});

test("deriveIdempotencyKey changes with SESSION_SECRET and cannot be computed by the client", async () => {
  const original = process.env.SESSION_SECRET;
  const a = await deriveIdempotencyKey(KEY_INPUT);
  process.env.SESSION_SECRET = "another-secret";
  const b = await deriveIdempotencyKey(KEY_INPUT);
  process.env.SESSION_SECRET = original;
  assert.notEqual(a, b);
});
