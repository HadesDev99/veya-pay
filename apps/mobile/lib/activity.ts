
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

export async function fetchActivity(): Promise<ActivityItem[]> {
  const data = await apiFetch<{ items: ActivityItem[] }>('/api/activity');
  return data.items;
}

export function isActivityClaimExpired(item: ActivityItem): boolean {
  if (!item.expiresAt) return false;
  return (
    item.status === 'expired' ||
    (item.status === 'pending' && new Date(item.expiresAt).getTime() <= Date.now())
  );
}

export function formatActivityAmount(amountAtomic: string): string {
  const atomic = BigInt(amountAtomic);
  const whole = atomic / BigInt(1_000_000);
  const frac = (atomic % BigInt(1_000_000)).toString().padStart(6, '0').slice(0, 2);
  return `${whole.toString()}.${frac}`;
}

export function shortenAddress(address: string): string {
  if (address.length < 10) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}


const ESCROW_ADDRESS = (process.env.EXPO_PUBLIC_ESCROW_ADDRESS ?? '') as Address;

const refundExpiredAbi = [
  {
    type: 'function',
    name: 'refundExpired',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'claimId', type: 'bytes32' }],
    outputs: [],
  },
] as const;

export async function refundExpiredClaim(params: {
  account: ToCircleSmartAccountReturnType;
  chainClaimId: Hex;
}): Promise<Hex> {
  if (ESCROW_ADDRESS.length === 0) {
    throw new Error('Missing EXPO_PUBLIC_ESCROW_ADDRESS — see apps/mobile/.env.example.');
  }
  return sendCalls({
    account: params.account,
    gasMode: 'auto',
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

export async function reconcileRefund(
  claimPaymentId: string,
  refundTxHash: Hex | null,
): Promise<RefundReconcileResult> {
  return apiFetch<RefundReconcileResult>(`/api/claims/${claimPaymentId}/refund`, {
    method: 'POST',
    body: JSON.stringify(refundTxHash ? { refundTxHash } : {}),
  });
}


const USDC_ADDRESS = (process.env.EXPO_PUBLIC_USDC_ADDRESS ?? '') as Address;

const INTENT_TTL_SECONDS = 90;

interface BackendRefundResponse {
  ok: boolean;
  operation: string;
  status: 'executed' | 'already_final';
  txHash: Hex;
  arcscanUrl: string;
}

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

export async function refundViaBackend(
  claimPaymentId: string,
  params: { senderAddress: Address; amountAtomic: string },
): Promise<Hex> {
  if (USDC_ADDRESS.length === 0) {
    throw new Error('Missing EXPO_PUBLIC_USDC_ADDRESS — see apps/mobile/.env.example.');
  }
  try {
    const data = await apiFetch<BackendRefundResponse>('/api/intents/claim-refund', {
      method: 'POST',
      body: JSON.stringify({
        claimPaymentId,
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
