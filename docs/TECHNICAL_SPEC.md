# Technical specification

## 1. Architecture

```text
Mobile client
├── Dynamic auth: Google / email OTP / external Web3
├── Alias input and recipient review
└── Authenticated payment intent
          │
          ▼
Application API
├── User and alias directory
├── OTP / magic-link verification
├── Signed resolution attestations
├── Signed claim authorizations
├── Intent policy + idempotency
├── Backend signing service
└── Notification delivery
          │
          ▼
Arc Testnet
├── Fixed Circle modular smart account per VeyaPay identity
├── USDC settlement
└── ClaimEscrow contract
```

## 2. Suggested implementation stack

- Mobile client: Expo, React Native, and TypeScript.
- Backend: Next.js route handlers used as an API-only service.
- Database: Postgres.
- Authentication: Dynamic Google, email OTP, or external EVM wallet. Dynamic's
  verified user identifier maps to one local VeyaPay user.
- Wallet: a backend-managed service signer owns or is authorized for each fixed
  Circle Modular Smart Account on Arc Testnet. Dynamic is authentication only;
  passkey is not a mandatory login or transaction-signing gate.
- Chain client: Viem.
- Contracts: Solidity and Foundry.
- Email: Resend, Postmark or equivalent.
- SMS: deferred. Phone OTP is Phase 2 and must not appear as a real hackathon
  capability before abuse, privacy, delivery, and SIM-swap controls exist.
- Deployment: any managed apps/api/runtime platform suitable for the hackathon.

The D-012 integration must first prove Google or email authentication, stable
smart-account restoration, and one policy-approved backend-signed Arc Testnet
transaction. This is a custodial testnet architecture and must not be presented
as production custody or user-controlled signing.

## 3. Domain entities

### User

```ts
type User = {
  id: string;
  dynamicUserId: string | null;
  username: string | null;
  displayName: string;
  primaryWalletId: string | null;
  createdAt: Date;
};
```

`User` is the VeyaPay identity and must not be keyed by an email, phone number,
or wallet address. Authentication credentials and settlement wallets are
separate records so one person can add or revoke a login method without silently
changing the address that receives funds.

### Auth identity

```ts
type AuthIdentity = {
  id: string;
  userId: string;
  provider: "google" | "email_otp" | "external_wallet" | "passkey";
  providerSubject: string; // Google/Dynamic subject or normalized wallet address
  verifiedAt: Date;
  revokedAt: Date | null;
};
```

`providerSubject` is unique per provider. Email is never the Google identity
primary key; use the verified provider subject. A new credential may be linked
only from an authenticated session with fresh proof. Never merge accounts only
because two providers return the same email or phone value.

### Alias

```ts
type Alias = {
  id: string;
  userId: string;
  type: "email" | "phone";
  encryptedValue: string;
  blindIndex: string;
  redactedValue: string;
  verifiedAt: Date | null;
  revokedAt: Date | null;
};
```

Username is stored separately because it is public and uniquely indexed.

### Wallet

```ts
type Wallet = {
  id: string;
  userId: string;
  address: `0x${string}`;
  kind: "service_eoa" | "dynamic_eoa" | "circle_msca" | "external_eoa" | "passkey_msca";
  label: string | null;
  canLogin: boolean;
  isCanonicalSigner: boolean;
  isPrimaryReceive: boolean;
  canWithdrawTo: boolean;
  canControlFunds: boolean;
  verifiedAt: Date;
  revokedAt: Date | null;
};
```

This target `Wallet` entity supersedes the current `LinkedWallet`-only model.
The migration replaces implicit `User.smartAccountAddress` ownership with
explicit wallet roles:

- exactly one active `circle_msca` is the primary receive address;
- exactly one backend-managed signer owns or is authorized for that MSCA during
  the D-012 hackathon slice;
- external wallets may authenticate, fund, or receive, but do not silently gain
  authority over an existing MSCA;
- changing from service signing to user signing is an account migration, not an
  ordinary credential link.

### Claim payment

```ts
type ClaimPayment = {
  id: string;
  chainClaimId: `0x${string}`;
  senderAddress: `0x${string}`;
  aliasType: "email" | "phone";
  encryptedAlias: string;
  aliasBlindIndex: string;
  amountAtomic: string;
  expiresAt: Date;
  status: "awaiting_deposit" | "pending" | "claimed" | "expired" | "refunded";
  recipientAddress: `0x${string}` | null;
  depositTxHash: `0x${string}` | null;
  settlementTxHash: `0x${string}` | null;
};
```

## 4. Alias canonicalization

### Email

- Trim surrounding whitespace.
- Lowercase the domain.
- Do not apply provider-specific dot or plus-address normalization.
- Verify by sending a one-time challenge to the exact address.

### Phone

- Parse and store in E.164 format.
- Require an explicit country selection if parsing is ambiguous.
- Verify with an expiring OTP.

### Username

```regex
^[a-z0-9_]{3,20}$
```

- Normalize to lowercase before uniqueness checks.
- Reject reserved names.
- Exact lookup only for v1.

## 5. Resolver

### Registered alias resolution

The authenticated resolver returns a short-lived signed response:

```ts
type Resolution = {
  aliasType: "email" | "phone" | "username";
  displayAlias: string;
  displayName: string;
  username: string | null;
  recipient: `0x${string}`;
  accountCreatedAt: string;
  version: number;
  expiresAt: number;
  signature: `0x${string}`;
};
```

The signature is EIP-712 and binds alias type, canonical alias commitment,
recipient, version and expiration. The client must show the concrete recipient
address before signing the transfer.

### Unregistered resolution

- Email/phone: return `claimable_unregistered` without revealing whether the
  alias belongs to another private account outside the authenticated policy.
- Username: return `not_found`; no claim is allowed.

## 6. Claim authorization

After the recipient verifies the original alias and authenticates the destination
wallet, the verifier signs:

```solidity
struct ClaimAuthorization {
    bytes32 claimId;
    address recipient;
    uint64 deadline;
    uint256 nonce;
}
```

The contract verifies the EIP-712 signature from an authorized verifier. The
authorization is single-use because `claimId` can settle only once.

This design is intentionally verifier-mediated for the hackathon. A future
version may replace email verification with a cryptographic proof, but that is not
required for v1.

## 7. ClaimEscrow contract

### Storage

```solidity
enum ClaimStatus { None, Pending, Claimed, Refunded }

struct Claim {
    address sender;
    uint128 amount;
    uint64 expiresAt;
    ClaimStatus status;
}

mapping(bytes32 claimId => Claim claim) public claims;
```

No phone number, email, username or unsalted alias hash is stored onchain.

### Interface

```solidity
interface IClaimEscrow {
    function createClaim(
        bytes32 claimId,
        uint128 amount,
        uint64 expiresAt
    ) external;

    function claim(
        bytes32 claimId,
        address recipient,
        uint64 authorizationDeadline,
        uint256 authorizationNonce,
        bytes calldata verifierSignature
    ) external;

    function refundExpired(bytes32 claimId) external;
}
```

### Required invariants

1. `claimId` is globally unique.
2. Amount is transferred into escrow atomically with claim creation.
3. Only a valid verifier authorization can release a pending claim.
4. A claim can settle or refund exactly once.
5. Refund always returns to the recorded sender.
6. Claim is impossible at or after expiry.
7. Refund is impossible before expiry.
8. Contract administrators cannot withdraw claim balances.

### Events

```solidity
event ClaimCreated(bytes32 indexed claimId, address indexed sender, uint256 amount, uint64 expiresAt);
event ClaimSettled(bytes32 indexed claimId, address indexed recipient, uint256 amount);
event ClaimRefunded(bytes32 indexed claimId, address indexed sender, uint256 amount);
```

## 8. Suggested API

```text
POST   /v1/aliases/resolve
POST   /v1/aliases/email/start-verification
POST   /v1/aliases/email/complete-verification
POST   /v1/aliases/phone/start-verification
POST   /v1/aliases/phone/complete-verification

POST   /v1/usernames
GET    /v1/usernames/:username

POST   /v1/linked-wallets/challenge
POST   /v1/linked-wallets/verify
DELETE /v1/linked-wallets/:id

POST   /v1/claims/prepare
POST   /v1/claims/:id/notify
POST   /v1/claims/:id/verify-recipient
POST   /v1/claims/:id/authorize
GET    /v1/claims/:id
```

The backend prepares transactions but does not sign on behalf of users.

## 9. Direct transfer behavior

Registered-recipient transfers do not pass through ClaimEscrow:

```text
resolve alias
-> verify signed resolution
-> show recipient
-> user signs USDC transfer to concrete smart account
-> index receipt
```

This avoids unnecessary contract risk and escrow latency.

## 10. Wallet changes

The receiving Circle smart-account address is fixed per VeyaPay identity, not
per login method. Google, email OTP, Web3, and an optional passkey must restore
the same local user and the same primary receive address after they have been
explicitly linked.

Dynamic authentication establishes the user identity and a VeyaPay session. It
does not produce the transaction signature in D-012. The mobile client submits a
typed payment intent; the backend validates policy, signs through its managed
service signer, and sends the Circle user operation through the
bundler/paymaster.

The signing boundary must satisfy all of the following:

- signer material lives only in a secret manager/KMS-backed signing service and
  never enters the database, logs, analytics, error payloads, or mobile bundle;
- there is no arbitrary message, calldata, or raw-transaction signing endpoint;
- every intent is bound to authenticated user ID, operation, source account,
  destination, token, atomic amount, chain ID, expiry, and idempotency key;
- only reviewed VeyaPay contracts, tokens, and function selectors are allowed;
- authorization and idempotency are checked atomically before signing;
- retries reconcile the known operation/transaction before creating another
  signature or submission;
- every accepted or rejected signing attempt emits a non-sensitive audit record.

An external wallet used for signup may authenticate the Dynamic user, but it
does not become the Circle-account signer. VeyaPay must restore the fixed
`userId -> primary MSCA` mapping and must not derive a new account from the first
connected wallet on each login. All additional wallets are linked records until
an explicit migration to user-controlled signing exists.

If address migration is introduced later, it must include:

- explicit current-account and destination authorization;
- proof of control of the new wallet;
- notifications to verified channels;
- a cooldown;
- a monotonically increasing resolver version;
- re-review of scheduled payments.

## 11. Indexing and reconciliation

The application indexes escrow events and direct-transfer receipts. Database
status is a projection; onchain state is authoritative for deposited, claimed and
refunded claims.

Every state transition handler must be idempotent by transaction hash and log
index.

## 12. Test plan

### Contract tests

- Create a valid claim.
- Reject duplicate claim IDs.
- Reject zero amount and invalid expiry.
- Settle with valid verifier signature.
- Reject invalid recipient or expired authorization.
- Reject replayed authorization.
- Reject settlement after expiry.
- Refund after expiry.
- Reject early and duplicate refunds.
- Confirm administrator cannot withdraw escrow balances.

### Integration tests

- Google signup creates one local user mapping and one Circle smart account.
- Google logout/login restores the same local user and smart account without a
  signature prompt.
- Email OTP signup works without passkey and restores the same addresses.
- External-wallet login consumes a domain-bound challenge once and cannot replay
  it across users, addresses, purposes, chains, or expiry.
- Explicitly linking Google/email/Web3 credentials restores one identity and
  does not create a second primary wallet.
- Concurrent attempts cannot link one provider subject or external wallet to
  two users.
- Existing passkey users retain access throughout dual-read migration.
- Every enabled auth path sends one policy-approved backend-signed Arc Testnet
  transaction without a user signature prompt and has a successful Arcscan
  receipt.
- Signing rejects replay, cross-user intent reuse, modified amount/destination,
  wrong chain, expiry, and non-allowlisted target/function requests.
- Concurrent duplicate requests produce at most one money movement.
- Registered username resolves and receives direct transfer.
- Unregistered username cannot create a claim.
- Unregistered email creates escrow and receives invitation.
- Wrong email session cannot authorize claim.
- Verified recipient creates a wallet and claims.
- Existing-wallet recipient signs ownership and claims.
- Expired claim refunds sender.
- Indexer recovers correctly after duplicate webhook delivery.
