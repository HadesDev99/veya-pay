# SPEC — VeyaPay (ARC Hackathon slice)

> A one-page condensed control document derived from `docs/`. Technical
> details: `docs/TECHNICAL_SPEC.md`; mobile scope and quality bar:
> `docs/MOBILE_PRODUCT_SPEC.md`; current authentication and wallet decision:
> `docs/AUTH_WALLET_SPEC.md`. If instructions conflict, this file wins.

## 1. One-liner

Send test USDC across borders to a phone number, email, or username. A
recipient who **does not yet have a wallet can still receive funds**: the money
is held in onchain escrow, the recipient signs in with Google, email, or Web3,
and the backend signs and submits the transaction to that identity's fixed
smart wallet. Expired funds return to the sender. The hackathon build is a
custodial Arc Testnet prototype and must not be described as self-custodial or
non-custodial.

## 2. Happy-path demo — three-minute video

1. (0:00–0:25) Problem: transfers normally require a `0x...` address, while the
   sender may know only the recipient's email.
2. (0:25–0:55) Send 5 USDC to registered user `@alice` → direct transfer →
   Arcscan receipt.
3. (0:55–2:10) **WOW**: Send 25 USDC to an email with no existing wallet → open
   the invitation in a clean mobile installation/session → sign in with Google
   or email OTP → create or restore the fixed smart wallet → claim the funds →
   show the escrow events on Arcscan.
4. (2:10–2:35) Refund a pre-seeded expired claim → funds return to the correct
   sender.
5. (2:35–3:00) Close on privacy: onchain data includes only the claim ID,
   amount, and status, **never the email**.

## 3. MUST — implementation order and completion criteria

- [ ] M1 **ClaimEscrow contract and tests** — done when all Foundry invariant
  tests pass (`docs/TECHNICAL_SPEC.md` sections 7 and 12), the contract is
  deployed to Arc Testnet, and the deployment is visible on Arcscan.
- [ ] M2 **Multi-auth → fixed smart account** — done when a new user can sign in
  through Google, email OTP, or a Web3 wallet; every linked method returns to
  the same Circle smart account; and the backend signer can sign and submit one
  Arc Testnet transaction without showing the user a signature request.
  Dynamic authenticates identity only. The signer key must stay in a secret
  manager/KMS and must never enter the database, logs, or client. The backend
  signs only allowlisted calls with authenticated intent and idempotency. NO
  custom cryptography.
- [ ] M3 **Direct transfer to @username** — done when the app resolves `@alice`,
  displays the concrete address, signs the transfer, and links to the Arcscan
  receipt.
- [ ] M4 **Email invitation and claim flow** — done when a sender deposits USDC
  for a new email, a real email arrives, the recipient opens the app deep link,
  authenticates through Google for that email or email OTP, creates or restores
  the smart wallet, and claims successfully from a clean session without a
  mandatory passkey.
- [ ] M5 **Refund expired claim** — done when a pre-seeded expired claim can be
  refunded manually and the funds return to the correct sender. Automation is
  not required.
- [ ] M6 **Username registration and email verification** — done when a new
  user registers an `@handle` and verifies an email during onboarding.
- [ ] M7 **Activity view** — done when every demo transaction has a clickable
  Arcscan link.
- [ ] M8 **Hosted API and mobile release** — done when both the direct and claim
  flows run from the mobile app through the public HTTPS API without manual
  database edits.

## 4. NICE — only after every MUST item is complete

- [x] **Batch payouts (F3)** — CSV `email,amount[,note]` → multiple escrow
  deposits. Deliberate July 17 decision: remove this feature from the NEVER
  list because it supports the payroll/remittance demo narrative. Built and
  exercised through E2E.
- [ ] Manage multiple external wallets and choose a withdrawal destination.
  F4 currently supports claiming to an external wallet plus
  `/settings/wallets`; basic Web3 login belongs to M2.
- [ ] Technical drawer showing resolution and claim-authorization signatures.
- [ ] Redacted alias display.

## 5. NEVER — prohibited during the hackathon

- Fiat/bank rails, on-ramp/off-ramp, or FX.
- Real SMS/phone OTP during the hackathon. Defer it to Phase 2; any mock must be
  labelled "simulated". No contact import or App Kit crosschain integration.
- ENS clone or tradable usernames.
- Custom passkey recovery or custom wallet cryptography.
- Production-grade KYC/AML or an admin dashboard.
- Phone numbers or emails in onchain state, calldata, events, or client logs.
- Describing the custodial demo as user-controlled, self-custodial, or
  non-custodial.

## 6. Locked stack

- Mobile client: Expo 57 + React Native + TypeScript.
- Backend API: Next.js 14 route handlers + TypeScript; no web UI.
- Contracts: Solidity + Foundry.
- Chain client: Viem; chain: Arc Testnet; asset: test USDC.
- Authentication: Dynamic with Google, email OTP, and external Web3. Phone is
  deferred to Phase 2; passkeys are optional.
- Signer/wallet: a backend-managed service signer signs for each VeyaPay
  identity's fixed Circle Modular Smart Account. The key remains in a secret
  manager/KMS, and the API never accepts arbitrary calldata.
- Database: Postgres. Email: Resend.
- Deployment: dedicated VPS with Docker (standalone API), Postgres, and a
  reverse proxy with TLS. Mobile uses the custom `veyapay://` deep link.

## 7. Data model

See `docs/TECHNICAL_SPEC.md` section 3.

`users`, `auth_identities`, `aliases` (encrypted value + blind index),
`wallets`, `claim_payments`

## 8. Responsibilities (solo builder + AI)

- T: directs the project, manually tests every flow, and protects scope.
- Claude Code: primary builder.
- Codex: cross-reviewer and independent contributor for seeds, tests, and
  scripts.

## 9. Timeline — July 15 to the August 9 AoE deadline

- July 15–18 — G2: scaffold the monorepo, spike Circle SDK/passkey behavior on
  Arc Testnet, and deploy the skeleton.
- July 18–25 — M1 through M4 plus the D-012 Google/email/Web3 → authenticated
  intent → backend signer → Circle smart account spike. **July 25 milestone:
  the email-claim flow runs end-to-end.** Migrate only with Arcscan proof and
  policy/idempotency checks; never leave production half-migrated.
- July 25–August 3 — M5 through M8, then NICE items if time remains.
- August 3–5 — G4: clean-session E2E testing, error states, and demo-screen UI
  polish.
- August 5–8 — G5: record the three-minute video early, finish the deck and
  README, freeze on August 7, and submit before August 9 AoE.

## 10. Required submission

MVP deployed on Arc + public repository + three-minute pitch/demo video + deck.
