import { NextRequest, NextResponse } from "next/server";
import { createPublicClient, http, type Address, type Hex } from "viem";
import { arcTestnet } from "viem/chains";
import { prisma } from "@/lib/prisma";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  verifyAuthChallenge,
} from "@/lib/session";

// POST: client tự chạy WebAuthn ceremony (Circle passkey transport) rồi ký 1
// challenge ngắn hạn (lấy từ /api/auth/session/challenge) bằng chính passkey
// đó. Route này verify chữ ký khớp address (ERC-6492 aware, hoạt động cả
// khi smart account chưa deploy) trước khi upsert User + phát session,
// bằng chứng sở hữu thực sự thay vì trust address client tự khai. Không có
// phone/email nào ở bước này nên không vi phạm bất biến PII (SPEC.md §5).

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const address = typeof body?.address === "string" ? body.address : null;
    const challenge = typeof body?.challenge === "string" ? body.challenge : null;
    const signature = typeof body?.signature === "string" ? body.signature : null;

    if (!address || !ADDRESS_REGEX.test(address)) {
      return NextResponse.json(
        { error: "Địa chỉ smart account không hợp lệ." },
        { status: 400 },
      );
    }
    if (!challenge || !signature) {
      return NextResponse.json(
        { error: "Thiếu challenge/chữ ký passkey." },
        { status: 400 },
      );
    }

    const smartAccountAddress = address.toLowerCase();

    const message = await verifyAuthChallenge(challenge, smartAccountAddress);
    if (!message) {
      return NextResponse.json(
        { error: "Challenge không hợp lệ hoặc đã hết hạn." },
        { status: 401 },
      );
    }

    // Verify chữ ký passkey qua Arc RPC node (full node), KHÔNG dùng Circle
    // bundler transport: xác thực ERC-6492 cho smart account chưa deploy cần
    // eth_call "deployless" (deploy factory trong simulation rồi gọi
    // isValidSignature) — bundler RPC của Circle không phục vụ kiểu call này
    // nên trả rỗng => viem hiểu là invalid. Arc node thường thì làm được.
    // Theo Base docs: dùng RPC của chain khi verifyMessage smart-wallet sig.
    const rpcUrl = process.env.ARC_TESTNET_RPC;
    if (!rpcUrl) {
      throw new Error("Thiếu ARC_TESTNET_RPC trong env — không verify được chữ ký.");
    }
    const publicClient = createPublicClient({
      chain: arcTestnet,
      transport: http(rpcUrl),
    });

    const isValidSignature = await publicClient
      .verifyMessage({
        address: address as Address,
        message,
        signature: signature as Hex,
      })
      .catch(() => false);

    if (!isValidSignature) {
      return NextResponse.json(
        { error: "Chữ ký passkey không khớp địa chỉ smart account." },
        { status: 401 },
      );
    }

    const user = await prisma.user.upsert({
      where: { smartAccountAddress },
      create: {
        smartAccountAddress,
        displayName: `Người dùng ${smartAccountAddress.slice(0, 6)}`,
      },
      update: {},
    });

    const token = await createSessionToken({
      userId: user.id,
      smartAccountAddress: user.smartAccountAddress,
    });

    const response = NextResponse.json({
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        smartAccountAddress: user.smartAccountAddress,
      },
    });

    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
    });

    return response;
  } catch (err) {
    console.error("POST /api/auth/session failed:", err);
    return NextResponse.json(
      { error: "Không tạo được session, thử lại." },
      { status: 500 },
    );
  }
}

// DELETE: sign out — xoá session cookie.
export async function DELETE() {
  try {
    const response = NextResponse.json({ ok: true });
    response.cookies.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Không đăng xuất được.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
