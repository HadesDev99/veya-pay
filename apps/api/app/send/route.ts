import { renderAppLinkFallbackPage, toSchemeLink } from "@/lib/appLink";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const pathWithQuery = `${url.pathname}${url.search}`;
  const html = renderAppLinkFallbackPage({
    title: "Open this VeyaPay payment request",
    detail:
      "Open the link in the VeyaPay app to review the recipient, amount and note before sending.",
    httpsHref: pathWithQuery,
    schemeHref: toSchemeLink(pathWithQuery),
  });
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}
