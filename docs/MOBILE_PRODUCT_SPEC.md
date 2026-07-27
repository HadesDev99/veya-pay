# VeyaPay mobile product specification

Status: proposed product source of truth for the mobile redesign.

This document defines the complete user-facing scope for the Expo application.
`SPEC.md` remains authoritative for hackathon scope and product invariants, while
`docs/TECHNICAL_SPEC.md` remains authoritative for protocol, wallet, API, and
contract behavior. If this document conflicts with either file, the narrower
security rule or the explicit rule in `SPEC.md` wins.

## 1. Product promise

VeyaPay lets a person send USDC to an email address or public `@username`.
A recipient who does not have a wallet can authenticate, receive a fixed smart
account managed by the VeyaPay backend for this Arc Testnet demo, and claim the
payment. If the payment expires, the sender can recover it.

The product should feel like sending money to a person, not operating a crypto
wallet.

## 2. Product principles

1. **People before addresses.** Lead with names, usernames, redacted aliases,
   amounts, and status. Put wallet addresses and transaction hashes in
   expandable technical details.
2. **One obvious next action.** Every screen has one primary action. Secondary
   actions must not compete with a payment or recovery action.
3. **Chain state is honest.** Never display a payment as complete until its
   authoritative state is known. Clearly distinguish processing, delivered,
   claimable, claimed, expired, and refunded.
4. **Retries never duplicate money movement.** Recovery repeats only the
   incomplete step and reconciles chain state before creating another
   transaction.
5. **Private aliases stay private.** Email and phone values never appear in
   calldata, events, public logs, push payloads, analytics, or screenshots shown
   on a locked device.
6. **Authentication is not wallet jargon.** The ordinary experience says
   "sign in", "preparing your wallet", and "receiving money". EOA, MSCA,
   bundler, paymaster, verifier, and EIP-712 belong in technical details.
7. **A clean session is a first-class journey.** Invitation recipients must be
   able to complete the flow without pre-existing app state or a passkey.
8. **Accessibility and recovery are release features.** Loading, empty, error,
   offline, expired, and partial-success states are designed alongside the
   happy path.
9. **Custody is disclosed honestly.** The hackathon app must not describe the
   backend-managed wallet as self-custody, non-custodial, or fully controlled by
   the user.

## 3. Users and primary jobs

### Sender

- Sign in and restore the same VeyaPay identity and receive wallet.
- See an accurate USDC balance.
- Send directly to a registered `@username`.
- Send safely to an email recipient who may not have a wallet.
- Know whether the recipient has received the payment.
- Recover an expired payment without support or database edits.

### Recipient

- Understand an invitation before signing in.
- Authenticate with the intended identity.
- Create or restore the same fixed backend-managed demo wallet.
- Claim once and see a clear receipt.
- Share a stable `@username` or receive profile for future payments.

### Returning user

- See pending actions immediately.
- Resume interrupted transactions.
- Review activity and proof on Arcscan.
- Control notification and privacy preferences.

## 4. Release priorities

### P0 — release-critical

P0 is the complete, reliable payment product and the hackathon demo path:

- App launch, authentication, logout, and wallet restoration.
- Google and email OTP authentication.
- External Web3 authentication only if it passes the identity and stable-wallet
  proof required by `SPEC.md`; otherwise it stays visibly unavailable.
- Username onboarding and verified email alias.
- Home, USDC balance, actionable pending items, and recent activity.
- Direct transfer to a registered `@username`.
- Email escrow deposit and invitation delivery.
- Receive/share profile.
- Deep-link invitation, clean-session authentication, and claim.
- Activity list and a canonical transaction-detail screen.
- Expired-claim refund.
- In-app Notification Center with unread badge.
- Profile, settings, privacy controls, and technical details.
- Deep-link recovery, offline handling, idempotent retry, reconciliation, and
  partial-success recovery.
- Accessible loading, empty, error, success, expired, and already-completed
  states for every flow.

### P1 — quality-complete release

P1 is part of the desired polished app, but it must not block proving P0:

- Push notifications with privacy-safe payloads.
- Biometric or device-level local unlock.
- Recent recipients and favorites.
- Activity search and filters.
- Shareable receipts.
- Payment-request link or QR.
- Vietnamese and English localization.
- Help, feedback, and support entry points.
- Privacy-safe product analytics and crash reporting.
- Maintenance and required-update states.

### P2 — explicitly deferred

- Real phone/SMS OTP.
- Contact import.
- Batch payout authoring on mobile.
- Multiple-token portfolio.
- Swap, bridge, cross-chain, fiat, bank, card, or on/off-ramp features.
- Merchant QR checkout.
- Scheduled or recurring payments.
- Tradable usernames.
- Custom passkey recovery or custom wallet cryptography.

## 5. Information architecture

### Main navigation

The authenticated app has three tabs:

1. **Home**
2. **Send**
3. **Activity**

Profile opens from the avatar in the Home header. Notifications open from the
bell in the same header. Claim, onboarding, transaction detail, receive, and
settings are stack flows above the tabs.

### Route model

The exact Expo Router filenames may differ, but the product routes are:

```text
/
/auth
/auth/email
/auth/otp
/onboarding/username
/onboarding/email
/home
/send/recipient
/send/amount
/send/review
/send/processing
/send/receipt
/receive
/claim/:id
/activity
/transaction/:id
/notifications
/profile
/settings/notifications
/settings/privacy
/settings/security
/technical-details
```

`/dev-spike` is development-only and must never be linked from production
navigation.

## 6. Global application states

The root experience resolves these states before showing an actionable payment
screen:

| State | User experience |
|---|---|
| Booting | Branded splash, no raw SDK messages |
| Signed out | Welcome and supported sign-in methods |
| Authenticating | Provider-specific progress and cancel/retry |
| Preparing wallet | Friendly progress with safe background retry |
| Exchanging session | Combined into wallet preparation, not exposed as a backend concept |
| Needs onboarding | Resume the first incomplete onboarding step |
| Ready | Main tabs and pending-action sync |
| Offline | Cached safe data, offline banner, no payment submission |
| Recovering | Reconcile incomplete local operations before enabling a duplicate action |
| Maintenance/update | Explain availability and preserve deep-link intent |
| Fatal configuration error | Friendly unavailable screen; technical detail available in dev builds |

An incoming claim deep link is retained through authentication, wallet
preparation, app restart, and onboarding, then resumed automatically.

## 7. Feature definitions

### 7.1 App launch and authentication

#### Welcome

- Brand, concise product promise, and privacy statement.
- Primary action: **Continue with Google**.
- Secondary action: **Continue with email**.
- External wallet under **Other ways to sign in** only when the path is proven.
- Terms and privacy links.

#### Email OTP

- Validated email field.
- Six-digit OTP input with paste, autofill, auto-advance, and keyboard support.
- Resend timer and change-email action.
- Explicit expired, incorrect, throttled, offline, and provider-error states.
- Never log the email or OTP.

#### Google

- Preserve and restore an interrupted claim intent.
- Handle cancel, provider error, wrong invited identity, and account switching.

#### Wallet provisioning

- One user identity restores one fixed Circle smart account backed by the
  backend-managed service signer.
- The user sees **Preparing your wallet**, not bridge or signer terminology.
- Timeout offers retry without creating a second wallet.
- Sign-out does not clear pending payment reconciliation data until it is safe.
- A normal payment confirmation must not trigger a wallet signature popup;
  backend signing starts only after the user confirms the concrete intent.

#### External Web3

- Domain-bound, purpose-bound, chain-bound, address-bound, single-use challenge.
- A linked method must restore the same VeyaPay user and primary smart account.
- An unproven path is hidden or labelled unavailable; it must not be a dead CTA.

### 7.2 Onboarding and identity

#### Username

- Lowercase `^[a-z0-9_]{3,20}$`.
- Debounced availability state: checking, available, unavailable, invalid.
- Preview as `@username`.
- Reserved names are rejected.
- Explain that the username is public and cannot be casually changed.

#### Email alias

- Show whether the authenticated email is already eligible as a verified alias.
- Otherwise send a verification link with expiry and resend controls.
- Deep link completes verification in the app.
- Manual link paste is a development/support fallback, not normal production UI.
- Completion returns to the exact interrupted onboarding or claim context.

#### Completion

- Confirmation screen with username and redacted verified email.
- A user may enter the app with deferred non-critical profile setup, but any
  capability requiring a missing verified alias must explain and route to the
  required step.

### 7.3 Home

Home answers: how much do I have, what can I do, and what needs attention?

- Greeting, notification bell with unread count, and profile avatar.
- USDC balance with refresh and hide/show control.
- Arc Testnet label that is visible but visually secondary.
- Primary quick actions: **Send** and **Receive**.
- **Needs attention** section:
  - payment ready to claim;
  - claim nearing expiry;
  - expired claim ready to refund;
  - invitation delivery failure;
  - transaction awaiting reconciliation;
  - incomplete identity setup.
- Recent activity with a route to the full list.
- Purposeful skeleton, zero-balance, new-user, offline, and load-error states.

Balance refresh must not imply transaction refresh if those operations have
different completion times.

### 7.4 Send to a username

The flow is recipient → amount → review → processing → receipt.

#### Recipient

- One field accepts `@username` or email and classifies it without exposing
  resolver terminology.
- Username lookup is exact.
- Show display name, username, avatar/initials, and a shortened address after
  verifying the signed resolution.
- Unknown username cannot silently become an email claim.
- Expired resolution is refreshed before signing.

#### Amount

- Large locale-aware USDC amount input.
- Available balance and maximum amount.
- Quick amounts may be offered.
- Reject zero, negative, excessive precision, malformed input, and insufficient
  balance before review.
- Show gas sponsorship honestly; never promise zero fees unless currently true.

#### Review

- Recipient, amount, transfer method, network, and finality expectation.
- Full concrete destination address available under **Technical details** before
  signing.
- Primary CTA includes amount: **Send 25 USDC**.
- Prevent accidental double tap.

#### Processing and receipt

- Show truthful steps: submitted, confirming, recorded.
- A timeout becomes **Still processing**, not failure.
- Receipt includes amount, recipient, time, status, and Arcscan.
- A record/index failure offers **Sync activity** and never repeats the transfer.

### 7.5 Send to an email

The flow shares recipient and amount patterns with direct send, then creates an
escrow claim.

- Validate the exact email without provider-specific dot/plus rewriting.
- Explain: the recipient authenticates to receive; the sender can recover the
  payment after expiry.
- Review shows amount, redacted recipient, expiry, and Arc Testnet.
- The client deposits only the prepared claim returned by the authenticated API.
- After deposit, invitation delivery is a separate recoverable step.
- **Resend invitation** never creates another claim or deposit.
- The receipt distinguishes:
  - deposited and invitation sent;
  - deposited but invitation delivery pending;
  - awaiting chain confirmation;
  - claimed;
  - expired and refundable;
  - refunded.

### 7.6 Receive and share profile

- Display the public `@username` prominently.
- QR encodes a VeyaPay payment/profile link, not a private claim token.
- Copy and native share actions.
- Share text clearly says USDC on Arc.
- Wallet address appears under **Other ways to receive** with a network warning.
- A user without a username is routed to create one.
- P1 request mode optionally adds an amount and note to a payment-request link.

### 7.7 Invitation and claim

#### Invitation landing

Before authentication, show:

- Amount.
- Redacted intended recipient.
- Expiration in absolute and relative form.
- Human explanation that VeyaPay prepares a custodial demo wallet on Arc
  Testnet.
- Primary action: **Sign in to receive**.

Do not lead with claim ID, wallet address, contract, or transaction hash.

#### Identity gate

- The intended recipient identity must be verified.
- A mismatched signed-in identity cannot continue. Offer **Switch account**.
- Claim token is kept out of logs, analytics, error strings, and push payloads.
- Missing, invalid, used, and expired links have distinct recovery messages.

#### Claim processing

- Prepare/restore wallet.
- Verify recipient authorization.
- Submit or relay the authorized claim according to the technical design.
- Display a single progress experience while preserving internal idempotency.
- Reopening the same link reconciles status and shows the existing receipt.
- A claim can settle only once.

#### Claim receipt

- Success amount and destination identity.
- Updated balance.
- Arcscan link.
- Share receipt and go to Home.
- Technical details are secondary.

### 7.8 Activity and transaction detail

#### Activity list

- Chronological direct transfers and claim payments.
- Clear incoming/outgoing direction and signed amount.
- Display alias or shortened counterparty safely.
- Status pill:
  - Processing
  - Waiting for recipient
  - Received
  - Ready to refund
  - Refunding
  - Refunded
  - Needs attention
  - Failed before funds moved
- Pull to refresh, pagination, empty state, and offline cached state.
- P1 filters: all, incoming, outgoing, pending, completed.
- P1 search never sends raw private aliases to analytics.

#### Canonical transaction detail

Notifications, Home pending cards, receipts, and Activity rows all open the same
detail model.

- Amount and direction.
- Recipient/sender display.
- Status and event timeline.
- Created, expiry, claimed, or refunded time as applicable.
- Available action: resend invitation, sync, claim, refund, or view proof.
- Arcscan links for deposit, settlement, direct transfer, and refund.
- Expandable technical detail:
  - shortened/full addresses;
  - transaction hashes;
  - chain claim ID;
  - verified resolution/authorization metadata without private aliases or tokens.

### 7.9 Refund

- Available only to the recorded sender after authoritative expiry.
- Detail screen explains why and where funds return.
- Confirmation includes amount and sender wallet.
- Prevent double submit.
- Reconcile before retry after timeout or app restart.
- Success updates Home, Activity, notifications, and transaction detail.
- Early, already-claimed, already-refunded, and RPC/indexing errors are distinct.
- Refund always returns to the sender recorded in the contract.

### 7.10 Notifications

#### Notification Center

- Open from the Home bell.
- Unread badge.
- Group by recent and earlier.
- Mark one or all as read.
- Pull to refresh and pagination.
- Tapping opens the canonical transaction detail or required recovery action.
- The current authoritative payment state overrides stale notification copy.

#### Required in-app events

| Audience | Event | Destination |
|---|---|---|
| Sender | Direct transfer confirmed | Transaction detail |
| Sender | Escrow deposit confirmed | Transaction detail |
| Sender | Invitation delivered | Transaction detail |
| Sender | Invitation delivery failed | Resend action |
| Sender | Recipient claimed | Claimed receipt |
| Sender | Claim nearing expiry | Transaction detail |
| Sender | Claim ready to refund | Refund confirmation |
| Sender | Refund confirmed | Refunded receipt |
| Recipient | New payment invitation | Claim |
| Recipient | Claim nearing expiry | Claim |
| Recipient | Claim confirmed | Received receipt |
| User | Transaction requires reconciliation | Recovery action |
| User | Username or email verified | Profile |

#### Push notifications

- P1 uses privacy-safe generic copy on the lock screen.
- Push payload contains an opaque notification/event ID, never an email, wallet
  address, claim token, authorization, or sensitive amount by default.
- Opening a push fetches current authenticated data from the API.
- Permission request occurs after value is demonstrated, not at first launch.
- Settings support payment, expiry/refund, security, and product categories.

Email remains the required delivery channel for recipients who may not have the
app.

### 7.11 Profile, settings, and security

#### Profile

- Avatar or initials, display name, `@username`, and redacted verified email.
- Receive profile/share action.
- Wallet address under technical information.
- Explicit Arc Testnet label.

#### Settings

- Notifications and push categories.
- Language when localization ships.
- Hide balance and lock-screen privacy.
- Local biometric unlock when supported.
- Help, feedback, privacy policy, terms, version, environment, and sign out.

#### Security

- List linked authentication methods when the backend supports trustworthy
  linkage.
- Adding/revoking a method requires a fresh authenticated proof.
- Account merging never occurs only because two methods expose the same email.
- A future migration from backend-managed to user-controlled signing is a
  separate reviewed feature.
- Destructive account actions require confirmation and an explicit backend
  retention/deletion policy before being exposed.

### 7.12 Help and operational UX

- Contextual support entry from errors and Settings.
- Copyable non-sensitive diagnostic ID.
- Never ask the user to share OTP, private key, full claim link, or claim token.
- Maintenance mode preserves incoming deep-link intent.
- Required update explains why and resumes intent after update.
- Faucet/test USDC help is available only in a clearly labelled demo/developer
  surface.

## 8. Shared interaction and visual requirements

### Design system primitives

- Semantic color, spacing, radius, typography, elevation, and motion tokens.
- Screen, header, button, icon button, text field, OTP input, amount input.
- Balance card, recipient chip, transaction row, status pill, timeline.
- Inline alert, banner, skeleton, empty state, bottom sheet, confirmation,
  receipt, and expandable technical detail.
- Button variants: primary, secondary, ghost, and destructive.
- Minimum touch target 44 by 44 points.

### Motion and haptics

- Motion communicates state change; it never hides transaction status.
- Respect reduced-motion settings.
- Haptic feedback for deliberate confirmation, success, and recoverable error.
- Celebration is reserved for completed receipt states.

### Copy

- One UI language per locale; do not mix Vietnamese product copy with English
  navigation labels.
- Prefer "send", "receive", "waiting", "expired", and "refund".
- Do not use "resolve", "bridge", "relay", "user operation", "claim ID", or
  "EIP-712" outside technical details.
- Never say a payment failed when it may still be confirming.

## 9. Error and recovery matrix

Every money-moving flow must implement these cases:

| Condition | Required behavior |
|---|---|
| Validation fails before submission | Inline correction; no API or chain mutation |
| API prepare fails | Retry prepare; no payment exists |
| User rejects signing | Return to review with inputs intact |
| Submission times out | Mark processing and reconcile by operation/claim/tx identity |
| Chain confirms but API record fails | Show funds moved; retry record only |
| Deposit confirms but email fails | Show funds secured; retry notification only |
| App closes during processing | Restore operation and reconcile on launch |
| Duplicate tap/retry | Idempotent response or existing receipt |
| Claim link used twice | Show existing terminal state |
| Claim expires during flow | Stop authorization and show refund state |
| Refund races with claim | Chain-authoritative terminal state wins |
| Session expires | Re-authenticate and resume intent without repeating payment |
| Offline before mutation | Block submit and preserve inputs |
| Offline after submission | Preserve processing state and reconcile when online |

Error UI has a plain-language summary, safe next action, and optional copyable
diagnostic ID. Raw provider, database, RPC, or contract errors are not shown
verbatim in production.

## 10. Privacy and security acceptance

- No private email/phone in calldata, events, public logs, analytics, crash
  reports, notification payloads, or technical screenshots.
- Client UI redacts another person's private alias except where the current user
  must enter or confirm it.
- No OTP, claim token, recipient authorization, session cookie, or private key is
  logged or copied into analytics.
- Direct transfers use only a locally verified, unexpired signed resolution.
- Wrong recipient identity cannot authorize a claim.
- Claim and refund are mutually exclusive terminal outcomes.
- Refund returns to the recorded sender.
- Backend signing accepts only authenticated, amount/destination-bound,
  expiring, idempotent, allowlisted intents; the mobile client cannot request an
  arbitrary signature or transaction.
- User-facing trust copy labels this architecture `Custodial demo · Arc
  Testnet` and does not claim self-custody/non-custody.
- Sensitive screens are obscured in app-switcher previews when the platform
  implementation is available.
- External URLs are allowlisted; Arcscan links are derived from validated hashes.

## 11. Accessibility and quality bar

- Supports screen readers with meaningful labels and reading order.
- Supports dynamic text without clipping primary actions or amounts.
- Meets WCAG AA contrast for ordinary text and controls.
- Status is never communicated only through color.
- OTP and amount inputs work with paste, hardware keyboard, and relevant
  platform autofill.
- All interactive controls have disabled, pressed, focus, loading, and error
  states.
- Safe-area, keyboard avoidance, small-screen, and large-screen layouts are
  verified on both iOS and Android targets.
- Dates, decimal separators, relative time, and currency formatting are
  locale-aware.
- Lists remain responsive with realistic activity and notification volumes.
- Development diagnostics and `/dev-spike` are absent from release navigation.

## 12. Observability and analytics

P1 analytics is event-oriented and privacy-safe:

- auth method started/completed/failed;
- onboarding step completed;
- send step reached;
- transfer submitted/confirmed/recovered;
- invitation delivery state;
- claim opened/authenticated/confirmed;
- refund offered/submitted/confirmed;
- notification opened;
- recovery path used.

Events use opaque internal IDs and categorical error codes. They do not include
raw aliases, wallet addresses, transaction calldata, tokens, OTPs, notes, or
free-form error strings.

Operational proof remains separate from product analytics: Arcscan transaction
links and server-side redacted reconciliation metrics prove payment behavior.

## 13. Screen inventory

The complete design set should cover at least:

1. Splash/boot
2. Welcome
3. Email entry
4. OTP verification
5. Wallet preparation
6. Username onboarding
7. Email verification
8. Onboarding completion
9. Home — funded
10. Home — new/zero balance
11. Home — needs attention
12. Send recipient
13. Send amount
14. Direct-transfer review
15. Email-payment review
16. Processing
17. Direct-transfer receipt
18. Email-payment receipt
19. Receive/share
20. Claim invitation
21. Claim identity mismatch
22. Claim preparation/processing
23. Claim receipt
24. Claim expired/refunded
25. Activity list
26. Activity empty/error/offline
27. Transaction detail — direct
28. Transaction detail — pending claim
29. Transaction detail — claimed
30. Refund confirmation
31. Refund receipt
32. Notification Center
33. Notifications empty/error
34. Profile
35. Notification settings
36. Privacy/security settings
37. Technical details
38. Global offline/recovery
39. Maintenance/required update
40. Help/support

Variants for loading, validation, retry, partial success, and terminal states are
part of each screen, not optional extra screens.

## 14. Definition of Done

### Functional proof

- A new user signs in with Google without a required passkey and restores the
  same user and smart account after logout/login.
- A new user signs in with email OTP without a required passkey and restores the
  same user and smart account after logout/login.
- Every advertised auth method completes one sponsored Arc Testnet transaction.
- A user registers a username and verifies an email in the mobile flow.
- A sender resolves a registered username, reviews the concrete address, sends
  USDC, and opens the matching Arcscan proof.
- A sender deposits USDC for a new email, receives a real delivery result, and
  can resend only the invitation.
- A clean device/session opens the invitation, authenticates the intended
  recipient, creates/restores the wallet, claims once, and opens Arcscan proof.
- A wrong identity cannot claim.
- An expired claim refunds to the recorded sender and cannot be claimed or
  refunded twice.
- Home, notifications, Activity, and transaction detail converge on the same
  terminal state without database edits.

### Recovery proof

- Kill/relaunch is tested during direct transfer, deposit, claim, and refund.
- Network loss is tested before and after submission.
- API record failure after chain confirmation does not duplicate payment.
- Invitation delivery failure after deposit does not duplicate escrow.
- Duplicate button taps and repeated deep-link opens are safe.
- Stale notification state refreshes to authoritative transaction state.

### Privacy and UX proof

- No email is present in transaction input, events, public logs, push payloads,
  or analytics.
- Production UI contains no SDK/session/cookie/EOA/MSCA diagnostic panels.
- Every screen inventory item has loading, empty/error, and accessibility review
  where applicable.
- Critical flows pass on a small iPhone-sized device and a representative
  Android device with keyboard and large-text testing.
- Another person can complete direct send, clean-session claim, and refund
  without private guidance.

### Release proof

- Mobile uses a public HTTPS API and no manual database edits.
- Deep links survive auth and app restart.
- App icon, splash, version, environment, privacy/terms links, and production
  error handling are present.
- Typecheck and platform release builds pass.
- Live Arc Testnet hashes are recorded for direct transfer, deposit, claim, and
  refund.

Passing local build or unit tests alone does not satisfy this Definition of
Done.
