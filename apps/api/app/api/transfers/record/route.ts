import { NextRequest, NextResponse } from "next/server";
import { createPublicClient, erc20Abi, getAddress, http, parseEventLogs, type Hex } from "viem";
import { arcTestnet } from "viem/chains";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { getUsdcAddress } from "@/lib/claims";
import { normalizeUsername, validateUsername } from "@/lib/username";


const TX_HASH_REGEX = /^0x[a-fA-F0-9]{64}$/;

export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in to record the transaction." }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const txHash = typeof body?.txHash === "string" ? body.txHash : null;
    const rawHandle = typeof body?.username === "string" ? body.username : null;

    if (!txHash || !TX_HASH_REGEX.test(txHash)) {
      return NextResponse.json({ error: "Missing or invalid txHash." }, { status: 400 });
    }
    if (rawHandle === null) {
      return NextResponse.json({ error: "Recipient @username is required." }, { status: 400 });
    }

    const username = normalizeUsername(rawHandle.replace(/^@+/, ""));
    if (validateUsername(username)) {
      return NextResponse.json({ error: "Invalid @username." }, { status: 400 });
    }

    const senderUser = await prisma.user.findUnique({ where: { id: session.userId } });
    if (!senderUser) {
      return NextResponse.json({ error: "Sender account not found." }, { status: 404 });
    }
    const recipientUser = await prisma.user.findUnique({ where: { username } });
    if (!recipientUser) {
      return NextResponse.json({ error: `Could not find @${username}.` }, { status: 404 });
    }

    const senderAddress = getAddress(session.smartAccountAddress);
    const recipientAddress = getAddress(recipientUser.smartAccountAddress);
    const usdcAddress = getUsdcAddress();

    const rpcUrl = process.env.ARC_TESTNET_RPC;
    if (!rpcUrl) {
      throw new Error("Missing ARC_TESTNET_RPC in the environment — see apps/api/.env.example.");
    }
    const publicClient = createPublicClient({ chain: arcTestnet, transport: http(rpcUrl) });

    const receipt = await publicClient
      .getTransactionReceipt({ hash: txHash as Hex })
      .catch(() => null);
    if (!receipt) {
      return NextResponse.json(
        { error: "The transaction was not found onchain. Try again in a few minutes." },
        { status: 400 },
      );
    }
    if (receipt.status !== "success") {
      return NextResponse.json({ error: "The transfer transaction failed onchain." }, { status: 400 });
    }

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
        { error: "The transaction does not contain a valid USDC transfer to this recipient." },
        { status: 400 },
      );
    }

    const amountAtomic = match.args.value.toString();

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
    return NextResponse.json({ error: "Could not record the transaction. Try again." }, { status: 500 });
  }
}
