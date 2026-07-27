-- F4 fix: 1 địa chỉ ví chỉ link 1 lần cho mỗi user. Chỉ thêm unique index,
-- KHÔNG đổi cột nào.
CREATE UNIQUE INDEX "LinkedWallet_userId_address_key" ON "LinkedWallet"("userId", "address");
