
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

  const EXPIRY_SECONDS = Number(process.env.SEED_EXPIRY_SECONDS ?? "120");
  const AMOUNT_ATOMIC = process.env.SEED_AMOUNT_ATOMIC ?? "1000000";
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
      throw new Error(`Missing ${name} trong env, xem apps/api/.env.example.`);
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

  function base64Url(buf: Buffer): string {
    return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function canonicalizeEmail(raw: string): string {
    const trimmed = raw.trim();
    const at = trimmed.lastIndexOf("@");
    const local = trimmed.slice(0, at);
    const domain = trimmed.slice(at + 1).toLowerCase();
    return `${local}@${domain}`;
  }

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
  if (amount <= BigInt(0)) throw new Error("SEED_AMOUNT_ATOMIC must be greater than 0.");

  const publicClient = createPublicClient({ chain: arcTestnet, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account, chain: arcTestnet, transport: http(rpcUrl) });

  try {
    const balance = (await publicClient.readContract({
      address: usdcAddress,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [senderAddress],
    })) as bigint;
    if (balance < amount) {
      throw new Error(
        `Demo wallet ${senderAddress} has only ${balance} atomic USDC; ${amount} is required. ` +
          `Fund it with test USDC from the faucet and run this script again.`,
      );
    }

    const claimId = `0x${nodeCrypto.randomBytes(32).toString("hex")}`;
    const expiresAtUnix = Math.floor(Date.now() / 1000) + EXPIRY_SECONDS;
    const expiresAt = new Date(expiresAtUnix * 1000);

    console.log(`Demo wallet (sender): ${senderAddress}`);
    console.log(`Escrow: ${escrowAddress}  USDC: ${usdcAddress}`);
    console.log(`claimId (onchain, bytes32): ${claimId}`);
    console.log(`Amount: ${amount} atomic USDC`);

    console.log("Approving USDC for escrow...");
    const approveHash = await walletClient.writeContract({
      address: usdcAddress,
      abi: erc20Abi,
      functionName: "approve",
      args: [escrowAddress, amount],
    });
    const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash });
    if (approveReceipt.status !== "success") {
      throw new Error(`approve failed onchain (tx ${approveHash}).`);
    }
    console.log(`approve ok: ${approveHash}`);

    console.log(`Creating claim (expiry = +${EXPIRY_SECONDS}s)...`);
    const createHash = await walletClient.writeContract({
      address: escrowAddress,
      abi: createClaimAbi,
      functionName: "createClaim",
      args: [claimId, amount, BigInt(expiresAtUnix)],
    });
    const createReceipt = await publicClient.waitForTransactionReceipt({ hash: createHash });
    if (createReceipt.status !== "success") {
      throw new Error(`createClaim failed onchain (tx ${createHash}).`);
    }
    console.log(`createClaim ok: ${createHash}`);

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
    console.log(`Expires at: ${expiresAt.toISOString()} (in ${EXPIRY_SECONDS}s)`);
    console.log("");
    console.log("HOW TO TEST THE REFUND:");
    console.log("  1. Sign in to the mobile app with the sender wallet and open Activity.");
    console.log(`  2. WAIT until after ${expiresAt.toISOString()}, then pull to refresh.`);
    console.log('  3. Tap "Refund", sign with the passkey, and confirm ClaimRefunded on Arcscan.');
    console.log(`  4. Confirm that demo wallet ${senderAddress} regained ${amount} atomic USDC.`);
    console.log("============================================");
  } finally {
    await prisma.$disconnect();
  }
})().catch((error) => {
  console.error("Failed to seed an expired claim:", error);
  process.exitCode = 1;
});
