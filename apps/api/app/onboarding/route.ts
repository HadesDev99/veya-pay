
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
    return new Response("Invalid link.", { status: 400 });
  }
  const pathWithQuery = `/onboarding?a=${encodeURIComponent(aliasId)}&t=${encodeURIComponent(token)}`;
  const html = renderAppLinkFallbackPage({
    title: "Verify your email for VeyaPay",
    detail: "Open this link in the VeyaPay app to finish verifying your email.",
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
