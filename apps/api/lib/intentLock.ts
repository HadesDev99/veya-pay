
export class InFlightError extends Error {
  readonly code = "in_flight";

  constructor(message = "A similar request is being processed. Try again in a few seconds.") {
    super(message);
    this.name = "InFlightError";
  }
}

const globalForIntentLock = globalThis as unknown as {
  veyapayIntentLocks?: Map<string, number>;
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
