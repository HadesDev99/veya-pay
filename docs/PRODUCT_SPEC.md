# Product specification

## 1. Summary

VeyaPay removes two requirements from a USDC payment:

1. The sender does not need to copy a hexadecimal wallet address.
2. The recipient does not need to have a wallet before the payment is created.

The sender enters a phone number, email address, or registered username. If the
recipient already has an account, USDC is sent directly to their fixed smart
account. Otherwise, a phone/email payment is placed in escrow and the recipient
is invited to verify the alias and claim it.

## 2. Problem

Current wallet-to-wallet transfers assume the recipient already has:

- a compatible wallet;
- the correct network configured;
- an address they can safely share;
- enough understanding to avoid address and network mistakes.

This creates friction for international USDC payments to first-time recipients.
It is especially visible in hackathon prizes, grants, contributor payments and
small cross-border payouts.

## 3. Target users

### Primary sender

- A person paying a collaborator in another country.
- An organizer paying a winner or contributor.
- A small team distributing USDC without collecting wallet addresses first.

### Recipient

- A crypto user who prefers a memorable identity over `0x...`.
- A first-time user who does not yet have an Arc wallet.
- A user who already owns an external wallet and wants to connect it.

## 4. Product boundaries

VeyaPay settles USDC. It does not promise delivery of local fiat.

```text
Included                         Not included
------------------------------   --------------------------------
USDC on Arc                      VND/USD/EUR bank payout
Phone/email invitation           Fiat conversion
Username lookup                  On-ramp or off-ramp
Multi-auth smart account         Seed phrase management
Claim escrow and refund          General-purpose remittance
Transaction receipt              Production compliance program
```

## 5. Identity model

Each user has one product identity:

```text
User identity
├── public username: @tuan
├── private verified phone(s)
├── private verified email(s)
├── Google/email/Web3 auth identities
├── fixed receiving Circle smart account
└── zero or more linked external wallets
```

### Alias rules

| Alias | Visibility | Unregistered recipient | Verification |
|---|---|---:|---|
| Phone | Private | Phase 2; not in hackathon | SMS OTP with step-up controls |
| Email | Private | Email invitation allowed | Magic link or OTP |
| Username | Public | Payment rejected | Existing authenticated account |

Phone and email are discovery and invitation channels. They are not the master
key for an existing wallet. Username is a public lookup label, not a balance or
an asset.

### Username constraints for v1

- ASCII lowercase letters, digits and underscore only.
- Length: 3–20 characters.
- Case-insensitive and stored in canonical lowercase form.
- No Unicode to prevent homograph attacks.
- Reserved-name list for system and brand terms.
- An unregistered username cannot receive a pending payment.

## 6. Wallet model

Each account receives USDC into one fixed smart account. Login method and wallet
ownership are separate: Google, email OTP, Web3, or an optional passkey restore
one VeyaPay identity and one primary receiving address.

```text
@tuan -> 0xSmartTuan
```

The user may link multiple external wallets. A linked wallet can be verified as
owned and selected as a withdrawal destination, but it does not automatically
gain control over the smart account.

### v1 linked-wallet permissions

| Permission | v1 |
|---|---:|
| Prove ownership | Yes |
| Receive withdrawal | Yes |
| Login with signature | Optional |
| Recover smart account | No |
| Spend smart-account funds | No |

Maximum linked wallets in the prototype: five.

## 7. Core journeys

### 7.1 Registered recipient

```text
Sender enters alias
-> resolver finds user
-> sender reviews name, username and abbreviated address
-> sender signs direct USDC transfer
-> recipient smart account receives USDC
```

The final review binds the transaction to a concrete wallet address. A later
alias change cannot redirect a previously signed transaction.

### 7.2 Unregistered email recipient

```text
Sender enters email
-> sender reviews amount and expiry
-> sender deposits USDC into claim escrow
-> recipient receives email invitation
-> recipient verifies the original alias
-> recipient signs in with Google/email OTP/Web3
-> app creates or restores the recipient's fixed Circle smart account
-> recipient claims USDC
```

The product never silently creates a developer-controlled wallet for an absent
recipient.

### 7.3 Unregistered username

```text
Sender enters @unknown
-> product shows "Username not found"
-> no payment or escrow is created
```

Allowing a future registrant to claim money addressed to an unregistered
username would enable username squatting and theft.

### 7.4 Expired claim

```text
Pending -> Expired -> Refunded
```

After expiry, anyone may trigger the refund transaction, but the contract can
only return funds to the original sender. The hosted prototype may run an
automation worker, but the contract does not depend on that worker for refund
eligibility.

### 7.5 Link an external wallet

```text
Authenticate with any active login method
-> connect external wallet
-> sign a domain-bound, nonce-bound challenge
-> verify signature
-> add wallet as a verified login/funding/withdrawal credential
```

Linking does not silently replace the canonical smart-account signer. Signer or
primary-address migration is a separate, higher-risk flow.

## 8. Payment states

### Direct payment

```text
Preparing -> Awaiting signature -> Submitted -> Confirmed | Failed
```

### Claim payment

```text
Draft
  -> Awaiting deposit
  -> Pending claim
      -> Claimed
      -> Expired -> Refunded
      -> Cancelled (only before deposit)
```

Deposited claims cannot be cancelled early in v1. This keeps contract behavior
predictable and prevents the sender from racing the recipient.

## 9. Screens

### Wallet home

- USDC balance.
- Send and receive actions.
- Pending incoming claims.
- Recent activity.
- Current username and abbreviated smart-account address.

### Send

- One recipient field: `Phone, email or @username`.
- Recipient resolution state.
- Amount in USDC.
- Claim expiry for unregistered phone/email.
- Final review with concrete recipient or escrow behavior.

### Claim

- Sender identity and amount.
- Expiry countdown.
- Verify the invited email.
- Sign in with Google/email OTP/Web3; passkey remains optional.
- Create or restore the fixed smart wallet.
- Claim confirmation and transaction receipt.

### Identity and wallets

- Username.
- Verified phones and emails.
- Fixed receiving smart account.
- Linked external wallets.
- Default withdrawal destination.

### Activity detail

- Direct or claim payment type.
- Amount and status.
- Alias displayed in redacted form where appropriate.
- Sender/recipient wallet.
- Transaction and explorer link.
- Expiry/refund information.

## 10. Success criteria

The prototype succeeds when a reviewer can complete both journeys without
copying a wallet address:

1. Registered Alice sends test USDC to registered Bob via `@bob`.
2. Alice sends test USDC to an unregistered email.
3. Bob opens the email, signs in without a mandatory passkey, restores his smart
   wallet and claims the payment.
4. A second unclaimed payment expires and refunds Alice.

## 11. Product copy constraints

Allowed:

> Send USDC globally using a phone number, email or username.

Required qualification:

> The prototype settles test USDC on Arc Testnet. It does not provide fiat
> conversion, bank withdrawals or remittance services.

Avoid:

- "Send cash to every country."
- "No KYC required."
- "Legally available worldwide."
- "Instant bank payout."
- Any use of Arc in the product name or username namespace.

## 12. Open product questions

1. What is the default claim expiry: 7, 14 or 30 days?
2. Should a sender be allowed to extend expiry after deposit?
3. Is a public searchable username directory desirable, or should lookup require
   an exact username?
