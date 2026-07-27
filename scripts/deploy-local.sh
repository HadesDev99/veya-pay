#!/usr/bin/env bash
# Deploy ClaimEscrow to Arc Testnet using apps/api/.env.local, then write the
# resulting ESCROW_ADDRESS back to that file.
# Run after the deployer receives faucet gas: bash scripts/deploy-local.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=apps/api/.env.local

# Load required variables from .env.local.
export ARC_TESTNET_RPC=$(grep -E '^ARC_TESTNET_RPC=' "$ENV_FILE" | cut -d= -f2-)
export USDC_ADDRESS=$(grep -E '^USDC_ADDRESS=' "$ENV_FILE" | cut -d= -f2- | awk '{print $1}')
export VERIFIER_ADDRESS=$(grep -E '^VERIFIER_ADDRESS=' "$ENV_FILE" | cut -d= -f2- | awk '{print $1}')
export DEPLOYER_PRIVATE_KEY=$(grep -E '^DEPLOYER_PRIVATE_KEY=' "$ENV_FILE" | cut -d= -f2-)

echo "RPC=$ARC_TESTNET_RPC  USDC=$USDC_ADDRESS  VERIFIER=$VERIFIER_ADDRESS"

out=$(cd contracts && forge script script/Deploy.s.sol \
  --rpc-url "$ARC_TESTNET_RPC" \
  --private-key "$DEPLOYER_PRIVATE_KEY" \
  --broadcast 2>&1)
echo "$out"

# Extract the last address from the ClaimEscrow/Escrow deployment output.
escrow=$(echo "$out" | grep -ioE '0x[a-fA-F0-9]{40}' | tail -1)
if [ -z "$escrow" ]; then echo "!! Could not parse the escrow address; inspect the log above"; exit 1; fi

# patch .env.local
tmp=$(mktemp)
if grep -q '^ESCROW_ADDRESS=' "$ENV_FILE"; then
  sed -E "s|^ESCROW_ADDRESS=.*|ESCROW_ADDRESS=$escrow|" "$ENV_FILE" > "$tmp"
else
  cp "$ENV_FILE" "$tmp"
  printf '\nESCROW_ADDRESS=%s\n' "$escrow" >> "$tmp"
fi
mv "$tmp" "$ENV_FILE"
echo "OK -> wrote ESCROW_ADDRESS=$escrow to $ENV_FILE"
