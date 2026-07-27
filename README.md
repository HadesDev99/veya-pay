# VeyaPay

Mobile-first ARC Hackathon prototype for sending test USDC to a public
`@username` or privately to an email recipient on Arc Testnet.

The Expo app is the only user-facing client. The Next.js package is API-only:
it stores encrypted aliases, verifies wallet/session proofs, signs short-lived
resolutions and claim authorizations, sends email, and reconciles Arc events.
It never signs a transfer on behalf of a user.

## Repository

```text
apps/
  mobile/     Expo + React Native app
  api/        Next.js route handlers, Prisma, email, workers
contracts/    ClaimEscrow + Foundry tests and deployment
docs/         Product, security, protocol, and submission docs
```

## Local development

Requirements: Node.js 22, npm, PostgreSQL, Xcode or Android Studio, and Foundry.

```bash
# API
cd apps/api
cp .env.example .env.local
npm ci
npx prisma migrate deploy
npm run dev

# Mobile, in another terminal
cd apps/mobile
cp .env.example .env.local
npm ci
npm run ios
```

The mobile app defaults to `http://localhost:3000` for the API. For a physical
device, set `EXPO_PUBLIC_API_URL` to the reachable HTTPS API origin.

## Verification

```bash
npm run typecheck
npm run build:api
cd contracts && forge test
```

Live mobile acceptance still requires email OTP, a real invitation email, and
Arcscan proof for direct transfer, claim, and refund. Build success alone does
not satisfy those gates.

## Security boundaries

- Email/phone values never appear in calldata, events, or client-visible logs.
- Direct-transfer recipients are shown only after EIP-712 resolution
  verification in the mobile app.
- Claim settle/refund is single-use and refunds return to the recorded sender.
- The backend verifies proofs and relays authorized claims; it does not control
  user smart accounts or sign user transfers.

See [SPEC.md](SPEC.md),
[docs/MOBILE_PRODUCT_SPEC.md](docs/MOBILE_PRODUCT_SPEC.md),
[docs/TECHNICAL_SPEC.md](docs/TECHNICAL_SPEC.md), and
[docs/SECURITY_PRIVACY.md](docs/SECURITY_PRIVACY.md).
