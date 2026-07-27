// MB3: alias (@username hoặc email) -> direct transfer (M3) hoặc escrow claim
// (M4). Port cấu trúc call onchain 1:1 từ mobile send flow +
// apps/mobile/circle.ts (sendCalls, cùng createClaimAbi khớp
// contracts/src/ClaimEscrow.sol), chỉ khác nguồn ký: mobile dùng smartAccount
// Circle đã bridge từ Dynamic embedded EOA (WalletProvider), web dùng passkey
// (WebAuthnMode). API backend (apps/api/, KHÔNG có endpoint mobile riêng) dùng
// nguyên contract cũ, không đổi:
//   - POST /api/aliases/resolve   — CHỈ resolve @username (server tra
//     prisma.user theo username, xem apps/api/app/api/aliases/resolve/route.ts).
//     Email KHÔNG đi qua endpoint này.
//   - POST /api/claims/prepare    — tạo ClaimPayment(awaiting_deposit), trả
//     escrowAddress/usdcAddress/claimId/amountAtomic/expiresAtUnix.
//   - POST /api/claims/:id/notify — verify deposit onchain + gửi email mời.
//   - POST /api/transfers/record  — verify log ERC-20 Transfer onchain rồi lưu
//     DirectTransfer (idempotent theo txHash+logIndex).
//
// Tách "sendDirect"/"sendClaim" (đặt tên trong đề bài task) thành các hàm nhỏ
// hơn: transferDirect/recordTransfer (M3), prepareClaim/depositClaim/
// notifyClaim (M4). Lý do: đúng tinh thần mobile send flow, nơi bước
// ký/gửi tx onchain và bước ghi nhận/notify backend là 2 try/catch TÁCH RIÊNG
// — tiền đã chuyển hoặc đã vào escrow onchain thành công KHÔNG được phép hiện
// "thất bại" chỉ vì bước ghi sổ/gửi email sau đó lỗi mạng (web có
// recordStatus/"Ghi nhận lại" và notifyStatus/"Gửi lại email mời" riêng biệt
// cho đúng lý do này). app/(tabs)/send.tsx gọi tuần tự, tự bắt lỗi từng bước.
//
import {
  erc20Abi,
  getAddress,
  recoverTypedDataAddress,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { arcTestnet } from 'viem/chains';
import type { ToCircleSmartAccountReturnType } from '@circle-fin/modular-wallets-core';

import { sendCalls } from '../circle';
import { apiFetch } from './api';

export const USDC_ADDRESS = (process.env.EXPO_PUBLIC_USDC_ADDRESS ?? '') as Address;
export const ESCROW_ADDRESS = (process.env.EXPO_PUBLIC_ESCROW_ADDRESS ?? '') as Address;
export const VERIFIER_ADDRESS = (process.env.EXPO_PUBLIC_VERIFIER_ADDRESS ?? '') as Address;

// ─── Amount: USDC người-đọc -> atomic string (6 decimals) ──────────────────

/** '12.34' -> '12340000' (atomic, 6 decimals). BigInt only, KHÔNG dùng float
 * (CLAUDE.md convention) — port 1:1 parseUsdcToAtomic của
 * mobile send flow (== usdcToAtomic của apps/api/lib/claims.ts, chỉ đổi tên). */
export function parseUsdcToAtomic(input: string): string {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) {
    throw new Error('Số tiền không hợp lệ — nhập dạng 12.34, tối đa 6 số thập phân.');
  }
  const [wholePart, fracPart = ''] = trimmed.split('.');
  const paddedFrac = (fracPart + '000000').slice(0, 6);
  const atomic = BigInt(wholePart || '0') * BigInt(1_000_000) + BigInt(paddedFrac);
  if (atomic <= BigInt(0)) {
    throw new Error('Số tiền phải lớn hơn 0.');
  }
  return atomic.toString();
}

// ─── Phân loại alias: @username (resolve + direct) hay email (escrow claim) ─

/** Format cơ bản, khớp EMAIL_FORMAT_REGEX của apps/api/lib/claims.ts. Dùng để chọn
 * nhánh từ 1 ô nhập alias duy nhất — /api/aliases/resolve KHÔNG nhận email
 * (xem comment đầu file), nên việc phân loại này xảy ra HOÀN TOÀN ở client,
 * không có bước hỏi server "đây là loại gì". */
const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AliasKind = 'username' | 'email';

export function classifyAlias(input: string): AliasKind {
  return EMAIL_FORMAT_REGEX.test(input.trim()) ? 'email' : 'username';
}

// ─── M3: resolve @username -> direct transfer (KHÔNG qua escrow) ───────────

export interface ResolvedRecipient {
  /** Username đã normalize (server trả), dùng lại cho POST /api/transfers/record. */
  username: string;
  /** "@alice" — hiển thị cho user xác nhận. */
  displayAlias: string;
  displayName: string;
  recipient: Address;
  /** Unix seconds — resolution hết hạn sau 5 phút (RESOLUTION_TTL_SECONDS của
   * apps/api/lib/resolution.ts). Quá hạn phải resolveAlias lại trước khi ký, xem
   * isResolutionExpired. */
  expiresAt: number;
}

interface ResolveApiResponse {
  status: string;
  aliasType: 'username';
  aliasCommitment: string;
  displayAlias: string;
  displayName: string;
  username: string;
  recipient: string;
  version: number;
  expiresAt: number;
  signature: Hex;
}

const resolutionDomain = {
  name: 'VeyaPay Resolver',
  version: '1',
  chainId: arcTestnet.id,
} as const;

const resolutionTypes = {
  Resolution: [
    { name: 'aliasType', type: 'string' },
    { name: 'aliasCommitment', type: 'string' },
    { name: 'displayAlias', type: 'string' },
    { name: 'recipient', type: 'address' },
    { name: 'version', type: 'uint256' },
    { name: 'expiresAt', type: 'uint256' },
  ],
} as const;

/**
 * POST /api/aliases/resolve (cần session cookie). Server trả kèm chữ ký
 * EIP-712 (Resolution). Mobile recover signer và so với verifier cấu hình
 * trước khi trả recipient cho UI, chống API/proxy tráo địa chỉ nhận.
 */
export async function resolveAlias(alias: string): Promise<ResolvedRecipient> {
  const handle = alias.trim().replace(/^@+/, '');
  const data = await apiFetch<ResolveApiResponse>('/api/aliases/resolve', {
    method: 'POST',
    body: JSON.stringify({ handle }),
  });
  if (!VERIFIER_ADDRESS) {
    throw new Error(
      'Thiếu EXPO_PUBLIC_VERIFIER_ADDRESS — không thể xác minh địa chỉ người nhận.',
    );
  }
  const recipient = getAddress(data.recipient);
  const recovered = await recoverTypedDataAddress({
    domain: resolutionDomain,
    types: resolutionTypes,
    primaryType: 'Resolution',
    message: {
      aliasType: data.aliasType,
      aliasCommitment: data.aliasCommitment,
      displayAlias: data.displayAlias,
      recipient,
      version: BigInt(data.version),
      expiresAt: BigInt(data.expiresAt),
    },
    signature: data.signature,
  });
  if (getAddress(recovered) !== getAddress(VERIFIER_ADDRESS)) {
    throw new Error('Chữ ký xác minh người nhận không hợp lệ — không gửi tiền.');
  }
  return {
    username: data.username,
    displayAlias: data.displayAlias,
    displayName: data.displayName,
    recipient,
    expiresAt: data.expiresAt,
  };
}

/** Cùng ngưỡng 5 phút mobile send flow dùng trước khi cho ký transfer
 * ("Phiên xác minh người nhận đã hết hạn"). */
export function isResolutionExpired(resolution: ResolvedRecipient): boolean {
  return resolution.expiresAt * 1000 <= Date.now();
}

/**
 * Ký + gửi USDC.transfer(recipient, amount) qua bundler Circle (paymaster tài
 * trợ gas) — 1 call, KHÔNG qua escrow. Khớp erc20Abi.transfer +
 * handleTransfer trong mobile send flow.
 */
export async function transferDirect(params: {
  account: ToCircleSmartAccountReturnType;
  recipient: Address;
  amountAtomic: string;
}): Promise<{ txHash: Hex }> {
  if (USDC_ADDRESS.length === 0) {
    throw new Error('Thiếu EXPO_PUBLIC_USDC_ADDRESS — xem apps/mobile/.env.example.');
  }
  const amount = BigInt(params.amountAtomic);
  const txHash = await sendCalls({
    account: params.account,
    calls: [
      {
        to: USDC_ADDRESS,
        abi: erc20Abi,
        functionName: 'transfer',
        args: [params.recipient, amount],
      },
    ],
  });
  return { txHash };
}

/**
 * POST /api/transfers/record: server tự verify log ERC-20 Transfer onchain
 * (KHÔNG trust client — §11 "chain là nguồn sự thật"), lưu DirectTransfer cho
 * /activity (M7), idempotent theo (txHash, logIndex). Tách khỏi
 * transferDirect (xem comment đầu file): tx đã lên chain thành công thì KHÔNG
 * được coi là "thất bại" chỉ vì bước ghi sổ này lỗi mạng.
 */
export async function recordTransfer(params: { txHash: Hex; username: string }): Promise<void> {
  await apiFetch('/api/transfers/record', {
    method: 'POST',
    body: JSON.stringify({ txHash: params.txHash, username: params.username }),
  });
}

// ─── M4: email -> escrow claim (chưa có ví vẫn nhận được) ──────────────────

export interface PreparedClaim {
  id: string;
  claimId: Hex;
  escrowAddress: Address;
  usdcAddress: Address;
  amountAtomic: string;
  expiresAtUnix: number;
}

/**
 * POST /api/claims/prepare (cần session cookie): tạo claimId +
 * ClaimPayment(awaiting_deposit) phía server, KHÔNG động chạm chain. Trả 409
 * nếu email này đã là 1 tài khoản VeyaPay đã verify — trường hợp đó phải dùng
 * direct transfer (@username); mobile CHƯA có redirect tự động cho case này
 * (giống hạn chế đã ghi nhận ở web), chỉ hiện lỗi thân thiện từ server.
 */
export async function prepareClaim(email: string, amountAtomic: string): Promise<PreparedClaim> {
  return apiFetch<PreparedClaim>('/api/claims/prepare', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim(), amountAtomic }),
  });
}

// Khớp y hệt createClaim trong contracts/src/ClaimEscrow.sol — cùng ABI
// mobile send flow + apps/mobile/circle.ts dùng cho bước tạo claim.
const createClaimAbi = [
  {
    type: 'function',
    name: 'createClaim',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'claimId', type: 'bytes32' },
      { name: 'amount', type: 'uint128' },
      { name: 'expiresAt', type: 'uint64' },
    ],
    outputs: [],
  },
] as const;

/**
 * Ký + gửi 1 userOp batched [approve(escrow, amount), createClaim(claimId,
 * amount, expiresAt)] — khớp handleDeposit trong mobile send flow (2 call
 * cùng 1 userOp, 1 lần ký, paymaster tài trợ gas). Dùng đúng escrow/usdc TỪ
 * RESPONSE prepare (nguồn địa chỉ do server xác nhận), KHÔNG dùng
 * ESCROW_ADDRESS/USDC_ADDRESS cục bộ cho call này — giống web.
 */
export async function depositClaim(params: {
  account: ToCircleSmartAccountReturnType;
  prepared: PreparedClaim;
}): Promise<{ txHash: Hex }> {
  const amount = BigInt(params.prepared.amountAtomic);
  const expiresAt = BigInt(params.prepared.expiresAtUnix);
  const txHash = await sendCalls({
    account: params.account,
    calls: [
      {
        to: params.prepared.usdcAddress,
        abi: erc20Abi,
        functionName: 'approve',
        args: [params.prepared.escrowAddress, amount],
      },
      {
        to: params.prepared.escrowAddress,
        abi: createClaimAbi as unknown as Abi,
        functionName: 'createClaim',
        args: [params.prepared.claimId, amount, expiresAt],
      },
    ],
  });
  return { txHash };
}

/**
 * POST /api/claims/:id/notify: server verify receipt onchain (contract escrow
 * đúng, event ClaimCreated) rồi gửi email mời người nhận. Tách khỏi
 * depositClaim cùng lý do recordTransfer ở trên — tiền đã vào escrow thành
 * công KHÔNG được coi là thất bại chỉ vì gửi email lỗi mạng.
 */
export async function notifyClaim(params: { claimId: string; depositTxHash: Hex }): Promise<void> {
  await apiFetch(`/api/claims/${params.claimId}/notify`, {
    method: 'POST',
    body: JSON.stringify({ depositTxHash: params.depositTxHash }),
  });
}
