// Chạy:
//   cd apps/api && node --test --experimental-strip-types \
//     --loader ./scripts/alias-loader.mjs lib/walletProof.test.ts
//
// Không cần DB, không cần env, không gọi mạng: ARC_TESTNET_RPC bị xoá ngay dưới
// đây nên fallback onchain (nhánh 3) KHÔNG chạy — mọi ca PASS ở file này phải
// đến từ 2 nhánh cục bộ, đúng như đường demo chạy thật.

import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";

delete process.env.ARC_TESTNET_RPC;

import { computeCircleMscaAddress } from "@/lib/circleAccountAddress";
import { circleReplaySafeHashForTest } from "@/lib/circleOwnerSignature";
import {
  consumeWalletProof,
  issueWalletChallenge,
  verifyWalletProofSignature,
} from "@/lib/walletProof";

// Khoá test cố định (KHÔNG phải khoá thật, không giữ tiền) — cần deterministic.
const OWNER_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const ATTACKER_KEY =
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" as Hex;
const STRANGER_KEY =
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" as Hex;

const owner = privateKeyToAccount(OWNER_KEY);
const attacker = privateKeyToAccount(ATTACKER_KEY);
const stranger = privateKeyToAccount(STRANGER_KEY);

const ownerMsca = computeCircleMscaAddress(owner.address) as Address;
const attackerMsca = computeCircleMscaAddress(attacker.address) as Address;
// MSCA thật do Circle cấp trên đường chạy live (xem lib/circleOwnerSignature.test.ts),
// dùng làm "ví nạn nhân" mà attacker KHÔNG giữ owner key.
const VICTIM_MSCA = "0x81218054092576a5048c171c69fd217290c7159e" as Address;

/** ĐÚNG chữ ký mobile tạo hôm nay: toCircleSmartAccount().signMessage() dựng
 *  replay-safe hash rồi gọi owner.sign, mà shim ở apps/mobile/circle.ts lại
 *  personal_sign lên hash đó (nhánh prefixedReplaySafe). */
function mobileSign(
  signer: typeof owner,
  msca: Address,
  message: string,
): Promise<Hex> {
  return signer.signMessage({
    message: { raw: circleReplaySafeHashForTest({ address: msca, message }) },
  });
}

// ── Nhánh 1: EOA thường (ví ngoài, F4) ────────────────────────────────────────

test("EOA thường ký đúng địa chỉ của mình ⇒ PASS", async () => {
  const ch = issueWalletChallenge({
    purpose: "link",
    ref: "user-1",
    address: owner.address,
  });
  const signature = await owner.signMessage({ message: ch.message });

  assert.equal(
    await verifyWalletProofSignature({
      address: owner.address,
      message: ch.message,
      signature,
    }),
    "eoa",
  );
  assert.equal(
    await consumeWalletProof({
      purpose: "link",
      ref: "user-1",
      address: owner.address,
      nonce: ch.nonce,
      signature,
    }),
    true,
  );
});

test("EOA A ký nhưng khai địa chỉ B ⇒ REJECT", async () => {
  const ch = issueWalletChallenge({
    purpose: "link",
    ref: "user-1",
    address: stranger.address, // B: địa chỉ khai
  });
  const signature = await attacker.signMessage({ message: ch.message }); // A ký

  assert.equal(
    await consumeWalletProof({
      purpose: "link",
      ref: "user-1",
      address: stranger.address,
      nonce: ch.nonce,
      signature,
    }),
    false,
  );
});

// ── Nhánh 2: Circle MSCA chưa deploy (ĐƯỜNG CLAIM CỦA DEMO) ───────────────────

test("owner ký cho ĐÚNG MSCA derive từ nó ⇒ PASS (cả 3 dạng ký)", async () => {
  // (a) prefixedReplaySafe — đúng cái apps/mobile/lib/claim.ts tạo ra hôm nay.
  const chA = issueWalletChallenge({ purpose: "claim", ref: "claim-1", address: ownerMsca });
  const sigA = await mobileSign(owner, ownerMsca, chA.message);
  assert.equal(
    await verifyWalletProofSignature({
      address: ownerMsca,
      message: chA.message,
      signature: sigA,
    }),
    "circle_msca",
  );
  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-1",
      address: ownerMsca,
      nonce: chA.nonce,
      signature: sigA,
    }),
    true,
  );

  // (b) replaySafe raw — owner.sign chuẩn, không bọc EIP-191 (nếu Dynamic RN
  // map được owner.sign thật thì client sẽ tạo dạng này, không được vỡ).
  const chB = issueWalletChallenge({ purpose: "claim", ref: "claim-2", address: ownerMsca });
  const sigB = await owner.sign({
    hash: circleReplaySafeHashForTest({ address: ownerMsca, message: chB.message }),
  });
  assert.equal(
    await verifyWalletProofSignature({
      address: ownerMsca,
      message: chB.message,
      signature: sigB,
    }),
    "circle_msca",
  );
  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-2",
      address: ownerMsca,
      nonce: chB.nonce,
      signature: sigB,
    }),
    true,
  );

  // (c) plain — owner personal_sign thẳng message.
  const chC = issueWalletChallenge({ purpose: "claim", ref: "claim-3", address: ownerMsca });
  const sigC = await owner.signMessage({ message: chC.message });
  assert.equal(
    await verifyWalletProofSignature({
      address: ownerMsca,
      message: chC.message,
      signature: sigC,
    }),
    "circle_msca",
  );
  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-3",
      address: ownerMsca,
      nonce: chC.nonce,
      signature: sigC,
    }),
    true,
  );
});

test("attacker ký cho MSCA nó KHÔNG sở hữu ⇒ REJECT", async () => {
  for (const victim of [VICTIM_MSCA, ownerMsca]) {
    const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-9", address: victim });
    // Ký y hệt cách client thật ký — ký được là bình thường, server phải từ chối.
    const signature = await mobileSign(attacker, victim, ch.message);

    assert.equal(
      await verifyWalletProofSignature({
        address: victim,
        message: ch.message,
        signature,
      }),
      null,
    );
    assert.equal(
      await consumeWalletProof({
        purpose: "claim",
        ref: "claim-9",
        address: victim,
        nonce: ch.nonce,
        signature,
      }),
      false,
    );
  }
});

test("attacker KHÔNG mượn được MSCA của mình để khai địa chỉ khác", async () => {
  // Ký hợp lệ cho MSCA của chính attacker, nhưng khai địa chỉ nạn nhân.
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-10", address: VICTIM_MSCA });
  const signature = await mobileSign(attacker, attackerMsca, ch.message);

  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-10",
      address: VICTIM_MSCA,
      nonce: ch.nonce,
      signature,
    }),
    false,
  );
});

test("chữ ký rác / địa chỉ rác ⇒ REJECT, không ném lỗi", async () => {
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-11", address: ownerMsca });
  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-11",
      address: ownerMsca,
      nonce: ch.nonce,
      signature: "0xdeadbeef",
    }),
    false,
  );
  assert.equal(
    await verifyWalletProofSignature({
      address: "khong-phai-dia-chi",
      message: "x",
      signature: "0xdeadbeef",
    }),
    null,
  );
});

// ── Ràng buộc challenge: nonce dùng-1-lần, bind purpose/ref/address, TTL ──────

test("nonce dùng 1 lần: gọi lại cùng nonce ⇒ REJECT", async () => {
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-4", address: ownerMsca });
  const signature = await mobileSign(owner, ownerMsca, ch.message);
  const args = {
    purpose: "claim" as const,
    ref: "claim-4",
    address: ownerMsca,
    nonce: ch.nonce,
    signature,
  };

  assert.equal(await consumeWalletProof(args), true);
  assert.equal(await consumeWalletProof(args), false); // replay cùng chữ ký
});

test("nonce fail cũng bị đốt (không brute-force lại được)", async () => {
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-5", address: ownerMsca });
  const bad = await mobileSign(attacker, ownerMsca, ch.message);
  const good = await mobileSign(owner, ownerMsca, ch.message);

  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-5",
      address: ownerMsca,
      nonce: ch.nonce,
      signature: bad,
    }),
    false,
  );
  // Nonce đã bị xoá ⇒ ngay cả chữ ký ĐÚNG cũng không dùng lại nonce đó được.
  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-5",
      address: ownerMsca,
      nonce: ch.nonce,
      signature: good,
    }),
    false,
  );
});

test("nonce không tồn tại ⇒ REJECT", async () => {
  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-6",
      address: ownerMsca,
      nonce: `0x${"11".repeat(32)}`,
      signature: await mobileSign(owner, ownerMsca, "bất kỳ"),
    }),
    false,
  );
});

test("sai purpose ⇒ REJECT", async () => {
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-7", address: ownerMsca });
  const signature = await mobileSign(owner, ownerMsca, ch.message);
  assert.equal(
    await consumeWalletProof({
      purpose: "link", // challenge phát cho "claim"
      ref: "claim-7",
      address: ownerMsca,
      nonce: ch.nonce,
      signature,
    }),
    false,
  );
});

test("sai ref (claim khác) ⇒ REJECT", async () => {
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-7", address: ownerMsca });
  const signature = await mobileSign(owner, ownerMsca, ch.message);
  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-KHAC",
      address: ownerMsca,
      nonce: ch.nonce,
      signature,
    }),
    false,
  );
});

test("sai address (đổi địa chỉ nhận sau khi xin challenge) ⇒ REJECT", async () => {
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-8", address: ownerMsca });
  const signature = await mobileSign(owner, ownerMsca, ch.message);
  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-8",
      address: attackerMsca,
      nonce: ch.nonce,
      signature,
    }),
    false,
  );
});

test("challenge hết hạn ⇒ REJECT dù chữ ký đúng", async () => {
  const realNow = Date.now;
  Date.now = () => realNow() - 10 * 60 * 1000; // phát challenge 10 phút trước
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-12", address: ownerMsca });
  Date.now = realNow;

  const signature = await mobileSign(owner, ownerMsca, ch.message);
  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-12",
      address: ownerMsca,
      nonce: ch.nonce,
      signature,
    }),
    false,
  );
});

// ── Nhánh 3: RPC hỏng KHÔNG được biến thành 500 ở route ───────────────────────

test("RPC không kết nối được ⇒ trả false, KHÔNG ném lỗi", async () => {
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-13", address: VICTIM_MSCA });
  const signature = await mobileSign(attacker, VICTIM_MSCA, ch.message);

  process.env.ARC_TESTNET_RPC = "http://127.0.0.1:1"; // cổng chắc chắn không có ai nghe
  try {
    assert.equal(
      await consumeWalletProof({
        purpose: "claim",
        ref: "claim-13",
        address: VICTIM_MSCA,
        nonce: ch.nonce,
        signature,
      }),
      false,
    );
  } finally {
    delete process.env.ARC_TESTNET_RPC;
  }
});
