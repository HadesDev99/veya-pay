// Auto-refund worker (F1): tự động hoàn tiền các claim escrow đã hết hạn mà
// người nhận không claim. Chạy được 2 cách:
//   - Local/tay: `npm run refund-worker`
//   - VPS: service riêng trong docker-compose (container refund-worker,
//     restart unless-stopped), tách hẳn container web (xem apps/api/Dockerfile.worker).
//
// refundExpired(claimId) là PERMISSIONLESS: bất kỳ ai gọi cũng chỉ khiến contract
// hoàn USDC về đúng `sender` đã ghi trong claim (bất biến SPEC.md §5). Worker chỉ
// TRẢ GAS bằng RELAYER_PRIVATE_KEY — KHÔNG đổi được đích đến, KHÔNG giữ tiền,
// KHÔNG ký thay user cho bất cứ hành động nào khác. Chain là nguồn sự thật: mọi
// update DB đi qua reconcile đọc lại chain (mirror reconcileRefundFromChain /
// reconcileClaimFromChain trong lib/verifier.ts), verify sender khớp trước khi ghi.
//
// BẤT BIẾN PII: KHÔNG log email/alias. Chỉ log claimId (bytes32 vô nghĩa),
// tx hash, kết quả — an toàn để lộ ra stdout/log container.
//
// An toàn từng vòng:
//   - xử lý tối đa REFUND_WORKER_MAX_PER_ROUND claim (mặc định 20)
//   - lỗi 1 claim không chặn claim khác (try/catch từng claim)
//   - RPC lỗi (không lấy được block health-check) thì BỎ vòng này, chờ vòng sau
//
// Vòng lặp: sleep REFUND_WORKER_INTERVAL_SECONDS giữa các vòng (mặc định 300).
// Đặt interval = 0 hoặc REFUND_WORKER_ONCE=1 để chạy đúng 1 lượt rồi exit (dùng
// khi test tay / cron ngoài). SIGTERM/SIGINT: dừng gọn sau vòng đang chạy.
//
// Node ≥ 22.18 (type-strip .ts + require(esm)). Toàn bộ trong IIFE để không rò
// biến ra global script scope (tránh đụng khai báo trong scripts/*.ts khi tsc
// quét chung thư mục).

(async () => {
  const { PrismaClient } = require("@prisma/client");
  const { createPublicClient, createWalletClient, http, getAddress } = require("viem");
  const { privateKeyToAccount } = require("viem/accounts");
  const { arcTestnet } = require("viem/chains");

  // D-012 A6 — audit backend signer. Worker cũng là "backend ký thay người
  // dùng" (trả gas cho refundExpired), nên mỗi lần gửi tx phải để lại đúng 1
  // dòng "[intent-audit]" như route intent.
  //
  // require thẳng file lib .ts được: worker chạy bằng `node scripts/refund-worker.ts`
  // (type-strip, Node ≥ 22.18) và stage `refund-worker` trong Dockerfile giữ
  // nguyên source đầy đủ từ stage builder (không phải standalone output), nên
  // ../lib/ luôn có mặt. intentAudit.ts chỉ có `import type` nên bị strip sạch,
  // không kéo theo runtime dependency nào. Verified: node -e "require('./lib/intentAudit.ts')".
  const { auditIntent } = require("../lib/intentAudit.ts");

  // Worker KHÔNG có session ⇒ không có userId thật và chưa derive idempotency
  // key (không đi qua intent layer). Sentinel cố định, danh tính lần refund nằm
  // ở ref (ClaimPayment.id) + txHash.
  const AUDIT_USER = "system-worker";
  const AUDIT_NO_IDEMPOTENCY_KEY = "-";

  // ---- Cấu hình (env override được) ----
  const INTERVAL_SECONDS = toPositiveIntOr(process.env.REFUND_WORKER_INTERVAL_SECONDS, 300);
  const MAX_PER_ROUND = toPositiveIntOr(process.env.REFUND_WORKER_MAX_PER_ROUND, 20);
  const RUN_ONCE =
    isTruthyEnv(process.env.REFUND_WORKER_ONCE) ||
    process.env.REFUND_WORKER_INTERVAL_SECONDS?.trim() === "0";

  // ClaimStatus enum onchain (khớp contracts/src/ClaimEscrow.sol).
  const CHAIN_STATUS_NONE = 0;
  const CHAIN_STATUS_PENDING = 1;
  const CHAIN_STATUS_CLAIMED = 2;
  const CHAIN_STATUS_REFUNDED = 3;

  // Arc RPC giới hạn eth_getLogs 10,000 block/lần → chỉ quét cửa sổ gần nhất.
  // Refund/settle xảy ra ngay sau deposit nên 9000 block thừa phủ (giống
  // recentFromBlock trong lib/verifier.ts).
  const GETLOGS_MAX_RANGE = BigInt(9000);

  const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

  // ABI subset đủ cho worker — khớp contracts/src/ClaimEscrow.sol + lib/claims.ts.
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
      throw new Error(`Thiếu ${name} trong env — xem apps/api/.env.example.`);
    }
    return value;
  }

  function requireAddress(name: string): string {
    const value = requireEnv(name);
    if (!ADDRESS_REGEX.test(value)) {
      throw new Error(`${name} không phải địa chỉ hợp lệ: ${value}`);
    }
    return getAddress(value);
  }

  function log(message: string): void {
    console.log(`[refund-worker] ${message}`);
  }

  // Nhãn gọn cho lỗi refund tx bị từ chối (thường do đua với claim/refund tay →
  // revert ClaimNotPending). viem BaseError set shortMessage kèm tên custom error;
  // chỉ dùng để log, không parse sâu.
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

  // Đọc chain rồi vá DB cho 1 claim đã ở trạng thái cuối onchain (Refunded/Claimed).
  // Idempotent + verify sender khớp trước khi ghi refunded (bất biến SPEC.md §5).
  // Trả { result, txHash } để log gọn.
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
        // Onchain đã Refunded nhưng chưa thấy event (lag getLogs) — để vòng sau vá.
        return { result: "refunded-onchain-event-pending", txHash: null };
      }
      if (sender.toLowerCase() !== claim.senderAddress.toLowerCase()) {
        // Lệch dữ liệu DB↔chain — KHÔNG ghi đè, cần soi tay.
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
      // Người nhận đã claim tay trước đó — vá DB sang claimed, KHÔNG refund.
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

  // Xử lý 1 claim: đối chiếu chain, refund nếu còn Pending & đã quá hạn onchain.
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

    // Đã ở trạng thái cuối (claim/refund tay trước đó) → chỉ reconcile DB, không lỗi.
    if (status === CHAIN_STATUS_CLAIMED || status === CHAIN_STATUS_REFUNDED) {
      const r = await reconcileToDb(claim);
      log(`claim=${claimId} skip=already-final reconciled=${r.result} tx=${r.txHash ?? "-"}`);
      return;
    }

    if (status === CHAIN_STATUS_NONE) {
      // Không có onchain (DB lệch, hoặc deposit chưa mined) — bỏ qua, không refund.
      log(`claim=${claimId} skip=not-on-chain(status=none)`);
      return;
    }

    // status === Pending: xác nhận đã quá hạn theo giờ CHAIN (không tin clock máy worker).
    if (status !== CHAIN_STATUS_PENDING || chainNowSeconds <= onchainExpiresAt) {
      log(`claim=${claimId} skip=not-expired-onchain`);
      return;
    }

    // Gọi refundExpired — tiền LUÔN về sender ghi trong contract, worker chỉ trả gas.
    let hash: string;
    try {
      hash = await walletClient.writeContract({
        address: escrowAddress,
        abi: escrowAbi,
        functionName: "refundExpired",
        args: [claimId],
      });
    } catch (err) {
      // Đua với claim/refund tay giữa lúc đọc và ghi → revert. Reconcile lại DB
      // theo chain rồi coi như xong, không ném lỗi.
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

    // Chain là nguồn sự thật: đọc lại + verify sender khớp rồi mới vá DB.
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
      log("round: 0 claim hết hạn cần xử lý");
      return;
    }
    log(`round: ${claims.length} claim hết hạn (tối đa ${MAX_PER_ROUND})`);

    // Health-check RPC 1 lần/vòng + lấy giờ chain để so hạn. Lỗi ở đây = RPC down
    // → ném lên để bỏ cả vòng (chờ vòng sau), không cố refund mù.
    const block = await publicClient.getBlock();
    const chainNowSeconds = BigInt(block.timestamp);

    for (const claim of claims) {
      try {
        await processClaim(claim, chainNowSeconds);
      } catch (err) {
        // Lỗi 1 claim (RPC lẻ, tx timeout...) KHÔNG chặn claim khác.
        log(
          `claim=${claim.chainClaimId} ERROR ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  // sleep có thể ngắt sớm khi nhận tín hiệu dừng (chia nhỏ 1s để SIGTERM không
  // phải chờ hết interval).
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
    log(`nhận ${sig}, dừng sau vòng hiện tại`);
    stopping = true;
  };
  process.on("SIGTERM", () => onSignal("SIGTERM"));
  process.on("SIGINT", () => onSignal("SIGINT"));

  log(
    RUN_ONCE
      ? `khởi động (chạy 1 lượt) relayer=${relayer.address} escrow=${escrowAddress}`
      : `khởi động (loop ${INTERVAL_SECONDS}s) relayer=${relayer.address} escrow=${escrowAddress}`,
  );

  try {
    if (RUN_ONCE) {
      await runRound();
    } else {
      while (!stopping) {
        try {
          await runRound();
        } catch (err) {
          // RPC/DB lỗi cấp vòng → bỏ vòng này, chờ vòng sau.
          log(`round lỗi, bỏ vòng: ${err instanceof Error ? err.message : String(err)}`);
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
