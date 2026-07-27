import { NextRequest, NextResponse } from "next/server";
import { createPublicClient, erc20Abi, getAddress, http, parseEventLogs, type Hex } from "viem";
import { arcTestnet } from "viem/chains";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { getUsdcAddress } from "@/lib/claims";
import { normalizeUsername, validateUsername } from "@/lib/username";

// POST /api/transfers/record (cần session): sau khi user ký USDC.transfer đến
// @username (M3, direct transfer KHÔNG qua escrow — TECHNICAL_SPEC.md §9),
// route này VERIFY receipt onchain thật sự có log ERC-20 Transfer đúng
// from=sender / to=recipient trước khi lưu record cho /activity (M7).
//
// Chain là nguồn sự thật (§11): amount lấy từ log onchain, không trust client.
// Idempotent theo (txHash, logIndex) của chính log Transfer đó (§11) — gọi lại
// cùng tx không tạo bản ghi trùng.

const TX_HASH_REGEX = /^0x[a-fA-F0-9]{64}$/;

export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Cần đăng nhập để ghi nhận giao dịch." }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const txHash = typeof body?.txHash === "string" ? body.txHash : null;
    const rawHandle = typeof body?.username === "string" ? body.username : null;

    if (!txHash || !TX_HASH_REGEX.test(txHash)) {
      return NextResponse.json({ error: "Thiếu hoặc sai định dạng txHash." }, { status: 400 });
    }
    if (rawHandle === null) {
      return NextResponse.json({ error: "Thiếu @username người nhận." }, { status: 400 });
    }

    const username = normalizeUsername(rawHandle.replace(/^@+/, ""));
    if (validateUsername(username)) {
      return NextResponse.json({ error: "@username không hợp lệ." }, { status: 400 });
    }

    const senderUser = await prisma.user.findUnique({ where: { id: session.userId } });
    if (!senderUser) {
      return NextResponse.json({ error: "Không tìm thấy tài khoản người gửi." }, { status: 404 });
    }
    const recipientUser = await prisma.user.findUnique({ where: { username } });
    if (!recipientUser) {
      return NextResponse.json({ error: `Không tìm thấy @${username}.` }, { status: 404 });
    }

    const senderAddress = getAddress(session.smartAccountAddress);
    const recipientAddress = getAddress(recipientUser.smartAccountAddress);
    const usdcAddress = getUsdcAddress();

    const rpcUrl = process.env.ARC_TESTNET_RPC;
    if (!rpcUrl) {
      throw new Error("Thiếu ARC_TESTNET_RPC trong env — xem apps/api/.env.example.");
    }
    const publicClient = createPublicClient({ chain: arcTestnet, transport: http(rpcUrl) });

    const receipt = await publicClient
      .getTransactionReceipt({ hash: txHash as Hex })
      .catch(() => null);
    if (!receipt) {
      return NextResponse.json(
        { error: "Không tìm thấy giao dịch trên chain, thử lại sau ít phút." },
        { status: 400 },
      );
    }
    if (receipt.status !== "success") {
      return NextResponse.json({ error: "Giao dịch chuyển tiền thất bại onchain." }, { status: 400 });
    }

    // Chỉ nhận log Transfer PHÁT RA TỪ contract USDC — tránh token giả mạo địa
    // chỉ sự kiện. Rồi lọc đúng from=sender, to=recipient.
    const usdcLogs = receipt.logs.filter(
      (log) => log.address.toLowerCase() === usdcAddress.toLowerCase(),
    );
    const transfers = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: usdcLogs });
    const match = transfers.find(
      (event) =>
        getAddress(event.args.from) === senderAddress &&
        getAddress(event.args.to) === recipientAddress,
    );
    if (!match) {
      return NextResponse.json(
        { error: "Giao dịch không chứa chuyển USDC hợp lệ tới người nhận này." },
        { status: 400 },
      );
    }

    const amountAtomic = match.args.value.toString();

    // Idempotent theo (txHash, logIndex): tạo mới, đụng unique -> đọc lại bản
    // đã có (webhook/gọi lại lặp không sinh bản trùng — §11).
    try {
      const created = await prisma.directTransfer.create({
        data: {
          txHash,
          logIndex: match.logIndex,
          senderUserId: senderUser.id,
          senderAddress,
          recipientUserId: recipientUser.id,
          recipientAddress,
          amountAtomic,
          aliasType: "username",
          displayAlias: `@${username}`,
        },
      });
      return NextResponse.json({ ok: true, id: created.id, amountAtomic, txHash });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const existing = await prisma.directTransfer.findUnique({
          where: { txHash_logIndex: { txHash, logIndex: match.logIndex } },
        });
        return NextResponse.json({ ok: true, id: existing?.id ?? null, amountAtomic, txHash });
      }
      throw err;
    }
  } catch (err) {
    console.error(
      "POST /api/transfers/record failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Không ghi nhận được giao dịch, thử lại." }, { status: 500 });
  }
}
