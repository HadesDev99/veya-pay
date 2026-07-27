# VeyaPay deployment

The public runtime contains an API service, PostgreSQL, and a refund worker.
The user-facing product is the Expo mobile app.

```text
VeyaPay mobile
  -> HTTPS VeyaPay API :3000
       -> PostgreSQL
       -> Arc Testnet RPC
       -> Dynamic Dashboard API
       -> Resend

refund-worker
  -> PostgreSQL + Arc Testnet
```

## API stack

On the VPS:

```bash
cp .env.server.example .env.server
# fill values
docker compose --env-file .env.server build api refund-worker
docker compose --env-file .env.server run --rm api npx prisma migrate deploy
docker compose --env-file .env.server up -d
docker compose --env-file .env.server ps
curl https://<api-domain>/api/health
```

Always pass `--env-file .env.server`. The `postgres` service no longer loads
the whole secret file: it only receives `POSTGRES_USER`, `POSTGRES_PASSWORD`,
and `POSTGRES_DB` through compose variable substitution, and compose only reads
`.env` by default. Without the flag the first volume initialisation fails
because PostgreSQL refuses an empty password. An already-initialised volume
ignores those variables, so an existing deployment keeps working either way.

The reverse proxy terminates TLS and forwards the API domain to service
`api:3000`. Do not expose PostgreSQL publicly.

## Universal links

`PUBLIC_LINK_ORIGIN` is mandatory in production and must be an `https://`
origin. Without it the API refuses to send claim invitation and email
verification messages (HTTP 500) instead of falling back to the
`veyapay://` custom scheme, which any installed app can register and use to
steal the claim token from the link.

Deep link verification files are env driven, and both return 404 when unset:

- `/.well-known/assetlinks.json` needs `ANDROID_CERT_SHA256` (and
  `ANDROID_PACKAGE_NAME`).
- `/.well-known/apple-app-site-association` needs `APPLE_APP_ID`, formatted
  `<AppleTeamID>.<bundleId>`. iOS additionally requires a mobile build whose
  `ios.associatedDomains` lists `applinks:<api-domain>`, so a new prebuild plus
  a new iOS build is required after changing the domain.

Verify both after deploy:

```bash
curl -sSI https://<api-domain>/.well-known/assetlinks.json
curl -sS  https://<api-domain>/.well-known/apple-app-site-association
```

The Apple file must be served over https, as `application/json`, with no
`.json` suffix and no redirect.

## Mobile configuration

Build the mobile app with:

```text
EXPO_PUBLIC_API_URL=https://<api-domain>
EXPO_PUBLIC_DYNAMIC_ENVIRONMENT_ID=<same Dynamic environment>
EXPO_PUBLIC_CIRCLE_CLIENT_KEY=<public Circle client key>
EXPO_PUBLIC_CIRCLE_CLIENT_URL=<optional>
EXPO_PUBLIC_USDC_ADDRESS=<Arc test USDC>
EXPO_PUBLIC_ESCROW_ADDRESS=<ClaimEscrow>
EXPO_PUBLIC_VERIFIER_ADDRESS=<resolution verifier>
```

`DYNAMIC_JWT_AUDIENCE` on the API must exactly equal
`EXPO_PUBLIC_API_URL`, because mobile passes that origin to Dynamic when JWTs
are minted. Add the same origin to Dynamic's allowed origins.

## Release gates

1. Record the revision being deployed.
2. Confirm `api`, `postgres`, and `refund-worker` have no restart loop.
3. Confirm all Prisma migrations are applied.
4. Confirm `/api/health` returns `200`.
5. From a clean mobile session, complete email OTP and confirm backend session.
6. Complete direct transfer, email invitation + claim, and expired refund.
7. Open every resulting transaction on Arcscan.
8. Confirm no email/phone appears in calldata, events, or logs.

Changing server env requires container recreation. Changing `EXPO_PUBLIC_*`
requires a new mobile build.
