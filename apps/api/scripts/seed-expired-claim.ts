// Seed 1 claim escrow SẮP hết hạn để test/demo luồng refund (M5).
//
// Contract từ chối expiry trong quá khứ (createClaim revert InvalidExpiry khi
// expiresAt <= block.timestamp, xem contracts/src/ClaimEscrow.sol §createClaim),
// nên KHÔNG thể seed thẳng 1 claim đã hết hạn. Cách làm: tạo claim với expiry
// = now + EXPIRY_SECONDS (mặc định 120s), nạp USDC thật từ ví demo (EOA), rồi
// CHỜ tới lúc hết hạn mới bấm "Hoàn tiền". Script in rõ thời điểm hết hạn +
// hướng dẫn chờ.
//
// Ví demo ở đây là 1 EOA (SEED_SENDER_PRIVATE_KEY, fallback DEPLOYER_PRIVATE_KEY)
// vì script chạy headless không ký được passkey. EOA đó chính là "sender" ghi
// trong claim; refundExpired luôn hoàn về đúng sender này dù ai trigger (permis-
// sionless), nên demo T chỉ cần theo dõi số dư USDC của EOA đó tăng lên sau khi
// hoàn. Chạy: npm run db:seed:expired
//
// KHÔNG log email/PII. Chạy được với Node ≥ 22.18 (type-strip .ts + require(esm)).
// Toàn bộ đặt trong IIFE để không rò biến ra global script scope (tránh đụng
// khai báo trong scripts/seed.ts khi tsc quét cả 2 file).

(async () => {
  const nodeCrypto = require("crypto");
  const { AliasType, PrismaClient } = require("@prisma/client");
  const {
    createPublicClient,
    createWalletClient,
    http,
    erc20Abi,
    getAddress,
  } = require("viem");
  const { privateKeyToAccount } = require("viem/accounts");
  const { arcTestnet } = require("viem/chains");

  const prisma = new PrismaClient();

  // --- Tham số (env override được) ---
  const EXPIRY_SECONDS = Number(process.env.SEED_EXPIRY_SECONDS ?? "120"); // 2 phút
  const AMOUNT_ATOMIC = process.env.SEED_AMOUNT_ATOMIC ?? "1000000"; // 1 USDC (6 decimals)
  const DEMO_EMAIL = process.env.SEED_DEMO_EMAIL ?? `refund-demo-${Date.now()}@veyapay.demo`;

  const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

  const createClaimAbi = [
    {
      type: "function",
      name: "createClaim",
      stateMutability: "nonpayable",
      inputs: [
        { name: "claimId", type: "bytes32" },
        { name: "amount", type: "uint128" },
        { name: "expiresAt", type: "uint64" },
      ],
      outputs: [],
    },
  ] as const;

  function requireEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
      throw new Error(`Thiếu ${name} trong env, xem apps/api/.env.example.`);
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

  function base64Url(buf: Buffer): string {
    return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  // Trim + lowercase domain, giống canonicalizeEmail trong lib/claims.ts.
  function canonicalizeEmail(raw: string): string {
    const trimmed = raw.trim();
    const at = trimmed.lastIndexOf("@");
    const local = trimmed.slice(0, at);
    const domain = trimmed.slice(at + 1).toLowerCase();
    return `${local}@${domain}`;
  }

  // Khớp format encryptAlias trong lib/claims.ts: `<iv b64url>.<(ct||tag) b64url>`
  // (Web Crypto AES-GCM nối 16-byte auth tag vào cuối ciphertext). Chỉ chạy khi
  // có ALIAS_ENCRYPTION_KEY hợp lệ; nếu không, GET /api/claims/:id tự fallback
  // "***" nên vẫn demo được refund.
  function tryEncryptAlias(plaintext: string): string | null {
    const keyHex = process.env.ALIAS_ENCRYPTION_KEY;
    if (!keyHex || !/^[0-9a-fA-F]{64}$/.test(keyHex)) return null;
    const key = Buffer.from(keyHex, "hex");
    const iv = nodeCrypto.randomBytes(12);
    const cipher = nodeCrypto.createCipheriv("aes-256-gcm", key, iv);
    const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${base64Url(iv)}.${base64Url(Buffer.concat([ct, tag]))}`;
  }

  // HMAC-SHA256(canonicalValue) keyed bằng ALIAS_INDEX_SECRET (utf8), hex, khớp
  // blindIndex trong lib/claims.ts.
  function tryBlindIndex(canonicalValue: string): string | null {
    const secret = process.env.ALIAS_INDEX_SECRET;
    if (!secret) return null;
    return nodeCrypto.createHmac("sha256", secret).update(canonicalValue).digest("hex");
  }

  const rpcUrl = requireEnv("ARC_TESTNET_RPC");
  const escrowAddress = requireAddress(
    process.env.ESCROW_ADDRESS ? "ESCROW_ADDRESS" : "NEXT_PUBLIC_ESCROW_ADDRESS",
  );
  const usdcAddress = getAddress(
    requireEnv(process.env.USDC_ADDRESS ? "USDC_ADDRESS" : "NEXT_PUBLIC_USDC_ADDRESS"),
  );
  const senderPk = process.env.SEED_SENDER_PRIVATE_KEY ?? requireEnv("DEPLOYER_PRIVATE_KEY");
  const account = privateKeyToAccount(senderPk);
  const senderAddress = account.address;

  const amount = BigInt(AMOUNT_ATOMIC);
  if (amount <= BigInt(0)) throw new Error("SEED_AMOUNT_ATOMIC phải > 0.");

  const publicClient = createPublicClient({ chain: arcTestnet, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account, chain: arcTestnet, transport: http(rpcUrl) });

  try {
    // Kiểm tra số dư USDC của ví demo trước khi nạp, báo sớm nếu thiếu.
    const balance = (await publicClient.readContract({
      address: usdcAddress,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [senderAddress],
    })) as bigint;
    if (balance < amount) {
      throw new Error(
        `Ví demo ${senderAddress} chỉ có ${balance} atomic USDC, cần ${amount}. ` +
          `Nạp test USDC từ faucet rồi chạy lại.`,
      );
    }

    const claimId = `0x${nodeCrypto.randomBytes(32).toString("hex")}`;
    const expiresAtUnix = Math.floor(Date.now() / 1000) + EXPIRY_SECONDS;
    const expiresAt = new Date(expiresAtUnix * 1000);

    console.log(`Ví demo (sender): ${senderAddress}`);
    console.log(`Escrow: ${escrowAddress}  USDC: ${usdcAddress}`);
    console.log(`claimId (onchain, bytes32): ${claimId}`);
    console.log(`Số tiền: ${amount} atomic USDC`);

    // 1) approve USDC cho escrow.
    console.log("Đang approve USDC cho escrow...");
    const approveHash = await walletClient.writeContract({
      address: usdcAddress,
      abi: erc20Abi,
      functionName: "approve",
      args: [escrowAddress, amount],
    });
    const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash });
    if (approveReceipt.status !== "success") {
      throw new Error(`approve thất bại onchain (tx ${approveHash}).`);
    }
    console.log(`approve ok: ${approveHash}`);

    // 2) createClaim, nạp USDC vào escrow, sender = ví demo.
    console.log(`Đang createClaim (expiry = +${EXPIRY_SECONDS}s)...`);
    const createHash = await walletClient.writeContract({
      address: escrowAddress,
      abi: createClaimAbi,
      functionName: "createClaim",
      args: [claimId, amount, BigInt(expiresAtUnix)],
    });
    const createReceipt = await publicClient.waitForTransactionReceipt({ hash: createHash });
    if (createReceipt.status !== "success") {
      throw new Error(`createClaim thất bại onchain (tx ${createHash}).`);
    }
    console.log(`createClaim ok: ${createHash}`);

    // 3) Ghi ClaimPayment (status=pending) để /claim/[id] + route refund dùng.
    const canonicalEmail = canonicalizeEmail(DEMO_EMAIL);
    const encryptedAlias =
      tryEncryptAlias(canonicalEmail) ?? "demo:v1:refund-seed-no-encryption-key";
    const aliasBlindIndex =
      tryBlindIndex(canonicalEmail) ?? `demo:v1:${nodeCrypto.randomBytes(16).toString("hex")}`;

    const claimPayment = await prisma.claimPayment.create({
      data: {
        chainClaimId: claimId,
        senderAddress,
        aliasType: AliasType.email,
        encryptedAlias,
        aliasBlindIndex,
        amountAtomic: amount.toString(),
        expiresAt,
        status: "pending",
        depositTxHash: createHash,
      },
    });

    console.log("");
    console.log("================= SEED XONG =================");
    console.log(`ClaimPayment id (DB): ${claimPayment.id}`);
    console.log(`Hết hạn lúc: ${expiresAt.toISOString()} (${EXPIRY_SECONDS}s nữa)`);
    console.log("");
    console.log("CÁCH TEST REFUND:");
    console.log("  1. Đăng nhập mobile bằng ví sender và mở tab Activity.");
    console.log(`  2. CHỜ tới sau ${expiresAt.toISOString()} rồi kéo để làm mới.`);
    console.log('  3. Bấm "Hoàn tiền", ký bằng passkey → ClaimRefunded trên Arcscan.');
    console.log(`  4. Kiểm tra số dư USDC của ví demo ${senderAddress} tăng lại ${amount} atomic.`);
    console.log("============================================");
  } finally {
    await prisma.$disconnect();
  }
})().catch((error) => {
  console.error("Seed expired claim thất bại:", error);
  process.exitCode = 1;
});
