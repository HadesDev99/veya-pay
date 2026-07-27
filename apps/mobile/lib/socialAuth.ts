// MB9: Google social login trên RN qua Dynamic client SDK.
//
// API THẬT (tra trong node_modules, KHÔNG bịa tên hàm):
//   dynamicClient.auth.social.connect({ provider: 'google', redirectPathname? })
//   - `SocialAuthModule.connect` = `SocialAuthModuleMessages['connectWithSocial']`
//     (@dynamic-labs/client/src/modules/authModule/socialAuthModule/socialAuthModule.d.ts)
//   - args: `{ provider: SocialProvider; redirectPathname?: string }` → Promise<void>
//     (@dynamic-labs/webview-messages/src/lib/SocialAuthModuleMessages.d.ts).
//     `SocialProvider` là union string thường ('google' | 'apple' | …), KHÔNG phải
//     ProviderEnum — docs RN dùng ProviderEnum nhưng type thật của SDK 4.93.0 ở
//     luồng connect nhận string literal (cùng loại nhầm lẫn với appOrigin ở
//     dynamicClient.ts, chỉ tsc --noEmit mới lộ ra).
//
// CƠ CHẾ REDIRECT (đọc source, không suy đoán): react-native-extension
// (index.js, setupPlatformHandler) đăng ký handler `openAuthenticationWindow`
// gọi `openAuthSessionAsync(url, redirectUrl)` của expo-web-browser, với
// `redirectUrl = createURL('')` của expo-linking. `resolveScheme()` của
// expo-linking lấy PHẦN TỬ ĐẦU TIÊN của `scheme` trong app.json khi scheme là
// mảng ⇒ với scheme hiện tại `veyapay` deep link quay về app là
// `veyapay://`. ĐÓ là giá trị phải whitelist trên Dynamic dashboard
// (Security → Whitelist Mobile Deeplink).
// expo-web-browser đã có sẵn trong app.json plugins ⇒ không cần thêm dependency.

import type { DynamicProviderHint } from './dynamicSession';
import { errMessage } from '../components/ui';

/** Copy hiển thị khi Google login không chạy được. Luôn chỉ user về email OTP
 *  (luồng đã chạy live) thay vì để họ mắc kẹt. Tiếng Anh cho khớp toàn bộ copy
 *  UI hiện tại của app. */
export const GOOGLE_UNAVAILABLE_MESSAGE =
  'Google sign-in isn’t available yet. Continue with email instead.';

/** Bản dùng cho màn KHÔNG có ô email ngay tại chỗ (vd /onboarding lúc chưa đăng
 *  nhập): chỉ "Continue with email instead" thì user không thấy ô email nào để
 *  tiếp tục. */
export const GOOGLE_UNAVAILABLE_NO_EMAIL_MESSAGE =
  'Google sign-in isn’t available yet. Go back and sign in another way.';

/** User tự đóng tab OAuth — KHÔNG phải lỗi, không được hiện alert đỏ.
 *
 * expo-web-browser trả result.type khi user đóng tab; RN extension ném
 * `new Error(result.type)` (index.js: `if (result.type !== 'success') throw new
 * Error(result.type)`) ⇒ message thường đúng bằng 'cancel'/'dismiss'. Dùng
 * includes thay vì so sánh tuyệt đối: chỉ cần SDK/expo bọc thêm tiền tố (vd
 * 'Error: cancel', 'user cancelled the flow') là so sánh tuyệt đối trượt và
 * user huỷ sẽ ăn alert đỏ. */
export function isSocialAuthCancellation(error: unknown): boolean {
  const message = errMessage(error).toLowerCase();
  return message.includes('cancel') || message.includes('dismiss');
}

/**
 * Message thân thiện cho lỗi social auth, hoặc null nếu user chỉ huỷ giữa chừng.
 *
 * Chủ ý gộp MỌI lỗi không-phải-huỷ về cùng một message: Dynamic environment hiện
 * chưa bật Google OAuth, và chuỗi lỗi thật cho case "provider chưa cấu hình"
 * chưa quan sát được trên thiết bị. Đoán chuỗi rồi match substring sẽ là bịa;
 * gộp một message luôn kèm lối thoát email OTP thì mọi nhánh lỗi (provider tắt,
 * deeplink chưa whitelist, mất mạng) đều degrade mềm, không trắng màn hình.
 */
export function socialAuthErrorMessage(
  error: unknown,
  unavailableMessage: string = GOOGLE_UNAVAILABLE_MESSAGE,
): string | null {
  if (isSocialAuthCancellation(error)) return null;
  return unavailableMessage;
}

/** Chỉ cần 2 field để chốt provider; khai structural để không phải import type
 *  từ package transitive (@dynamic-labs/types) vốn không nằm trong dependencies
 *  của app. */
type VerifiedCredentialLike = { id?: unknown; format?: unknown; oauthProvider?: unknown };

function isGoogleOauth(credential: VerifiedCredentialLike): boolean {
  return String(credential.format) === 'oauth'
    && String(credential.oauthProvider) === 'google';
}

/**
 * Chốt provider hint gửi kèm khi đổi session backend, hoặc null khi KHÔNG đủ
 * bằng chứng để chốt.
 *
 * BẮT BUỘC phải đúng: backend (apps/api/lib/dynamicCredential.ts
 * `resolveProvenProvider`) trả 422 khi hint KHÔNG có bằng chứng tương ứng trong
 * JWT. Luật ở đây soi gương đúng `deriveProvenProviders` phía server, KHÔNG mở
 * rộng thêm:
 *   google    ⇐ format === 'oauth' && oauthProvider === 'google'
 *   email_otp ⇐ format === 'email'
 *
 * null = "không biết", KHÔNG phải lỗi: caller bỏ hẳn field `provider` khỏi
 * request và server tự suy khi đúng 1 provider có bằng chứng (không hint +
 * nhiều provider ⇒ 400 kèm message rõ). Đoán bừa 'email_otp' như trước thì
 * đúng nhánh đó lại thành 422 "không có bằng chứng" — sai và khó chẩn đoán hơn.
 *
 * Ưu tiên `lastVerifiedCredentialId` (UserProfile của Dynamic) — credential vừa
 * dùng để xác thực, tức PHƯƠNG THỨC ĐĂNG NHẬP thật. Cần nó vì user login bằng
 * email OTP nhưng đã từng link Google sẽ có CẢ 2 credential; quét cả mảng sẽ
 * chốt nhầm 'google'. NHƯNG chỉ tin nó khi format của nó thực sự là một phương
 * thức đăng nhập: credential vừa xác thực rất có thể là ví embedded
 * (format 'blockchain') do createWallet tạo ra ngay trước bước exchange, hoặc
 * passkey/totp/phoneNumber — những format đó không nói gì về provider, chốt
 * theo chúng là đoán mù. Format lạ ⇒ rơi xuống quét cả mảng.
 *
 * So sánh qua String() vì `format`/`oauthProvider` là TS enum (không so sánh
 * trực tiếp được với string literal), và enum values đều là string.
 */
export function deriveProviderHint(
  credentials: readonly VerifiedCredentialLike[] | null | undefined,
  lastVerifiedCredentialId?: string | null,
): DynamicProviderHint | null {
  const list = credentials ?? [];
  if (lastVerifiedCredentialId) {
    const used = list.find((c) => c.id === lastVerifiedCredentialId);
    if (used) {
      const usedFormat = String(used.format);
      // oauth không phải google (apple, …) ⇒ null chứ KHÔNG quét tiếp: user vừa
      // đăng nhập bằng provider khác, một credential google đã link từ trước
      // không được phép cướp hint.
      if (usedFormat === 'oauth') return isGoogleOauth(used) ? 'google' : null;
      if (usedFormat === 'email') return 'email_otp';
    }
  }
  if (list.some(isGoogleOauth)) return 'google';
  if (list.some((c) => String(c.format) === 'email')) return 'email_otp';
  return null;
}
