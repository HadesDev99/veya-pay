// D-012 — MODULE DUY NHẤT trong apps/api được phép chạm private key của service
// signer và gửi transaction thay người dùng. Server-only, KHÔNG import từ client.
//
// LUẬT KHÔNG ĐƯỢC PHÁ:
//  1. KHÔNG export hàm ký tuỳ ý. Không `sign(data)`, không `sendRawTransaction`,
//     không nhận calldata dựng sẵn từ caller. Lối vào DUY NHẤT là
//     executeAllowlistedCall.
//  2. Caller KHÔNG được truyền target/abi/functionName. Nó chỉ nói "operation
//     nào + args typed của operation đó"; bộ ba (target, abi, functionName) lấy
//     từ map TĨNH OPERATION_SPECS trong chính file này. Nhận abi từ caller =
//     caller tự chọn được hàm nào chạy trên địa chỉ nào ⇒ allowlist vô nghĩa.
//  3. Private key chỉ đọc từ env (secret manager trên VPS), KHÔNG bao giờ ghi
//     vào DB, log, response hay client bundle. Chỉ địa chỉ public được lộ ra.
//  4. Kill switch BACKEND_SIGNER_ENABLED phải được kiểm TRƯỚC mọi thao tác
//     chain. Chưa bật ⇒ không ký gì hết (route trả 503).
//
// Các lớp chặn thực sự chạy trước mỗi lần ký, theo đúng thứ tự:
//   a. kill switch;
//   b. operation của call phải TRÙNG operation của intent đã validate;
//   c. buildArgs của operation dựng args và assert chúng khớp intent — mọi giá
//      trị trong calldata quyết định TIỀN ĐI ĐÂU phải bằng field tương ứng của
//      intent (xem claim_settle bind recipient ↔ intent.destinationAddress);
//   d. assertAllowlistedCall(target, selector) với selector tính từ ABI TĨNH —
//      gọi lại ở đây dù route đã gọi (defense in depth cho route tương lai quên);
//   e. chain khớp + intent còn hạn + simulate trước khi gửi.

import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  getAbiItem,
  http,
  toFunctionSelector,
  type Abi,
  type AbiFunction,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arcTestnet } from "viem/chains";
import { claimEscrowAbi, getEscrowAddress } from "@/lib/claims";
import {
  PolicyError,
  assertAllowlistedCall,
  type AuthorizedIntent,
} from "@/lib/intentPolicy";

/** Kill switch chưa bật — backend signer đang tắt hoàn toàn. */
export class SignerDisabledError extends Error {
  readonly code = "signer_disabled";

  constructor(message = "Backend signer đang tắt.") {
    super(message);
    this.name = "SignerDisabledError";
  }
}

/** Chain từ chối / tx revert / RPC lỗi. */
export class ChainExecutionError extends Error {
  readonly code = "chain_failed";

  constructor(message: string) {
    super(message);
    this.name = "ChainExecutionError";
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Thiếu ${name} trong env — xem apps/api/.env.example.`);
  }
  return value;
}

/** SERVICE_SIGNER_PRIVATE_KEY nếu có, không thì tái dùng RELAYER_PRIVATE_KEY
 * (cùng vai trò "ví trả gas của hệ thống", tách được thì tách). Giá trị này
 * KHÔNG BAO GIỜ được trả ra ngoài hàm này. */
function getServiceSignerAccount() {
  const privateKey =
    process.env.SERVICE_SIGNER_PRIVATE_KEY?.trim() || requireEnv("RELAYER_PRIVATE_KEY");
  return privateKeyToAccount(privateKey as Hex);
}

// (Đã bỏ getServiceSignerAddress: không nơi nào dùng. Địa chỉ signer vẫn ra
// ngoài qua ExecutedCall.signerAddress của chính lần ký đó — đủ cho audit log.
// Cần lại thì thêm đúng lúc có người gọi, đừng để hàm chạm private key nằm chờ.)

/** Backend signer đã được bật chưa. Mặc định TẮT: thiếu env = tắt, sai giá trị
 * = tắt. Bật có chủ đích bằng đúng chuỗi '1'. */
export function isBackendSignerEnabled(): boolean {
  return process.env.BACKEND_SIGNER_ENABLED === "1";
}

/** Map revert onchain sang message thân thiện (cùng tinh thần friendlyRelayError
 * trong lib/verifier.ts), không phun chi tiết RPC thô ra client. */
function friendlyChainError(err: unknown): string {
  if (err instanceof BaseError) {
    const revertError = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revertError instanceof ContractFunctionRevertedError) {
      const errorName = revertError.data?.errorName;
      switch (errorName) {
        case "ClaimNotPending":
          return "Claim này đã được nhận hoặc hoàn tiền trước đó.";
        case "ClaimNotExpired":
          return "Claim chưa hết hạn nên chưa hoàn tiền được.";
        case "ClaimExpired":
          return "Claim đã hết hạn.";
        case "TransferFailed":
          return "Chuyển token thất bại onchain.";
        default:
          return `Giao dịch bị từ chối onchain (${errorName ?? "không rõ lý do"}).`;
      }
    }
    return err.shortMessage ?? "Không gửi được giao dịch lên chain.";
  }
  return err instanceof Error ? err.message : "Không gửi được giao dịch lên chain.";
}

// ---------------------------------------------------------------------------
// Map TĨNH operation → call duy nhất được phép
// ---------------------------------------------------------------------------

/** Operation backend signer biết thực thi. Hẹp hơn IntentOperation: một
 * operation chỉ vào được đây khi đã có spec bên dưới. */
export type ServiceOperation = "claim_refund" | "claim_settle";

/** Args mà caller được phép truyền, typed theo operation. KHÔNG có nhánh nào
 * nhận abi/target/functionName/calldata. */
export type ServiceCall =
  | { operation: "claim_refund"; chainClaimId: Hex }
  | {
      operation: "claim_settle";
      chainClaimId: Hex;
      recipient: Address;
      authorizationDeadline: bigint;
      authorizationNonce: bigint;
      verifierSignature: Hex;
    };

interface OperationSpec<C extends ServiceCall> {
  /** Địa chỉ đích — hàm chứ không phải hằng, vì địa chỉ đọc từ env lúc chạy. */
  readonly resolveTarget: () => Address;
  /** ABI hằng số nội bộ (lib/claims.ts), KHÔNG bao giờ từ caller. */
  readonly abi: Abi;
  readonly functionName: string;
  /** Dựng mảng args cuối cùng VÀ assert chúng khớp intent. Mọi giá trị quyết
   * định tiền đi đâu/bao nhiêu phải được đối chiếu ở đây. */
  readonly buildArgs: (intent: AuthorizedIntent, call: C) => readonly unknown[];
}

type OperationSpecMap = {
  [K in ServiceOperation]: OperationSpec<Extract<ServiceCall, { operation: K }>>;
};

const OPERATION_SPECS: OperationSpecMap = {
  // refundExpired(bytes32) không nhận đích/số tiền trong calldata: contract tự
  // hoàn về `stored.sender` và đúng số đã khoá, nên KHÔNG có gì để bind thêm —
  // đích của intent đã được route đối chiếu với ClaimPayment.senderAddress.
  claim_refund: {
    resolveTarget: getEscrowAddress,
    abi: claimEscrowAbi as unknown as Abi,
    functionName: "refundExpired",
    buildArgs: (_intent, call) => [call.chainClaimId],
  },
  // claim(...) CÓ đích trong calldata ⇒ phải bind: recipient trong args là nơi
  // tiền chảy tới, buộc bằng destinationAddress của intent.
  claim_settle: {
    resolveTarget: getEscrowAddress,
    abi: claimEscrowAbi as unknown as Abi,
    functionName: "claim",
    buildArgs: (intent, call) => {
      if (call.recipient.toLowerCase() !== intent.destinationAddress.toLowerCase()) {
        throw new PolicyError(
          "destination_mismatch",
          "Người nhận trong calldata không khớp đích của intent.",
        );
      }
      return [
        call.chainClaimId,
        call.recipient,
        call.authorizationDeadline,
        call.authorizationNonce,
        call.verifierSignature,
      ];
    },
  },
};

/** Selector 4 byte của một hàm trong ABI TĨNH. Ném nếu ABI không có hàm đó —
 * nghĩa là map operation đã lệch khỏi ABI, phải sửa code chứ không phải bỏ qua. */
function selectorOf(abi: Abi, functionName: string): Hex {
  const item = getAbiItem({ abi, name: functionName });
  if (!item || item.type !== "function") {
    throw new Error(
      `ABI tĩnh không có function '${functionName}' — OPERATION_SPECS lệch ABI.`,
    );
  }
  return toFunctionSelector(item as AbiFunction);
}

interface ResolvedCall {
  target: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
}

/** operation + args typed → (target, abi, functionName, args) đã bind intent.
 * Switch chứ không index động: mỗi nhánh narrow đúng kiểu args của nó. */
function resolveCall(intent: AuthorizedIntent, call: ServiceCall): ResolvedCall {
  switch (call.operation) {
    case "claim_refund": {
      const spec = OPERATION_SPECS.claim_refund;
      return {
        target: spec.resolveTarget(),
        abi: spec.abi,
        functionName: spec.functionName,
        args: spec.buildArgs(intent, call),
      };
    }
    case "claim_settle": {
      const spec = OPERATION_SPECS.claim_settle;
      return {
        target: spec.resolveTarget(),
        abi: spec.abi,
        functionName: spec.functionName,
        args: spec.buildArgs(intent, call),
      };
    }
  }
}

/** Assert-only: operation này có (target, selector) nằm trong allowlist không —
 * KHÔNG ký, KHÔNG chạm private key, KHÔNG chạm RPC.
 *
 * Dùng cho các đường ký CŨ chưa chuyển hẳn sang executeAllowlistedCall (vd
 * relayClaim trong lib/verifier.ts): ít nhất chúng cũng phải đi qua đúng
 * allowlist với đúng selector mà D-012 công nhận. */
export function assertOperationAllowlisted(operation: ServiceOperation): void {
  const spec = OPERATION_SPECS[operation];
  assertAllowlistedCall(spec.resolveTarget(), selectorOf(spec.abi, spec.functionName));
}

export interface ExecutedCall {
  txHash: Hex;
  receipt: TransactionReceipt;
  signerAddress: Address;
}

/** Gửi ĐÚNG MỘT call đã nằm trong allowlist, thay mặt một intent đã validate.
 *
 * Thứ tự cố định: kill switch → operation khớp intent → bind args → allowlist
 * theo selector → chain khớp → intent còn hạn → simulate → gửi → đợi receipt.
 * Bất kỳ bước nào fail đều dừng TRƯỚC khi ký. */
export async function executeAllowlistedCall(
  intent: AuthorizedIntent,
  call: ServiceCall,
): Promise<ExecutedCall> {
  // 1. Kill switch trước tiên — chưa bật thì không đụng key, không đụng RPC.
  if (!isBackendSignerEnabled()) {
    throw new SignerDisabledError(
      "Backend signer đang tắt (BACKEND_SIGNER_ENABLED != 1).",
    );
  }

  // 2. Call phải nói về ĐÚNG operation mà intent đã được validate cho. Lệch =
  //    intent hoàn tiền bị dùng để ký một loại giao dịch khác.
  if (intent.operation !== call.operation) {
    throw new PolicyError(
      "not_allowlisted",
      `Intent là '${intent.operation}' nhưng call là '${call.operation}'.`,
    );
  }

  // 3. Dựng calldata từ map tĩnh + bind args vào intent, rồi allowlist lần hai
  //    theo selector (route đã gọi lần một). Ném PolicyError nếu không khớp.
  const resolved = resolveCall(intent, call);
  assertAllowlistedCall(resolved.target, selectorOf(resolved.abi, resolved.functionName));

  // 4. Intent phải đúng chain của module này.
  if (intent.chainId !== arcTestnet.id) {
    throw new ChainExecutionError("Intent không thuộc Arc Testnet.");
  }

  // 5. Intent phải còn hạn NGAY TRƯỚC KHI KÝ (không chỉ lúc validate ở route —
  //    giữa hai mốc đó có thể đã trôi qua thời gian chờ lock/RPC).
  if (intent.expiresAtUnix <= Math.floor(Date.now() / 1000)) {
    throw new ChainExecutionError("Intent đã hết hạn trước khi kịp gửi giao dịch.");
  }

  const account = getServiceSignerAccount();
  const rpcUrl = requireEnv("ARC_TESTNET_RPC");
  const publicClient = createPublicClient({ chain: arcTestnet, transport: http(rpcUrl) });
  const walletClient = createWalletClient({
    account,
    chain: arcTestnet,
    transport: http(rpcUrl),
  });

  let hash: Hex;
  try {
    // Simulate trước để bắt revert có tên (ClaimNotExpired...) và KHÔNG đốt gas
    // cho tx chắc chắn fail.
    const { request } = await publicClient.simulateContract({
      account,
      address: resolved.target,
      abi: resolved.abi,
      functionName: resolved.functionName,
      args: resolved.args,
    });
    hash = await walletClient.writeContract(request);
  } catch (err) {
    throw new ChainExecutionError(friendlyChainError(err));
  }

  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    throw new ChainExecutionError("Giao dịch thất bại onchain.");
  }

  return { txHash: hash, receipt, signerAddress: account.address };
}
