// Server-only. Build link cho email (claim invite, onboarding verify).
//
// MB8 universal links: khi PUBLIC_LINK_ORIGIN được set (domain hosted, ví dụ
// https://veyapay.hadesxbt.dev) thì link trong email là https:// — Android App
// Links mở thẳng app nếu đã cài, chưa cài thì rơi về trang fallback HTML của
// chính API (app/claim/[id], app/onboarding) có nút mở scheme veyapay://.
// Không set env (dev local) → giữ nguyên scheme veyapay:// như trước.
//
// Token/aliasId chỉ nằm trong email + query string, KHÔNG lên onchain hay log.

const SCHEME_ORIGIN = "veyapay:/";

// FAIL-CLOSED (S2): custom scheme veyapay:// ai cũng khai được — app độc cài
// cùng máy có thể giành scheme và nuốt claim token trong link email. Trên
// production KHÔNG được âm thầm rơi về scheme khi quên set PUBLIC_LINK_ORIGIN:
// thà không gửi email (caller trả 500 thân thiện, người gửi bấm lại) còn hơn
// gửi link mà OS không xác thực được app nhận. Dev local vẫn fallback scheme
// để giữ DX (không cần domain https).
function linkOrigin(): string {
  const origin = process.env.PUBLIC_LINK_ORIGIN?.trim().replace(/\/+$/, "");
  if (origin && origin.length > 0) {
    if (process.env.NODE_ENV === "production" && !origin.startsWith("https://")) {
      throw new Error(
        "PUBLIC_LINK_ORIGIN phải là origin https:// (universal link/App Link chỉ chạy trên https).",
      );
    }
    return origin;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Thiếu PUBLIC_LINK_ORIGIN — không phát link email bằng scheme veyapay:// trên production. Set PUBLIC_LINK_ORIGIN=https://<api-domain> trong .env.server.",
    );
  }
  return SCHEME_ORIGIN;
}

export function buildClaimInviteLink(claimId: string, token: string): string {
  return `${linkOrigin()}/claim/${encodeURIComponent(claimId)}?token=${encodeURIComponent(token)}`;
}

export function buildOnboardingVerifyLink(aliasId: string, token: string): string {
  return `${linkOrigin()}/onboarding?a=${encodeURIComponent(aliasId)}&t=${encodeURIComponent(token)}`;
}

/** Scheme deep link tương ứng, dùng cho nút "Mở trong app" ở trang fallback. */
export function toSchemeLink(pathWithQuery: string): string {
  return `${SCHEME_ORIGIN}${pathWithQuery}`;
}

/** Chỉ chấp nhận ký tự an toàn cho id/token trong URL (cuid, base64url, có dấu
 * chấm cho token 2 phần) — chặn mọi khả năng chèn HTML/JS vào trang fallback. */
export function isSafeLinkParam(value: string | null): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_.-]{1,512}$/.test(value);
}

/** Trang fallback tối giản cho universal link mở trong browser (app chưa cài
 * hoặc autoVerify/AASA chưa xác thực). Không nhúng analytics, không log token.
 *
 * S2 — thứ tự CTA: nút CHÍNH là link https same-origin để OS (Android App
 * Links đã autoVerify, iOS Universal Link khi đã có
 * /.well-known/apple-app-site-association) chặn và mở ĐÚNG app đã ký, không
 * app nào khác giành được. Scheme veyapay:// tụt xuống link phụ vì bất kỳ app
 * nào cũng khai được scheme đó và nuốt được token trên URL.
 *
 * Lưu ý iOS: Apple cố tình KHÔNG bắt universal link khi user tap link cùng
 * domain với trang đang mở, nên trên Safari nút chính có thể chỉ tải lại trang
 * này — link phụ ngay bên dưới là đường thoát. Android/Chrome bắt được. */
export function renderAppLinkFallbackPage(params: {
  title: string;
  detail: string;
  /** Path + query same-origin (đã encode), ví dụ "/claim/abc?token=xyz". */
  httpsHref: string;
  schemeHref: string;
}): string {
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<meta name="referrer" content="no-referrer" />
<title>${params.title} — VeyaPay</title>
<style>
  body { font-family: -apple-system, "Segoe UI", Roboto, sans-serif; background: #E9E8E6;
    color: #17161D; margin: 0; display: flex; min-height: 100vh; align-items: center;
    justify-content: center; padding: 24px; box-sizing: border-box; }
  main { max-width: 400px; text-align: center; }
  h1 { font-size: 22px; margin: 0 0 8px; }
  p { color: #5E5D6B; font-size: 14px; line-height: 20px; }
  a.cta { display: inline-block; margin-top: 16px; padding: 14px 24px; background: #2C2C2E;
    color: #fff; text-decoration: none; border-radius: 12px; font-weight: 600; }
  a.alt { color: #5E5D6B; font-size: 13px; }
</style>
</head>
<body>
<main>
  <h1>${params.title}</h1>
  <p>${params.detail}</p>
  <a class="cta" href="${params.httpsHref}">Mở trong app VeyaPay</a>
  <p>Nếu app không tự mở, thử <a class="alt" href="${params.schemeHref}">link dự phòng</a>.</p>
  <p>Chưa cài VeyaPay? Cài app rồi mở lại link này từ email.</p>
</main>
</body>
</html>`;
}
