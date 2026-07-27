// Username rules theo docs/TECHNICAL_SPEC.md §4 ("Username"). File này KHÔNG
// chứa secret nên import được từ cả client lẫn server: client dùng để validate
// tại chỗ (UX), server luôn validate lại (không bao giờ trust client).

/** ^[a-z0-9_]{3,20}$ đúng như regex trong docs/TECHNICAL_SPEC.md §4. */
export const USERNAME_REGEX = /^[a-z0-9_]{3,20}$/;

/** Tên bị giữ chỗ: brand/đối tác (chống mạo danh), vai trò hệ thống, và route
 * đã dùng trong app. Lowercase hết vì so sánh luôn diễn ra sau
 * normalizeUsername. */
const RESERVED_USERNAMES = new Set([
  // Brand + đối tác, chống mạo danh
  "veyapay",
  "veya",
  "circle",
  "arc",
  "usdc",
  "arcscan",
  "resend",
  // Vai trò hệ thống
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
  // Route/khái niệm của app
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

/** Trim + lowercase. TECHNICAL_SPEC.md §4: "Normalize to lowercase before
 * uniqueness checks". Mọi so sánh/ghi DB đều đi qua hàm này nên username trong
 * DB luôn lowercase, unique index thường là đủ để chặn trùng. */
export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isReservedUsername(normalized: string): boolean {
  return RESERVED_USERNAMES.has(normalized);
}

/** Trả về message lỗi thân thiện nếu username không hợp lệ, null nếu hợp lệ.
 * Dùng chung client (hiện lỗi ngay khi gõ) và server (chốt chặn). */
export function validateUsername(normalized: string): string | null {
  if (normalized.length === 0) {
    return "Nhập username bạn muốn dùng.";
  }
  if (normalized.length < 3 || normalized.length > 20) {
    return "Username cần 3 tới 20 ký tự.";
  }
  if (!USERNAME_REGEX.test(normalized)) {
    return "Username chỉ gồm chữ thường, số và dấu gạch dưới (_).";
  }
  if (isReservedUsername(normalized)) {
    return "Username này được giữ chỗ, chọn tên khác nhé.";
  }
  return null;
}
