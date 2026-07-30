
import { createPublicClient, http, type Abi, type Address, type Hex } from 'viem';
import { arcTestnet } from 'viem/chains';
import { createBundlerClient } from 'viem/account-abstraction';
import {
  toModularTransport,
  toCircleSmartAccount,
  walletClientToLocalAccount,
  type ToCircleSmartAccountReturnType,
} from '@circle-fin/modular-wallets-core';
import type { WalletClient } from 'viem';

export const CIRCLE_CLIENT_KEY = process.env.EXPO_PUBLIC_CIRCLE_CLIENT_KEY ?? '';
export const CIRCLE_CLIENT_URL =
  process.env.EXPO_PUBLIC_CIRCLE_CLIENT_URL ||
  'https://modular-sdk.circle.com/v1/rpc/w3s/buidl';
export const ARC_TESTNET_RPC_URL = 'https://rpc.testnet.arc.io';

export function getModularTransport() {
  return toModularTransport(`${CIRCLE_CLIENT_URL}/arcTestnet`, CIRCLE_CLIENT_KEY);
}

export function getArcPublicClient() {
  return createPublicClient({ chain: arcTestnet, transport: getModularTransport() });
}

export function getArcReadClient() {
  return createPublicClient({ chain: arcTestnet, transport: http(ARC_TESTNET_RPC_URL) });
}

export async function bridgeToCircleSmartAccount(
  walletClient: WalletClient,
): Promise<ToCircleSmartAccountReturnType> {
  const localOwner = walletClientToLocalAccount(walletClient);
  const owner = Object.assign(localOwner, {
    sign: ({ hash }: { hash: Hex }) =>
      localOwner.signMessage({ message: { raw: hash } }),
  });
  const client = getArcPublicClient();
  return toCircleSmartAccount({ client, owner });
}

type CircleGasTier = { maxPriorityFeePerGas: string; maxFeePerGas: string };
type CircleGasPriceResult = { low: CircleGasTier; medium: CircleGasTier; high: CircleGasTier };

async function getUserOpGasFees(): Promise<{
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}> {
  const client = getArcPublicClient();
  const gas = (await client.request({
    method: 'circle_getUserOperationGasPrice',
    params: [],
  } as unknown as Parameters<typeof client.request>[0])) as unknown as CircleGasPriceResult;
  return {
    maxFeePerGas: BigInt(gas.medium.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(gas.medium.maxPriorityFeePerGas),
  };
}

export async function sendPingUserOp(
  account: ToCircleSmartAccountReturnType,
): Promise<{ userOpHash: Hex; txHash: Hex }> {
  const bundlerClient = createBundlerClient({
    account,
    chain: arcTestnet,
    transport: getModularTransport(),
  });
  const fees = await getUserOpGasFees();
  const userOpHash = await bundlerClient.sendUserOperation({
    account,
    calls: [{ to: account.address as Address, value: BigInt(0) }],
    paymaster: true,
    ...fees,
  });
  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash });
  return { userOpHash, txHash: receipt.receipt.transactionHash };
}

export interface Call {
  to: Address;
  abi?: Abi;
  functionName?: string;
  args?: readonly unknown[];
  value?: bigint;
}

export type GasMode = 'user' | 'sponsored' | 'auto';

function isInsufficientUserPrefundError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /insufficient funds|insufficient balance|prefund|didn't pay prefund|aa21|aa10|account not deployed/i.test(
    message,
  );
}

async function sendCallsOnce(params: {
  account: ToCircleSmartAccountReturnType;
  calls: Call[];
  sponsored: boolean;
}): Promise<Hex> {
  const bundlerClient = createBundlerClient({
    account: params.account,
    chain: arcTestnet,
    transport: getModularTransport(),
  });
  const fees = await getUserOpGasFees();
  const request = {
    account: params.account,
    calls: params.calls,
    ...fees,
    ...(params.sponsored ? { paymaster: true as const } : {}),
  };
  const userOpHash = await bundlerClient.sendUserOperation(request);
  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash });
  return receipt.receipt.transactionHash;
}

export async function sendCalls(params: {
  account: ToCircleSmartAccountReturnType;
  calls: Call[];
  gasMode?: GasMode;
}): Promise<Hex> {
  const gasMode = params.gasMode ?? 'auto';
  if (gasMode === 'user') {
    return sendCallsOnce({ ...params, sponsored: false });
  }
  if (gasMode === 'sponsored') {
    return sendCallsOnce({ ...params, sponsored: true });
  }

  // User-pay is the first attempt. If Circle sponsorship is disabled, funded
  // accounts continue to work without any special provider-side fallback.
  try {
    return await sendCallsOnce({ ...params, sponsored: false });
  } catch (error) {
    // Never retry after contract/application errors or ambiguous timeouts.
    // Only an explicit prefund failure is safe to retry with sponsorship.
    if (!isInsufficientUserPrefundError(error)) throw error;
    return sendCallsOnce({ ...params, sponsored: true });
  }
}

export const ARCSCAN_TX_URL = (txHash: string) =>
  `${arcTestnet.blockExplorers.default.url}/tx/${txHash}`;
export const ARCSCAN_ADDRESS_URL = (address: string) =>
  `${arcTestnet.blockExplorers.default.url}/address/${address}`;
