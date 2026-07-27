# Auth and wallet ownership specification

Status: target architecture, not implemented

Decision: D-012 — Dynamic authenticates identity; the hackathon wallet signer
is backend-managed. This is a custodial Arc Testnet prototype.

Implementation card:
[G4-3 — Multi-auth smart wallet: Google/email/Web3, passkey optional](https://app.notion.com/p/3a4f629c62e6817eb5b0e8f91c651063)
(P0; spec complete, implementation not started).

## Goal

A recipient must be able to create or enter a VeyaPay account using Google,
email OTP, or an external Web3 wallet. VeyaPay then creates or restores one
stable Circle modular smart account without requiring a passkey or a signature
prompt for each transaction. Phone OTP uses the same identity model later, but
is not part of the hackathon implementation.

## Product contract

The sign-in screen offers:

1. Continue with Google.
2. Continue with email.
3. Continue with a Web3 wallet.
4. Passkey under optional/advanced choices.

Authentication and transaction authorization are separate:

- Google/email/Web3 proves which VeyaPay user is present.
- An authenticated user action creates a narrowly bound payment intent.
- A backend-managed service signer controls that user's Circle smart account
  for the hackathon slice and signs only policy-approved intents.
- Circle bundler/paymaster submits sponsored user operations.
- VeyaPay must describe this trust model as custodial and testnet-only. It must
  not claim self-custody or user-controlled signing.

## Canonical identity and wallet

```text
Google ───────────┐
Email OTP ────────┼─> one Dynamic user ─> authenticated payment intent
External wallet ──┘                               │
                                                 ▼
                                      backend signing service
                                                 │
                                                 ▼
                                  one fixed Circle modular account
                                                 │
                                       Arc Testnet USDC / escrow
```

Each VeyaPay user has at most one primary receive address. Adding another login
method must restore that address, not derive a second smart account.

For the hackathon implementation, the backend provisions and restores the fixed
Circle account associated with the immutable local user ID. The service signer
owns or is authorized to sign for that account. External wallets remain verified
login and linked-wallet credentials; they do not silently gain control of the
Circle account. Moving to a user-controlled signer is a later migration with a
separate security review.

The backend must not offer generic signing. Each request must have a valid
Dynamic-backed VeyaPay session and an intent bound to the user, operation,
destination, token, atomic amount, chain ID, expiry, and idempotency key. Only
reviewed VeyaPay contracts and function selectors are allowed. The signing key
must remain in a secret manager or KMS and must never enter the database, logs,
analytics, error payloads, or mobile bundle.

## Flows

### Google signup/sign-in

1. Dynamic completes Google OAuth and exposes a verified Dynamic user session.
2. Server validates the Dynamic JWT and maps its immutable subject to one local
   user. Do not key login by mutable email text.
3. Provision or restore the user's fixed Circle modular account from the local
   user mapping.
4. Persist the smart-account address once; later sessions must match.

### Email OTP signup/sign-in

1. Dynamic sends and verifies the OTP with rate limiting.
2. The verified Dynamic subject maps to one local user.
3. Create/restore the same fixed Circle smart account from the local user
   mapping.
4. Store the email only through the existing encrypted value + blind-index
   boundary; never place it in calldata, events, or client logs.

### External Web3 wallet signup/sign-in

1. User connects an EVM wallet and signs a domain-, chain-, nonce-, address-,
   purpose-, and expiry-bound challenge.
2. Dynamic reports the authenticated user and verified wallet credential.
3. Create/restore the same fixed Circle modular account.
4. Record the external address as linked and login-capable, but do not grant it
   control over an existing smart account or merge it into another user.

### Email claim

1. Recipient opens the opaque claim link in a clean browser.
2. Recipient signs in with Google whose verified email matches the invitation,
   or verifies the invited email via OTP.
3. App creates/restores the recipient's stable smart account.
4. Recipient confirms the claim intent; the backend validates the verified
   alias, signs, and submits the allowlisted claim transaction.
5. Chain remains the source of truth; the private email stays offchain.

## Account linking rules

- Never merge users solely because email, phone, display name, or username text
  matches.
- Linking a new credential requires an authenticated current session plus fresh
  proof of the credential being added.
- A provider subject or wallet address cannot be active on two users.
- Revoking a login credential must not change alias resolution or the receiving
  smart account.
- Changing from backend-managed to user-controlled signing requires a separate
  migration flow with authorization, notifications, cooldown, and versioning.

## Phone Phase 2

Phone follows `SMS OTP → Dynamic user → fixed Circle smart account`,
but remains out of the hackathon implementation. Before enabling it, add E.164
canonicalization, resend/IP/number rate limits, anti-enumeration responses,
SIM-swap-aware step-up authorization, delivery monitoring, and a privacy review.
SMS alone must not authorize signer-policy or withdrawal-destination changes.

## Migration strategy

1. Inventory existing passkey/Dynamic-owned accounts; never silently reinterpret
   their owner as the service signer.
2. Provision a backend-managed Arc Testnet signer in a secret manager/KMS and
   expose only typed, allowlisted operations.
3. Bind each existing or newly provisioned Circle account to exactly one local
   user and prove stable restoration across auth methods.
4. Move send, claim, refund, Activity, and alias resolution to authenticated,
   idempotent payment intents.
5. Preserve access to pre-migration accounts and test funds; use an explicit
   migration or a new testnet account where ownership cannot be changed safely.
6. Run clean-session, replay, cross-user, duplicate-submit, and policy-bypass
   E2E before switching the mobile flow.

## Definition of done

- A fresh Google user receives one stable Circle smart-account address across
  logout, browser restart, and re-login.
- A fresh email-OTP user receives the same guarantee without creating a passkey.
- An external-wallet user signs a replay-safe challenge, logs in, and receives a
  stable smart account without silently gaining control of another user's funds.
- Linking Google/email/Web3 methods to one user never creates a second primary
  receive address.
- A duplicate provider subject or wallet cannot be linked to another user under
  concurrent requests.
- One backend-signed sponsored Arc Testnet USDC transaction succeeds for every
  enabled auth path without a user signature prompt and has an Arcscan receipt.
- M3 direct transfer, M4 clean-browser email claim, and M5 refund pass without
  manual database edits.
- No email or phone appears in calldata, events, transaction input, or
  client-visible logs.
- Signing rejects expired, replayed, cross-user, modified-amount, modified-
  destination, wrong-chain, and non-allowlisted requests.
- No secret signer material enters VeyaPay logs, database, client, or ordinary
  application environment files; production-like deployment uses KMS/secret
  manager injection.
- Existing passkey users retain access or the release remains blocked.

## Non-goals

- Phone/SMS implementation in the hackathon release.
- Automatic account merging based on matching PII.
- Production or mainnet custody; this decision is Arc Testnet demo-only.
- Arbitrary message signing, arbitrary calldata, or raw transaction relay.
- Silent signer or primary-address migration.
- Fiat, multi-chain, custom cryptography, or custom passkey recovery.

## Vendor evidence

- Circle modular accounts and sponsored user operations remain the wallet rail;
  the D-012 implementation must validate the exact supported service-signer
  mechanism against the selected Circle SDK before claiming completion.
- Dynamic supports email, social, SMS, and wallet authentication; VeyaPay enables
  Google, email, and Web3 for this milestone:
  <https://docs.dynamic.xyz/authentication-methods/email-social-sms>
