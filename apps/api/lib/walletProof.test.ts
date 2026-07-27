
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
const VICTIM_MSCA = "0x81218054092576a5048c171c69fd217290c7159e" as Address;

function mobileSign(
  signer: typeof owner,
  msca: Address,
  message: string,
): Promise<Hex> {
  return signer.signMessage({
    message: { raw: circleReplaySafeHashForTest({ address: msca, message }) },
  });
}


test("a regular EOA signing for its own address passes", async () => {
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

test("EOA A signing while declaring address B is rejected", async () => {
  const ch = issueWalletChallenge({
    purpose: "link",
    ref: "user-1",
    address: stranger.address,
  });
  const signature = await attacker.signMessage({ message: ch.message });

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


test("an owner signing for its correctly derived MSCA passes for all three signature forms", async () => {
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

test("an attacker signing for an MSCA it does not own is rejected", async () => {
  for (const victim of [VICTIM_MSCA, ownerMsca]) {
    const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-9", address: victim });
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

test("an attacker cannot use its own MSCA to declare another address", async () => {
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

test("invalid signatures and addresses are rejected without throwing", async () => {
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
      address: "not-an-address",
      message: "x",
      signature: "0xdeadbeef",
    }),
    null,
  );
});


test("a single-use nonce is rejected when reused", async () => {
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
  assert.equal(await consumeWalletProof(args), false);
});

test("a nonce is consumed even after failure to prevent brute-force retries", async () => {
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

test("a nonexistent nonce is rejected", async () => {
  assert.equal(
    await consumeWalletProof({
      purpose: "claim",
      ref: "claim-6",
      address: ownerMsca,
      nonce: `0x${"11".repeat(32)}`,
      signature: await mobileSign(owner, ownerMsca, "arbitrary"),
    }),
    false,
  );
});

test("a wrong purpose is rejected", async () => {
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-7", address: ownerMsca });
  const signature = await mobileSign(owner, ownerMsca, ch.message);
  assert.equal(
    await consumeWalletProof({
      purpose: "link",
      ref: "claim-7",
      address: ownerMsca,
      nonce: ch.nonce,
      signature,
    }),
    false,
  );
});

test("a wrong reference for another claim is rejected", async () => {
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

test("changing the receive address after requesting a challenge is rejected", async () => {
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

test("an expired challenge is rejected even with a valid signature", async () => {
  const realNow = Date.now;
  Date.now = () => realNow() - 10 * 60 * 1000;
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


test("an unavailable RPC returns false without throwing", async () => {
  const ch = issueWalletChallenge({ purpose: "claim", ref: "claim-13", address: VICTIM_MSCA });
  const signature = await mobileSign(attacker, VICTIM_MSCA, ch.message);

  process.env.ARC_TESTNET_RPC = "http://127.0.0.1:1";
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
