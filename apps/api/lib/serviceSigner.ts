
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

export class SignerDisabledError extends Error {
  readonly code = "signer_disabled";

  constructor(message = "Backend signer is disabled.") {
    super(message);
    this.name = "SignerDisabledError";
  }
}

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
    throw new Error(`Missing ${name} in the environment; see apps/api/.env.example.`);
  }
  return value;
}

function getServiceSignerAccount() {
  const privateKey =
    process.env.SERVICE_SIGNER_PRIVATE_KEY?.trim() || requireEnv("RELAYER_PRIVATE_KEY");
  return privateKeyToAccount(privateKey as Hex);
}


export function isBackendSignerEnabled(): boolean {
  return process.env.BACKEND_SIGNER_ENABLED === "1";
}

function friendlyChainError(err: unknown): string {
  if (err instanceof BaseError) {
    const revertError = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revertError instanceof ContractFunctionRevertedError) {
      const errorName = revertError.data?.errorName;
      switch (errorName) {
        case "ClaimNotPending":
          return "This claim has already been received or refunded.";
        case "ClaimNotExpired":
          return "The claim has not expired and cannot be refunded yet.";
        case "ClaimExpired":
          return "The claim has expired.";
        case "TransferFailed":
          return "The onchain token transfer failed.";
        default:
          return `The transaction was rejected onchain (${errorName ?? "unknown reason"}).`;
      }
    }
    return err.shortMessage ?? "Could not submit the transaction onchain.";
  }
  return err instanceof Error ? err.message : "Could not submit the transaction onchain.";
}


export type ServiceOperation = "claim_refund" | "claim_settle";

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
  readonly resolveTarget: () => Address;
  readonly abi: Abi;
  readonly functionName: string;
  readonly buildArgs: (intent: AuthorizedIntent, call: C) => readonly unknown[];
}

type OperationSpecMap = {
  [K in ServiceOperation]: OperationSpec<Extract<ServiceCall, { operation: K }>>;
};

const OPERATION_SPECS: OperationSpecMap = {
  claim_refund: {
    resolveTarget: getEscrowAddress,
    abi: claimEscrowAbi as unknown as Abi,
    functionName: "refundExpired",
    buildArgs: (_intent, call) => [call.chainClaimId],
  },
  claim_settle: {
    resolveTarget: getEscrowAddress,
    abi: claimEscrowAbi as unknown as Abi,
    functionName: "claim",
    buildArgs: (intent, call) => {
      if (call.recipient.toLowerCase() !== intent.destinationAddress.toLowerCase()) {
        throw new PolicyError(
          "destination_mismatch",
          "The calldata recipient does not match the intent destination.",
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

function selectorOf(abi: Abi, functionName: string): Hex {
  const item = getAbiItem({ abi, name: functionName });
  if (!item || item.type !== "function") {
    throw new Error(
      `The static ABI does not contain '${functionName}'; OPERATION_SPECS is out of sync.`,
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

export function assertOperationAllowlisted(operation: ServiceOperation): void {
  const spec = OPERATION_SPECS[operation];
  assertAllowlistedCall(spec.resolveTarget(), selectorOf(spec.abi, spec.functionName));
}

export interface ExecutedCall {
  txHash: Hex;
  receipt: TransactionReceipt;
  signerAddress: Address;
}

export async function executeAllowlistedCall(
  intent: AuthorizedIntent,
  call: ServiceCall,
): Promise<ExecutedCall> {
  if (!isBackendSignerEnabled()) {
    throw new SignerDisabledError(
      "Backend signer is disabled (BACKEND_SIGNER_ENABLED != 1).",
    );
  }

  if (intent.operation !== call.operation) {
    throw new PolicyError(
      "not_allowlisted",
      `Intent operation is '${intent.operation}' but call operation is '${call.operation}'.`,
    );
  }

  const resolved = resolveCall(intent, call);
  assertAllowlistedCall(resolved.target, selectorOf(resolved.abi, resolved.functionName));

  if (intent.chainId !== arcTestnet.id) {
    throw new ChainExecutionError("The intent does not target Arc Testnet.");
  }

  if (intent.expiresAtUnix <= Math.floor(Date.now() / 1000)) {
    throw new ChainExecutionError("The intent expired before transaction submission.");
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
    throw new ChainExecutionError("The transaction failed onchain.");
  }

  return { txHash: hash, receipt, signerAddress: account.address };
}
