
import { apiFetch } from './api';

export async function registerUsername(username: string): Promise<string> {
  const data = await apiFetch<{ username: string }>('/api/usernames', {
    method: 'POST',
    body: JSON.stringify({ username }),
  });
  return data.username;
}

export async function startEmailVerification(email: string): Promise<string> {
  const data = await apiFetch<{ redactedValue: string }>(
    '/api/aliases/email/start-verification',
    {
      method: 'POST',
      body: JSON.stringify({ email }),
    },
  );
  return data.redactedValue;
}

export async function completeEmailVerification(
  aliasId: string,
  token: string,
): Promise<string> {
  const data = await apiFetch<{ ok: true; redactedValue: string }>(
    '/api/aliases/email/complete-verification',
    {
      method: 'POST',
      body: JSON.stringify({ aliasId, token }),
    },
  );
  return data.redactedValue;
}

export function parseEmailVerifyLink(input: string): { aliasId: string; token: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const queryIndex = trimmed.indexOf('?');
    const query = queryIndex >= 0 ? trimmed.slice(queryIndex + 1) : trimmed;
    const params = new URLSearchParams(query);
    const aliasId = params.get('a');
    const token = params.get('t');
    if (!aliasId || !token) return null;
    return { aliasId, token };
  } catch {
    return null;
  }
}
