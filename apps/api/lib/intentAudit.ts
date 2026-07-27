
import type { IntentOperation } from "@/lib/intentPolicy";

export type IntentAuditOutcome = "accepted" | "rejected" | "already_final";

export interface IntentAuditEntry {
  outcome: IntentAuditOutcome;
  operation: IntentOperation;
  userId: string;
  idempotencyKey: string;
  ref: string;
  reason?: string;
  txHash?: string;
  actor?: string;
}

export function auditIntent(entry: IntentAuditEntry): void {
  console.log(
    `[intent-audit] ${JSON.stringify({ ts: new Date().toISOString(), ...entry })}`,
  );
}
