// MB2: onboarding @username + verify email từ app (M6, TECHNICAL_SPEC.md §8).
// Gọi đúng 3 API backend (apps/api/app/api/usernames,
// apps/api/app/api/aliases/email/*), KHÔNG có endpoint mobile riêng.
//
// Email chứa custom deep link veyapay://onboarding?a=..&t=... mở thẳng app.
// Parser vẫn chấp nhận URL/query dán tay làm fallback.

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

/**
 * Parse aliasId (`a`) + token (`t`) từ link xác thực email mà user dán vào
 * app. Chấp nhận URL đầy đủ (`veyapay://onboarding?a=..&t=..`),
 * chỉ query string (`?a=..&t=..`), hoặc chuỗi query trần (`a=..&t=..`). Dùng
 * URLSearchParams (polyfill react-native-url-polyfill đã nạp global ở
 * apps/mobile/index.ts, xem polyfills.ts) — KHÔNG parse bằng regex tay để tránh
 * lỗi encode/decode ký tự đặc biệt trong token.
 */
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
