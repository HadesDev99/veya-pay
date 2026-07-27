import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { CLAIM_TTL_HOURS, decryptAlias, redact } from "@/lib/claims";
import { shortenAddress } from "@/lib/address";

export const dynamic = "force-dynamic";


interface ActivityTxLink {
  label: string;
  hash: string;
}

type ActivityKind = "claim_sent" | "claim_received" | "transfer_sent" | "transfer_received";

interface ActivityItem {
  id: string;
  kind: ActivityKind;
  amountAtomic: string;
  createdAt: string;
  displayAlias: string | null;
  counterpartyAddress: string | null;
  chainClaimId: string | null;
  status: "awaiting_deposit" | "pending" | "claimed" | "expired" | "refunded" | null;
  expiresAt: string | null;
  depositTxHash: string | null;
  settlementTxHash: string | null;
  refundTxHash: string | null;
  txHash: string | null;
  txs: ActivityTxLink[];
  canRefund: boolean;
}

function claimCreatedProxyIso(expiresAt: Date): string {
  return new Date(expiresAt.getTime() - CLAIM_TTL_HOURS * 60 * 60 * 1000).toISOString();
}

async function redactedAliasOf(encryptedAlias: string): Promise<string> {
  try {
    return redact(await decryptAlias(encryptedAlias));
  } catch {
    return "***";
  }
}

export async function GET(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json(
        { error: "Sign in to view your transaction history." },
        { status: 401 },
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: {
        wallets: {
          where: { isPrimaryReceive: true, revokedAt: null },
          select: { address: true },
          take: 1,
        },
      },
    });
    if (!user) {
      return NextResponse.json({ error: "Account not found. Sign in again." }, { status: 401 });
    }
    const me = (user.wallets[0]?.address ?? session.smartAccountAddress).toLowerCase();

    const [sentTransfers, recvTransfers, sentClaims, recvClaimsRaw] = await Promise.all([
      prisma.directTransfer.findMany({
        where: { senderUserId: session.userId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.directTransfer.findMany({
        where: { recipientUserId: session.userId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.claimPayment.findMany({
        where: { senderAddress: { equals: me, mode: "insensitive" } },
      }),
      prisma.claimPayment.findMany({
        where: { recipientAddress: { equals: me, mode: "insensitive" } },
      }),
    ]);

    const sentClaimIds = new Set(sentClaims.map((c) => c.id));
    const recvClaims = recvClaimsRaw.filter((c) => !sentClaimIds.has(c.id));

    const senderIds = Array.from(new Set(recvTransfers.map((t) => t.senderUserId)));
    const senders = senderIds.length
      ? await prisma.user.findMany({
          where: { id: { in: senderIds } },
          select: { id: true, username: true },
        })
      : [];
    const senderUsername = new Map(senders.map((u) => [u.id, u.username]));

    const redactedById = new Map(
      await Promise.all(
        [...sentClaims, ...recvClaims].map(
          async (c) => [c.id, await redactedAliasOf(c.encryptedAlias)] as const,
        ),
      ),
    );

    const items: ActivityItem[] = [];

    for (const c of sentClaims) {
      const isRefund = c.status === "refunded";
      const txs: ActivityTxLink[] = [];
      if (c.depositTxHash) txs.push({ label: "Fund escrow", hash: c.depositTxHash });
      if (c.settlementTxHash) {
        txs.push({ label: isRefund ? "Refund to wallet" : "Recipient claimed", hash: c.settlementTxHash });
      }
      items.push({
        id: c.id,
        kind: "claim_sent",
        amountAtomic: c.amountAtomic,
        createdAt: claimCreatedProxyIso(c.expiresAt),
        displayAlias: redactedById.get(c.id) ?? "***",
        counterpartyAddress: c.recipientAddress,
        chainClaimId: c.chainClaimId,
        status: c.status,
        expiresAt: c.expiresAt.toISOString(),
        depositTxHash: c.depositTxHash,
        settlementTxHash: isRefund ? null : c.settlementTxHash,
        refundTxHash: isRefund ? c.settlementTxHash : null,
        txHash: null,
        txs,
        canRefund: c.status === "pending",
      });
    }

    for (const c of recvClaims) {
      const txs: ActivityTxLink[] = [];
      if (c.settlementTxHash) txs.push({ label: "Received in wallet", hash: c.settlementTxHash });
      if (c.depositTxHash) txs.push({ label: "Escrow", hash: c.depositTxHash });
      items.push({
        id: c.id,
        kind: "claim_received",
        amountAtomic: c.amountAtomic,
        createdAt: claimCreatedProxyIso(c.expiresAt),
        displayAlias: redactedById.get(c.id) ?? "***",
        counterpartyAddress: null,
        chainClaimId: c.chainClaimId,
        status: c.status,
        expiresAt: c.expiresAt.toISOString(),
        depositTxHash: c.depositTxHash,
        settlementTxHash: c.settlementTxHash,
        refundTxHash: null,
        txHash: null,
        txs,
        canRefund: false,
      });
    }

    for (const t of sentTransfers) {
      items.push({
        id: t.id,
        kind: "transfer_sent",
        amountAtomic: t.amountAtomic,
        createdAt: t.createdAt.toISOString(),
        displayAlias: t.displayAlias,
        counterpartyAddress: t.recipientAddress,
        chainClaimId: null,
        status: null,
        expiresAt: null,
        depositTxHash: null,
        settlementTxHash: null,
        refundTxHash: null,
        txHash: t.txHash,
        txs: [{ label: "Send USDC", hash: t.txHash }],
        canRefund: false,
      });
    }

    for (const t of recvTransfers) {
      const uname = senderUsername.get(t.senderUserId);
      items.push({
        id: t.id,
        kind: "transfer_received",
        amountAtomic: t.amountAtomic,
        createdAt: t.createdAt.toISOString(),
        displayAlias: uname ? `@${uname}` : shortenAddress(t.senderAddress),
        counterpartyAddress: t.senderAddress,
        chainClaimId: null,
        status: null,
        expiresAt: null,
        depositTxHash: null,
        settlementTxHash: null,
        refundTxHash: null,
        txHash: t.txHash,
        txs: [{ label: "Receive USDC", hash: t.txHash }],
        canRefund: false,
      });
    }

    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return NextResponse.json({ items });
  } catch (err) {
    console.error("GET /api/activity failed:", err instanceof Error ? err.message : "unknown error");
    return NextResponse.json({ error: "Could not load transaction history. Try again." }, { status: 500 });
  }
}
