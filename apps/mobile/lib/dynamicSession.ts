// MB2: đổi phiên Dynamic (đã auth trên RN) lấy session VeyaPay mà KHÔNG yêu cầu
// user ký thêm. Dynamic access token là bằng chứng đăng nhập; backend tự verify
// token + verified credentials, lấy canonical embedded EOA rồi kiểm tra MSCA do
// client gửi đúng là Circle account suy ra từ EOA đó trước khi provision.
//
// KHÔNG log accessToken/PII.

import { apiFetch } from './api';

/** Provider HINT gửi kèm; server vẫn đòi bằng chứng tương ứng trong JWT trước
 *  khi ghi AuthIdentity (xem apps/api/app/api/auth/session/dynamic/route.ts). Union
 *  giữ đủ 3 giá trị để khớp type backend dù mobile hiện chỉ dùng "email_otp"
 *  (email OTP là phương thức auth duy nhất đã cài ở mobile, xem WalletProvider). */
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
  /** null = client KHÔNG xác định được phương thức đăng nhập. Field `provider`
   *  bị bỏ hẳn khỏi body khi đó; server tự suy từ bằng chứng trong JWT khi đúng
   *  1 provider có bằng chứng (resolveProvenProvider), thay vì nhận một hint
   *  đoán bừa rồi trả 422. */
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

/**
 * Xoá session cookie backend khi logout. Dùng chung endpoint DELETE
 * /api/auth/session (apps/api/app/api/auth/session/route.ts) — endpoint đó chỉ xoá
 * cookie theo SESSION_COOKIE_NAME, không quan tâm cookie được tạo bởi luồng
 * Dynamic hay passkey. Best-effort: lỗi mạng không được chặn logout Dynamic ở
 * WalletProvider (cookie tự hết hạn sau 7 ngày dù request này fail).
 */
export async function clearBackendSession(): Promise<void> {
  try {
    await apiFetch('/api/auth/session', { method: 'DELETE' });
  } catch {
    // best-effort, không rethrow — xem docstring.
  }
}
