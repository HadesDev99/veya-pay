// Server-only. Logic dùng chung cho bước "notify" của luồng email-claim: verify
// onchain thật sự có ClaimCreated đúng claimId/sender/amount cho depositTxHash,
// rồi gửi email mời + chuyển ClaimPayment sang pending. Tách ra từ M4 notify route
// (app/api/claims/[id]/notify) để Agent API (F2) tái dùng y hệt, không nhân đôi
// logic verify/email. KHÔNG import từ client component.
//
// Auth + kiểm tra senderAddress khớp principal (session user hay agent wallet) là
// việc của route gọi vào — helper này giả định caller đã xác thực và claimPayment
// đúng là của principal đó.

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

/** Bằng chứng đã nạp escrow, suy từ tx (event ClaimCreated) hoặc từ đối chiếu
 * trạng thái onchain (claims(claimId)). */
interface DepositVerified {
  sender: string;
  amountAtomic: string;
  expiresAt: Date;
}

/** Idempotent theo depositTxHash: gọi lại với cùng hash không gửi email 2 lần.
 * note (nếu có) chỉ vào email mời, KHÔNG lên onchain/DB.
 *
 * depositTxHash null/undefined = chế độ RECONCILE (F3 retry an toàn): không có
 * tx cụ thể, đọc thẳng claims(claimId) onchain. Nếu claim CHƯA nạp (status None)
 * trả code "not_deposited" để caller biết cần nạp (KHÔNG nạp 2 lần). */
export async function verifyDepositAndInvite(params: {
  claimPayment: ClaimPayment;
  depositTxHash?: string | null;
  note?: string | null;
}): Promise<NotifyResult> {
  const { claimPayment, note } = params;
  const depositTxHash = params.depositTxHash ?? null;

  if (depositTxHash !== null && !TX_HASH_REGEX.test(depositTxHash)) {
    return { ok: false, status: 400, error: "Thiếu hoặc sai định dạng depositTxHash." };
  }

  // Idempotent: đã xử lý xong. Reconcile (không tx) hoặc đúng tx cũ -> no-op ok.
  if (claimPayment.status !== "awaiting_deposit") {
    if (
      depositTxHash === null ||
      claimPayment.depositTxHash?.toLowerCase() === depositTxHash.toLowerCase()
    ) {
      return { ok: true };
    }
    return { ok: false, status: 409, error: "Claim này đã được xử lý với một giao dịch khác." };
  }

  const rpcUrl = process.env.ARC_TESTNET_RPC;
  if (!rpcUrl) {
    throw new Error("Thiếu ARC_TESTNET_RPC trong env — xem apps/api/.env.example.");
  }
  const publicClient = createPublicClient({ chain: arcTestnet, transport: http(rpcUrl) });
  const escrowAddress = getEscrowAddress();

  let verified: DepositVerified;
  if (depositTxHash !== null) {
    // Đường thường: verify ClaimCreated trong receipt của tx nạp.
    const receipt = await publicClient
      .getTransactionReceipt({ hash: depositTxHash as Hex })
      .catch(() => null);
    if (!receipt) {
      return { ok: false, status: 400, error: "Không tìm thấy giao dịch trên chain, thử lại sau ít phút." };
    }
    if (receipt.status !== "success") {
      return { ok: false, status: 400, error: "Giao dịch nạp tiền vào escrow thất bại onchain." };
    }
    const escrowLogs = receipt.logs.filter(
      (log) => log.address.toLowerCase() === escrowAddress.toLowerCase(),
    );
    const events = parseEventLogs({ abi: claimEscrowAbi, eventName: "ClaimCreated", logs: escrowLogs });
    const matchingEvent = events.find(
      (event) => event.args.claimId.toLowerCase() === claimPayment.chainClaimId.toLowerCase(),
    );
    if (!matchingEvent) {
      return { ok: false, status: 400, error: "Giao dịch không chứa sự kiện ClaimCreated hợp lệ cho claim này." };
    }
    verified = {
      sender: matchingEvent.args.sender,
      amountAtomic: matchingEvent.args.amount.toString(),
      expiresAt: new Date(Number(matchingEvent.args.expiresAt) * 1000),
    };
  } else {
    // RECONCILE: đọc trạng thái claim onchain theo claimId (không cần tx).
    const [sender, amount, expiresAt, status] = (await publicClient.readContract({
      address: escrowAddress,
      abi: claimEscrowAbi,
      functionName: "claims",
      args: [claimPayment.chainClaimId as Hex],
    })) as [string, bigint, bigint, number];
    // status: 0 None, 1 Pending, 2 Claimed, 3 Refunded. None = CHƯA nạp.
    if (Number(status) === 0) {
      return {
        ok: false,
        status: 409,
        error: "Chưa thấy khoản nạp escrow cho claim này.",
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
    return { ok: false, status: 400, error: "Sender trong sự kiện onchain không khớp." };
  }
  if (verified.amountAtomic !== claimPayment.amountAtomic) {
    return { ok: false, status: 400, error: "Số tiền trong sự kiện onchain không khớp." };
  }

  const onchainExpiresAt = verified.expiresAt;

  const claimVerifyToken = await signClaimVerifyToken(claimPayment.id);
  // MB8: https universal link khi PUBLIC_LINK_ORIGIN set (mở thẳng app trên
  // Android, fallback trang HTML), scheme veyapay:// khi chạy local. Token chỉ
  // nằm trong email/link, không lên chain hay log.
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
    // Reconcile (không tx) không ghi đè depositTxHash bằng null — giữ nguyên.
    data: {
      status: "pending",
      expiresAt: onchainExpiresAt,
      ...(depositTxHash !== null ? { depositTxHash } : {}),
    },
  });

  return { ok: true };
}
