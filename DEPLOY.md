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

The NRO production VPS keeps PostgreSQL in the existing `veyapay` Compose
project and runs the API and refund worker in the `veyapay-api` project. The
API-only production Compose file joins the existing
`veyapay_veyapay-net` Docker network and does not create or replace PostgreSQL.

For the initial VPS setup:

```bash
cp .env.server.example .env.server
# fill values
docker compose \
  --project-name veyapay-api \
  --env-file .env.server \
  --file deploy/docker-compose.production.yml \
  build api refund-worker
docker compose \
  --project-name veyapay-api \
  --env-file .env.server \
  --file deploy/docker-compose.production.yml \
  run --rm --no-deps refund-worker npx prisma migrate deploy
docker compose \
  --project-name veyapay-api \
  --env-file .env.server \
  --file deploy/docker-compose.production.yml \
  up -d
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

### Public claim endpoint rate limits

The claim invitation lookup is intentionally public because a clean recipient
session has no VeyaPay token yet. Refund reconciliation is also intentionally
public and permissionless: the contract can only return funds to the recorded
sender. Protect both endpoints from free Postgres/RPC abuse at nginx:

1. Include `deploy/nginx/claim-rate-limits-http.conf` once inside nginx's
   `http {}` block.
2. Include `deploy/nginx/claim-rate-limits-server.conf` once inside the
   VeyaPay API `server {}` block (or its existing proxy `location / {}` block).
3. Run `nginx -t`, then reload nginx.
4. Verify a sustained burst receives HTTP `429` while ordinary claim lookup,
   claim, and refund flows still work.

The buckets use the direct client IP. If a CDN or load balancer is later placed
in front of nginx, configure nginx's trusted `real_ip` source first; never trust
arbitrary client-supplied forwarding headers as the rate-limit key.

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

## GitHub Actions

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`:

- API unit tests against an isolated PostgreSQL service, type-check, and build;
- mobile type-check;
- Foundry contract tests;
- API and refund-worker Docker builds.

`.github/workflows/deploy.yml` runs only after the `CI` workflow succeeds on
`main`, or when manually dispatched. The deploy job targets the GitHub
`production` environment so repository maintainers can require approval before
VPS access.

Configure these `production` environment variables:

```text
API_HEALTHCHECK_URL=https://<api-domain>/api/health
VPS_APP_DIR=/absolute/path/to/veyapay
```

Configure these `production` environment secrets:

```text
VPS_HOST=<VPS hostname or IP>
VPS_USER=<restricted deployment user>
VPS_PORT=<optional, defaults to 22>
VPS_SSH_PRIVATE_KEY=<private key for the deployment user>
VPS_KNOWN_HOSTS=<pinned SSH known_hosts entry for the VPS>
```

The VPS checkout must have `origin` pointing to this public repository, an
uncommitted `.env.server`, and access to the existing
`veyapay_veyapay-net` Docker network. The deploy script refuses an unknown
revision, commits outside `origin/main`, tracked VPS changes, unsafe deployment
directories, a missing `.env.server`, or a missing external network. It builds
the exact tested commit, applies versioned Prisma migrations, replaces only the
API and refund-worker containers, and then the workflow checks the public HTTPS
health endpoint.
