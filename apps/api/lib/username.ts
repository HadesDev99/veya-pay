
export const USERNAME_REGEX = /^[a-z0-9_]{3,20}$/;

const RESERVED_USERNAMES = new Set([
  "veyapay",
  "veya",
  "circle",
  "arc",
  "usdc",
  "arcscan",
  "resend",
  "admin",
  "administrator",
  "root",
  "system",
  "support",
  "help",
  "helpdesk",
  "staff",
  "team",
  "official",
  "moderator",
  "mod",
  "security",
  "billing",
  "payments",
  "noreply",
  "no_reply",
  "postmaster",
  "webmaster",
  "api",
  "www",
  "mail",
  "app",
  "send",
  "claim",
  "claims",
  "activity",
  "onboarding",
  "signin",
  "sign_in",
  "signup",
  "sign_up",
  "login",
  "logout",
  "settings",
  "account",
  "wallet",
  "pay",
  "me",
  "user",
  "users",
  "username",
  "about",
  "contact",
  "legal",
  "privacy",
  "terms",
  "status",
  "blog",
  "docs",
  "null",
  "undefined",
]);

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isReservedUsername(normalized: string): boolean {
  return RESERVED_USERNAMES.has(normalized);
}

export function validateUsername(normalized: string): string | null {
  if (normalized.length === 0) {
    return "Enter the username you want to use.";
  }
  if (normalized.length < 3 || normalized.length > 20) {
    return "Username must be 3 to 20 characters long.";
  }
  if (!USERNAME_REGEX.test(normalized)) {
    return "Username may contain only lowercase letters, numbers, and underscores (_).";
  }
  if (isReservedUsername(normalized)) {
    return "This username is reserved. Choose another one.";
  }
  return null;
}
