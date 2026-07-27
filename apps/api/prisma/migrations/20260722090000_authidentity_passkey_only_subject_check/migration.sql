-- Phase 3 review: move to a SUB-KEYED model. Every Dynamic login uses opaque
-- Dynamic `sub` as the user key rather than a wallet address. External wallet
-- addresses belong in Wallet(kind=external_eoa), where Wallet CHECK #4 already
-- enforces lowercase. AuthIdentity.subject lowercase therefore applies only
-- to legacy passkey subjects, which are smart-account addresses. An
-- external_wallet subject is now an opaque Dynamic sub and must preserve case.
--
-- Data remains add-only: change only the CHECK and touch no rows. Table is empty.

ALTER TABLE "AuthIdentity"
  DROP CONSTRAINT "AuthIdentity_wallet_subject_lowercase_chk";

ALTER TABLE "AuthIdentity"
  ADD CONSTRAINT "AuthIdentity_passkey_subject_lowercase_chk"
  CHECK ("provider" <> 'passkey' OR "subject" = lower("subject"));
