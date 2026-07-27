
import { apiFetch } from './api';

export type DynamicProviderHint = 'google' | 'email_otp' | 'external_wallet';

export interface DynamicSessionUser {
  id: string;
  username: string | null;
  displayName: string;
  smartAccountAddress: string;
}

interface SessionResponse {
  user: DynamicSessionUser;
}

export async function exchangeDynamicSession(params: {
  accessToken: string;
  provider: DynamicProviderHint | null;
  mscaAddress: string;
}): Promise<DynamicSessionUser> {
  const data = await apiFetch<SessionResponse>('/api/auth/session/dynamic', {
    method: 'POST',
    body: JSON.stringify({
      accessToken: params.accessToken,
      mscaAddress: params.mscaAddress,
      ...(params.provider !== null ? { provider: params.provider } : {}),
    }),
  });
  return data.user;
}

export async function clearBackendSession(): Promise<void> {
  try {
    await apiFetch('/api/auth/session', { method: 'DELETE' });
  } catch {
  }
}
