# Security and privacy specification

## 1. Security goals

1. A phone number or email address must never appear in public chain data.
2. Knowledge of a username alone must never authorize a claim.
3. Knowledge of a claim URL alone must not be sufficient to steal a payment.
4. Linking an external wallet must not automatically grant spending authority.
5. A compromised notification channel must not recover an existing wallet by
   itself.
6. The backend signer must not be able to execute arbitrary calls outside the
   authenticated payment-intent policy.

## 2. Threat model

### Alias enumeration

An attacker attempts to discover registered phone numbers or emails at scale.

Mitigations:

- Never expose raw aliases or plain hashes onchain.
- Encrypt raw aliases at rest.
- Use a server-keyed blind index for equality lookup.
- Require authentication for private alias resolution.
- Rate-limit by account, IP, device and risk score.
- Return minimally distinguishable responses where practical.
- Monitor sequential phone/email enumeration patterns.

`SHA256(phone)` is not sufficient because the phone-number search space is
small enough to brute-force.

### Username squatting

An attacker registers a username after learning that a payment was intended for
it.

Mitigation: an unregistered username cannot receive escrow. Username payments
are direct transfers to an address resolved before confirmation.

### Homograph and impersonation

Mitigations:

- ASCII-only usernames in v1.
- Show display name, avatar, username and abbreviated address together.
- Warn for recently created accounts.
- Reserve system and brand-like names.

### Claim-link theft

Forwarded email, SMS interception, or device link-history access exposes a claim URL.

Mitigations:

- Claim URL contains an opaque identifier, not a bearer withdrawal secret.
- Require fresh verification of the original phone/email.
- Bind authorization to a recipient wallet and short deadline.
- Require a fresh authenticated user intent bound to the verified alias,
  recipient smart account, claim ID, amount, chain, and short deadline before
  the backend signs the claim transaction.
- Make authorizations single-use.

### SIM swap and email takeover

Mitigations:

- Phone/email verification can authorize only a new pending claim addressed to
  that alias.
- It cannot independently change signer policy or recover unrelated old funds.
- High-risk alias changes receive a cooldown and notifications.
- Existing testnet wallet restoration uses the immutable local-user-to-MCSA
  mapping; production recovery is not claimed in v1.

### Linked-wallet compromise

Mitigations:

- Linked wallets default to `canControlFunds = false`.
- Withdrawal requires a fresh authenticated, destination-bound backend intent.
- New withdrawal destinations can have a cooldown.
- Notify all verified channels on link/unlink events.

### Resolver compromise

Mitigations:

- Signed, expiring, versioned resolution responses.
- Display the resolved concrete address before signing.
- Direct payment transaction is addressed to the concrete wallet, not a mutable
  username string.
- Separate resolver and claim-verifier keys.
- Hardware-backed production key management is required beyond the hackathon.

### Backend signer compromise

The D-012 backend signer can move funds from accounts it controls, so the
hackathon architecture is explicitly custodial.

Mitigations:

- Keep signer material in a secret manager/KMS-backed service, never in DB,
  logs, client bundles, analytics, or error payloads.
- Expose typed operations only; reject arbitrary messages, calldata, raw
  transactions, contracts, tokens, chains, and function selectors.
- Bind each intent to user, source account, destination, token, atomic amount,
  chain, operation, expiry, and idempotency key.
- Check authentication, authorization, policy, and idempotency atomically before
  signing; reconcile retries before another submission.
- Rate-limit and audit accepted/rejected signing attempts without private alias
  data.

### Verifier compromise

The verifier can authorize pending claims and is therefore trusted in v1.

Mitigations:

- Verifier signature binds claim ID, recipient, nonce and deadline.
- Contract records used claims.
- Rotate verifier through a time-delayed administrative process in production.
- No contract function lets the verifier choose a different amount or sender.
- Document this trust assumption explicitly in the demo.

## 3. Data classification

| Data | Classification | Storage |
|---|---|---|
| Phone/email | Sensitive PII | Encrypted offchain |
| Alias blind index | Sensitive derived data | Offchain only |
| Username | Public | Database, optionally onchain later |
| Smart-account address | Public | Database and chain |
| Linked-wallet address | Public chain data, private association | Database |
| Claim ID | Public opaque identifier | Database and chain |
| Amount/status/transactions | Public chain data | Chain and indexed database |

The UI must tell users that transaction amounts and wallet addresses are public
even though the phone/email mapping is private.

## 4. Secrets

- OTPs: short-lived, hashed at rest, attempt-limited and single-use.
- Magic links: short-lived and single-use.
- Session tokens: secure, HTTP-only cookies where applicable.
- Alias encryption keys: separate from application database credentials.
- Blind-index key: separate from encryption key.
- Resolver/verifier signing keys: separate roles and rotation paths.
- No secrets in frontend bundles, repository history or transaction calldata.

## 5. Smart-contract administration

Hackathon preference: immutable verifier configuration if practical.

If upgradeability or verifier rotation is included:

- use a multisig administrator;
- use a time delay;
- emit configuration-change events;
- provide no arbitrary token withdrawal function;
- document upgrade trust prominently.

## 6. Privacy acceptance criteria

- Searching chain history cannot reveal a recipient phone/email.
- A database leak without encryption keys does not reveal raw aliases.
- A claim URL opened in another session cannot claim without alias verification.
- An unregistered username cannot accumulate funds.
- Linking a wallet does not allow it to spend smart-account funds.
- Logs and analytics redact phone/email values.

## 7. Out of scope for hackathon security claims

- Formal contract verification.
- Independent smart-contract audit.
- Production key ceremonies.
- Full sanctions/KYC/AML program.
- Trustless phone-number verification.
- Protection against compromise of the user's email/telecom provider.

The demo must be described as a custodial Arc Testnet prototype. It must not be
described as self-custody, non-custodial, production-ready custody, or
production remittance infrastructure.
