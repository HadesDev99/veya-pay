-- Finding #2 from Phase 3 review: add a User-level Dynamic `sub` key.
-- @@unique(AuthIdentity[provider, subject]) cannot prevent a race when two
-- concurrent requests use the same sub but declare different providers and
-- different EOA/MSCA pairs. Both could otherwise create separate userIds.
-- Provider-independent User.dynamicUserId @unique closes the gap: one request
-- creates the User, while the other receives P2002 and restores/verifies owner.
--
-- Nullable for legacy passkey users that bypass Dynamic. PostgreSQL treats NULL
-- values as distinct, so multiple legacy users remain valid. Data stays add-only.
ALTER TABLE "User" ADD COLUMN "dynamicUserId" TEXT;

CREATE UNIQUE INDEX "User_dynamicUserId_key" ON "User"("dynamicUserId");
