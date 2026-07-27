# VeyaPay API

API-only Next.js service for the VeyaPay mobile app. There are no user-facing
pages in this package.

## Contents

- `app/api/` — HTTP route handlers consumed by mobile and agent API clients.
- `lib/` — session, Dynamic JWT, alias privacy, resolution, verifier, email.
- `prisma/` — schema and migrations.
- `scripts/` — seed and expired-claim refund worker.

## Commands

```bash
cp .env.example .env.local
npm ci
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Verification:

```bash
npm run typecheck
npm run build
curl http://localhost:3000/api/health
```

The health route returns `200` only when both the API process and PostgreSQL
are ready.

Runtime configuration is server-only. New deployments should use
`ESCROW_ADDRESS`, `USDC_ADDRESS`, and `DYNAMIC_ENVIRONMENT_ID`; legacy
`NEXT_PUBLIC_*` aliases remain accepted temporarily so existing local/VPS env
files do not break during migration.
