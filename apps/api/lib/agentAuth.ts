// Server-only. Xác thực AI agent gọi Agent API (F2) bằng API key tĩnh trong env,
// KHÔNG dùng session/passkey như người dùng. Agent giữ ví EOA RIÊNG ở phía nó
// (agent client) và tự ký tx — backend chỉ prepare/verify/email, KHÔNG ký thay
// (bất biến CLAUDE.md). File này map key hợp lệ tới 1 User "agent" cố định
// (smartAccountAddress = AGENT_WALLET_ADDRESS) để mọi claim agent tạo có sender
// nhất quán. KHÔNG import từ client component.

import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const AGENT_USERNAME = "agent";
const AGENT_DISPLAY_NAME = "AI Agent";

/** Số claim pending đồng thời tối đa cho agent — chặn vòng lặp điên (F2 §4).
 * Env override được, mặc định 10. */
export function getAgentMaxPending(): number {
  const n = Number(process.env.AGENT_MAX_PENDING);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 10;
}

/** Trần số USDC (người-đọc) mỗi lần gửi (F2 §4). Env override, mặc định 100. */
export function getAgentMaxAmountUsdc(): number {
  const n = Number(process.env.AGENT_MAX_AMOUNT_USDC);
  return Number.isFinite(n) && n > 0 ? n : 100;
}

/** LUÔN trả lowercase: mọi luồng khác canonicalize địa chỉ về lowercase, mà
 *  unique index của Postgres thì case-sensitive, nên env viết dạng checksum EIP-55
 *  sẽ tạo ra User "agent" thứ hai (và claim/activity phân mảnh theo 2 địa chỉ). */
export function getAgentWalletAddress(): string {
  const address = process.env.AGENT_WALLET_ADDRESS;
  if (!address || !ADDRESS_REGEX.test(address)) {
    throw new Error("Thiếu/sai AGENT_WALLET_ADDRESS trong env — xem apps/api/.env.example.");
  }
  return address.toLowerCase();
}

/** So sánh API key theo hằng thời gian: hash cả 2 về digest cố định độ dài rồi
 * timingSafeEqual — không rò độ dài/nội dung key qua thời gian phản hồi. */
function apiKeyMatches(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export type AgentAuthResult =
  | { ok: true; user: User; walletAddress: string }
  | { ok: false; status: number };

/** Xác thực request agent qua header x-api-key. Trả 401 nếu thiếu/sai key,
 * 500 nếu env chưa cấu hình. Khi hợp lệ, đảm bảo có User "agent" (upsert theo
 * smartAccountAddress) và trả về user + walletAddress. Không lộ chi tiết lỗi. */
export async function authenticateAgent(request: NextRequest): Promise<AgentAuthResult> {
  const expectedKey = process.env.AGENT_API_KEY;
  if (!expectedKey) {
    // Cấu hình thiếu — coi như agent API tắt, trả 401 chung (không lộ nguyên nhân).
    console.error("authenticateAgent: thiếu AGENT_API_KEY trong env.");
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

/** Lấy (hoặc tạo) User agent theo smartAccountAddress = AGENT_WALLET_ADDRESS.
 * Không đổi schema. username "agent" đặt khi tạo mới; nếu trùng (đã có người
 * chiếm) thì tạo user không username để không vỡ luồng. */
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
    // Đua tạo (2 request cùng lúc) hoặc username "agent" đã bị chiếm → thử lại
    // đọc, rồi fallback tạo không username.
    const raced = await prisma.user.findUnique({ where: { smartAccountAddress: walletAddress } });
    if (raced) return raced;
    return prisma.user.create({
      data: { smartAccountAddress: walletAddress, displayName: AGENT_DISPLAY_NAME },
    });
  }
}
