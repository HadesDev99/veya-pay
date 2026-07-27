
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

const ATTACKER_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const OTHER_KEY =
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" as Hex;

const MESSAGE = "VeyaPay owner proof nonce=test-1234567890";

test("computeCircleMscaAddress matches the Circle-provided address on the production path", () => {
  for (const pair of LIVE_PAIRS) {
    assert.equal(computeCircleMscaAddress(pair.eoa), pair.msca);
    assert.equal(isCircleMscaOwnedBy(pair.msca, pair.eoa), true);
    assert.equal(
      isCircleMscaOwnedBy(pair.msca.toUpperCase().replace("0X", "0x"), pair.eoa.toLowerCase()),
      true,
    );
  }
});

test("an MSCA derived from a different EOA does not match", () => {
  assert.equal(isCircleMscaOwnedBy(LIVE_PAIRS[0]!.msca, LIVE_PAIRS[1]!.eoa), false);
  assert.equal(isCircleMscaOwnedBy(LIVE_PAIRS[1]!.msca, LIVE_PAIRS[0]!.eoa), false);
});

test("invalid input fails closed without throwing", () => {
  assert.equal(isCircleMscaOwnedBy("0xnothex", LIVE_PAIRS[0]!.eoa), false);
  assert.equal(isCircleMscaOwnedBy(LIVE_PAIRS[0]!.msca, "not-an-address"), false);
  assert.equal(isCircleMscaOwnedBy("", ""), false);
});

test("an attacker EOA signing for an MSCA it does not own is rejected", async () => {
  const attacker = privateKeyToAccount(ATTACKER_KEY);
  const victimMsca = LIVE_PAIRS[0]!.msca as Address;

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

test("REGRESSION: the old recover-only predicate accepted that exact attack", async () => {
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

  assert.equal(legacyOwnsMsca, true);
});

test("an attacker cannot claim an MSCA that has never appeared in the database", async () => {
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

test("an owner signing for the correct MSCA is accepted for all three signature forms", async () => {
  const owner = privateKeyToAccount(ATTACKER_KEY);
  const ownMsca = computeCircleMscaAddress(owner.address) as Address;

  const plainSig = await owner.signMessage({ message: MESSAGE });
  const plainProof = await verifyCircleOwnerProof({
    canonicalEoa: owner.address,
    mscaAddress: ownMsca,
    message: MESSAGE,
    signature: plainSig,
  });
  assert.equal(plainProof.ok, true);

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

  const rawSig = await owner.sign({ hash: replaySafeHash });
  const rawProof = await verifyCircleOwnerProof({
    canonicalEoa: owner.address,
    mscaAddress: ownMsca,
    message: MESSAGE,
    signature: rawSig,
  });
  assert.equal(rawProof.ok, true);

  assert.notEqual(replaySafeHash, hashMessage(MESSAGE));
});

test("the correct MSCA with a different key signature is rejected", async () => {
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
