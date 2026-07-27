# Hackathon scope

## 1. Submission thesis

Existing payment demos require a destination wallet. VeyaPay adds a private
recipient and claim layer so a sender can commit USDC before the destination
wallet exists.

> Send test USDC to a phone number, email or registered username. New recipients
> sign in with Google, email or Web3 and receive through a fixed smart wallet
> signed by the VeyaPay backend; unclaimed funds return to the sender. This is a
> custodial Arc Testnet demo. Phone delivery remains roadmap.

## 2. What must be real

- Arc Testnet transactions visible in the explorer.
- A real fixed smart account for each demo user.
- A real direct USDC transfer to a registered username.
- A real escrow deposit, claim and refund contract flow.
- Real Dynamic authentication followed by a policy-approved backend-signed
  transaction through a Circle modular smart wallet; no per-transaction user
  signature popup.
- Email delivery and verification.
- Phone/SMS is not implemented or presented as a live hackathon capability.
- No phone/email in transaction calldata, events or storage.
- Honest `Custodial demo · Arc Testnet` disclosure; no self-custody or
  non-custodial claim.

## 3. Thin vertical slice

### Must have

1. User A signs in with Google, email OTP, or Web3 and obtains the same stable
   smart account on repeat login without creating a mandatory passkey.
2. User A registers `@alice` and verifies an email.
3. User B sends test USDC to `@alice` by direct transfer.
4. User B sends test USDC to a new email.
5. Recipient opens the invitation, verifies the email and creates/connects a
   wallet.
6. Recipient claims from the escrow.
7. A seeded expired claim is refunded.
8. Activity view links to Arcscan.

### Should have

- Link two external wallets to one identity.
- Select a linked wallet as withdrawal destination.
- Redacted alias display.
- Resolution and claim authorization signatures visible in a technical drawer.
- Mobile layout for the recipient claim journey.

### Could have

- Batch payouts.
- Contact import.
- Crosschain funding through App Kit.
- Compliance-provider sandbox integration.

### Must not build during the hackathon

- Fiat conversion.
- Banking integrations.
- Tradable usernames.
- General ENS-compatible name service.
- Custom wallet cryptography.
- Custom passkey recovery.
- Full organization/finance dashboard.
- AI features unrelated to the payment journey.

## 4. Three-minute demo

### 0:00–0:25 — Problem

Show a standard transfer asking for `0x...`, then introduce a recipient who has
only an email and no wallet.

### 0:25–0:55 — Registered recipient

Send 5 test USDC to `@alice`. Show recipient confirmation and Arcscan receipt.

### 0:55–2:10 — Recipient without wallet

Send 25 test USDC to a new email. Open the invitation in a clean mobile session,
sign in with Google matching the invitation or email OTP, create/restore the
smart wallet and claim. Show the escrow events and new wallet balance.

### 2:10–2:35 — Refund

Open a pre-seeded expired payment and trigger refund. Show that funds return only
to the original sender.

### 2:35–3:00 — Technical differentiation

Show that the chain contains claim ID, amount and status but not the recipient
email. State the trust boundary of the verifier.

## 5. Judge-facing differentiation

Do not claim that P2P payments, social login, smart wallets or escrow are new
individually.

Claim the combination:

1. Payment can be committed before a recipient wallet exists.
2. Private phone/email resolution never publishes the alias onchain.
3. Recipient chooses or creates the destination at claim time.
4. Expired funds return deterministically to the sender.
5. Registered recipients receive direct transfers without unnecessary escrow.

## 6. Definition of done

The hackathon slice is done only when:

- the hosted app completes both direct and claim journeys from fresh sessions;
- every chain action uses Arc Testnet and test USDC;
- contract tests cover settlement and refund invariants;
- transaction links resolve in Arcscan;
- phone/email do not appear onchain or in client-visible logs;
- failure, expiry and already-claimed states have understandable UI;
- README clearly states testnet, non-fiat and non-production boundaries;
- the three-minute demo can be repeated without manual database edits.

## 7. Suggested implementation order

1. ClaimEscrow contract and tests.
2. D-012 Google/email/Web3 → authenticated intent → backend signer → Circle
   smart account spike.
3. Direct USDC transfer.
4. Email verification and claim authorization.
5. Claim transaction and event indexing.
6. Username registration and resolution.
7. Refund journey.
8. Optional passkey and additional linked wallets.
9. Mobile polish and demo hardening.
