-- CreateTable
CREATE TABLE "DirectTransfer" (
    "id" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "senderUserId" TEXT NOT NULL,
    "senderAddress" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "recipientAddress" TEXT NOT NULL,
    "amountAtomic" TEXT NOT NULL,
    "aliasType" TEXT NOT NULL,
    "displayAlias" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DirectTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DirectTransfer_txHash_logIndex_key" ON "DirectTransfer"("txHash", "logIndex");
