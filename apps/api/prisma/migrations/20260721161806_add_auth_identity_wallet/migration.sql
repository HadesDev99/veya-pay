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
    -- finding #7: subject wallet-based (external_wallet/passkey) phải lowercase ⇒
    -- unique(provider,subject) không bị bypass bởi casing (anti-merge). sub opaque
    -- (google/email_otp) GIỮ NGUYÊN casing nên không ràng buộc.
    -- LƯU Ý: constraint này được migration 20260722_* thay bằng passkey-only sau
    -- review Phase 3 (model sub-keyed). Giữ nguyên đây vì migration là append-only.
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
    -- finding #4: EVM address luôn lowercase ⇒ không lưu 2 casing của cùng địa chỉ
    CONSTRAINT "Wallet_address_lowercase_chk" CHECK ("address" = lower("address")),
    -- finding #6: canControlFunds bất biến v1 = false, chốt ở DB không chỉ app layer
    CONSTRAINT "Wallet_no_control_funds_chk" CHECK ("canControlFunds" = false),
    -- finding #6: role ⟷ kind coherence. canonical signer bắt buộc dynamic_eoa
    CONSTRAINT "Wallet_canonical_kind_chk"
      CHECK (NOT "isCanonicalSigner" OR "kind" = 'dynamic_eoa'),
    -- finding #6: primary receive bắt buộc MSCA kind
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

-- Partial unique indexes = bất biến race-safe (thêm tay, prisma schema không diễn tả được)
-- (a) 1 địa chỉ ví active chỉ thuộc 1 hàng ⇒ không active trên 2 user cùng lúc
CREATE UNIQUE INDEX "Wallet_active_address_key"
  ON "Wallet"("address") WHERE "revokedAt" IS NULL;
-- (b) mỗi user tối đa 1 primary receive đang active
CREATE UNIQUE INDEX "Wallet_user_primary_receive_key"
  ON "Wallet"("userId") WHERE "isPrimaryReceive" AND "revokedAt" IS NULL;
-- (c) mỗi user tối đa 1 canonical signer đang active
CREATE UNIQUE INDEX "Wallet_user_canonical_signer_key"
  ON "Wallet"("userId") WHERE "isCanonicalSigner" AND "revokedAt" IS NULL;

-- AddForeignKey
ALTER TABLE "AuthIdentity" ADD CONSTRAINT "AuthIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_signerWalletId_userId_fkey" FOREIGN KEY ("signerWalletId", "userId") REFERENCES "Wallet"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;
