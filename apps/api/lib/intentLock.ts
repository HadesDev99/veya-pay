// D-012 — single-flight lock cho intent đang thực thi. Server-only.
//
// Vì sao cần: idempotencyKey (lib/intentPolicy.ts) nhận diện "cùng một hành
// động", nhưng nhận diện thôi chưa đủ — hai request song song cùng key sẽ cùng
// đọc thấy claim còn 'pending' rồi cùng gửi tx. Lock này khiến request thứ hai
// bị từ chối ngay (409 in_flight) thay vì đua với request thứ nhất.
//
// Lưu in-memory trên globalThis (giống lib/walletProof.ts, lib/session.ts):
// KHÔNG đổi schema DB. Mất khi restart — chấp nhận được vì đây chỉ là lớp chặn
// đua ngắn hạn, còn lớp chống double-spend THẬT nằm ở (a) reconcile onchain
// trước khi ký và (b) compare-and-set trên DB sau khi ký. Deploy nhiều instance
// sẽ cần shared store (Redis/advisory lock).

export class InFlightError extends Error {
  readonly code = "in_flight";

  constructor(message = "Yêu cầu tương tự đang được xử lý, thử lại sau ít giây.") {
    super(message);
    this.name = "InFlightError";
  }
}

const globalForIntentLock = globalThis as unknown as {
  veyapayIntentLocks?: Map<string, number>; // idempotencyKey -> hạn (epoch ms)
};
const locks: Map<string, number> = globalForIntentLock.veyapayIntentLocks ?? new Map();
if (!globalForIntentLock.veyapayIntentLocks) {
  globalForIntentLock.veyapayIntentLocks = locks;
}

function sweep(now: number): void {
  const expired: string[] = [];
  locks.forEach((expiresAt, key) => {
    if (expiresAt <= now) expired.push(key);
  });
  expired.forEach((key) => locks.delete(key));
}

/** Chạy `fn` với đảm bảo không có lần chạy nào khác cùng `key` đang bay.
 *
 * Trùng key đang bay ⇒ throw InFlightError (route map sang 409). TTL là van an
 * toàn: nếu tiến trình chết giữa chừng, khoá tự hết hạn sau ttlMs chứ không kẹt
 * vĩnh viễn. Luôn nhả khoá trong `finally` — kể cả khi fn ném lỗi. */
export async function withIntentLock<T>(
  key: string,
  ttlMs: number,
  fn: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  sweep(now);

  const heldUntil = locks.get(key);
  if (heldUntil !== undefined && heldUntil > now) {
    throw new InFlightError();
  }

  locks.set(key, now + ttlMs);
  try {
    return await fn();
  } finally {
    locks.delete(key);
  }
}
