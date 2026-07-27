# CLAUDE.md

## Project

VeyaPay is an ARC Hackathon prototype with an August 9 deadline. It sends USDC
to a phone number, email, or username; a recipient who does not yet have a
wallet can still receive funds through onchain escrow.

**Read `SPEC.md` before every task.** Technical details are in
`docs/TECHNICAL_SPEC.md`. If instructions conflict, `SPEC.md` wins.

Priority: SPEED and A WORKING DEMO FLOW > clean code > ideal architecture.

## Monorepo structure

- `contracts/` — Foundry project containing the ClaimEscrow contract and tests.
- `apps/mobile/` — Expo/React Native, the only user-facing product.
- `apps/api/` — Next.js 14 API-only service with route handlers, Prisma, and
  workers.
- `docs/` — detailed specifications; read-only unless a task explicitly
  includes documentation.

## Commands

- API development: `cd apps/api && npm run dev` (port 3000)
- API build: `cd apps/api && npm run build`
- Mobile: `cd apps/mobile && npm run ios`
- Contract tests: `cd contracts && forge test`
- Testnet deployment:
  `cd contracts && forge script script/Deploy.s.sol --rpc-url $ARC_TESTNET_RPC --broadcast`
- Database migration: `cd apps/api && npx prisma migrate dev`

## Conventions

- Use strict TypeScript. Avoid `any` unless there is no practical alternative.
- Use PascalCase components and one component per file. Use server actions for
  mutations.
- Every API or chain call must have try/catch handling and a user-friendly
  error toast. The app must never render a blank screen.
- Always represent amounts as atomic strings (USDC has 6 decimals). Do not use
  floating-point arithmetic.
- Event indexing must be idempotent by `(txHash, logIndex)`.

## Figma and UI design

- Before creating, editing, or handing off any Figma/UI design, read and follow
  `docs/FIGMA_DESIGN_RULES.md`. If instructions conflict, `SPEC.md` and
  `docs/MOBILE_PRODUCT_SPEC.md` take precedence.
- Do not fabricate transaction proof, metrics, testimonials, or trust signals
  in mockups.

## Security invariants

- Phone numbers and emails MUST NEVER appear onchain, in calldata, events, or
  client-visible logs. Store only encrypted values and blind indexes in the
  database.
- Under D-012, the backend may sign and submit transactions only for an
  authenticated intent bound to the user, operation, destination, token,
  amount, chain, expiry, and idempotency key, and only through the call
  allowlist. Never expose an arbitrary signing endpoint.
- Signer keys belong only in a secret manager or KMS. They MUST NOT enter the
  database, logs, or client.
- Refunds must go only to the sender recorded in the claim.
- A claim may settle or refund exactly once. An administrator cannot withdraw
  escrowed funds.

## Prohibited

- DO NOT add a library without asking first.
- DO NOT change the database schema or contract interface without asking.
- DO NOT implement anything in the NEVER section of `SPEC.md`.
- DO NOT refactor files unrelated to the current task.
- DO NOT commit unless the user explicitly authorizes it.
- DO NOT hardcode private keys or API keys. Use environment variables and
  update `.env.example`.

## Required workflow for every task

### 1. Receive a task

- Read `SPEC.md` and the relevant sections under `docs/` before writing code.
- Find the correct card in the **VeyaPay — ARC Hackathon Board** on Notion and
  set it to In Progress.
- Inspect the worktree. If another session has uncommitted changes, do not
  overwrite them; notify T.

### 2. Execute

- Modify only files within the task scope. If the task requires a database
  schema or contract interface change, a new dependency, or a shared file,
  STOP and ask T first.
- Follow the task's explicit completion criteria; they are the Definition of
  Done.

### 3. Gate before completion

- The relevant API build, mobile typecheck/export, or `forge test` must pass.
- Use `git status` to confirm that files intended for commit contain no
  secrets.
- DO NOT commit unless the prompt explicitly permits it.

### 4. Update Notion before handoff

- Update the correct card with a build log: created/changed files, verification
  commands and results, any trade-off or deviation from the spec, and anything
  T must test manually. Set the card to Awaiting Review.
- DO NOT mark a card Done yourself. Only T does that after manual testing.
- Reporting only in chat without updating Notion means the task is incomplete.
- The final response must include the card link and status.
