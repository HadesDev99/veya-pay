// MB8 universal links: trang fallback HTML cho https://<domain>/claim/<id>.
// Android đã cài app + autoVerify OK sẽ mở thẳng app, KHÔNG chạm route này.
// Browser (chưa cài app / iOS chưa có associated domain) rơi vào đây: nút tap
// mở scheme veyapay://claim/<id>?token=... để vào đúng claim flow.
//
// Không đọc DB, không log token — chỉ echo lại param đã validate ký tự an toàn.

import {
  isSafeLinkParam,
  renderAppLinkFallbackPage,
  toSchemeLink,
} from "@/lib/appLink";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: { id: string } },
) {
  const token = new URL(request.url).searchParams.get("token");
  if (!isSafeLinkParam(params.id) || !isSafeLinkParam(token)) {
    return new Response("Link không hợp lệ.", { status: 400 });
  }
  // Dựng lại path từ param ĐÃ validate (không echo raw query) — vừa là href
  // https same-origin cho nút chính, vừa là path cho scheme dự phòng.
  const pathWithQuery = `/claim/${encodeURIComponent(params.id)}?token=${encodeURIComponent(token)}`;
  const html = renderAppLinkFallbackPage({
    title: "Bạn có USDC đang chờ nhận",
    detail:
      "Mở link này trong app VeyaPay để xác thực email và nhận tiền. Link hết hạn sau 30 phút.",
    httpsHref: pathWithQuery,
    schemeHref: toSchemeLink(pathWithQuery),
  });
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      // Token nằm trên URL của chính trang này: chặn rò qua Referer.
      "referrer-policy": "no-referrer",
    },
  });
}
