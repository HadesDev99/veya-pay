
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const AGENT_USERNAME = "agent";
const AGENT_DISPLAY_NAME = "AI Agent";

export function getAgentMaxPending(): number {
  const n = Number(process.env.AGENT_MAX_PENDING);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 10;
}

export function getAgentMaxAmountUsdc(): number {
  const n = Number(process.env.AGENT_MAX_AMOUNT_USDC);
  return Number.isFinite(n) && n > 0 ? n : 100;
}

export function getAgentWalletAddress(): string {
  const address = process.env.AGENT_WALLET_ADDRESS;
  if (!address || !ADDRESS_REGEX.test(address)) {
    throw new Error("Missing or invalid AGENT_WALLET_ADDRESS in the environment — see apps/api/.env.example.");
  }
  return address.toLowerCase();
}

function apiKeyMatches(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export type AgentAuthResult =
  | { ok: true; user: User; walletAddress: string }
  | { ok: false; status: number };

export async function authenticateAgent(request: NextRequest): Promise<AgentAuthResult> {
  const expectedKey = process.env.AGENT_API_KEY;
  if (!expectedKey) {
    console.error("authenticateAgent: AGENT_API_KEY is missing from the environment.");
    return { ok: false, status: 401 };
  }

  const provided = request.headers.get("x-api-key");
  if (!provided || !apiKeyMatches(provided, expectedKey)) {
    return { ok: false, status: 401 };
  }

  let walletAddress: string;
  try {
    walletAddress = getAgentWalletAddress();
  } catch (err) {
    console.error("authenticateAgent:", err instanceof Error ? err.message : "unknown error");
    return { ok: false, status: 500 };
  }

  const user = await ensureAgentUser(walletAddress);
  return { ok: true, user, walletAddress };
}

async function ensureAgentUser(walletAddress: string): Promise<User> {
  const existing = await prisma.user.findUnique({ where: { smartAccountAddress: walletAddress } });
  if (existing) return existing;

  try {
    return await prisma.user.create({
      data: {
        smartAccountAddress: walletAddress,
        username: AGENT_USERNAME,
        displayName: AGENT_DISPLAY_NAME,
      },
    });
  } catch {
    const raced = await prisma.user.findUnique({ where: { smartAccountAddress: walletAddress } });
    if (raced) return raced;
    return prisma.user.create({
      data: { smartAccountAddress: walletAddress, displayName: AGENT_DISPLAY_NAME },
    });
  }
}
