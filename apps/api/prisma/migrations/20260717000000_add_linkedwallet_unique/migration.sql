-- F4 fix: link each wallet address once per user. Add only a unique index;
-- do not change any columns.
CREATE UNIQUE INDEX "LinkedWallet_userId_address_key" ON "LinkedWallet"("userId", "address");
