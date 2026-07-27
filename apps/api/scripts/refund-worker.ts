
(async () => {
  const { PrismaClient } = require("@prisma/client");
  const { createPublicClient, createWalletClient, http, getAddress } = require("viem");
  const { privateKeyToAccount } = require("viem/accounts");
  const { arcTestnet } = require("viem/chains");

  const { auditIntent } = require("../lib/intentAudit.ts");

  const AUDIT_USER = "system-worker";
  const AUDIT_NO_IDEMPOTENCY_KEY = "-";

  const INTERVAL_SECONDS = toPositiveIntOr(process.env.REFUND_WORKER_INTERVAL_SECONDS, 300);
  const MAX_PER_ROUND = toPositiveIntOr(process.env.REFUND_WORKER_MAX_PER_ROUND, 20);
  const RUN_ONCE =
    isTruthyEnv(process.env.REFUND_WORKER_ONCE) ||
    process.env.REFUND_WORKER_INTERVAL_SECONDS?.trim() === "0";

  const CHAIN_STATUS_NONE = 0;
  const CHAIN_STATUS_PENDING = 1;
  const CHAIN_STATUS_CLAIMED = 2;
  const CHAIN_STATUS_REFUNDED = 3;

  const GETLOGS_MAX_RANGE = BigInt(9000);

  const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

  const escrowAbi = [
    {
      type: "function",
      name: "refundExpired",
      stateMutability: "nonpayable",
      inputs: [{ name: "claimId", type: "bytes32" }],
      outputs: [],
    },
    {
      type: "function",
      name: "claims",
      stateMutability: "view",
      inputs: [{ name: "claimId", type: "bytes32" }],
      outputs: [
        { name: "sender", type: "address" },
        { name: "amount", type: "uint128" },
        { name: "expiresAt", type: "uint64" },
        { name: "status", type: "uint8" },
      ],
    },
    {
      type: "event",
      name: "ClaimSettled",
      inputs: [
        { name: "claimId", type: "bytes32", indexed: true },
        { name: "recipient", type: "address", indexed: true },
        { name: "amount", type: "uint256", indexed: false },
      ],
    },
    {
      type: "event",
      name: "ClaimRefunded",
      inputs: [
        { name: "claimId", type: "bytes32", indexed: true },
        { name: "sender", type: "address", indexed: true },
        { name: "amount", type: "uint256", indexed: false },
      ],
    },
    { type: "error", name: "ClaimNotPending", inputs: [] },
    { type: "error", name: "ClaimNotExpired", inputs: [] },
  ] as const;

  function isTruthyEnv(value: string | undefined): boolean {
    if (!value) return false;
    const v = value.trim().toLowerCase();
    return v === "1" || v === "true" || v === "yes";
  }

  function toPositiveIntOr(raw: string | undefined, fallback: number): number {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  }

  function requireEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
      throw new Error(`Missing ${name} in the environment — see apps/api/.env.example.`);
    }
    return value;
  }

  function requireAddress(name: string): string {
    const value = requireEnv(name);
    if (!ADDRESS_REGEX.test(value)) {
      throw new Error(`${name} is not a valid address: ${value}`);
    }
    return getAddress(value);
  }

  function log(message: string): void {
    console.log(`[refund-worker] ${message}`);
  }

  function revertLabel(err: unknown): string {
    if (err instanceof Error) {
      const viemErr = err as Error & { shortMessage?: string };
      return viemErr.shortMessage ?? err.message ?? err.name;
    }
    return "send-failed";
  }

  const rpcUrl = requireEnv("ARC_TESTNET_RPC");
  const escrowAddress = requireAddress(
    process.env.ESCROW_ADDRESS ? "ESCROW_ADDRESS" : "NEXT_PUBLIC_ESCROW_ADDRESS",
  );
  const relayer = privateKeyToAccount(requireEnv("RELAYER_PRIVATE_KEY"));

  const prisma = new PrismaClient();
  const publicClient = createPublicClient({ chain: arcTestnet, transport: http(rpcUrl) });
  const walletClient = createWalletClient({
    account: relayer,
    chain: arcTestnet,
    transport: http(rpcUrl),
  });

  async function recentFromBlock(): Promise<bigint> {
    const latest = await publicClient.getBlockNumber();
    return latest > GETLOGS_MAX_RANGE ? latest - GETLOGS_MAX_RANGE : BigInt(0);
  }

  async function reconcileToDb(claim: {
    id: string;
    chainClaimId: string;
    senderAddress: string;
  }): Promise<{ result: string; txHash: string | null }> {
    const claimId = claim.chainClaimId;
    const stored = await publicClient.readContract({
      address: escrowAddress,
      abi: escrowAbi,
      functionName: "claims",
      args: [claimId],
    });
    const status = stored[3];

    if (status === CHAIN_STATUS_REFUNDED) {
      const logs = await publicClient.getContractEvents({
        address: escrowAddress,
        abi: escrowAbi,
        eventName: "ClaimRefunded",
        args: { claimId },
        fromBlock: await recentFromBlock(),
        toBlock: "latest",
      });
      const refundedLog = logs[logs.length - 1];
      const sender = refundedLog?.args?.sender as string | undefined;
      const txHash = refundedLog?.transactionHash ?? null;
      if (!sender) {
        return { result: "refunded-onchain-event-pending", txHash: null };
      }
      if (sender.toLowerCase() !== claim.senderAddress.toLowerCase()) {
        log(
          `claim=${claimId} WARN refund sender onchain ${sender} != recorded ${claim.senderAddress}`,
        );
        return { result: "refunded-sender-mismatch", txHash };
      }
      await prisma.claimPayment.update({
        where: { id: claim.id },
        data: { status: "refunded", settlementTxHash: txHash },
      });
      return { result: "refunded", txHash };
    }

    if (status === CHAIN_STATUS_CLAIMED) {
      const logs = await publicClient.getContractEvents({
        address: escrowAddress,
        abi: escrowAbi,
        eventName: "ClaimSettled",
        args: { claimId },
        fromBlock: await recentFromBlock(),
        toBlock: "latest",
      });
      const settledLog = logs[logs.length - 1];
      const recipient = settledLog?.args?.recipient as string | undefined;
      const txHash = settledLog?.transactionHash ?? null;
      if (!recipient) {
        return { result: "claimed-onchain-event-pending", txHash: null };
      }
      await prisma.claimPayment.update({
        where: { id: claim.id },
        data: { status: "claimed", recipientAddress: recipient, settlementTxHash: txHash },
      });
      return { result: "claimed", txHash };
    }

    return { result: `not-final(status=${status})`, txHash: null };
  }

  async function processClaim(
    claim: { id: string; chainClaimId: string; senderAddress: string },
    chainNowSeconds: bigint,
  ): Promise<void> {
    const claimId = claim.chainClaimId;
    const stored = await publicClient.readContract({
      address: escrowAddress,
      abi: escrowAbi,
      functionName: "claims",
      args: [claimId],
    });
    const onchainExpiresAt = stored[2] as bigint;
    const status = stored[3];

    if (status === CHAIN_STATUS_CLAIMED || status === CHAIN_STATUS_REFUNDED) {
      const r = await reconcileToDb(claim);
      log(`claim=${claimId} skip=already-final reconciled=${r.result} tx=${r.txHash ?? "-"}`);
      return;
    }

    if (status === CHAIN_STATUS_NONE) {
      log(`claim=${claimId} skip=not-on-chain(status=none)`);
      return;
    }

    if (status !== CHAIN_STATUS_PENDING || chainNowSeconds <= onchainExpiresAt) {
      log(`claim=${claimId} skip=not-expired-onchain`);
      return;
    }

    let hash: string;
    try {
      hash = await walletClient.writeContract({
        address: escrowAddress,
        abi: escrowAbi,
        functionName: "refundExpired",
        args: [claimId],
      });
    } catch (err) {
      auditIntent({
        outcome: "rejected",
        operation: "claim_refund",
        userId: AUDIT_USER,
        idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
        ref: claim.id,
        reason: "chain_rejected",
        actor: "refund-worker",
      });
      const r = await reconcileToDb(claim);
      log(
        `claim=${claimId} refund-tx-rejected="${revertLabel(err)}" ` +
          `reconciled=${r.result} tx=${r.txHash ?? "-"}`,
      );
      return;
    }

    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") {
      auditIntent({
        outcome: "rejected",
        operation: "claim_refund",
        userId: AUDIT_USER,
        idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
        ref: claim.id,
        reason: "tx_reverted",
        txHash: hash,
        actor: "refund-worker",
      });
      log(`claim=${claimId} refund-tx-reverted tx=${hash}`);
      return;
    }

    auditIntent({
      outcome: "accepted",
      operation: "claim_refund",
      userId: AUDIT_USER,
      idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
      ref: claim.id,
      txHash: hash,
      actor: "refund-worker",
    });

    const r = await reconcileToDb(claim);
    log(`claim=${claimId} refunded tx=${hash} db=${r.result}`);
  }

  async function runRound(): Promise<void> {
    const now = new Date();
    const claims = await prisma.claimPayment.findMany({
      where: { status: "pending", expiresAt: { lt: now } },
      orderBy: { expiresAt: "asc" },
      take: MAX_PER_ROUND,
      select: { id: true, chainClaimId: true, senderAddress: true },
    });

    if (claims.length === 0) {
      log("round: 0 expired claims to process");
      return;
    }
    log(`round: ${claims.length} expired claims (maximum ${MAX_PER_ROUND})`);

    const block = await publicClient.getBlock();
    const chainNowSeconds = BigInt(block.timestamp);

    for (const claim of claims) {
      try {
        await processClaim(claim, chainNowSeconds);
      } catch (err) {
        log(
          `claim=${claim.chainClaimId} ERROR ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  function sleep(seconds: number, shouldStop: () => boolean): Promise<void> {
    return new Promise((resolve) => {
      let elapsed = 0;
      const tick = () => {
        if (shouldStop() || elapsed >= seconds) {
          resolve();
          return;
        }
        elapsed += 1;
        setTimeout(tick, 1000);
      };
      setTimeout(tick, 1000);
    });
  }

  let stopping = false;
  const onSignal = (sig: string) => {
    log(`received ${sig}; stopping after the current round`);
    stopping = true;
  };
  process.on("SIGTERM", () => onSignal("SIGTERM"));
  process.on("SIGINT", () => onSignal("SIGINT"));

  log(
    RUN_ONCE
      ? `starting (single run) relayer=${relayer.address} escrow=${escrowAddress}`
      : `starting (loop every ${INTERVAL_SECONDS}s) relayer=${relayer.address} escrow=${escrowAddress}`,
  );

  try {
    if (RUN_ONCE) {
      await runRound();
    } else {
      while (!stopping) {
        try {
          await runRound();
        } catch (err) {
          log(`round failed; skipping: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (stopping) break;
        await sleep(INTERVAL_SECONDS, () => stopping);
      }
    }
  } finally {
    await prisma.$disconnect();
  }
})().catch((error) => {
  console.error("[refund-worker] fatal:", error);
  process.exitCode = 1;
});
