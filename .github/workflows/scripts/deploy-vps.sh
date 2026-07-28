#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: deploy-vps.sh <commit-sha> <app-directory>" >&2
  exit 2
fi

deploy_sha=$1
app_dir=$2

if [[ ! "$deploy_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Refusing to deploy an invalid commit SHA." >&2
  exit 2
fi

if [[ -z "$app_dir" || "$app_dir" == "/" || "$app_dir" == "$HOME" ]]; then
  echo "Refusing to deploy from an unsafe application directory." >&2
  exit 2
fi

cd -- "$app_dir"

if [[ ! -d .git ]]; then
  echo "VPS_APP_DIR is not a Git checkout." >&2
  exit 1
fi

if [[ ! -f .env.server ]]; then
  echo "Missing $app_dir/.env.server." >&2
  exit 1
fi

if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo "Tracked files on the VPS have local changes; refusing to overwrite them." >&2
  exit 1
fi

git fetch --prune origin main
git cat-file -e "${deploy_sha}^{commit}"

if ! git merge-base --is-ancestor "$deploy_sha" origin/main; then
  echo "The requested revision is not reachable from origin/main." >&2
  exit 1
fi

git checkout --detach "$deploy_sha"

compose=(
  docker compose
  --project-name veyapay-api
  --env-file .env.server
  --file deploy/docker-compose.production.yml
)

if ! docker network inspect veyapay_veyapay-net >/dev/null 2>&1; then
  echo "Missing the existing veyapay_veyapay-net Docker network." >&2
  exit 1
fi

"${compose[@]}" config --quiet
"${compose[@]}" build api refund-worker

migrated=0
for attempt in {1..12}; do
  if "${compose[@]}" run --rm --no-deps refund-worker \
    npx prisma migrate deploy; then
    migrated=1
    break
  fi
  echo "Database is not ready for migrations (attempt $attempt/12)." >&2
  sleep 5
done

if [[ "$migrated" -ne 1 ]]; then
  echo "Prisma migrations did not complete." >&2
  exit 1
fi

"${compose[@]}" up -d --remove-orphans
"${compose[@]}" ps
