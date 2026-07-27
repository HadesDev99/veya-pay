// Server-only. Lưu tạm "note" (lời nhắn) của Agent API giữa bước prepare và
// notify, KHÔNG đổi schema DB (CLAUDE.md cấm). Note chỉ để chèn vào email mời,
// KHÔNG lên onchain/calldata (F2 §2). Lưu in-memory theo claim id + TTL ngắn.
//
// Hạn chế có chủ đích (chấp nhận cho hackathon single-container): note mất nếu
// process restart giữa prepare→notify hoặc chạy nhiều instance. Khi đó email vẫn
// gửi được, chỉ thiếu note — không vỡ luồng gửi tiền. Agent client gọi
// prepare→notify liền nhau (vài giây) nên thực tế luôn còn.
//
// Dùng globalThis để sống qua hot-reload dev (giống singleton prisma).

interface StoredNote {
  note: string;
  expiresAt: number;
}

const NOTE_TTL_MS = 60 * 60 * 1000; // 1 giờ — thừa cho prepare→notify.

const globalForNotes = globalThis as unknown as { agentNotes?: Map<string, StoredNote> };
const store: Map<string, StoredNote> = globalForNotes.agentNotes ?? new Map();
if (!globalForNotes.agentNotes) {
  globalForNotes.agentNotes = store;
}

function sweep(now: number): void {
  const expired: string[] = [];
  store.forEach((value, key) => {
    if (value.expiresAt <= now) expired.push(key);
  });
  expired.forEach((key) => store.delete(key));
}

export function setAgentNote(claimId: string, note: string): void {
  const now = Date.now();
  sweep(now);
  store.set(claimId, { note, expiresAt: now + NOTE_TTL_MS });
}

/** Lấy note rồi xoá (consume-once). null nếu không có / đã hết hạn. */
export function takeAgentNote(claimId: string): string | null {
  const now = Date.now();
  const entry = store.get(claimId);
  if (!entry) return null;
  store.delete(claimId);
  if (entry.expiresAt <= now) return null;
  return entry.note;
}
