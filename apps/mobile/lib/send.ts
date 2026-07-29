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


export function parseUsdcToAtomic(input: string): string {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) {
    throw new Error('Invalid amount — use a format like 12.34 with up to 6 decimal places.');
  }
  const [wholePart, fracPart = ''] = trimmed.split('.');
  const paddedFrac = (fracPart + '000000').slice(0, 6);
  const atomic = BigInt(wholePart || '0') * BigInt(1_000_000) + BigInt(paddedFrac);
  if (atomic <= BigInt(0)) {
    throw new Error('Amount must be greater than 0.');
  }
  return atomic.toString();
}


const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AliasKind = 'username' | 'email';

export function classifyAlias(input: string): AliasKind {
  return EMAIL_FORMAT_REGEX.test(input.trim()) ? 'email' : 'username';
}


export interface ResolvedRecipient {
  username: string;
  displayAlias: string;
  displayName: string;
  recipient: Address;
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

export async function resolveAlias(alias: string): Promise<ResolvedRecipient> {
  const handle = alias.trim().replace(/^@+/, '');
  const data = await apiFetch<ResolveApiResponse>('/api/aliases/resolve', {
    method: 'POST',
    body: JSON.stringify({ handle }),
  });
  if (!VERIFIER_ADDRESS) {
    throw new Error(
      'Missing EXPO_PUBLIC_VERIFIER_ADDRESS — the recipient address cannot be verified.',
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
    throw new Error('The recipient verification signature is invalid — funds were not sent.');
  }
  return {
    username: data.username,
    displayAlias: data.displayAlias,
    displayName: data.displayName,
    recipient,
    expiresAt: data.expiresAt,
  };
}

export function isResolutionExpired(resolution: ResolvedRecipient): boolean {
  return resolution.expiresAt * 1000 <= Date.now();
}

export async function transferDirect(params: {
  account: ToCircleSmartAccountReturnType;
  recipient: Address;
  amountAtomic: string;
}): Promise<{ txHash: Hex }> {
  if (USDC_ADDRESS.length === 0) {
    throw new Error('Missing EXPO_PUBLIC_USDC_ADDRESS — see apps/mobile/.env.example.');
  }
  const amount = BigInt(params.amountAtomic);
  const txHash = await sendCalls({
    account: params.account,
    gasMode: 'auto',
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

export async function recordTransfer(params: { txHash: Hex; username: string }): Promise<void> {
  await apiFetch('/api/transfers/record', {
    method: 'POST',
    body: JSON.stringify({ txHash: params.txHash, username: params.username }),
  });
}


export interface PreparedClaim {
  id: string;
  claimId: Hex;
  escrowAddress: Address;
  usdcAddress: Address;
  amountAtomic: string;
  expiresAtUnix: number;
}

export async function prepareClaim(email: string, amountAtomic: string): Promise<PreparedClaim> {
  return apiFetch<PreparedClaim>('/api/claims/prepare', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim(), amountAtomic }),
  });
}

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

export async function depositClaim(params: {
  account: ToCircleSmartAccountReturnType;
  prepared: PreparedClaim;
}): Promise<{ txHash: Hex }> {
  const amount = BigInt(params.prepared.amountAtomic);
  const expiresAt = BigInt(params.prepared.expiresAtUnix);
  const txHash = await sendCalls({
    account: params.account,
    gasMode: 'auto',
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

export async function notifyClaim(params: { claimId: string; depositTxHash: Hex }): Promise<void> {
  await apiFetch(`/api/claims/${params.claimId}/notify`, {
    method: 'POST',
    body: JSON.stringify({ depositTxHash: params.depositTxHash }),
  });
}
