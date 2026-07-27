
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  http,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arcTestnet } from "viem/chains";
import { claimEscrowAbi, getEscrowAddress } from "@/lib/claims";
import { buildResolutionTypedData, type ResolutionMessage } from "@/lib/resolution";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name} in the environment — see apps/api/.env.example.`);
  }
  return value;
}

function getRpcUrl(): string {
  return requireEnv("ARC_TESTNET_RPC");
}

export function getVerifierAccount() {
  const privateKey = requireEnv("VERIFIER_PRIVATE_KEY");
  return privateKeyToAccount(privateKey as Hex);
}

function getRelayerAccount() {
  const privateKey = requireEnv("RELAYER_PRIVATE_KEY");
  return privateKeyToAccount(privateKey as Hex);
}

export async function signClaimAuthorization(params: {
  claimId: Hex;
  recipient: Address;
  deadline: bigint;
  nonce: bigint;
}): Promise<Hex> {
  const verifier = getVerifierAccount();
  const escrowAddress = getEscrowAddress();

  return verifier.signTypedData({
    domain: {
      name: "VeyaPay ClaimEscrow",
      version: "1",
      chainId: arcTestnet.id,
      verifyingContract: escrowAddress,
    },
    types: {
      ClaimAuthorization: [
        { name: "claimId", type: "bytes32" },
        { name: "recipient", type: "address" },
        { name: "deadline", type: "uint64" },
        { name: "nonce", type: "uint256" },
      ],
    },
    primaryType: "ClaimAuthorization",
    message: {
      claimId: params.claimId,
      recipient: params.recipient,
      deadline: params.deadline,
      nonce: params.nonce,
    },
  });
}

export async function signResolution(message: ResolutionMessage): Promise<Hex> {
  const verifier = getVerifierAccount();
  return verifier.signTypedData(buildResolutionTypedData(message));
}

function friendlyRelayError(err: unknown): string {
  if (err instanceof BaseError) {
    const revertError = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revertError instanceof ContractFunctionRevertedError) {
      const errorName = revertError.data?.errorName;
      switch (errorName) {
        case "ClaimNotPending":
          return "This claim was already claimed or refunded.";
        case "ClaimExpired":
          return "This claim has expired and can no longer be claimed.";
        case "AuthorizationExpired":
          return "The claim authorization has expired. Start again.";
        case "InvalidSignature":
          return "The verification signature is invalid.";
        default:
          return `The claim transaction was rejected onchain (${errorName ?? "unknown reason"}).`;
      }
    }
    return err.shortMessage ?? "Could not submit the claim transaction onchain.";
  }
  return err instanceof Error ? err.message : "Could not submit the claim transaction onchain.";
}

const CHAIN_STATUS_CLAIMED = 2;
const CHAIN_STATUS_REFUNDED = 3;

const GETLOGS_MAX_RANGE = BigInt(9000);
async function recentFromBlock(
  publicClient: ReturnType<typeof createPublicClient>,
): Promise<bigint> {
  const latest = await publicClient.getBlockNumber();
  return latest > GETLOGS_MAX_RANGE ? latest - GETLOGS_MAX_RANGE : BigInt(0);
}

export async function reconcileClaimFromChain(
  claimId: Hex,
): Promise<
  { settled: true; recipient: Address; settlementTxHash: Hex } | { settled: false }
> {
  const rpcUrl = getRpcUrl();
  const escrowAddress = getEscrowAddress();
  const publicClient = createPublicClient({
    chain: arcTestnet,
    transport: http(rpcUrl),
  });

  const stored = await publicClient.readContract({
    address: escrowAddress,
    abi: claimEscrowAbi,
    functionName: "claims",
    args: [claimId],
  });
  const status = stored[3];
  if (status !== CHAIN_STATUS_CLAIMED) {
    return { settled: false };
  }

  const logs = await publicClient.getContractEvents({
    address: escrowAddress,
    abi: claimEscrowAbi,
    eventName: "ClaimSettled",
    args: { claimId },
    fromBlock: await recentFromBlock(publicClient),
    toBlock: "latest",
  });
  const settledLog = logs[logs.length - 1];
  if (!settledLog?.args?.recipient) {
    return { settled: false };
  }
  return {
    settled: true,
    recipient: settledLog.args.recipient,
    settlementTxHash: settledLog.transactionHash,
  };
}

export async function reconcileRefundFromChain(
  claimId: Hex,
): Promise<
  { refunded: true; sender: Address; refundTxHash: Hex } | { refunded: false }
> {
  const rpcUrl = getRpcUrl();
  const escrowAddress = getEscrowAddress();
  const publicClient = createPublicClient({
    chain: arcTestnet,
    transport: http(rpcUrl),
  });

  const stored = await publicClient.readContract({
    address: escrowAddress,
    abi: claimEscrowAbi,
    functionName: "claims",
    args: [claimId],
  });
  const status = stored[3];
  if (status !== CHAIN_STATUS_REFUNDED) {
    return { refunded: false };
  }

  const logs = await publicClient.getContractEvents({
    address: escrowAddress,
    abi: claimEscrowAbi,
    eventName: "ClaimRefunded",
    args: { claimId },
    fromBlock: await recentFromBlock(publicClient),
    toBlock: "latest",
  });
  const refundedLog = logs[logs.length - 1];
  if (!refundedLog?.args?.sender) {
    return { refunded: false };
  }
  return {
    refunded: true,
    sender: refundedLog.args.sender,
    refundTxHash: refundedLog.transactionHash,
  };
}

export async function relayClaim(params: {
  claimId: Hex;
  recipient: Address;
  deadline: bigint;
  nonce: bigint;
  signature: Hex;
}): Promise<TransactionReceipt> {
  const relayer = getRelayerAccount();
  const rpcUrl = getRpcUrl();
  const escrowAddress = getEscrowAddress();

  const walletClient = createWalletClient({
    account: relayer,
    chain: arcTestnet,
    transport: http(rpcUrl),
  });
  const publicClient = createPublicClient({
    chain: arcTestnet,
    transport: http(rpcUrl),
  });

  try {
    const hash = await walletClient.writeContract({
      address: escrowAddress,
      abi: claimEscrowAbi,
      functionName: "claim",
      args: [params.claimId, params.recipient, params.deadline, params.nonce, params.signature],
    });

    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") {
      throw new Error("The claim() transaction failed onchain.");
    }
    return receipt;
  } catch (err) {
    throw new Error(friendlyRelayError(err));
  }
}
