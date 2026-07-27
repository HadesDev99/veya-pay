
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

export async function sendCalls(params: {
  account: ToCircleSmartAccountReturnType;
  calls: Call[];
}): Promise<Hex> {
  const bundlerClient = createBundlerClient({
    account: params.account,
    chain: arcTestnet,
    transport: getModularTransport(),
  });
  const fees = await getUserOpGasFees();
  const userOpHash = await bundlerClient.sendUserOperation({
    account: params.account,
    calls: params.calls,
    paymaster: true,
    ...fees,
  });
  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash });
  return receipt.receipt.transactionHash;
}

export const ARCSCAN_TX_URL = (txHash: string) =>
  `${arcTestnet.blockExplorers.default.url}/tx/${txHash}`;
export const ARCSCAN_ADDRESS_URL = (address: string) =>
  `${arcTestnet.blockExplorers.default.url}/address/${address}`;
