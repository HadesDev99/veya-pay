
const SCHEME_ORIGIN = "veyapay:/";

function linkOrigin(): string {
  const origin = process.env.PUBLIC_LINK_ORIGIN?.trim().replace(/\/+$/, "");
  if (origin && origin.length > 0) {
    if (process.env.NODE_ENV === "production" && !origin.startsWith("https://")) {
      throw new Error(
        "PUBLIC_LINK_ORIGIN must be an https:// origin (Universal Links and App Links require HTTPS).",
      );
    }
    return origin;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Missing PUBLIC_LINK_ORIGIN — production email links cannot use the veyapay:// scheme. Set PUBLIC_LINK_ORIGIN=https://<api-domain> in .env.server.",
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

export function toSchemeLink(pathWithQuery: string): string {
  return `${SCHEME_ORIGIN}${pathWithQuery}`;
}

export function isSafeLinkParam(value: string | null): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_.-]{1,512}$/.test(value);
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] ?? character,
  );
}

export function renderAppLinkFallbackPage(params: {
  title: string;
  detail: string;
  httpsHref: string;
  schemeHref: string;
}): string {
  const title = escapeHtml(params.title);
  const detail = escapeHtml(params.detail);
  const httpsHref = escapeHtml(params.httpsHref);
  const schemeHref = escapeHtml(params.schemeHref);
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<meta name="referrer" content="no-referrer" />
<title>${title} — VeyaPay</title>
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
  <h1>${title}</h1>
  <p>${detail}</p>
  <a class="cta" href="${httpsHref}">Open in the VeyaPay app</a>
  <p>If the app does not open automatically, try the <a class="alt" href="${schemeHref}">fallback link</a>.</p>
  <p>Do not have VeyaPay yet? Install the app, then reopen this link from the email.</p>
</main>
</body>
</html>`;
}
