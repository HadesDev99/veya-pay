# VeyaPay Mobile

Expo/React Native is the only user-facing VeyaPay client.

The complete screen inventory, feature scope, recovery behavior, and release
quality bar are defined in
[`docs/MOBILE_PRODUCT_SPEC.md`](../../docs/MOBILE_PRODUCT_SPEC.md).

## Implemented journeys

- Dynamic email OTP and stable embedded EOA restoration.
- Dynamic EOA → Circle Modular Smart Account bridge on Arc Testnet.
- VeyaPay backend session exchange from verified Dynamic identity without an additional signature prompt.
- Username registration and email verification.
- Direct transfer to `@username` with EIP-712 recipient verification.
- Email escrow deposit, app deep link, recipient claim, Activity, and refund.

## Setup

Use Node.js 22.

```bash
cp .env.example .env.local
npm ci
npm run ios
```

Required public configuration:

```text
EXPO_PUBLIC_API_URL
EXPO_PUBLIC_DYNAMIC_ENVIRONMENT_ID
EXPO_PUBLIC_CIRCLE_CLIENT_KEY
EXPO_PUBLIC_CIRCLE_CLIENT_URL
EXPO_PUBLIC_USDC_ADDRESS
EXPO_PUBLIC_ESCROW_ADDRESS
EXPO_PUBLIC_VERIFIER_ADDRESS
```

`EXPO_PUBLIC_API_URL` defaults to `http://localhost:3000`. It is also passed to
Dynamic as `appOrigin`, so the API's `DYNAMIC_JWT_AUDIENCE` must match it. The
same hostname is sent as the Circle Web SDK app origin; configure the Circle
client key's Web Allowed Domain to match it. Physical devices must use the
public HTTPS origin rather than Metro's LAN host or `localhost`.

## Navigation

- `/` — login, wallet and backend-session status.
- `/onboarding` — username + email verification; email opens
  `veyapay://onboarding?a=...&t=...`.
- `/send` — direct username transfer or email escrow deposit.
- `/claim/[id]` — invitation claim via
  `veyapay://claim/<id>?token=...`.
- `/activity` — receipts, Arcscan links, and expired-claim refund.
- `/dev-spike` — retained diagnostic screen for wallet/bundler troubleshooting.

## Verification

```bash
npm run typecheck
npx expo export --platform ios
```

Then complete a live OTP run and record Arcscan hashes for direct transfer,
claim, and refund. Verify that the Activity links match and no email appears in
transaction input or events.

## Known native constraint

Expo SDK 57 with Xcode 26.3 may require the idempotent
`scripts/patch-expo-modules-jsi.js` patch. `npm install` runs it automatically.
