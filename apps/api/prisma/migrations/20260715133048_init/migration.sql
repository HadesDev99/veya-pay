-- CreateEnum
CREATE TYPE "AliasType" AS ENUM ('email', 'phone');

-- CreateEnum
CREATE TYPE "ClaimStatus" AS ENUM ('awaiting_deposit', 'pending', 'claimed', 'expired', 'refunded');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "username" TEXT,
    "displayName" TEXT NOT NULL,
    "smartAccountAddress" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alias" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "AliasType" NOT NULL,
    "encryptedValue" TEXT NOT NULL,
    "blindIndex" TEXT NOT NULL,
    "redactedValue" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "Alias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LinkedWallet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "label" TEXT,
    "canLogin" BOOLEAN NOT NULL DEFAULT false,
    "canWithdrawTo" BOOLEAN NOT NULL DEFAULT false,
    "canControlFunds" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "LinkedWallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClaimPayment" (
    "id" TEXT NOT NULL,
    "chainClaimId" TEXT NOT NULL,
    "senderAddress" TEXT NOT NULL,
    "aliasType" "AliasType" NOT NULL,
    "encryptedAlias" TEXT NOT NULL,
    "aliasBlindIndex" TEXT NOT NULL,
    "amountAtomic" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" "ClaimStatus" NOT NULL DEFAULT 'awaiting_deposit',
    "recipientAddress" TEXT,
    "depositTxHash" TEXT,
    "settlementTxHash" TEXT,

    CONSTRAINT "ClaimPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_smartAccountAddress_key" ON "User"("smartAccountAddress");

-- CreateIndex
CREATE UNIQUE INDEX "Alias_type_blindIndex_key" ON "Alias"("type", "blindIndex");

-- CreateIndex
CREATE UNIQUE INDEX "ClaimPayment_chainClaimId_key" ON "ClaimPayment"("chainClaimId");

-- AddForeignKey
ALTER TABLE "Alias" ADD CONSTRAINT "Alias_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LinkedWallet" ADD CONSTRAINT "LinkedWallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
