
export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000').replace(
  /\/+$/,
  '',
);

const API_TIMEOUT_MS = 15000;

export type ApiErrorCode = string | null;

export class ApiError extends Error {
  status: number;
  code: ApiErrorCode;
  constructor(status: number, message: string, code: ApiErrorCode = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface RawResult {
  status: number;
  ok: boolean;
  body: unknown;
}

function networkErrorMessage(err: unknown): string {
  const detail = err instanceof Error ? err.message : String(err);
  return `Could not connect to the server (${API_BASE_URL}). Check that the backend is running (npm run dev in apps/api/). Details: ${detail}`;
}

function bodyError(body: unknown): { error?: string; code?: string; detail?: string } {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    return {
      error: typeof b.error === 'string' ? b.error : undefined,
      code: typeof b.code === 'string' ? b.code : undefined,
      detail: typeof b.detail === 'string' ? b.detail : undefined,
    };
  }
  return {};
}

export async function apiFetchRaw(path: string, init: RequestInit = {}): Promise<RawResult> {
  const url = `${API_BASE_URL}${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  let raceTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const request = fetch(url, {
      ...init,
      credentials: 'include',
      signal: init.signal ?? controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(init.headers ?? {}),
      },
    });
    const timeoutPromise = new Promise<Response>((_, reject) => {
      raceTimeout = setTimeout(() => {
        reject(
          new ApiError(
            0,
            `The server did not respond within ${Math.round(API_TIMEOUT_MS / 1000)} seconds (${API_BASE_URL}). Try again or switch networks.`,
            'timeout',
          ),
        );
      }, API_TIMEOUT_MS);
    });
    const res = await Promise.race([request, timeoutPromise]) as Response;
    const body = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, body };
  } catch (err) {
    const timedOut = err instanceof ApiError && err.code === 'timeout';
    throw new ApiError(
      0,
      timedOut
        ? `The server did not respond within ${Math.round(API_TIMEOUT_MS / 1000)} seconds (${API_BASE_URL}). Try again or switch networks.`
        : networkErrorMessage(err),
      timedOut ? 'timeout' : 'network_error',
    );
  } finally {
    clearTimeout(timeout);
    if (raceTimeout) clearTimeout(raceTimeout);
  }
}

export async function apiFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const { status, ok, body } = await apiFetchRaw(path, init);
  if (!ok) {
    const { error, code, detail } = bodyError(body);
    throw new ApiError(status, detail ? `${error ?? `Server returned an error (${status}).`} ${detail}` : (error ?? `Server returned an error (${status}).`), code ?? null);
  }
  return body as T;
}

export interface CookieProbeResult {
  ok: boolean;
  detail: string;
}

export async function probeSessionCookie(): Promise<CookieProbeResult> {
  const { status, body } = await apiFetchRaw('/api/usernames', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const { error, code } = bodyError(body);
  if (status === 400) {
    return {
      ok: true,
      detail: 'OK — the server authenticated the cookie (missing username response, not 401).',
    };
  }
  if (status === 401) {
    return {
      ok: false,
      detail:
        `NOT retained — the server returned 401${code ? ` (${code})` : ''}` +
        `${error ? `: ${error}` : ''}. React Native fetch may not resend Set-Cookie on the next request.`,
    };
  }
  return {
    ok: false,
    detail: `Unexpected result (status ${status}${error ? `: ${error}` : ''}) — review manually.`,
  };
}
