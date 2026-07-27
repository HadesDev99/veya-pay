// MB8 universal links: trang fallback HTML cho
// https://<domain>/onboarding?a=<aliasId>&t=<token> (email verify M6).
// Cùng cơ chế với app/claim/[id]/route.ts — xem chú thích ở đó.

import {
  isSafeLinkParam,
  renderAppLinkFallbackPage,
  toSchemeLink,
} from "@/lib/appLink";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const aliasId = url.searchParams.get("a");
  const token = url.searchParams.get("t");
  if (!isSafeLinkParam(aliasId) || !isSafeLinkParam(token)) {
    return new Response("Link không hợp lệ.", { status: 400 });
  }
  const pathWithQuery = `/onboarding?a=${encodeURIComponent(aliasId)}&t=${encodeURIComponent(token)}`;
  const html = renderAppLinkFallbackPage({
    title: "Xác thực email cho VeyaPay",
    detail: "Mở link này trong app VeyaPay để hoàn tất xác thực email của bạn.",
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
