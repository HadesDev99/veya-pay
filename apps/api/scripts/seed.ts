const { AliasType, PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();

const demoUsers = {
  alice: {
    id: "demo_user_alice",
    username: "alice",
    displayName: "Alice Nguyen",
    smartAccountAddress: "0xA11ce00000000000000000000000000000000001",
    createdAt: new Date("2026-07-01T09:00:00.000Z"),
  },
  bob: {
    id: "demo_user_bob",
    username: "bob",
    displayName: "Bob Tran",
    smartAccountAddress: "0xB0b0000000000000000000000000000000000002",
    createdAt: new Date("2026-07-15T09:00:00.000Z"),
  },
};

const aliceEmail = {
  id: "demo_alias_alice_email",
  // Opaque demo values: the plaintext email is intentionally absent from the seed.
  encryptedValue: "demo:v1:ZGVtby1jaXBoZXJ0ZXh0LWFsaWNlLWVtYWls",
  blindIndex: "demo:v1:9d90fd5c8c53b86f41ce6b3f72f158f8",
  redactedValue: "a***@veyapay.demo",
  verifiedAt: new Date("2026-07-01T09:05:00.000Z"),
};

async function main() {
  const userUpserts = Object.values(demoUsers).map((user) =>
    prisma.user.upsert({
      where: { id: user.id },
      update: {
        username: user.username,
        displayName: user.displayName,
        smartAccountAddress: user.smartAccountAddress,
        createdAt: user.createdAt,
      },
      create: user,
    }),
  );

  await prisma.$transaction([
    ...userUpserts,
    prisma.alias.upsert({
      where: { id: aliceEmail.id },
      update: {
        userId: demoUsers.alice.id,
        type: AliasType.email,
        encryptedValue: aliceEmail.encryptedValue,
        blindIndex: aliceEmail.blindIndex,
        redactedValue: aliceEmail.redactedValue,
        verifiedAt: aliceEmail.verifiedAt,
        revokedAt: null,
      },
      create: {
        id: aliceEmail.id,
        userId: demoUsers.alice.id,
        type: AliasType.email,
        encryptedValue: aliceEmail.encryptedValue,
        blindIndex: aliceEmail.blindIndex,
        redactedValue: aliceEmail.redactedValue,
        verifiedAt: aliceEmail.verifiedAt,
        revokedAt: null,
      },
    }),
    // Keep Bob pristine when the seed is re-run against an existing demo database.
    prisma.alias.deleteMany({ where: { userId: demoUsers.bob.id } }),
    prisma.linkedWallet.deleteMany({ where: { userId: demoUsers.bob.id } }),
  ]);

  console.log("Seeded demo users: @alice (verified email) and @bob (new account).");
}

main()
  .catch((error) => {
    console.error("Failed to seed demo users:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    if (process.exitCode) process.exit(process.exitCode);
  });
