-- Review Phase 3: model đổi sang SUB-KEYED. Khóa user = Dynamic `sub` (opaque)
-- cho MỌI login Dynamic (google/email_otp/external_wallet), không còn dùng địa chỉ
-- ví làm subject. Địa chỉ ví ngoài lưu ở Wallet(kind=external_eoa) (đã lowercase
-- qua Wallet CHECK #4). Vì vậy ràng buộc lowercase trên AuthIdentity.subject CHỈ
-- còn áp cho `passkey` (legacy, subject = smart account address). external_wallet
-- subject giờ là Dynamic sub opaque nên KHÔNG được ép lowercase nữa.
--
-- Add-only về mặt dữ liệu (chỉ đổi CHECK, không đụng hàng nào). Bảng đang rỗng.

ALTER TABLE "AuthIdentity"
  DROP CONSTRAINT "AuthIdentity_wallet_subject_lowercase_chk";

ALTER TABLE "AuthIdentity"
  ADD CONSTRAINT "AuthIdentity_passkey_subject_lowercase_chk"
  CHECK ("provider" <> 'passkey' OR "subject" = lower("subject"));
