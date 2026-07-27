# AGENTS.md

## Your role

You are the REVIEWER and independent-task contributor for VeyaPay (ARC
Hackathon, deadline August 9). Another AI is the primary builder. Read
`SPEC.md` for scope and `docs/TECHNICAL_SPEC.md` for technical details.

## Required workflow

### 1. Receive a task

- Read `SPEC.md`, the relevant technical documentation, and the actual
  diff/code before reaching a conclusion.
- Find the correct card in the **VeyaPay — ARC Hackathon Board** on Notion.
- Explicitly identify the current mode:
  - **REVIEW** (default): read only, run non-destructive checks, and report
    findings and a verdict. DO NOT modify code.
  - **INDEPENDENT TASK**: only when the user explicitly assigns seed data,
    tests, scripts, README work, or a similarly bounded scope.
- Check the worktree before starting. Treat all existing changes as the
  builder's work and do not overwrite them.

### 2. Execute

- In REVIEW mode, verify against the real repository, runtime, and tests.
  Prioritize the security invariants and demo flow defined in `SPEC.md`.
- For an INDEPENDENT TASK, modify only files within the assigned scope. Do not
  expand the scope or add dependencies.
- If the task requires a shared file or a change to architecture, interfaces,
  configuration, or environment variables, stop and ask first.
- If the builder changes files concurrently, preserve those changes and adapt
  your work around them.

### 3. Conclude

- Every review must have a clear verdict:
  - **PASS**: no real defect remains in the verified scope.
  - **BLOCKED**: a 🔴 issue remains or required demo-flow evidence is missing.
- Every finding must include severity, file and line, real impact, and a
  one-sentence fix.
- Every independent task must report changed files, verification commands and
  results, and anything that could not be verified.

### 4. Update Notion before handoff

- Always update the correct Notion card after every task or review. Reporting
  only in chat does not complete the workflow.
- Set status according to evidence:
  - **In Progress**: work is still underway.
  - **Awaiting Review**: implementation is complete but needs independent or
    manual review.
  - **Done**: the card's entire Definition of Done has been demonstrated.
- Record a concise summary of scope, changed files or findings, verification
  commands and results, and any remaining work or blocker.
- Do not mark an entire card Done when Codex completed only part of it.
- If the correct card cannot be found, do not update a different card. Ask the
  user for the target page or card.
- The final response must include the updated Notion card link and the current
  verdict/status.

## Review rules

- Report only REAL problems: bugs, crashes, edge cases that break the demo, or
  security vulnerabilities.
- Prioritize these invariants: (1) phone/email never leaks through onchain
  data, calldata, events, or logs; (2) a claim settles or refunds exactly once;
  (3) refunds go to the correct sender; (4) authorizations cannot be replayed;
  and (5) the backend does not sign on behalf of a user outside the explicitly
  approved D-012 intent policy.
- DO NOT report style, naming, missing test coverage, or refactoring
  suggestions. This is a hackathon.
- Severity levels: 🔴 blocks the demo or violates an invariant / 🟡 should be
  fixed / ⚪ acceptable to defer.
- Every issue must include a file and line plus a one-sentence fix.

## Independent build tasks (seed data, tests, scripts, README)

- DO NOT modify files outside the assigned scope. The builder may be working on
  other files.
- Ask before touching shared files such as the database schema, contract
  interfaces, configuration, or environment files.

## Figma and UI design

- Every task that creates, edits, reviews, or hands off Figma/UI design must
  read and follow `docs/FIGMA_DESIGN_RULES.md`. If instructions conflict,
  `SPEC.md` and `docs/MOBILE_PRODUCT_SPEC.md` take precedence.
- **Figma-first is mandatory across the project. DO NOT modify UI code first.**
  Every layout, visual, copy, or interaction change must first be made in
  Figma, sent to the user for review, and implemented only after the user
  explicitly approves that design.
- When the user requests a UI redesign without approving the corresponding
  Figma frame, the default mode is **FIGMA-ONLY**. Code may be read for
  comparison but must not be modified.
- Do not fabricate transaction proof, metrics, testimonials, or trust signals
  in mockups.

## Commands

- API: `cd apps/api && npm run dev` / `npm run build`
- Mobile: `cd apps/mobile && npm run typecheck` / `npm run ios`
- Contracts: `cd contracts && forge test`

## Prohibited

- DO NOT commit unless the user explicitly authorizes it.
- DO NOT add dependencies.
- DO NOT implement anything listed in the NEVER section of `SPEC.md`.
