# Phase 3 — AuthIdentity + Wallet roles migration proposal (NOT APPLIED)

Add-only. Do not drop or rename fields, and do not rewrite existing data. Wait
for T's approval before running `prisma migrate` against any database.

## 1. Proposed schema diff (`apps/api/prisma/schema.prisma`)

Add two enums, two models, and two reverse relations on `User`. Do not change
existing fields.

```prisma
enum AuthProvider {
  google
  email_otp
  external_wallet
  passkey
}

enum WalletKind {
  dynamic_eoa
  circle_msca
  external_eoa
  passkey_msca
}

model AuthIdentity {
  id         String       @id @default(cuid())
  userId     String
  user       User         @relation(fields: [userId], references: [id])
  provider   AuthProvider
  subject    String       // USER KEY = opaque Dynamic `sub` for EVERY Dynamic login
                          // (google/email_otp/external_wallet) => one Dynamic user maps
                          // to one VeyaPay user.
                          // Legacy passkey: subject = lowercase smart-account address,
                          // enforced by a DB CHECK.
                          // External wallet addresses DO NOT belong here. Store them in
                          // Wallet(external_eoa). This field never contains an email.
  canLogin   Boolean      @default(true)
  verifiedAt DateTime
  revokedAt  DateTime?
  createdAt  DateTime     @default(now())

  @@unique([provider, subject]) // At most one user per provider-subject pair
                                // (anti-merge and race-safe).
  @@index([userId])
}

model Wallet {
  id                String     @id @default(cuid())
  userId            String
  user              User       @relation(fields: [userId], references: [id])
  kind              WalletKind
  address           String     // Always lowercase (canonicalized by app + DB CHECK).
  // An MSCA points to the EOA that signs for it. The composite FK
  // (signerWalletId,userId)->(id,userId) requires the signer to belong to the
  // SAME user and prevents references to another user's wallet (finding #5).
  signerWalletId    String?
  signerWallet      Wallet?    @relation("WalletSigner", fields: [signerWalletId, userId], references: [id, userId])
  ownedWallets      Wallet[]   @relation("WalletSigner")
  isCanonicalSigner Boolean    @default(false)
  isPrimaryReceive  Boolean    @default(false)
  canWithdrawTo     Boolean    @default(false)
  canControlFunds   Boolean    @default(false) // Always false in v1; enforced by DB CHECK (finding #6).
  verifiedAt        DateTime
  revokedAt         DateTime?
  createdAt         DateTime   @default(now())

  @@unique([userId, address])
  @@unique([id, userId]) // Target for the same-user signer composite FK.
  @@index([userId])
}

// Add to model User:
//   dynamicUserId  String? @unique   // Dynamic `sub`, the User-level key (finding #2).
//   authIdentities AuthIdentity[]    // Reverse relation.
//   wallets        Wallet[]          // Reverse relation.
```

Role mapping: credential capability `canLogin` belongs to `AuthIdentity`; the
four wallet roles (`isCanonicalSigner`, `isPrimaryReceive`, `canWithdrawTo`,
and `canControlFunds`) belong to `Wallet`.

CHECK constraints (findings #4, #6, and #7) must be added manually to
`migration.sql` because Prisma schema syntax cannot express them:

- `address = lower(address)` — prevents storing multiple casing variants of the
  same EVM address.
- Finding #7, revised after Phase 3 review: lowercase `AuthIdentity.subject`
  ONLY for legacy `passkey` identities, where subject is the smart-account
  address. In the sub-keyed model, EVERY Dynamic login (`google`, `email_otp`,
  and `external_wallet`) keys the user by the opaque Dynamic `sub`, which MUST
  NOT be lowercased. Store the external wallet address in
  `Wallet(external_eoa)`, where Wallet CHECK #4 already enforces lowercase; it
  is not the subject. Implement this through two append-only migrations:
  migration 1 creates the table with the old `external_wallet + passkey` CHECK,
  then migration `20260722090000_authidentity_passkey_only_subject_check`
  drops and recreates it as passkey-only.
- `canControlFunds = false` — enforces the v1 invariant in the database rather
  than only in application code.
- A canonical signer must have kind `dynamic_eoa`; an external wallet cannot
  silently become the canonical signer.
- A primary receive wallet must have an MSCA kind (`circle_msca` or
  `passkey_msca`).

## 2. Proposed migration SQL

Hand-authored SQL includes partial indexes that `schema.prisma` cannot express.

```sql
-- CreateEnum
CREATE TYPE "AuthProvider" AS ENUM ('google', 'email_otp', 'external_wallet', 'passkey');
CREATE TYPE "WalletKind"  AS ENUM ('dynamic_eoa', 'circle_msca', 'external_eoa', 'passkey_msca');

-- CreateTable
CREATE TABLE "AuthIdentity" (
    "id"         TEXT NOT NULL,
    "userId"     TEXT NOT NULL,
    "provider"   "AuthProvider" NOT NULL,
    "subject"    TEXT NOT NULL,
    "canLogin"   BOOLEAN NOT NULL DEFAULT true,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt"  TIMESTAMP(3),
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuthIdentity_pkey" PRIMARY KEY ("id"),
    -- Finding #7: wallet-based subjects must be lowercase so casing cannot
    -- bypass unique(provider, subject). Opaque subjects such as Google/email
    -- Dynamic sub values are not constrained.
    CONSTRAINT "AuthIdentity_wallet_subject_lowercase_chk"
      CHECK ("provider" NOT IN ('external_wallet', 'passkey') OR "subject" = lower("subject"))
);

CREATE TABLE "Wallet" (
    "id"                TEXT NOT NULL,
    "userId"            TEXT NOT NULL,
    "kind"              "WalletKind" NOT NULL,
    "address"           TEXT NOT NULL,
    "signerWalletId"    TEXT,
    "isCanonicalSigner" BOOLEAN NOT NULL DEFAULT false,
    "isPrimaryReceive"  BOOLEAN NOT NULL DEFAULT false,
    "canWithdrawTo"     BOOLEAN NOT NULL DEFAULT false,
    "canControlFunds"   BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt"        TIMESTAMP(3) NOT NULL,
    "revokedAt"         TIMESTAMP(3),
    "createdAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Wallet_pkey" PRIMARY KEY ("id"),
    -- Finding #4: EVM addresses are always lowercase, so casing variants
    -- cannot be stored separately.
    CONSTRAINT "Wallet_address_lowercase_chk" CHECK ("address" = lower("address")),
    -- Finding #6: enforce the v1 invariant and role-kind coherence in the DB.
    CONSTRAINT "Wallet_no_control_funds_chk" CHECK ("canControlFunds" = false),
    CONSTRAINT "Wallet_canonical_kind_chk"
      CHECK (NOT "isCanonicalSigner" OR "kind" = 'dynamic_eoa'),
    CONSTRAINT "Wallet_primary_kind_chk"
      CHECK (NOT "isPrimaryReceive" OR "kind" IN ('circle_msca', 'passkey_msca'))
);

-- Standard indexes
CREATE UNIQUE INDEX "AuthIdentity_provider_subject_key" ON "AuthIdentity"("provider", "subject");
CREATE INDEX "AuthIdentity_userId_idx" ON "AuthIdentity"("userId");
CREATE UNIQUE INDEX "Wallet_userId_address_key" ON "Wallet"("userId", "address");
CREATE UNIQUE INDEX "Wallet_id_userId_key" ON "Wallet"("id", "userId"); -- Composite FK target (finding #5).
CREATE INDEX "Wallet_userId_idx" ON "Wallet"("userId");

-- Partial unique indexes enforce race-safe invariants that Prisma cannot
-- express:
-- (a) one active row per wallet address, so an address cannot be active for
--     two users;
CREATE UNIQUE INDEX "Wallet_active_address_key"
  ON "Wallet"("address") WHERE "revokedAt" IS NULL;
-- (b) at most one active primary receive wallet per user;
CREATE UNIQUE INDEX "Wallet_user_primary_receive_key"
  ON "Wallet"("userId") WHERE "isPrimaryReceive" AND "revokedAt" IS NULL;
-- (c) at most one active canonical signer per user.
CREATE UNIQUE INDEX "Wallet_user_canonical_signer_key"
  ON "Wallet"("userId") WHERE "isCanonicalSigner" AND "revokedAt" IS NULL;

-- Foreign keys
ALTER TABLE "AuthIdentity" ADD CONSTRAINT "AuthIdentity_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Finding #5: the composite FK REQUIRES the signer wallet to have the same
-- userId.
-- Finding #8: use RESTRICT instead of SET NULL. SET NULL on a composite FK
-- would clear BOTH signerWalletId and userId, but userId is NOT NULL, causing
-- deletion to fail. The model soft-revokes wallets via revokedAt instead of
-- hard-deleting them, so RESTRICT is semantically correct.
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_signer_same_user_fkey"
  FOREIGN KEY ("signerWalletId", "userId") REFERENCES "Wallet"("id", "userId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
```

The composite foreign key requires nullable `signerWalletId`. Under Postgres's
default MATCH SIMPLE behavior, a multi-column foreign key is enforced only
when ALL columns are non-null. An MSCA without an assigned signer can
therefore be inserted with `signerWalletId = NULL`; once a signer exists, its
`userId` must match. Because the foreign key uses `ON DELETE RESTRICT`, a
wallet referenced as another wallet's signer cannot be hard-deleted. Soft
revoke it through `revokedAt` or remove the signer relation first. This matches
the current soft-revoke model, which has no hard-delete Wallet flow.

Safe execution:

1. Run
   `prisma migrate dev --create-only --name add_auth_identity_wallet` to
   generate the migration skeleton.
2. Insert the three partial indexes (a/b/c) into `migration.sql`.
3. Only then run `prisma migrate dev`.

Prisma does not generate partial indexes automatically.

## 3. Backfill strategy for legacy passkey users

Recommendation: DO NOT backfill data.

- Strategy A (recommended): purely add-only, with **no inserted or updated
  rows**.
  - `User.smartAccountAddress` remains authoritative for passkey users.
  - `getCurrentUser()` dual-reads: prefer an active
    `Wallet(isPrimaryReceive)`, then fall back to
    `User.smartAccountAddress`. Legacy users follow the fallback branch.
  - This has the lowest risk, is fully reversible, and does not reinterpret
    passkey MSCAs.
- Strategy B (optional and deferred): use a separate reversible data migration
  to insert one `Wallet(kind=passkey_msca, isPrimaryReceive=true)` and one
  `AuthIdentity(provider=passkey, subject=smartAccountAddress)` per passkey
  user. Use this only when Wallet needs to become the sole source of truth; it
  is not required for the Phase 3 Definition of Done.

## 4. Race-safe unique constraints and indexes

| Invariant | Mechanism |
|---|---|
| One provider-subject maps to one user | `@@unique(AuthIdentity[provider, subject])` plus transactional upsert with P2002 handling |
| One Dynamic user maps to one VeyaPay user (#2/#7) | `User.dynamicUserId @unique`, equal to provider-independent Dynamic `sub`; concurrent requests with the same sub but different declared providers allow only one User creation, while the other receives P2002 and restores plus verifies the owner (migration `20260722120000`). Subject is the opaque Dynamic `sub` for every provider; restore by sub and `canLogin`. Passkey subject is lowercase through CHECK `provider <> 'passkey' OR subject = lower(subject)`. External wallet addresses belong in `Wallet(external_eoa)`. |
| Restore never silently changes the owner (#3) | Provisioning compares the stored canonical EOA and primary MSCA; mismatch raises `OwnerMismatchError`. Signer migration is a separate flow. |
| Owner challenge is replay-safe (#5) | Issue the nonce once and consume it once during verification, using the same in-memory pattern as walletProof. |
| Deleting a signer cannot break the FK (#8) | The signer composite FK uses `ON DELETE RESTRICT`; use soft revoke, not hard delete. |
| An active wallet cannot belong to two users | Partial unique index `Wallet(address) WHERE revokedAt IS NULL`. |
| At most one active primary receive wallet per user | Partial unique index `Wallet(userId) WHERE isPrimaryReceive AND revokedAt IS NULL`. |
| At most one active canonical signer per user | Partial unique index `Wallet(userId) WHERE isCanonicalSigner AND revokedAt IS NULL`. |
| No duplicate wallet per user | `@@unique(Wallet[userId, address])`. |
| Address casing is unambiguous (#4) | CHECK `address = lower(address)`. |
| Signer belongs to the same user (#5) | Composite FK `(signerWalletId,userId)→Wallet(id,userId)` plus `@@unique([id,userId])`. |
| `canControlFunds` cannot be enabled (#6) | CHECK `canControlFunds = false`. |
| Role-kind coherence (#6) | CHECK canonical implies `dynamic_eoa`; primary implies an MSCA kind. |

## 5. Rollback and recovery

- First run only against a local or throwaway database. If it fails, use
  `prisma migrate reset`.
- Manual rollback is safe for the add-only migration and does not touch legacy
  data:

  ```sql
  DROP TABLE IF EXISTS "Wallet";
  DROP TABLE IF EXISTS "AuthIdentity";
  DROP TYPE IF EXISTS "WalletKind";
  DROP TYPE IF EXISTS "AuthProvider";
  ```

## 6. Preserved legacy fields and models

- `User.smartAccountAddress @unique`, authoritative for passkey users.
- `LinkedWallet`, including the model and `@@unique([userId, address])`.
- `Alias`, `ClaimPayment`, `DirectTransfer`, `AliasType`, and `ClaimStatus`.
- Passkey route `POST/DELETE /api/auth/session` and the `SessionPayload` shape.
- Phase 2 spike at `/spike/dynamic` and `lib/dynamic.ts`.

## Binding notes — no custom cryptography and not blocked

- The JWT verifier has been updated after review: issuer and audience are
  enforced exactly through environment variables, fail closed, and do not
  hardcode a hostname. The `app.dynamicauth.com` JWKS host returned live 200
  and the key ID matched. See `apps/api/lib/dynamicJwt.ts` and `.env.example`.
- Identity: official JWKS verification of an RS256 JWT proves the Dynamic user
  `sub`.
- Canonical EOA: read `embeddedWallet` from `verified_credentials` in the
  verified JWT. Dynamic attests it and the application verifies the signature,
  making the EOA-to-user relationship provable.
- Primary MSCA: never trust a client-declared address. After approval, the
  Dynamic route requires the owner to sign an ERC-6492 challenge, reusing
  `verifyAuthChallenge` and `verifyMessage` through the Arc RPC in the same way
  as the passkey route. This proves the MSCA-to-EOA relationship. The backend
  does not sign on behalf of the user in this proposal.
