-- finding #2 (review Phase 3): thêm khóa user cấp User = Dynamic `sub`.
-- @@unique(AuthIdentity[provider, subject]) KHÔNG chặn race khi 2 request đồng thời
-- cùng `sub` nhưng khai provider KHÁC nhau (vd google vs external_wallet) + bộ
-- EOA/MSCA khác nhau: cả 2 transaction fulfilled ⇒ tạo 2 userId cho cùng 1 Dynamic
-- user (fragment). `User.dynamicUserId @unique` (độc lập provider) đóng khe hở này:
-- chỉ 1 bên tạo được User, bên kia P2002 ⇒ restore + đối chiếu owner.
--
-- Nullable: passkey legacy (không qua Dynamic) để NULL. Postgres coi NULL là distinct
-- nên nhiều passkey user NULL vẫn hợp lệ dưới unique index. Add-only về dữ liệu.
ALTER TABLE "User" ADD COLUMN "dynamicUserId" TEXT;

CREATE UNIQUE INDEX "User_dynamicUserId_key" ON "User"("dynamicUserId");
