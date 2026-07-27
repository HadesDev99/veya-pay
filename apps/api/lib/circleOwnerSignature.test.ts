// Chạy:
//   cd apps/api && node --test --experimental-strip-types \
//     --loader ./scripts/alias-loader.mjs lib/circleOwnerSignature.test.ts
//
// Không cần DB, không cần env, không gọi mạng.

import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import { hashMessage, type Address, type Hex } from "viem";
import {
  computeCircleMscaAddress,
  isCircleMscaOwnedBy,
} from "@/lib/circleAccountAddress";
import {
  circleReplaySafeHashForTest,
  recoverCircleOwnerSignature,
  verifyCircleOwnerProof,
} from "@/lib/circleOwnerSignature";

// Cặp (owner EOA → Circle MSCA) LẤY TỪ ĐƯỜNG CHẠY THẬT, không phải tự bịa:
//  - cặp 1: tài khoản đã proven live trên cả web lẫn mobile (D-011 spike + MB1).
//  - cặp 2: user Dynamic đang có trong DB dev (Wallet.isCanonicalSigner →
//    Wallet.isPrimaryReceive), tức MSCA do chính Circle cấp qua circle_getAddress.
// Hai cặp này chốt rằng công thức CREATE2 chép từ SDK trùng khớp địa chỉ Circle
// thật cấp. Nếu Circle đổi factory/plugin thì test này vỡ trước khi user vỡ.
const LIVE_PAIRS: ReadonlyArray<{ eoa: Address; msca: string }> = [
  {
    eoa: "0x91de4CCD689a1A0288e0eD4938b2B1aE5313053e",
    msca: "0x81218054092576a5048c171c69fd217290c7159e",
  },
  {
    eoa: "0xb4223f9777f94bcc0d16ac56b0933ff4508835eb",
    msca: "0x4f3b45949ad59130ea1ec37116bfaf8d9162bdec",
  },
];

// Khoá test cố định (KHÔNG phải khoá thật, không giữ tiền), cần deterministic
// để test lặp lại được.
const ATTACKER_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const OTHER_KEY =
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" as Hex;

const MESSAGE = "VeyaPay owner proof nonce=test-1234567890";

test("computeCircleMscaAddress khớp địa chỉ Circle cấp trên đường chạy thật", () => {
  for (const pair of LIVE_PAIRS) {
    assert.equal(computeCircleMscaAddress(pair.eoa), pair.msca);
    assert.equal(isCircleMscaOwnedBy(pair.msca, pair.eoa), true);
    // Không phân biệt hoa/thường ở cả 2 phía.
    assert.equal(
      isCircleMscaOwnedBy(pair.msca.toUpperCase().replace("0X", "0x"), pair.eoa.toLowerCase()),
      true,
    );
  }
});

test("MSCA của EOA khác thì KHÔNG khớp", () => {
  assert.equal(isCircleMscaOwnedBy(LIVE_PAIRS[0]!.msca, LIVE_PAIRS[1]!.eoa), false);
  assert.equal(isCircleMscaOwnedBy(LIVE_PAIRS[1]!.msca, LIVE_PAIRS[0]!.eoa), false);
});

test("input rác thì fail closed, không throw", () => {
  assert.equal(isCircleMscaOwnedBy("0xnothex", LIVE_PAIRS[0]!.eoa), false);
  assert.equal(isCircleMscaOwnedBy(LIVE_PAIRS[0]!.msca, "khong-phai-dia-chi"), false);
  assert.equal(isCircleMscaOwnedBy("", ""), false);
});

// ── Lỗ hổng chính: attacker login bằng tài khoản Dynamic CỦA CHÍNH MÌNH (email
// OTP mở cho mọi người) nên có canonical EOA hợp lệ + khoá riêng trong tay, rồi
// khai mscaAddress = địa chỉ nạn nhân. Replay-safe hash là hàm THUẦN của
// (mscaAddress, chainId, message) nên attacker tính offline và ký được.
test("EOA attacker ký challenge cho MSCA nó KHÔNG sở hữu ⇒ BỊ TỪ CHỐI", async () => {
  const attacker = privateKeyToAccount(ATTACKER_KEY);
  const victimMsca = LIVE_PAIRS[0]!.msca as Address; // không phải MSCA của attacker

  // Attacker ký y hệt cách client thật ký (personal_sign lên replay-safe hash).
  // Ký được là chuyện bình thường, điều quan trọng là server phải từ chối.
  const signature = await attacker.signMessage({ message: MESSAGE });

  const proof = await verifyCircleOwnerProof({
    canonicalEoa: attacker.address,
    mscaAddress: victimMsca,
    message: MESSAGE,
    signature,
  });

  assert.equal(proof.ok, false);
  assert.equal(proof.ok === false && proof.reason, "address_binding");
});

test("REGRESSION: predicate cũ (chỉ recover) đã CHO QUA đúng ca tấn công đó", async () => {
  const attacker = privateKeyToAccount(ATTACKER_KEY);
  const victimMsca = LIVE_PAIRS[0]!.msca as Address;
  const signature = await attacker.signMessage({ message: MESSAGE });

  const recovered = await recoverCircleOwnerSignature({
    canonicalEoa: attacker.address,
    mscaAddress: victimMsca,
    message: MESSAGE,
    signature,
  });
  const legacyOwnsMsca =
    recovered.replaySafe === attacker.address.toLowerCase() ||
    recovered.prefixedReplaySafe === attacker.address.toLowerCase() ||
    recovered.plain === attacker.address.toLowerCase();

  // Chốt lại vì sao phải vá: recover-only nói "đúng owner" cho MSCA của người khác.
  assert.equal(legacyOwnsMsca, true);
});

test("attacker không chiếm được cả MSCA chưa từng xuất hiện trong DB", async () => {
  const attacker = privateKeyToAccount(ATTACKER_KEY);
  const squatTarget = "0x00000000000000000000000000000000deadbeef" as Address;
  const signature = await attacker.signMessage({ message: MESSAGE });

  const proof = await verifyCircleOwnerProof({
    canonicalEoa: attacker.address,
    mscaAddress: squatTarget,
    message: MESSAGE,
    signature,
  });
  assert.equal(proof.ok, false);
  assert.equal(proof.ok === false && proof.reason, "address_binding");
});

// ── Luồng thật phải KHÔNG bị chặn. Mobile ký qua Circle
// toCircleSmartAccount().signMessage() → owner.sign shim → personal_sign lên
// replay-safe hash (nhánh prefixedReplaySafe). Giữ đủ 3 nhánh ký để không phá
// client đang chạy.
test("owner ký cho ĐÚNG MSCA của mình ⇒ CHẤP NHẬN (cả 3 dạng ký)", async () => {
  const owner = privateKeyToAccount(ATTACKER_KEY);
  const ownMsca = computeCircleMscaAddress(owner.address) as Address;

  // (a) plain: ký thẳng message.
  const plainSig = await owner.signMessage({ message: MESSAGE });
  const plainProof = await verifyCircleOwnerProof({
    canonicalEoa: owner.address,
    mscaAddress: ownMsca,
    message: MESSAGE,
    signature: plainSig,
  });
  assert.equal(plainProof.ok, true);

  // (b) prefixedReplaySafe: đúng cái client RN đang tạo hôm nay.
  const replaySafeHash = circleReplaySafeHashForTest({
    address: ownMsca,
    message: MESSAGE,
  });
  const prefixedSig = await owner.signMessage({ message: { raw: replaySafeHash } });
  const prefixedProof = await verifyCircleOwnerProof({
    canonicalEoa: owner.address,
    mscaAddress: ownMsca,
    message: MESSAGE,
    signature: prefixedSig,
  });
  assert.equal(prefixedProof.ok, true);

  // (c) replaySafe: ký raw hash (owner.sign chuẩn, không prefix EIP-191).
  const rawSig = await owner.sign({ hash: replaySafeHash });
  const rawProof = await verifyCircleOwnerProof({
    canonicalEoa: owner.address,
    mscaAddress: ownMsca,
    message: MESSAGE,
    signature: rawSig,
  });
  assert.equal(rawProof.ok, true);

  // Kiểm tra chéo: hash ký ở (b) đúng là hash lên MSCA đó.
  assert.notEqual(replaySafeHash, hashMessage(MESSAGE));
});

test("đúng MSCA nhưng chữ ký của khoá khác ⇒ từ chối vì signature", async () => {
  const owner = privateKeyToAccount(ATTACKER_KEY);
  const stranger = privateKeyToAccount(OTHER_KEY);
  const ownMsca = computeCircleMscaAddress(owner.address) as Address;

  const signature = await stranger.signMessage({ message: MESSAGE });
  const proof = await verifyCircleOwnerProof({
    canonicalEoa: owner.address,
    mscaAddress: ownMsca,
    message: MESSAGE,
    signature,
  });
  assert.equal(proof.ok, false);
  assert.equal(proof.ok === false && proof.reason, "signature");
});
