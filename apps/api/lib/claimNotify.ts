
import { createPublicClient, http, parseEventLogs, type Hex } from "viem";
import { arcTestnet } from "viem/chains";
import type { ClaimPayment } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { claimEscrowAbi, decryptAlias, getEscrowAddress, signClaimVerifyToken } from "@/lib/claims";
import { buildClaimInviteLink } from "@/lib/appLink";
import { sendClaimInvitationEmail } from "@/lib/email";

const TX_HASH_REGEX = /^0x[a-fA-F0-9]{64}$/;

export type NotifyResult =
  | { ok: true }
  | { ok: false; status: number; error: string; code?: string };

interface DepositVerified {
  sender: string;
  amountAtomic: string;
  expiresAt: Date;
}

export async function verifyDepositAndInvite(params: {
  claimPayment: ClaimPayment;
  depositTxHash?: string | null;
  note?: string | null;
}): Promise<NotifyResult> {
  const { claimPayment, note } = params;
  const depositTxHash = params.depositTxHash ?? null;

  if (depositTxHash !== null && !TX_HASH_REGEX.test(depositTxHash)) {
    return { ok: false, status: 400, error: "Missing or invalid depositTxHash." };
  }

  if (claimPayment.status !== "awaiting_deposit") {
    if (
      depositTxHash === null ||
      claimPayment.depositTxHash?.toLowerCase() === depositTxHash.toLowerCase()
    ) {
      return { ok: true };
    }
    return { ok: false, status: 409, error: "This claim was already processed with a different transaction." };
  }

  const rpcUrl = process.env.ARC_TESTNET_RPC;
  if (!rpcUrl) {
    throw new Error("Missing ARC_TESTNET_RPC in the environment — see apps/api/.env.example.");
  }
  const publicClient = createPublicClient({ chain: arcTestnet, transport: http(rpcUrl) });
  const escrowAddress = getEscrowAddress();

  let verified: DepositVerified;
  if (depositTxHash !== null) {
    const receipt = await publicClient
      .getTransactionReceipt({ hash: depositTxHash as Hex })
      .catch(() => null);
    if (!receipt) {
      return { ok: false, status: 400, error: "The transaction was not found onchain. Try again in a few minutes." };
    }
    if (receipt.status !== "success") {
      return { ok: false, status: 400, error: "The escrow funding transaction failed onchain." };
    }
    const escrowLogs = receipt.logs.filter(
      (log) => log.address.toLowerCase() === escrowAddress.toLowerCase(),
    );
    const events = parseEventLogs({ abi: claimEscrowAbi, eventName: "ClaimCreated", logs: escrowLogs });
    const matchingEvent = events.find(
      (event) => event.args.claimId.toLowerCase() === claimPayment.chainClaimId.toLowerCase(),
    );
    if (!matchingEvent) {
      return { ok: false, status: 400, error: "The transaction does not contain a valid ClaimCreated event for this claim." };
    }
    verified = {
      sender: matchingEvent.args.sender,
      amountAtomic: matchingEvent.args.amount.toString(),
      expiresAt: new Date(Number(matchingEvent.args.expiresAt) * 1000),
    };
  } else {
    const [sender, amount, expiresAt, status] = (await publicClient.readContract({
      address: escrowAddress,
      abi: claimEscrowAbi,
      functionName: "claims",
      args: [claimPayment.chainClaimId as Hex],
    })) as [string, bigint, bigint, number];
    if (Number(status) === 0) {
      return {
        ok: false,
        status: 409,
        error: "No escrow deposit was found for this claim.",
        code: "not_deposited",
      };
    }
    verified = {
      sender,
      amountAtomic: amount.toString(),
      expiresAt: new Date(Number(expiresAt) * 1000),
    };
  }

  if (verified.sender.toLowerCase() !== claimPayment.senderAddress.toLowerCase()) {
    return { ok: false, status: 400, error: "The sender in the onchain event does not match." };
  }
  if (verified.amountAtomic !== claimPayment.amountAtomic) {
    return { ok: false, status: 400, error: "The amount in the onchain event does not match." };
  }

  const onchainExpiresAt = verified.expiresAt;

  const claimVerifyToken = await signClaimVerifyToken(claimPayment.id);
  const appDeepLink = buildClaimInviteLink(claimPayment.id, claimVerifyToken);
  const canonicalEmail = await decryptAlias(claimPayment.encryptedAlias);

  await sendClaimInvitationEmail({
    to: canonicalEmail,
    amountAtomic: claimPayment.amountAtomic,
    appDeepLink,
    note,
  });

  await prisma.claimPayment.update({
    where: { id: claimPayment.id },
    data: {
      status: "pending",
      expiresAt: onchainExpiresAt,
      ...(depositTxHash !== null ? { depositTxHash } : {}),
    },
  });

  return { ok: true };
}
