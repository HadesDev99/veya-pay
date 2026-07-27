# VeyaPay Figma design rules

These rules apply to every task that creates, edits, reviews, or hands off
VeyaPay design in Figma. They supplement the main specifications. If
instructions conflict, precedence is `SPEC.md` →
`docs/MOBILE_PRODUCT_SPEC.md` → this file.

## 1. Core principles

The design must communicate a real money-transfer product, not a polished
fintech template that says nothing specific.

- Every screen must clearly answer: who is the user, what are they doing with
  money, what state is the system in, and what is the next safe action?
- Use real product information: USDC, Arc Testnet, amounts, appropriately
  redacted recipients, claim/refund deadlines, and transaction states.
- Do not fabricate metrics, customers, testimonials, transaction hashes,
  reviews, or trust badges to make the design look credible.
- AI is a design-production tool. Decisions about hierarchy, copy, states,
  evidence, and trade-offs must have a reason tied to a VeyaPay flow.

## 2. Required Figma workflow

### Figma-first gate

- DO NOT modify UI code before the corresponding design has been updated in
  Figma and explicitly approved by the user.
- The required sequence for every layout, visual, copy, or interaction change
  is `Figma → user review and approval → implementation`.
- Until a frame is approved, work remains in **FIGMA-ONLY** mode. Code may be
  read for comparison but must not be modified.

Before building a frame:

1. Read the corresponding flow and acceptance criteria in `SPEC.md` and
   `docs/MOBILE_PRODUCT_SPEC.md`.
2. Inspect existing libraries, variables, text/color styles, and components.
   Reuse them before creating a new primitive.
3. Write one sentence describing `user + job + state + next action` for the
   screen.
4. Identify all necessary states: default, loading, validation, signing,
   processing, success, partial success, offline, recoverable error, and any
   relevant terminal state.
5. Use content close to real data from the wireframe onward. Do not use lorem
   ipsum.

At handoff:

- Frames use Auto Layout and appropriate constraints, never manual whitespace
  alignment.
- Colors, spacing, radius, typography, elevation, and motion use semantic
  variables.
- Interactive components have disabled, pressed, focus, loading, and error
  variants.
- Name frames by `Flow / Screen / State`, for example
  `Send / Review email payment / Ready`.
- The prototype covers the happy path and at least one important recovery path.
- Annotations identify dynamic data, retry/reconcile behavior, privacy
  redaction, and Arcscan links.

## 3. Consistency contract

Consistency does not mean every screen looks identical. The same semantic role
must use the same component, token, and behavior. Differences are appropriate
only when navigation, state, or actual risk differs.

### Layout and components

- The base mobile canvas for design review is 390 px. Add Android 360 px and
  large-text variants before handoff.
- Standard screen gutter is 20 px. Spacing uses only
  `4 / 8 / 12 / 16 / 20 / 24 / 32`.
- Cards use radius 16; inputs and buttons use radius 12; statuses and tags use
  pill radius. Do not invent a radius for each frame.
- The same behavior must use the same component instance. Do not detach an
  instance for one screen; add a property or variant to the source component.
- Components use semantic variables such as `surface/card`, `action/primary`,
  `status/warning`, `status/success`, `text/primary`, and `text/secondary`.
  Never hardcode a color directly on a layer.

### Status colors

- Navy/card colors represent surface and hierarchy, not status.
- Blue `action/primary` is reserved for the primary action and interactive
  focus.
- Green `status/success` appears only after a terminal successful state.
- Amber `status/warning` appears only when the user needs attention or expiry
  is no more than 24 hours away.
- More than 24 hours before expiry uses `text/secondary`; no more than 24 hours
  uses `status/warning`; expired uses `status/danger` with the label `Expired`.
- The same timestamp must produce the same semantic color on Home, Review,
  Invitation, and Detail. Do not change color simply because the screen
  changed.
- Every warning, success, or error needs an icon or label. Color never stands
  alone.

### System chrome and navigation

- Every production screen in a handoff set uses the same
  `System / Status bar` component and safe-area rule.
- Covers, flow maps, and component documentation may omit the status bar but
  must not be mixed into production-screen groups.
- Headers vary by navigation context: a stack screen uses Back + title; a modal
  or receipt that ends a flow may use Close. These differences must be variants
  of `Navigation / App header`, not separately drawn headers.

### Progress and stepper

- The Send form has three business steps:
  `Recipient → Amount → Review`. Review shows `3 of 3` only when the first two
  steps also exist and are connected in the file prototype.
- Processing and Receipt occur after submission and do not count as a fourth
  step.
- If the four-frame WOW set omits Recipient and Amount, remove the stepper from
  Send Review. Do not leave `3 of 4` as a placeholder.
- Never use a stepper as decoration or to imply screens that were not designed.

### Iconography

- Figma uses one icon set: **Lucide**, outline, round cap/join, 2 px stroke;
  default size 24 px and inline size 20 px.
- Do not use Unicode characters such as `↑`, `↓`, `!`, `✓`, `•`, or letters as
  production icons. An initial avatar is the only exception and must use the
  Avatar component.
- Name icon layers by semantic action (`Send`, `Receive`, `Warning`,
  `Success`), not geometry (`ArrowUp`, `Circle`).
- Lucide is not currently a mobile dependency. Design may standardize on
  Lucide, but the developer handoff must explicitly call out the need for T to
  approve an icon package or asset strategy before implementation. Do not add a
  dependency automatically.

### Amount and currency

- Each context has one primary amount, formatted `1,248.60 USDC`.
- Do not place `$1,248.60` and `1,248.60 USDC` next to each other; this can make
  the USD value and token balance look like separate balances.
- Show a fiat equivalent only when a real exchange-rate source exists and the
  user needs it for a decision. Secondary format: `≈ $1,248.60 USD`.
- On Arc Testnet, use `Test balance` or `Arc Testnet`. Do not use `$` to make a
  test token look like production money.

### Screen-set scope

- The **WOW set** contains exactly four frames: Home — Needs attention,
  Send — Email payment review, Claim — Invitation, and Claim — Receipt. It is
  an M4 story slice with an M5 entry point and must not be labelled as the full
  app or a complete demo flow.
- The **demo-complete set** adds, at minimum: Google/email OTP authentication
  and wallet preparation (M2); username recipient/resolve/review (M3); Send
  Recipient + Amount + Processing (M4); Refund Confirmation + Receipt (M5);
  username/email onboarding (M6); Activity + Arcscan proof; and important
  recovery states.
- The technical-details drawer is NICE and does not block the WOW or
  demo-complete sets.
- Every page or section clearly states its coverage as `WOW`,
  `Demo complete`, `Component`, or `Exploration`, so a concept frame is never
  mistaken for a development-ready flow.

## 4. Figma file and flow structure

### Standard pages

The primary design file uses this page order:

```text
00 — Cover & Flow Map
01 — Foundations
02 — Components
10 — Auth & Wallet · M2
20 — Send to Username · M3
30 — Email Payment · M4
40 — Claim Invitation · M4
50 — Refund · M5
60 — Onboarding · M6
70 — Activity & Transaction Detail · M7
80 — Global Recovery States
90 — WOW Demo Flow
99 — Archive
```

- Do not add a page when the content belongs in the taxonomy above.
- `Foundations` contains variables, color, typography, spacing, radius,
  elevation, and motion. `Components` contains component sets and variants, not
  product flows.
- `Archive` contains only inactive explorations. Frames in Archive must not be
  prototyped or handed off to code.
- A small file may remain on fewer pages, but preserve the prefixes and order so
  it can grow without a complete rename.

### Sections, frames, and layers

- Use a **Section** to group a flow or business branch. Do not use a Group layer
  to imitate a section.
- Use **Frame + Auto Layout** for screens and components. Groups are allowed
  only for vector/decorative artwork that does not need responsive layout.
- Name sections by `Milestone · Flow · Coverage`, for example
  `M4 · Email payment · Demo complete`.
- Name frames by `Flow / Screen / State`, for example
  `Claim / Invitation / Identity mismatch`.
- Do not append `Final`, `New`, `Latest`, `Copy`, or hand-written version
  numbers. Use Figma version history and the section handoff status.
- Name layers by semantic role (`Primary action`, `Recipient`, `Amount`), not
  defaults such as `Frame 142`, `Group 8`, or geometric names.

### Flow layout

Within each section:

1. Put the happy path in the top lane from left to right.
2. Place each recovery/error branch directly below the step that creates it and
   connect it with a prototype connector.
3. Put terminal states at the far right: claimed, refunded, expired,
   already-claimed, or failed-final only when truly terminal.
4. Put annotations below their related frame, never inside the prototype lane.
5. Reference shared components and states from `02 — Components`; do not copy a
   component master into the flow.

Pattern:

```text
HAPPY PATH
Recipient → Amount → Review → Processing → Receipt
                         │          │
RECOVERY                 ├─ Signing rejected
                                    ├─ Offline after submit
                                    └─ Confirmed, notification failed

TERMINAL                                        Claimed / Refunded / Expired
```

A connector represents real navigation or a real state transition. Do not join
frames simply to make the canvas look like a complete diagram.

### WOW Demo Flow

Section `90 — WOW Demo Flow` contains this four-frame reference:

```text
01 Home / Needs attention
02 Email Payment / Review / Ready
03 Claim / Invitation / Ready
04 Claim / Receipt / Claimed
```

- Send Review → Claim Invitation → Claim Receipt is the M4 story.
- Home / Needs attention with `Refund ready` is the entry point for a separate,
  pre-seeded M5 scenario, not the first step of the M4 transaction.
- Put Home in a `Separate refund scenario` lane or annotate it clearly. Do not
  connect Home → Send as one payment.
- The WOW section may reference instances from flow pages. Do not create a
  separate component set or visual rule for the demo.
- The section cover must say `WOW story slice — not full app coverage`.

### Coverage and status

Every flow section includes a coverage note:

```text
Scope:
Source milestone:
Happy path:
Recovery states:
Out of scope:
Evidence required:
Owner:
Handoff status:
```

`Handoff status` accepts only four values:

- `EXPLORATION`: testing a direction; do not implement.
- `DESIGN REVIEW`: the flow is complete enough to review, but decisions remain
  open.
- `READY FOR DEV`: passed the gate below.
- `IMPLEMENTED`: reconciled against the current code and runtime.

Opacity, canvas color, or emoji must not be the only status indicator. The
section cover needs a text label.

### Gate before implementation

Mark a section `READY FOR DEV` only when:

- the happy path is continuous and required recovery/terminal states exist;
- frame, component, and layer names follow the naming contract;
- no placeholder, lorem ipsum, Unicode icon, or fabricated proof data remains;
- every component is an instance of a library/local component set, except an
  annotated layout-specific element;
- semantic variables, system chrome, expiry color, stepper, and amount format
  pass the consistency contract;
- prototype links represent correct navigation or state transitions;
- annotations describe API/chain state, retry/reconcile behavior, redaction,
  prohibited analytics collection, and relevant acceptance criteria;
- small-screen, keyboard, large-text, and contrast behavior have been reviewed;
- the implementer has no unresolved business rule to guess.

Implementation must not begin from an `EXPLORATION` or `DESIGN REVIEW`
section. If a deadline requires development to start early, the section still
must identify exactly which frames/states are approved and which are not
authorized for implementation.

## 5. Anti-AI-slop

Do not default to these patterns:

- dark hero plus purple/blue gradient headline, blurred orb, or decorative 3D
  object used only to signal "Web3";
- three-column icon grid with short headings and generic descriptions;
- stock photos, fake avatars, unverified testimonials, or a fake logo wall;
- glassmorphism, glow, gradients, charts, or badges with no information value;
- copy such as "seamless", "innovative", "cutting-edge", "revolutionary",
  "borderless finance", or "the future of payments";
- decoration that obscures hierarchy, money state, or the primary action.

These patterns are allowed only with a clear brand or functional reason. Purple
and gradients are not prohibited; using them by default without intent is the
problem.

Run two tests before approval:

1. **Competitor-swap test:** if replacing VeyaPay with another wallet leaves all
   copy valid, rewrite it around VeyaPay-specific behavior or evidence.
2. **Decoration-removal test:** if removing a visual costs the user no
   information, confidence, or orientation, consider removing it.

## 6. Copy and evidence

- One locale uses one UI language. Do not mix English navigation with content
  in another language.
- Prefer everyday words: send, receive, pending, received, expired, refund.
- Do not expose `resolve`, `relay`, `user operation`, `claim ID`, `EIP-712`,
  EOA, or MSCA in the primary UI.
- Do not say "failed" while a transaction may still be confirming.
- Claim, refund, and receipt screens show amount, status, time, next action, and
  Arcscan proof when available.
- Before signing a direct transfer, the review screen displays the concrete
  recipient address.
- Label illustrative data as `Demo data` or `Arc Testnet`. Never make a mockup
  look like production evidence.

## 7. Privacy, trust, and money states

- Never place another person's full email or phone number in screenshots,
  annotations, events, logs, calldata, or technical details.
- Never display OTPs, claim tokens, session cookies, private keys, or
  authorization payloads in design or handoff material.
- A refund always shows funds returning to the correct sender. Claim and refund
  are mutually exclusive terminal outcomes.
- Processing, confirmed-onchain with an API-record failure, notification
  failure, and offline-after-submit are distinct states.
- When explaining the trust model, describe the hackathon build honestly as
  `Custodial demo · Arc Testnet`. Do not use `self-custody`,
  `non-custodial`, or `a wallet fully controlled by you`. Do not show a
  signature request when the backend executes an intent already confirmed by
  the user in the UI.
- Trust comes from clear state, verifiable facts, and safe recovery, not from a
  shield icon or advertising claim.

## 8. Mobile quality bar

- Design mobile-first for iOS and Android. Test at least one small screen, an
  open keyboard, and large dynamic text.
- Minimum touch target is 44 × 44 pt.
- Text and controls meet WCAG AA. State is never communicated by color alone.
- The primary action remains visible above safe areas, the keyboard, and long
  content.
- Amounts, addresses, and transaction hashes have explicit
  wrapping/truncation/copy behavior.
- Motion explains state changes, respects reduced motion, and never obscures a
  transaction state.
- Celebration appears only on a completed receipt.

## 9. Frame-review checklist

A frame is not ready for handoff if any answer is **no**:

- Can its purpose and state be understood in about five seconds?
- Is the copy specific to the correct VeyaPay flow?
- Are the amount and consequence of the primary action clear before signing?
- Are relevant loading, retry, partial-success, and terminal states designed?
- Is private data redacted and are technical details separated from the primary
  UI?
- Are existing components and tokens reused?
- Do expiry, system chrome, progress, icons, and amounts follow the consistency
  contract?
- Is the frame on the correct page, section, and lane with a coverage note and
  handoff status?
- Does it work with a screen reader and dynamic text without relying only on
  color?
- Does the handoff contain enough annotation that implementation does not need
  to guess a business rule?

Anti-slop reference:
<https://growthguys.tech/blog/genuine-website-vs-ai-slop.html>
