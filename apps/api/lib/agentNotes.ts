
interface StoredNote {
  note: string;
  expiresAt: number;
}

const NOTE_TTL_MS = 60 * 60 * 1000;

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

export function takeAgentNote(claimId: string): string | null {
  const now = Date.now();
  const entry = store.get(claimId);
  if (!entry) return null;
  store.delete(claimId);
  if (entry.expiresAt <= now) return null;
  return entry.note;
}
