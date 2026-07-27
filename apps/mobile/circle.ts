// D-011 mobile spike: Circle Modular Wallets helpers, bản rút gọn của
// apps/mobile/circle.ts, chỉ giữ phần cần cho spike (transport + gửi 1 userOp test
// vô hại). KHÔNG có nhánh E2E_TEST_MODE / passkey / batch claim của bản web:
// spike chỉ cần chứng minh transport + sendUserOperation chạy được từ RN.
//
// Owner của smart account trong spike này LUÔN là walletClientToLocalAccount
// suy ra từ viem WalletClient do @dynamic-labs/viem-extension cấp (RN), khác
// hẳn passkey/WebAuthn owner ở apps/mobile/circle.ts.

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
// Circle dùng chung 1 URL cho RPC + bundler + paymaster; mặc định công khai,
// không phải secret (giống apps/mobile/circle.ts).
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

/** Standard Arc JSON-RPC client for read/event methods such as eth_getLogs.
 * Circle's Modular Wallet transport intentionally exposes only its bundler /
 * smart-account allowlist and does not implement eth_getLogs. */
export function getArcReadClient() {
  return createPublicClient({ chain: arcTestnet, transport: http(ARC_TESTNET_RPC_URL) });
}

/**
 * Bridge: viem WalletClient (do @dynamic-labs/viem-extension cấp cho embedded
 * wallet MPC/WaaS của Dynamic) -> LocalAccount -> Circle Modular Smart Account
 * cố định theo owner đó. Y hệt chuỗi web dùng (createWalletClientForWalletAccount
 * -> walletClientToLocalAccount -> toCircleSmartAccount), chỉ khác nguồn tạo
 * walletClient (viem-extension của RN SDK thay vì @dynamic-labs-sdk/evm/viem).
 */
export async function bridgeToCircleSmartAccount(
  walletClient: WalletClient,
): Promise<ToCircleSmartAccountReturnType> {
  const localOwner = walletClientToLocalAccount(walletClient);
  // Circle's `toCircleSmartAccount().signMessage()` uses the raw `owner.sign`
  // hook for EIP-1271 proofs. `walletClientToLocalAccount()` supplies only
  // `signMessage`, so without this adapter session/claim proofs fail with
  // "owner does not support raw sign" even though wallet preparation succeeds.
  const owner = Object.assign(localOwner, {
    sign: ({ hash }: { hash: Hex }) =>
      localOwner.signMessage({ message: { raw: hash } }),
  });
  const client = getArcPublicClient();
  return toCircleSmartAccount({ client, owner });
}

// Shape kết quả circle_getUserOperationGasPrice (method nằm trong allowlist
// của ModularWalletsProvider, xem dist của @circle-fin/modular-wallets-core).
// Giá trị là chuỗi số thập phân wei, ví dụ "4220280000".
type CircleGasTier = { maxPriorityFeePerGas: string; maxFeePerGas: string };
type CircleGasPriceResult = { low: CircleGasTier; medium: CircleGasTier; high: CircleGasTier };

/**
 * Hỏi thẳng bundler Circle giá gas nó chấp nhận cho userOp rồi truyền tường
 * minh, thay vì để viem tự estimate. Bundler Arc có precheck sàn giá: đã quan
 * sát thực tế (bundler Arc yêu cầu gas floor) lỗi "precheck failed:
 * maxPriorityFeePerGas is 576000000 but must be at least 1000000000" khi viem
 * estimate từ eth_maxPriorityFeePerGas lúc mạng vắng. Lấy tier medium. Cast
 * qua unknown vì method nằm ngoài tập EIP-1193 mà viem biết type. Dùng chung
 * cho MỌI userOp thật (ping test + MB3 sendCalls), tránh lặp lại đúng logic
 * này nhiều lần (trước MB3 chỉ có 1 chỗ dùng, giờ dùng lại cho sendCalls bên
 * dưới — hành vi tính toán giữ NGUYÊN, chỉ tách hàm).
 */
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

/**
 * Gửi 1 userOp vô hại để chứng minh bundler/paymaster Circle nhận lệnh ký bởi
 * owner Dynamic RN: tự chuyển 0 native token (native currency của Arc Testnet
 * là "USDC", xem viem/chains arcTestnet) cho chính smart account, không đụng
 * escrow/contract thật, không rủi ro mất quỹ. Paymaster Circle tài trợ gas.
 */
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

/** 1 lệnh gọi contract cho sendCalls, đúng shape mà bundler.sendUserOperation
 * nhận (to + abi/functionName/args cho contract call, hoặc to + value cho
 * native transfer). Khớp `Call` interface apps/mobile/circle.ts dùng (M3/M4). */
export interface Call {
  to: Address;
  abi?: Abi;
  functionName?: string;
  args?: readonly unknown[];
  value?: bigint;
}

/**
 * MB3: gửi N call thay mặt smart account trong 1 userOp batched (paymaster
 * tài trợ gas), y hệt `sendCalls` trong apps/mobile/circle.ts — KHÔNG có nhánh
 * E2E_TEST_MODE (mobile chưa có e2e, chỉ đường thật Circle). Dùng cho direct
 * transfer (1 call: erc20.transfer, M3) và escrow claim (2 call: erc20.approve
 * + createClaim, M4), xem apps/mobile/lib/send.ts. Trả về txHash của userOp (chứa
 * log của MỌI call trong cùng userOp).
 */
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
