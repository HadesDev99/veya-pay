FROM node:22-bookworm-slim AS base
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
RUN npm run build

# refund-worker (F1, scripts/refund-worker.ts) is a separate process that
# reuses node_modules and the full source tree from the builder stage. The
# runner stage below contains only standalone output (server.js + traced
# dependencies) and has no scripts/ directory. CMD invokes the refund-worker
# package script. Runtime variables (RELAYER_PRIVATE_KEY, ARC_TESTNET_RPC,
# ESCROW_ADDRESS, DATABASE_URL, REFUND_WORKER_*...) arrive through the
# docker-compose env_file and are never baked into this image.
FROM builder AS refund-worker
ENV NODE_ENV=production
CMD ["npm", "run", "refund-worker"]

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
CMD ["node", "server.js"]
