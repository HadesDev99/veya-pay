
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
    return new Response("Invalid link.", { status: 400 });
  }
  const pathWithQuery = `/claim/${encodeURIComponent(params.id)}?token=${encodeURIComponent(token)}`;
  const html = renderAppLinkFallbackPage({
    title: "You have USDC waiting to be claimed",
    detail:
      "Open this link in the VeyaPay app to verify your email and claim the funds. The link expires in 30 minutes.",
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
