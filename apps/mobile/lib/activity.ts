// MB5: Activity — danh sách giao dịch (claim gửi/nhận + direct transfer
// gửi/nhận) của user đang đăng nhập, và refund claim hết hạn (sender).
//
// Backend: GET /api/activity là route MỚI (apps/api/app/api/activity/route.ts,
// thêm ở MB5) — mobile Activity flow là server component tự query
// Prisma trực tiếp, KHÔNG có endpoint REST tương đương trước đó. Route mới
// gộp sẵn + sort mới nhất trước, mobile chỉ render, không tự merge/sort lại.
//
// PHÁT HIỆN QUAN TRỌNG (đọc trước khi đổi phần refund) — refund KHÁC hẳn
// claim-settle của MB4. Đọc apps/api/app/api/claims/[id]/refund/route.ts +
// mobile refund flow trước khi sửa:
//   - Settle (MB4, apps/mobile/lib/claim.ts): recipient chỉ KÝ 1 MESSAGE, server tự
//     ký EIP-712 + TỰ SUBMIT claim() onchain bằng relayer key riêng.
//   - Refund (M5, ở đây): SENDER TỰ KÝ + TỰ GỬI transaction
//     refundExpired(chainClaimId) thẳng lên contract qua chính smart account
//     của mình (paymaster Circle tài trợ gas, dùng sendCalls — CÙNG cơ chế
//     transferDirect/depositClaim của apps/mobile/lib/send.ts, KHÔNG qua relayer:
//     refund là hành động của sender, verifier/relayer không tham gia bước
//     này). Route POST /api/claims/:id/refund KHÔNG ký/relay gì cả — nó chỉ
//     ĐỐI CHIẾU CHAIN (reconcileRefundFromChain, "chain là nguồn sự thật",
//     SPEC.md §11) rồi vá ClaimPayment.status -> 'refunded'. Public, idempotent,
//     không cần session (refundExpired là permissionless onchain, contract tự
//     đảm bảo chỉ hoàn về đúng sender đã ghi trong claim — CLAUDE.md bất biến).
//
// Vậy mobile cần ĐÚNG 2 bước tách rời (giống nguyên tắc tách bước ký-onchain
// và bước ghi-sổ-backend đã dùng ở apps/mobile/lib/send.ts — tiền đã chuyển/hoàn
// onchain thành công KHÔNG được coi là thất bại chỉ vì bước reconcile sau đó
// lỗi mạng):
//   1. refundExpiredClaim() — ký + gửi refundExpired(chainClaimId).
//   2. reconcileRefund(claimPaymentId, txHash) — vá DB, id ở đây là
//      ClaimPayment.id (cuid, LẤY TỪ ActivityItem.id), KHÁC chainClaimId
//      (bytes32 onchain) dùng ở bước 1 — 2 giá trị khác nhau, đừng lẫn.

import type { Abi, Address, Hex } from 'viem';
import { arcTestnet } from 'viem/chains';
import type { ToCircleSmartAccountReturnType } from '@circle-fin/modular-wallets-core';

import { sendCalls } from '../circle';
import { ApiError, apiFetch } from './api';

export type ActivityKind = 'claim_sent' | 'claim_received' | 'transfer_sent' | 'transfer_received';
export type ActivityClaimStatus = 'awaiting_deposit' | 'pending' | 'claimed' | 'expired' | 'refunded';

export interface ActivityTxLink {
  label: string;
  hash: Hex;
}

export interface ActivityItem {
  /** ClaimPayment.id hoặc DirectTransfer.id (cuid) — dùng cho reconcileRefund
   * khi kind === 'claim_sent'. Ghép `${kind}-${id}` làm React key, KHÔNG dùng
   * id trần (2 bảng khác nhau có thể trùng định dạng cuid). */
  id: string;
  kind: ActivityKind;
  amountAtomic: string;
  createdAt: string;
  displayAlias: string | null;
  counterpartyAddress: Address | null;
  chainClaimId: Hex | null;
  status: ActivityClaimStatus | null;
  expiresAt: string | null;
  depositTxHash: Hex | null;
  settlementTxHash: Hex | null;
  refundTxHash: Hex | null;
  txHash: Hex | null;
  txs: ActivityTxLink[];
  canRefund: boolean;
}

/** GET /api/activity (cần session cookie, xem apps/api/app/api/activity/route.ts
 * MỚI ở MB5). Trả về đã sort mới nhất trước. */
export async function fetchActivity(): Promise<ActivityItem[]> {
  const data = await apiFetch<{ items: ActivityItem[] }>('/api/activity');
  return data.items;
}

/** Cùng ngưỡng isClaimExpired() của apps/mobile/lib/claim.ts: status đã 'expired'
 * HOẶC còn 'pending' nhưng expiresAt đã qua (server chưa có cron tự chuyển
 * status, SPEC.md M5 "trigger tay được, chưa cần automation"). */
export function isActivityClaimExpired(item: ActivityItem): boolean {
  if (!item.expiresAt) return false;
  return (
    item.status === 'expired' ||
    (item.status === 'pending' && new Date(item.expiresAt).getTime() <= Date.now())
  );
}

/** '25000000' (atomic, 6 decimals) -> '25.00'. BigInt only (CLAUDE.md
 * convention), cùng công thức formatUsdcAmount của apps/mobile/lib/claim.ts. */
export function formatActivityAmount(amountAtomic: string): string {
  const atomic = BigInt(amountAtomic);
  const whole = atomic / BigInt(1_000_000);
  const frac = (atomic % BigInt(1_000_000)).toString().padStart(6, '0').slice(0, 2);
  return `${whole.toString()}.${frac}`;
}

/** '0x1234...cdef' — cùng công thức shortenAddress của apps/api/lib/currentUser.ts
 * (duplicate nhỏ vì mobile và API là hai runtime tách biệt). */
export function shortenAddress(address: string): string {
  if (address.length < 10) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

// ─── Refund claim hết hạn (M5, sender) — xem "PHÁT HIỆN QUAN TRỌNG" ở đầu file ─

const ESCROW_ADDRESS = (process.env.EXPO_PUBLIC_ESCROW_ADDRESS ?? '') as Address;

// Khớp y hệt refundExpired trong contracts/src/ClaimEscrow.sol — cùng ABI
// mobile refund flow dùng cho bước này.
const refundExpiredAbi = [
  {
    type: 'function',
    name: 'refundExpired',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'claimId', type: 'bytes32' }],
    outputs: [],
  },
] as const;

/**
 * Bước 1: ký + gửi refundExpired(chainClaimId) qua bundler Circle (paymaster
 * tài trợ gas) — dùng chung sendCalls với M3/M4 (apps/mobile/circle.ts), KHÔNG dựng
 * bundlerClient riêng. Trả txHash để bước 2 dùng làm refundTxHash tham chiếu
 * (server KHÔNG tin giá trị này, tự đối chiếu chain — xem route refund).
 */
export async function refundExpiredClaim(params: {
  account: ToCircleSmartAccountReturnType;
  chainClaimId: Hex;
}): Promise<Hex> {
  if (ESCROW_ADDRESS.length === 0) {
    throw new Error('Thiếu EXPO_PUBLIC_ESCROW_ADDRESS — xem apps/mobile/.env.example.');
  }
  return sendCalls({
    account: params.account,
    calls: [
      {
        to: ESCROW_ADDRESS,
        abi: refundExpiredAbi as unknown as Abi,
        functionName: 'refundExpired',
        args: [params.chainClaimId],
      },
    ],
  });
}

export interface RefundReconcileResult {
  ok: boolean;
  alreadyRefunded?: boolean;
  refundTxHash: Hex | null;
}

/**
 * Bước 2: POST /api/claims/:id/refund — `claimPaymentId` là ClaimPayment.id
 * (cuid, LẤY TỪ ActivityItem.id khi kind === 'claim_sent'), KHÁC chainClaimId
 * (bytes32) đã dùng ở bước 1. Public, idempotent, KHÔNG cần session (xem
 * comment route) — an toàn gọi lại nhiều lần kể cả khi bước 1 không chạy từ
 * lần gọi này (server tự đối chiếu chain, không tin refundTxHash client gửi).
 */
export async function reconcileRefund(
  claimPaymentId: string,
  refundTxHash: Hex | null,
): Promise<RefundReconcileResult> {
  return apiFetch<RefundReconcileResult>(`/api/claims/${claimPaymentId}/refund`, {
    method: 'POST',
    body: JSON.stringify(refundTxHash ? { refundTxHash } : {}),
  });
}

// ─── D-012 A7: refund qua backend signer (SAU CỜ, mặc định TẮT) ──────────────
//
// Đường thứ HAI cho cùng một hành động, KHÔNG thay thế refundExpiredClaim ở
// trên: thay vì sender tự ký refundExpired qua smart account, sender uỷ quyền
// cho backend ký hộ (POST /api/intents/claim-refund). Backend tự làm luôn cả
// bước reconcile DB, nên nhánh này KHÔNG cần gọi reconcileRefund sau đó.
//
// Bật bằng EXPO_PUBLIC_BACKEND_SIGNER_REFUND=1 (xem .env.example). Trống/khác
// '1' ⇒ app chạy y hệt trước, không chạm route mới.
//
// Session: cookie do RN fetch tự đính (lib/api.ts, `credentials: 'include'`) —
// giống hệt mọi call cần đăng nhập khác (vd fetchActivity). Route trả 401 nếu
// cookie không tới nơi, và message bên dưới nói rõ điều đó thay vì báo chung chung.

const USDC_ADDRESS = (process.env.EXPO_PUBLIC_USDC_ADDRESS ?? '') as Address;

/** Cửa sổ sống của intent. 90s < INTENT_MAX_TTL_SECONDS (120s) của server —
 * đủ chỗ cho lệch clock máy/server mà vẫn bị server từ chối nếu quá xa. */
const INTENT_TTL_SECONDS = 90;

interface BackendRefundResponse {
  ok: boolean;
  operation: string;
  status: 'executed' | 'already_final';
  txHash: Hex;
  arcscanUrl: string;
}

/** Message thân thiện theo mã lỗi server (apps/api/app/api/intents/claim-refund/route.ts),
 * giữ đúng giọng English của app. KHÔNG phun message thô/chi tiết RPC ra UI. */
function backendRefundErrorMessage(err: ApiError): string {
  switch (err.code) {
    case 'unauthorized':
      return 'Your session expired. Sign in again to refund this payment.';
    case 'source_mismatch':
    case 'policy_rejected':
      return 'Only the wallet that sent this payment can refund it.';
    case 'not_found':
      return 'We could not find this payment anymore.';
    case 'already_final':
      return 'This payment was already settled. Pull to refresh your activity.';
    case 'not_expired':
      return 'This payment cannot be refunded yet. It has to expire first.';
    case 'in_flight':
      return 'A refund is already running for this payment. Try again in a few seconds.';
    case 'sender_mismatch':
      return 'The refund details do not match our records. Contact support.';
    case 'signer_disabled':
      return 'Automatic refunds are temporarily unavailable. Try the standard refund later.';
    case 'chain_failed':
      return 'The network could not process the refund. Try again shortly.';
    case 'malformed':
      return 'The refund request was rejected. Reopen this payment and try again.';
    case 'network_error':
      return 'We could not reach the server. Check your connection and try again.';
    default:
      return err.status >= 500
        ? 'The refund could not be completed right now. Try again shortly.'
        : 'The refund could not be confirmed. We will check the payment state again when you retry.';
  }
}

/**
 * POST /api/intents/claim-refund — backend ký + gửi refundExpired thay sender.
 *
 * `claimPaymentId` là ClaimPayment.id (cuid, LẤY TỪ ActivityItem.id), KHÁC
 * chainClaimId (bytes32) mà nhánh tự-ký dùng.
 *
 * `senderAddress` phải là smart account đang đăng nhập: refund LUÔN quay về
 * sender ghi trong claim, và server đối chiếu lại với DB (lệch ⇒ 403). Truyền
 * vào chứ không đọc từ ActivityItem vì item của claim đã gửi mang
 * counterpartyAddress = NGƯỜI NHẬN, không phải người gửi.
 *
 * Trả txHash để màn hình receipt dùng như nhánh cũ.
 */
export async function refundViaBackend(
  claimPaymentId: string,
  params: { senderAddress: Address; amountAtomic: string },
): Promise<Hex> {
  if (USDC_ADDRESS.length === 0) {
    throw new Error('Thiếu EXPO_PUBLIC_USDC_ADDRESS — xem apps/mobile/.env.example.');
  }
  try {
    const data = await apiFetch<BackendRefundResponse>('/api/intents/claim-refund', {
      method: 'POST',
      body: JSON.stringify({
        claimPaymentId,
        // Đích = chính người gửi. Server KHÔNG tin giá trị này, nó chỉ so lại
        // với ClaimPayment.senderAddress (client chỉ được "khẳng định lại").
        destination: params.senderAddress,
        token: USDC_ADDRESS,
        amountAtomic: params.amountAtomic,
        chainId: arcTestnet.id,
        expiresAtUnix: Math.floor(Date.now() / 1000) + INTENT_TTL_SECONDS,
      }),
    });
    return data.txHash;
  } catch (err) {
    if (err instanceof ApiError) {
      throw new Error(backendRefundErrorMessage(err));
    }
    throw err;
  }
}
