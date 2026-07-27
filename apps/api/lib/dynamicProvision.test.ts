import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import {
  provisionDynamicUser,
  OwnerMismatchError,
} from "@/lib/dynamicProvision";

const prisma = new PrismaClient();

const MSCA_P = "0x9a5c";
const EOA_P = "0x9e0a";
const EXT_P = "0x9ec7";
const SUB_P = "test-sub-";

const addr = (tag: string, idx: string) => tag + "0".repeat(34) + idx;

async function cleanup() {
  const users = await prisma.user.findMany({
    where: { smartAccountAddress: { startsWith: MSCA_P } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  if (ids.length) {
    await prisma.wallet.updateMany({
      where: { userId: { in: ids } },
      data: { signerWalletId: null },
    });
    await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
    await prisma.authIdentity.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.authIdentity.deleteMany({ where: { subject: { startsWith: SUB_P } } });
}

before(cleanup);
after(async () => {
  await cleanup();
  await prisma.$disconnect();
});

test("new Google login creates User, AuthIdentity, canonical EOA, and primary MSCA", async () => {
  const sub = SUB_P + "1";
  const eoa = addr(EOA_P, "01");
  const msca = addr(MSCA_P, "01");
  const r = await provisionDynamicUser({ provider: "google", dynamicSubject: sub, canonicalEoa: eoa, mscaAddress: msca });
  assert.equal(r.created, true);
  assert.equal(r.user.smartAccountAddress, msca);

  const wallets = await prisma.wallet.findMany({ where: { userId: r.user.id } });
  assert.equal(wallets.length, 2);
  const eoaW = wallets.find((w) => w.kind === "dynamic_eoa")!;
  const mscaW = wallets.find((w) => w.kind === "circle_msca")!;
  assert.equal(eoaW.address, eoa);
  assert.equal(eoaW.isCanonicalSigner, true);
  assert.equal(eoaW.isPrimaryReceive, false);
  assert.equal(mscaW.address, msca);
  assert.equal(mscaW.isPrimaryReceive, true);
  assert.equal(mscaW.signerWalletId, eoaW.id);
  assert.equal(mscaW.canControlFunds, false);

  const ident = await prisma.authIdentity.findFirst({ where: { subject: sub } });
  assert.equal(ident?.provider, "google");
  assert.equal(ident?.canLogin, true);
  assert.equal(ident?.userId, r.user.id);
});

test("signing in again with the same subject restores the account without creating a second smart account", async () => {
  const input = { provider: "google" as const, dynamicSubject: SUB_P + "2", canonicalEoa: addr(EOA_P, "02"), mscaAddress: addr(MSCA_P, "02") };
  const first = await provisionDynamicUser(input);
  const again = await provisionDynamicUser(input);
  assert.equal(again.created, false);
  assert.equal(again.user.id, first.user.id);
  const mscas = await prisma.wallet.count({
    where: { userId: first.user.id, isPrimaryReceive: true, revokedAt: null },
  });
  assert.equal(mscas, 1);
});

test("dual-read getCurrentUser-style query returns the MSCA as primary receive address", async () => {
  const msca = addr(MSCA_P, "03");
  const r = await provisionDynamicUser({ provider: "google", dynamicSubject: SUB_P + "3", canonicalEoa: addr(EOA_P, "03"), mscaAddress: msca });
  const user = await prisma.user.findUnique({
    where: { id: r.user.id },
    include: { wallets: { where: { isPrimaryReceive: true, revokedAt: null }, take: 1 } },
  });
  assert.equal(user!.wallets[0]?.address ?? user!.smartAccountAddress, msca);
});

test("a different subject creates a different user without merging", async () => {
  const a = await provisionDynamicUser({ provider: "google", dynamicSubject: SUB_P + "4a", canonicalEoa: addr(EOA_P, "4a"), mscaAddress: addr(MSCA_P, "4a") });
  const b = await provisionDynamicUser({ provider: "google", dynamicSubject: SUB_P + "4b", canonicalEoa: addr(EOA_P, "4b"), mscaAddress: addr(MSCA_P, "4b") });
  assert.notEqual(a.user.id, b.user.id);
});

test("two concurrent fresh logins with the same subject create exactly one user", async () => {
  const input = { provider: "google" as const, dynamicSubject: SUB_P + "5", canonicalEoa: addr(EOA_P, "05"), mscaAddress: addr(MSCA_P, "05") };
  const [r1, r2] = await Promise.all([provisionDynamicUser(input), provisionDynamicUser(input)]);
  assert.equal(r1.user.id, r2.user.id);
  assert.equal([r1.created, r2.created].filter(Boolean).length, 1);
  const users = await prisma.user.findMany({ where: { smartAccountAddress: input.mscaAddress } });
  assert.equal(users.length, 1);
});

test("finding #2: racing different providers with one subject yields one userId", async () => {
  const sub = SUB_P + "9";
  const google = provisionDynamicUser({
    provider: "google",
    dynamicSubject: sub,
    canonicalEoa: addr(EOA_P, "90"),
    mscaAddress: addr(MSCA_P, "90"),
  });
  const external = provisionDynamicUser({
    provider: "external_wallet",
    dynamicSubject: sub,
    canonicalEoa: addr(EOA_P, "91"),
    mscaAddress: addr(MSCA_P, "91"),
    externalAddress: addr(EXT_P, "91"),
  });
  const results = await Promise.allSettled([google, external]);
  const ok = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(ok.length, 1);
  assert.equal(rejected.length, 1);
  const users = await prisma.user.findMany({ where: { dynamicUserId: sub } });
  assert.equal(users.length, 1);
});

test("external_wallet uses the Dynamic subject as user key and stores the external EOA", async () => {
  const sub = SUB_P + "6";
  const ext = addr(EXT_P, "06");
  const r = await provisionDynamicUser({
    provider: "external_wallet",
    dynamicSubject: sub,
    canonicalEoa: addr(EOA_P, "06"),
    mscaAddress: addr(MSCA_P, "06"),
    externalAddress: ext,
  });
  assert.equal(r.created, true);

  const ident = await prisma.authIdentity.findFirst({ where: { subject: sub } });
  assert.equal(ident?.provider, "external_wallet");
  assert.equal(ident?.subject, sub);

  const wallets = await prisma.wallet.findMany({ where: { userId: r.user.id } });
  assert.equal(wallets.length, 3);
  const extW = wallets.find((w) => w.kind === "external_eoa")!;
  assert.equal(extW.address, ext);
  assert.equal(extW.isCanonicalSigner, false);
  assert.equal(extW.isPrimaryReceive, false);
  assert.equal(extW.canControlFunds, false);
});

test("fix #3: restoring with an MSCA different from stored data throws OwnerMismatchError", async () => {
  const sub = SUB_P + "7";
  const eoa = addr(EOA_P, "07");
  await provisionDynamicUser({ provider: "google", dynamicSubject: sub, canonicalEoa: eoa, mscaAddress: addr(MSCA_P, "07") });
  await assert.rejects(
    provisionDynamicUser({ provider: "google", dynamicSubject: sub, canonicalEoa: eoa, mscaAddress: addr(MSCA_P, "77") }),
    OwnerMismatchError,
  );
});

test("fix #4: an identity with canLogin=false cannot be restored or sign in", async () => {
  const sub = SUB_P + "8";
  await provisionDynamicUser({ provider: "google", dynamicSubject: sub, canonicalEoa: addr(EOA_P, "08"), mscaAddress: addr(MSCA_P, "08") });
  await prisma.authIdentity.updateMany({ where: { subject: sub }, data: { canLogin: false } });
  await assert.rejects(
    provisionDynamicUser({ provider: "google", dynamicSubject: sub, canonicalEoa: addr(EOA_P, "08"), mscaAddress: addr(MSCA_P, "08") }),
    (err: Error) => err.name === "AddressConflictError",
  );
  const stillDisabled = await prisma.authIdentity.findFirst({ where: { subject: sub, canLogin: true } });
  assert.equal(stillDisabled, null);
});
