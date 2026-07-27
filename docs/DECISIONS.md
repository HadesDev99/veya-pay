# Decision log

## Accepted

### D-000 — VeyaPay is the selected hackathon product name

VeyaPay replaces the ClaimRail working codename. The preferred wordmark is
`veyapay`. The name remains subject to trademark, domain, social-handle and app
store clearance before any production launch.

### D-001 — Arc is infrastructure, not product identity

The product name, domain, username namespace and logo must not contain Arc.
Product copy may state that settlement runs on Arc Testnet.

### D-002 — USDC only

The hackathon scope ends at delivery of USDC. There is no fiat conversion,
banking payout, FX or remittance promise.

### D-003 — Three recipient aliases

Phone, email and username are supported. Phone/email may invite an unregistered
recipient. Username works only for an already registered identity.

### D-004 — Private personal aliases

Phone and email stay offchain and are stored encrypted. A plain hash is not
sufficient. Username is public.

### D-005 — Fixed receiving smart account

Each user has one stable receiving smart account protected by passkey/wallet
infrastructure. Username and verified private aliases resolve to this account.

### D-006 — Multiple linked external wallets

A user may link up to five external wallets. In v1 they prove ownership and act
as withdrawal destinations; they do not automatically control smart-account
funds.

### D-007 — Direct transfer for registered recipients

Registered recipients receive USDC directly. Escrow is reserved for unregistered
phone/email recipients.

### D-008 — No payment to an unregistered username

This prevents a later username registrant from stealing a pending payment.

### D-009 — Verifier-mediated claims for the prototype

After alias verification and wallet authentication, the backend signs a
short-lived authorization bound to claim ID and recipient wallet. This trust
assumption is explicit and may be revisited after the hackathon.

### D-010 — Expired claims refund only the sender

Anyone can trigger an expired refund, but the contract always pays the original
sender.

### D-011 — Multi-auth identity with optional passkey

Signer ownership below is superseded for the hackathon slice by D-012. The
identity-linking rules remain accepted.

VeyaPay identity is independent from its wallet signer. Google, email OTP, or a
verified external Web3 wallet authenticates one Dynamic user. A canonical
Dynamic-managed embedded EOA signs one fixed Circle modular smart account on Arc
Testnet. Passkey remains optional. Phone/SMS uses the same model only in Phase 2.

Credentials never auto-merge from matching PII. Linking requires an existing
authenticated session plus fresh proof, and an ordinary linked wallet never
silently replaces the canonical signer or primary receive address.

### D-012 — Backend-managed signer for the hackathon demo

For the Arc Testnet hackathon slice, Dynamic authenticates the VeyaPay identity
but does not authorize every transaction with a user signature. A
backend-managed service signer owns or is the authorized signer for each fixed
Circle modular smart account and signs only policy-approved payment intents.
This supersedes the signer-ownership part of D-011; its identity-linking rules
remain unchanged.

This is an explicitly custodial testnet trust model. The signing key must live
in a secret manager or KMS, never in the database, logs, or client. The signing
API must require a valid authenticated session, bind each intent to user,
operation, destination, token, amount, chain, expiry, and idempotency key, and
allow only the reviewed VeyaPay contract/function set. It must not expose an
arbitrary transaction or message-signing endpoint.

## Pending

- Trademark, domain, social-handle and app-store clearance for VeyaPay.
- Default claim expiration.
- Migration from the D-012 custodial signer to user-controlled signing.
- Resolver implementation: application-signed directory versus a later shared
  protocol.
