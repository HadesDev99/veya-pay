// MB2: API client transport cho backend VeyaPay (apps/api/) gọi từ RN app.
//
// Base URL: EXPO_PUBLIC_API_URL, mặc định http://localhost:3000. Trên iOS
// Simulator, "localhost" trỏ đúng máy host (simulator dùng chung network
// namespace với Mac chạy nó), NÊN KHÔNG cần đổi IP như Android emulator (đó
// cần 10.0.2.2) — xem README. Gate task này chỉ chạy trên iOS Simulator.
//
// Cookie session (điều tra MB2, xem README mục "MB2 — session backend"):
// backend set cookie httpOnly qua Set-Cookie (apps/api/lib/session.ts,
// SESSION_COOKIE_NAME = "veyapay_session"). RN fetch trên iOS chạy trên
// NSURLSession qua RCTNetworking, VỀ LÝ THUYẾT dùng chung
// NSHTTPCookieStorage.sharedHTTPCookieStorage() nên sẽ tự lưu Set-Cookie và tự
// đính Cookie header cho request sau tới cùng host, giống hành vi browser
// cùng-origin — NHƯNG đây là hành vi CHƯA verify thực nghiệm (cần session thật
// qua OTP, xem báo cáo MB2). `credentials: 'include'` được set tường minh dưới
// đây dù RN có thể bỏ qua option này (không có khái niệm CORS/origin thật cho
// native app) — set cho đúng ngữ nghĩa và phòng trường hợp RN's fetch có xét
// tới nó trước khi quyết định lưu/đính cookie.
//
// probeSessionCookie() bên dưới tự kiểm tra thực nghiệm cookie có giữ được
// không bằng 1 request KHÔNG side-effect, để lộ rõ ràng nếu cookie không tới
// được server (đúng yêu cầu: "đừng âm thầm fail").

export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000').replace(
  /\/+$/,
  '',
);

const API_TIMEOUT_MS = 15000;

export type ApiErrorCode = string | null;

/** Lỗi API thân thiện: giữ status + code (nếu server trả) để phân biệt lý do
 * thất bại (vd "audience" mismatch của Dynamic JWT) mà không rò payload thô. */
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
  return `Không kết nối được server (${API_BASE_URL}). Kiểm tra backend đã chạy chưa (npm run dev trong apps/api/). Chi tiết: ${detail}`;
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

/** Fetch mức thấp: KHÔNG ném lỗi khi status != 2xx (chỉ ném khi network chết
 * hẳn), để caller (vd probeSessionCookie) tự phân biệt các status khác nhau. */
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
            `Server không phản hồi sau ${Math.round(API_TIMEOUT_MS / 1000)} giây (${API_BASE_URL}). Thử lại hoặc đổi mạng.`,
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
        ? `Server không phản hồi sau ${Math.round(API_TIMEOUT_MS / 1000)} giây (${API_BASE_URL}). Thử lại hoặc đổi mạng.`
        : networkErrorMessage(err),
      timedOut ? 'timeout' : 'network_error',
    );
  } finally {
    clearTimeout(timeout);
    if (raceTimeout) clearTimeout(raceTimeout);
  }
}

/** Fetch wrapper thân thiện dùng cho mọi call thường: ném ApiError (message
 * tiếng Việt, sẵn sàng hiện UI) khi response không ok. */
export async function apiFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const { status, ok, body } = await apiFetchRaw(path, init);
  if (!ok) {
    const { error, code, detail } = bodyError(body);
    throw new ApiError(status, detail ? `${error ?? `Server trả lỗi (${status}).`} ${detail}` : (error ?? `Server trả lỗi (${status}).`), code ?? null);
  }
  return body as T;
}

export interface CookieProbeResult {
  ok: boolean;
  detail: string;
}

/**
 * Kiểm tra thực nghiệm cookie session có được RN fetch giữ + tự đính lại
 * không, KHÔNG side-effect (không tạo/sửa gì): gọi POST /api/usernames với
 * body RỖNG. Route đó (apps/api/app/api/usernames/route.ts) luôn verify session
 * cookie TRƯỚC khi đọc field username, nên kết quả tách bạch rõ 2 trường hợp:
 *  - 400 "Thiếu username." => server đã xác thực được qua cookie (route đọc
 *    tới bước sau session check), tức cookie ĐÃ giữ được.
 *  - 401 => cookie KHÔNG tới được server (hoặc session hết hạn) TRƯỚC KHI kịp
 *    đọc body, tức RN fetch không giữ/đính lại Set-Cookie như browser.
 * Status khác là bất ngờ, báo rõ thay vì đoán.
 */
export async function probeSessionCookie(): Promise<CookieProbeResult> {
  const { status, body } = await apiFetchRaw('/api/usernames', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const { error, code } = bodyError(body);
  if (status === 400) {
    return {
      ok: true,
      detail: 'OK — server xác thực được qua cookie (chỉ báo thiếu username, không phải 401).',
    };
  }
  if (status === 401) {
    return {
      ok: false,
      detail:
        `KHÔNG giữ được — server trả 401${code ? ` (${code})` : ''}` +
        `${error ? `: ${error}` : ''}. RN fetch có thể không đính lại Set-Cookie cho request sau.`,
    };
  }
  return {
    ok: false,
    detail: `Kết quả bất ngờ (status ${status}${error ? `: ${error}` : ''}) — xem lại thủ công.`,
  };
}
