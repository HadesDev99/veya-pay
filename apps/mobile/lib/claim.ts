
import type { Address, Hex } from 'viem';
import type { ToCircleSmartAccountReturnType } from '@circle-fin/modular-wallets-core';

import { apiFetch } from './api';

export type ClaimStatus = 'awaiting_deposit' | 'pending' | 'claimed' | 'expired' | 'refunded';

export interface ClaimData {
  status: ClaimStatus;
  amountAtomic: string;
  aliasType: 'email' | 'phone';
  redactedAlias: string;
  expiresAt: string;
  settlementTxHash: Hex | null;
  chainClaimId: Hex;
}

export async function fetchClaim(id: string): Promise<ClaimData> {
  return apiFetch<ClaimData>(`/api/claims/${id}`);
}

export function isClaimExpired(claim: ClaimData): boolean {
  return (
    claim.status === 'expired' ||
    (claim.status === 'pending' && new Date(claim.expiresAt).getTime() <= Date.now())
  );
}

export function formatUsdcAmount(amountAtomic: string): string {
  const atomic = BigInt(amountAtomic);
  const whole = atomic / BigInt(1_000_000);
  const frac = (atomic % BigInt(1_000_000)).toString().padStart(6, '0').slice(0, 2);
  return `${whole.toString()}.${frac}`;
}

export async function verifyRecipient(id: string, token: string): Promise<string> {
  const data = await apiFetch<{ recipientAuthToken: string }>(
    `/api/claims/${id}/verify-recipient`,
    { method: 'POST', body: JSON.stringify({ token }) },
  );
  return data.recipientAuthToken;
}

interface WalletChallengeResponse {
  message: string;
  nonce: string;
  expiresAt: number;
}

export interface AuthorizeResult {
  settlementTxHash: Hex;
}

export async function authorizeClaim(params: {
  id: string;
  recipientAuthToken: string;
  account: ToCircleSmartAccountReturnType;
}): Promise<AuthorizeResult> {
  const address = params.account.address as Address;

  const challenge = await apiFetch<WalletChallengeResponse>(
    `/api/claims/${params.id}/wallet-challenge`,
    { method: 'POST', body: JSON.stringify({ address }) },
  );
  const signature = await params.account.signMessage({ message: challenge.message });

  const data = await apiFetch<{ ok: boolean; settlementTxHash: Hex }>(
    `/api/claims/${params.id}/authorize`,
    {
      method: 'POST',
      body: JSON.stringify({
        recipientAuthToken: params.recipientAuthToken,
        recipientAddress: address,
        walletProof: { nonce: challenge.nonce, signature },
      }),
    },
  );
  return { settlementTxHash: data.settlementTxHash };
}

export function emailLooksMismatched(loggedInEmail: string, redactedAlias: string): boolean {
  const at = redactedAlias.indexOf('@');
  if (at <= 0) return false;
  const expectedFirstChar = redactedAlias[0]?.toLowerCase();
  const expectedDomain = redactedAlias.slice(at + 1).toLowerCase();

  const actual = loggedInEmail.trim().toLowerCase();
  const actualAt = actual.indexOf('@');
  if (actualAt <= 0) return false;

  return actual[0] !== expectedFirstChar || actual.slice(actualAt + 1) !== expectedDomain;
}
