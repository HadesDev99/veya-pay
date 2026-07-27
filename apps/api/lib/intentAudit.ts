// D-012 — audit log cho mọi quyết định của backend signer. Server-only.
//
// Mỗi lần backend NHẬN hoặc TỪ CHỐI một intent đều phải để lại đúng 1 dòng ở
// đây, để sau này trả lời được "tx này backend ký vì ai, theo intent nào".
//
// BẤT BIẾN PII (CLAUDE.md, SPEC.md §5): dòng log này CẤM chứa email, phone,
// alias (kể cả đã mã hoá), chữ ký, private key, session token. Interface bên
// dưới cố tình đóng (không index signature) để TypeScript chặn ngay lúc biên
// dịch nếu ai đó thêm field lạ vào lời gọi. Đừng nới nó ra.
//
// Giá trị được phép: id nội bộ (cuid), địa chỉ onchain, txHash, số atomic,
// tên operation, mã lý do từ chối — đều là dữ liệu không nhận dạng người dùng.

import type { IntentOperation } from "@/lib/intentPolicy";

export type IntentAuditOutcome = "accepted" | "rejected" | "already_final";

export interface IntentAuditEntry {
  outcome: IntentAuditOutcome;
  operation: IntentOperation;
  /** id nội bộ của user (cuid), KHÔNG phải email/phone. */
  userId: string;
  idempotencyKey: string;
  /** Khoá nghiệp vụ, ví dụ ClaimPayment.id. */
  ref: string;
  /** Mã/lý do từ chối — dùng code của PolicyError, không phải message người dùng. */
  reason?: string;
  txHash?: string;
  /** Ai thực thi: địa chỉ service signer (public) hoặc tên tiến trình. */
  actor?: string;
}

/** Ghi 1 dòng JSON, prefix "[intent-audit]" để grep/ship log tách bạch được. */
export function auditIntent(entry: IntentAuditEntry): void {
  console.log(
    `[intent-audit] ${JSON.stringify({ ts: new Date().toISOString(), ...entry })}`,
  );
}
