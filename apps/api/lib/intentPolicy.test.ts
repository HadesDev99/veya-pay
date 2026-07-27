// Unit test cho chốt chặn D-012 (lib/intentPolicy.ts). KHÔNG chạm DB, KHÔNG
// chạm mạng, KHÔNG cần private key. Chạy:
//
//   cd apps/api && node --test --experimental-strip-types \
//     --loader ./scripts/alias-loader.mjs lib/intentPolicy.test.ts
//
// (--loader cần vì intentPolicy.ts import '@/lib/claims'; xem
//  scripts/alias-loader.mjs. File test bị loại khỏi next build qua tsconfig
//  exclude "**/*.test.ts".)
//
// Mỗi test ở đây tương ứng một cách kẻ tấn công có thể thử bẻ lái backend
// signer. Đỏ ở đây = bất biến bảo mật đã vỡ, KHÔNG được "sửa test cho xanh".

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

// Env đọc lúc GỌI hàm (getEscrowAddress/getUsdcAddress) chứ không phải lúc
// import, nên gán ở đây là kịp — và lệnh chạy test không cần prefix env.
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

/** Chạy validateIntent và khẳng định nó ném PolicyError đúng code. */
function assertRejects(intent: RequestedIntent, code: string): void {
  assert.throws(
    () => validateIntent(SESSION, intent, DB_FACTS, NOW),
    (err: unknown) => {
      assert.ok(err instanceof PolicyError, `mong PolicyError, nhận ${String(err)}`);
      assert.equal(err.code, code);
      return true;
    },
  );
}

// --- happy path ------------------------------------------------------------

test("intent hợp lệ đi qua và được chuẩn hoá về lowercase", () => {
  const result = validateIntent(SESSION, baseIntent(), DB_FACTS, NOW);
  assert.equal(result.userId, "user-1");
  assert.equal(result.operation, "claim_refund");
  assert.equal(result.sourceAddress, SENDER.toLowerCase());
  assert.equal(result.destinationAddress, SENDER.toLowerCase());
  assert.equal(result.tokenAddress, USDC.toLowerCase());
  assert.equal(result.amountAtomic, "25000000");
  assert.equal(result.ref, "claim-1");
});

test("casing của địa chỉ không làm intent bị từ chối", () => {
  const result = validateIntent(
    SESSION,
    baseIntent({ sourceAddress: SENDER.toLowerCase(), tokenAddress: USDC.toUpperCase().replace("0X", "0x") }),
    DB_FACTS,
    NOW,
  );
  assert.equal(result.sourceAddress, SENDER.toLowerCase());
});

// --- từng chốt chặn --------------------------------------------------------

test("chain_mismatch: chain khác Arc Testnet bị chặn", () => {
  assertRejects(baseIntent({ chainId: 1 }), "chain_mismatch");
  assertRejects(baseIntent({ chainId: ARC_TESTNET_ID + 1 }), "chain_mismatch");
});

test("source_mismatch: nguồn khác smart account trong session bị chặn", () => {
  assertRejects(baseIntent({ sourceAddress: STRANGER }), "source_mismatch");
});

test("destination_mismatch: đích khác dữ liệu DB bị chặn (chống đổi hướng tiền)", () => {
  assertRejects(baseIntent({ destinationAddress: STRANGER }), "destination_mismatch");
});

test("amount_mismatch: lệch đúng 1 đơn vị atomic cũng bị chặn", () => {
  assertRejects(baseIntent({ amountAtomic: "25000001" }), "amount_mismatch");
  assertRejects(baseIntent({ amountAtomic: "24999999" }), "amount_mismatch");
  // Cùng giá trị số nhưng khác canonical form vẫn bị chặn (so sánh chuỗi).
  assertRejects(baseIntent({ amountAtomic: "025000000" }), "amount_mismatch");
});

test("token_mismatch: token lạ bị chặn", () => {
  assertRejects(baseIntent({ tokenAddress: STRANGER }), "token_mismatch");
});

test("expired_intent: hạn ở quá khứ bị chặn", () => {
  assertRejects(baseIntent({ expiresAtUnix: NOW - 1 }), "expired_intent");
  assertRejects(baseIntent({ expiresAtUnix: NOW }), "expired_intent");
});

test("expired_intent: hạn quá xa (> TTL tối đa) bị chặn", () => {
  assertRejects(
    baseIntent({ expiresAtUnix: NOW + INTENT_MAX_TTL_SECONDS + 1 }),
    "expired_intent",
  );
  assertRejects(baseIntent({ expiresAtUnix: NOW + 86400 }), "expired_intent");
  // Đúng biên trên thì vẫn hợp lệ.
  assert.ok(
    validateIntent(SESSION, baseIntent({ expiresAtUnix: NOW + INTENT_MAX_TTL_SECONDS }), DB_FACTS, NOW),
  );
});

test("thứ tự kiểm tra: chain sai được báo trước dù mọi thứ khác cũng sai", () => {
  assertRejects(
    baseIntent({ chainId: 1, sourceAddress: STRANGER, amountAtomic: "1" }),
    "chain_mismatch",
  );
});

// --- allowlist (theo SELECTOR, không theo tên hàm) --------------------------
//
// Selector ở đây tính TỪ SIGNATURE SOLIDITY viết tay, KHÔNG lấy từ ABI mà
// intentPolicy.ts dùng — cố ý: nếu ai đó sửa ABI trong lib/claims.ts (đổi kiểu
// tham số, thêm/bớt field) thì selector lệch và test này đỏ, thay vì hai bên
// cùng sai theo nhau.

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

test("selector của escrow đúng như signature onchain (pin, đổi ABI là đỏ)", () => {
  assert.equal(SEL.refundExpired, "0xcc3e049b");
  assert.equal(SEL.claim, "0x7b8565d1");
  assert.equal(SEL.createClaim, "0x7b0a0b97");
});

test("allowlist: 3 selector của escrow được cho qua", () => {
  for (const selector of [SEL.createClaim, SEL.claim, SEL.refundExpired]) {
    assert.doesNotThrow(() => assertAllowlistedCall(ESCROW as `0x${string}`, selector));
  }
  // Địa chỉ lowercase cũng phải khớp.
  assert.doesNotThrow(() =>
    assertAllowlistedCall(ESCROW.toLowerCase() as `0x${string}`, SEL.refundExpired),
  );
  // Selector viết hoa cũng phải khớp (so sánh lowercase).
  assert.doesNotThrow(() =>
    assertAllowlistedCall(ESCROW as `0x${string}`, SEL.refundExpired.toUpperCase().replace("0X", "0x") as `0x${string}`),
  );
});

test("not_allowlisted: địa chỉ contract lạ bị chặn dù selector hợp lệ", () => {
  assert.throws(
    () => assertAllowlistedCall(STRANGER as `0x${string}`, SEL.refundExpired),
    (err: unknown) => err instanceof PolicyError && err.code === "not_allowlisted",
  );
});

test("not_allowlisted: USDC bị chặn HOÀN TOÀN (transfer/approve đã gỡ khỏi allowlist active)", () => {
  for (const selector of [SEL.transfer, SEL.approve, SEL.transferFrom]) {
    assert.throws(
      () => assertAllowlistedCall(USDC as `0x${string}`, selector),
      (err: unknown) => err instanceof PolicyError && err.code === "not_allowlisted",
      `selector ${selector} lẽ ra phải bị chặn trên USDC`,
    );
  }
});

test("not_allowlisted: selector ngoài danh sách trên escrow bị chặn", () => {
  const bad = [
    SEL.withdraw,
    SEL.transferOwnership,
    SEL.transfer, // transfer trên chính escrow cũng không được
    "0x00000000",
    "0xdeadbeef",
  ];
  for (const selector of bad) {
    assert.throws(
      () => assertAllowlistedCall(ESCROW as `0x${string}`, selector as `0x${string}`),
      (err: unknown) => err instanceof PolicyError && err.code === "not_allowlisted",
      `selector '${selector}' lẽ ra phải bị chặn trên escrow`,
    );
  }
});

// --- idempotency key -------------------------------------------------------

const KEY_INPUT = {
  operation: "claim_refund" as const,
  userId: "user-1",
  ref: "claim-1",
  amountAtomic: "25000000",
  destinationAddress: SENDER as `0x${string}`,
  chainId: ARC_TESTNET_ID,
};

test("deriveIdempotencyKey tất định và có dạng hex 64 ký tự", async () => {
  const a = await deriveIdempotencyKey(KEY_INPUT);
  const b = await deriveIdempotencyKey({ ...KEY_INPUT });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test("deriveIdempotencyKey bỏ qua casing của địa chỉ đích", async () => {
  const a = await deriveIdempotencyKey(KEY_INPUT);
  const b = await deriveIdempotencyKey({
    ...KEY_INPUT,
    destinationAddress: SENDER.toLowerCase() as `0x${string}`,
  });
  assert.equal(a, b);
});

test("deriveIdempotencyKey: đổi BẤT KỲ field nào cũng ra key khác", async () => {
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
  // Không có hai biến thể nào đụng nhau (dấu phân cách không bị nhập nhằng).
  assert.equal(new Set([base, ...keys]).size, keys.length + 1);
});

test("deriveIdempotencyKey có domain separation prefix (pin digest)", async () => {
  // Giá trị pin dưới đây = HMAC-SHA256 với key "test-secret" của chuỗi
  //   veyapay-intent-idempotency-v1|claim_refund|user-1|claim-1|25000000|<dest>|5042002
  // Bỏ prefix "veyapay-intent-idempotency-v1|" ⇒ digest khác ⇒ test đỏ. Đó là
  // mục đích: SESSION_SECRET còn keyed cho session token, cùng secret khác mục
  // đích thì KHÔNG được ra cùng digest.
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

test("deriveIdempotencyKey đổi theo SESSION_SECRET (keyed, client không tự tính được)", async () => {
  const original = process.env.SESSION_SECRET;
  const a = await deriveIdempotencyKey(KEY_INPUT);
  process.env.SESSION_SECRET = "another-secret";
  const b = await deriveIdempotencyKey(KEY_INPUT);
  process.env.SESSION_SECRET = original;
  assert.notEqual(a, b);
});
