# VeyaPay product roadmap

This roadmap starts after the ARC Hackathon submission. It treats the current
M1–M8 application as a proven interaction prototype—not as production financial
infrastructure.

Persistent planning copy:
[VeyaPay — Product Roadmap on Notion](https://app.notion.com/p/3a2f629c62e681faa939e37262c331af).

## Product thesis

VeyaPay should become the recipient layer for stablecoin payments: a sender can
commit value before the recipient has a wallet, while the recipient's private
identifier stays offchain and the final destination remains user-controlled.

The next product wedge should be payout campaigns for small teams. Batch email
payouts already exist in the prototype, the user and operational value are easy
to explain, and the workflow exercises the same reliability foundations needed
by a future agent platform.

Authentication is separate from transaction signing. The hackathon onboarding
accepts Google, email OTP, or an external Web3 wallet, maps linked credentials
to one VeyaPay identity, and restores one Circle smart account controlled by the
D-012 backend signer. This is a custodial Arc Testnet bridge architecture;
migration to user-controlled signing remains the post-hackathon destination.
Phone OTP stays in P4.

## Sequence

### P0 — Close the hackathon release

Goal: submit a repeatable, honest Arc Testnet demo before expanding scope.

- Approve the final visual direction and deck.
- Prove Google or email → authenticated intent → D-012 backend signer → Circle
  smart account → one sponsored Arc Testnet transaction without a signature
  popup.
- Add Google, email OTP, and external-wallet login only after the spike proves
  that linked methods restore the same identity and smart-account address.
- Record the three-minute M3/M4/M5 journey from clean sessions.
- Freeze the release and re-check public links, privacy boundaries, and VPS
  health.
- Keep phone/SMS, fiat, multi-chain, and x402 out of the critical path.

Exit gate: another person can sign in without being forced to create a passkey
or approve every transaction signature, run the demo, and inspect its Arcscan
proof without private guidance. The UI and pitch label the wallet model as a
custodial Arc Testnet demo.

### P1 — Reliability foundation

[Notion program card](https://app.notion.com/p/3a2f629c62e68179ac54ff2ba4fe073b)

Goal: make the database, notifications, and operational state converge on the
chain without manual repair.

- Reorg-aware event indexer with resumable cursors and idempotent event writes.
- Canonical Activity/claim projections sourced from chain events.
- Durable email/webhook outbox with retry, dedupe, and dead-letter handling.
- Request-level idempotency for every payment mutation.
- Redacted logs, index-lag/RPC/delivery metrics, alerts, backup and restore
  drills.

Reuse the existing
[indexer ticket](https://app.notion.com/p/39ff629c62e681509a38c727e550c43a)
instead of creating a competing implementation card.

Exit gate: projection rebuild, restart, RPC failure, and retry tests produce no
missing or duplicate payment; M3/M4/M5 still pass after a database restore.

### P2 — Payout campaigns and team workspace

[Notion program card](https://app.notion.com/p/3a2f629c62e6815197abf4ec6311e2a7)

Goal: turn the existing batch payout into a workflow a small business or
community operator can use safely.

- Workspace roles, campaign draft/review/approval, caps, and audit log.
- Per-recipient delivery/claim/refund states with safe row-level retry.
- Redacted exports, completion webhooks, and chain-reconciled reporting.
- Validate with 3–5 design partners before building organization breadth.

Exit gate: a 100-recipient test campaign completes without double deposits;
failed rows recover without database edits, and totals reconcile to the chain.

### P3 — Agent payment platform

[Notion program card](https://app.notion.com/p/3a2f629c62e6813aac7ecd08b863dae6)

Goal: let software agents initiate recipient payments under explicit owner
policies without giving private keys to VeyaPay.

- Workspace/agent API keys with rotation and immediate revoke.
- Per-transaction/day limits, allowlists, pending caps, and expiry policy.
- Mandatory idempotency keys, versioned TypeScript SDK, signed webhooks, and
  usage/audit views.
- Keep the agent private key in the agent client process.

The existing
[x402 spike](https://app.notion.com/p/39ff629c62e681fca379ca41ed8626e7)
proved technical feasibility on Arc, but Phase 2 stays parked until the ordinary
API-key flow is reliable and its threat model has been reviewed.

Exit gate: a new agent can self-onboard, send one claim, receive a webhook, and
survive retries without support or duplicate escrow deposits.

### P4 — Recipient experience

[Notion program card](https://app.notion.com/p/3a2f629c62e681758b87d6f755f2cffc)

Goal: make receiving and requesting payments useful beyond one invitation.

- Recipient inbox and payment-request links.
- Guided multi-claim flow and verified destination management.
- Notification preferences and unsubscribe controls.
- Add SMS only after canonicalization, abuse prevention, privacy review, and
  user research prove it is worth operating.

Exit gate: mobile invitation-open → verification → claim completion improves in
measured usability tests without weakening claim-link isolation or wallet proof.

### P5 — Mainnet readiness gate

[Notion program card](https://app.notion.com/p/3a2f629c62e68199bc21e9cb505a653e)

This is a gate, not a growth feature. It begins during P1 and blocks any real
money launch until all exit criteria are met.

- External contract review and critical/high finding closure.
- Verifier/relayer/passkey/agent threat model and key rotation.
- Reconciliation, financial reporting, monitoring/SLOs, incident response,
  backup/restore, and circuit breakers.
- Privacy retention/deletion policy and legal review for the selected market.

Exit gate: liabilities and statuses reconcile to chain, restore and incident
tabletop drills pass, and a named owner can execute rollback/circuit-breaker
procedures.

## Portfolio rules

- Finish P1 before building P2, P3, or P4 in depth.
- Choose one wedge after P1: P2 is the default; switch to P3 only if agent-user
  discovery shows materially stronger demand.
- P5 runs as a cross-cutting gate; it cannot be declared complete from local
  tests alone.
- Do not build SMS before privacy/abuse controls, x402 before the base Agent API,
  multi-chain before Arc reliability, or fiat rails without partners and legal
  review.
- Preserve the core invariants: no private alias onchain, backend signing only
  for authenticated and allowlisted intents, one terminal claim outcome, and
  refunds only to the recorded sender.

## Metrics by phase

| Phase | Primary evidence |
|---|---|
| P0 | Clean-session demo completion and working public proof links |
| P1 | Index lag, reconciliation mismatch, retry duplication, restore success |
| P2 | Campaign completion, failed-row recovery, claim/refund distribution |
| P3 | Agent activation, policy denials, duplicate prevention, webhook delivery |
| P4 | Invitation open-to-claim conversion and mobile completion time |
| P5 | Audit closure, SLO attainment, drill results, chain/ledger reconciliation |

## What not to optimize yet

- Token volume or user counts generated by testnet seed data.
- Feature count for pitch slides.
- Public multi-chain claims before one chain is operationally reliable.
- Production compliance claims without an external legal and operational basis.
