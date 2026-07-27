// Server-only. Verifier ký EIP-712 claim authorization (không giữ tiền) +
// relayer submit tx claim() sau khi có chữ ký đó (2 vai trò tách biệt theo
// docs/SECURITY_PRIVACY.md §2 "Separate resolver and claim-verifier keys" +
// comment sẵn có trong .env.example "verifier never holds funds").
// KHÔNG import từ client component.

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
    throw new Error(`Thiếu ${name} trong env — xem apps/api/.env.example.`);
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

/** Ký EIP-712 ClaimAuthorization — domain khớp y hệt
 * contracts/src/ClaimEscrow.sol (`domainSeparator` trong constructor). */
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

/** Ký EIP-712 Resolution cho direct transfer đến @username (M3,
 * docs/TECHNICAL_SPEC.md §5). Verifier attest "username này resolve ra recipient
 * address này, hạn tới expiresAt". Client verify chữ ký trước khi hiển thị
 * recipient để user xác nhận; server (record route) verify lại. */
export async function signResolution(message: ResolutionMessage): Promise<Hex> {
  const verifier = getVerifierAccount();
  return verifier.signTypedData(buildResolutionTypedData(message));
}

/** Map lỗi revert onchain sang message thân thiện, không lộ chi tiết kỹ
 * thuật thô cho người nhận trên trang claim. */
function friendlyRelayError(err: unknown): string {
  if (err instanceof BaseError) {
    const revertError = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revertError instanceof ContractFunctionRevertedError) {
      const errorName = revertError.data?.errorName;
      switch (errorName) {
        case "ClaimNotPending":
          return "Claim này đã được nhận hoặc hoàn tiền trước đó.";
        case "ClaimExpired":
          return "Claim đã hết hạn, không thể nhận nữa.";
        case "AuthorizationExpired":
          return "Uỷ quyền nhận tiền đã hết hạn, thử lại từ đầu.";
        case "InvalidSignature":
          return "Chữ ký xác thực không hợp lệ.";
        default:
          return `Giao dịch nhận tiền bị từ chối onchain (${errorName ?? "không rõ lý do"}).`;
      }
    }
    return err.shortMessage ?? "Không gửi được giao dịch nhận tiền lên chain.";
  }
  return err instanceof Error ? err.message : "Không gửi được giao dịch nhận tiền lên chain.";
}

/** ClaimStatus enum onchain (khớp contracts/src/ClaimEscrow.sol). */
const CHAIN_STATUS_CLAIMED = 2;
const CHAIN_STATUS_REFUNDED = 3;

// Arc RPC giới hạn eth_getLogs tối đa 10,000 block/lần → KHÔNG query
// earliest→latest. Claim settle/refund xảy ra ngay sau deposit (vài block) nên
// cửa sổ 9000 block gần nhất thừa phủ cho luồng demo. Trả fromBlock an toàn.
const GETLOGS_MAX_RANGE = BigInt(9000);
async function recentFromBlock(
  publicClient: ReturnType<typeof createPublicClient>,
): Promise<bigint> {
  const latest = await publicClient.getBlockNumber();
  return latest > GETLOGS_MAX_RANGE ? latest - GETLOGS_MAX_RANGE : BigInt(0);
}

/** Đọc trạng thái claim onchain theo claimId để tự chữa khi DB lệch với chain
 * (ví dụ relay claim() thành công nhưng update DB thất bại ngay sau đó, khiến
 * DB kẹt "pending" dù tiền đã chuyển). Nếu onchain đã Claimed, tra event
 * ClaimSettled để lấy recipient + txHash thật. Chain là nguồn sự thật. */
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

  // Đã Claimed onchain — lấy recipient + txHash từ event ClaimSettled (claimId
  // là indexed nên filter rẻ). Lấy log cuối cùng cho chắc (chỉ có đúng 1).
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

/** Đọc trạng thái refund onchain theo claimId để tự chữa DB (M5). Refund do
 * chính sender ký qua smart account (KHÔNG qua relayer) nên server không giữ
 * txHash, đối chiếu chain là nguồn sự thật. Nếu onchain đã Refunded, tra event
 * ClaimRefunded lấy sender + txHash thật. sender onchain phải khớp senderAddress
 * đã ghi trong claim (contract chỉ hoàn về đúng sender, bất biến SPEC.md §5). */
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

  // Đã Refunded onchain: lấy sender + txHash từ event ClaimRefunded (claimId
  // indexed nên filter rẻ). Chỉ có đúng 1 log, lấy log cuối cho chắc.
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

/** Submit tx claim() bằng relayer wallet (chỉ trả gas, không tự ý claim được
 * nếu thiếu chữ ký verifier hợp lệ — verifier ký ở signClaimAuthorization). */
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
      throw new Error("Giao dịch claim() thất bại onchain.");
    }
    return receipt;
  } catch (err) {
    throw new Error(friendlyRelayError(err));
  }
}
