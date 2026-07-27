import { NextRequest, NextResponse } from "next/server";
import type { Hex } from "viem";
import { prisma } from "@/lib/prisma";
import { reconcileRefundFromChain } from "@/lib/verifier";


const TX_HASH_REGEX = /^0x[a-fA-F0-9]{64}$/;

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => null);
    const clientRefundTxHash =
      typeof body?.refundTxHash === "string" && TX_HASH_REGEX.test(body.refundTxHash)
        ? body.refundTxHash
        : null;

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Claim not found." }, { status: 404 });
    }

    if (claimPayment.status === "refunded") {
      return NextResponse.json({
        ok: true,
        alreadyRefunded: true,
        refundTxHash: claimPayment.settlementTxHash,
      });
    }

    if (claimPayment.status === "claimed") {
      return NextResponse.json(
        { error: "The recipient has already claimed these funds, so they cannot be refunded." },
        { status: 409 },
      );
    }

    const claimId = claimPayment.chainClaimId as Hex;

    const reconciled = await reconcileRefundFromChain(claimId);
    if (!reconciled.refunded) {
      return NextResponse.json(
        {
          error:
            "The onchain refund has not appeared yet. If you just signed, wait a few seconds and try again; " +
            "a claim can only be refunded after it expires.",
        },
        { status: 409 },
      );
    }

    if (reconciled.sender.toLowerCase() !== claimPayment.senderAddress.toLowerCase()) {
      console.error(
        `[refund] onchain refund sender ${reconciled.sender} != recorded sender ` +
          `${claimPayment.senderAddress} for claim ${params.id}`,
      );
      return NextResponse.json(
        { error: "The refund data does not match. Contact support." },
        { status: 409 },
      );
    }

    const refundTxHash = reconciled.refundTxHash;

    try {
      await prisma.claimPayment.update({
        where: { id: claimPayment.id },
        data: { status: "refunded", settlementTxHash: refundTxHash },
      });
    } catch (dbErr) {
      console.error(
        `[refund] chain refunded tx=${refundTxHash} but DB update failed for claim ${params.id}:`,
        dbErr,
      );
    }

    if (clientRefundTxHash && clientRefundTxHash.toLowerCase() !== refundTxHash.toLowerCase()) {
      console.warn(
        `[refund] client refundTxHash ${clientRefundTxHash} differs from onchain ${refundTxHash} ` +
          `for claim ${params.id}`,
      );
    }

    return NextResponse.json({ ok: true, refundTxHash });
  } catch (err) {
    console.error(
      `POST /api/claims/${params.id}/refund failed:`,
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Could not confirm the refund. Try again." }, { status: 500 });
  }
}
