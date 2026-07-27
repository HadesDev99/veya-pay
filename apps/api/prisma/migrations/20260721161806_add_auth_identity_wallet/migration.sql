-- CreateEnum
CREATE TYPE "AuthProvider" AS ENUM ('google', 'email_otp', 'external_wallet', 'passkey');

-- CreateEnum
CREATE TYPE "WalletKind" AS ENUM ('dynamic_eoa', 'circle_msca', 'external_eoa', 'passkey_msca');

-- CreateTable
CREATE TABLE "AuthIdentity" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "AuthProvider" NOT NULL,
    "subject" TEXT NOT NULL,
    "canLogin" BOOLEAN NOT NULL DEFAULT true,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthIdentity_pkey" PRIMARY KEY ("id"),
    -- Finding #7: wallet-based subjects must be lowercase so casing cannot
    -- bypass unique(provider, subject). Preserve casing for opaque Google/email
    -- sub values. A later append-only migration replaces this constraint with
    -- the passkey-only version after the Phase 3 sub-keyed model review.
    CONSTRAINT "AuthIdentity_wallet_subject_lowercase_chk"
      CHECK ("provider" NOT IN ('external_wallet', 'passkey') OR "subject" = lower("subject"))
);

-- CreateTable
CREATE TABLE "Wallet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "WalletKind" NOT NULL,
    "address" TEXT NOT NULL,
    "signerWalletId" TEXT,
    "isCanonicalSigner" BOOLEAN NOT NULL DEFAULT false,
    "isPrimaryReceive" BOOLEAN NOT NULL DEFAULT false,
    "canWithdrawTo" BOOLEAN NOT NULL DEFAULT false,
    "canControlFunds" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Wallet_pkey" PRIMARY KEY ("id"),
    -- Finding #4: EVM addresses are lowercase; casing variants cannot coexist.
    CONSTRAINT "Wallet_address_lowercase_chk" CHECK ("address" = lower("address")),
    -- Finding #6: enforce the v1 canControlFunds=false invariant in the DB.
    CONSTRAINT "Wallet_no_control_funds_chk" CHECK ("canControlFunds" = false),
    -- Finding #6: role-kind coherence; canonical signer requires dynamic_eoa.
    CONSTRAINT "Wallet_canonical_kind_chk"
      CHECK (NOT "isCanonicalSigner" OR "kind" = 'dynamic_eoa'),
    -- Finding #6: primary receive requires an MSCA kind.
    CONSTRAINT "Wallet_primary_kind_chk"
      CHECK (NOT "isPrimaryReceive" OR "kind" IN ('circle_msca', 'passkey_msca'))
);

-- CreateIndex
CREATE INDEX "AuthIdentity_userId_idx" ON "AuthIdentity"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AuthIdentity_provider_subject_key" ON "AuthIdentity"("provider", "subject");

-- CreateIndex
CREATE INDEX "Wallet_userId_idx" ON "Wallet"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Wallet_userId_address_key" ON "Wallet"("userId", "address");

-- CreateIndex
CREATE UNIQUE INDEX "Wallet_id_userId_key" ON "Wallet"("id", "userId");

-- Hand-authored partial unique indexes enforce race-safe invariants that
-- Prisma schema syntax cannot express.
-- (a) One active row per address prevents use by two users at once.
CREATE UNIQUE INDEX "Wallet_active_address_key"
  ON "Wallet"("address") WHERE "revokedAt" IS NULL;
-- (b) At most one active primary receive wallet per user.
CREATE UNIQUE INDEX "Wallet_user_primary_receive_key"
  ON "Wallet"("userId") WHERE "isPrimaryReceive" AND "revokedAt" IS NULL;
-- (c) At most one active canonical signer per user.
CREATE UNIQUE INDEX "Wallet_user_canonical_signer_key"
  ON "Wallet"("userId") WHERE "isCanonicalSigner" AND "revokedAt" IS NULL;

-- AddForeignKey
ALTER TABLE "AuthIdentity" ADD CONSTRAINT "AuthIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_signerWalletId_userId_fkey" FOREIGN KEY ("signerWalletId", "userId") REFERENCES "Wallet"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;
