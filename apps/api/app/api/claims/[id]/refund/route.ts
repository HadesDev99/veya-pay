import { NextRequest, NextResponse } from "next/server";
import type { Hex } from "viem";
import { prisma } from "@/lib/prisma";
import { reconcileRefundFromChain } from "@/lib/verifier";

// POST (public, idempotent). Bước cuối luồng refund claim hết hạn (M5): người
// gửi đã tự ký refundExpired(claimId) qua smart account (paymaster, KHÔNG qua
// relayer, refund là hành động của sender) và có refundTxHash. Route này KHÔNG
// ký/relay gì cả, chỉ đối chiếu chain (reconcileRefundFromChain là nguồn sự
// thật) rồi vá ClaimPayment về "refunded". Idempotent: refund rồi thì trả lại
// kết quả cũ, không update lần 2 (settle/refund đúng 1 lần, SPEC.md §5).
//
// Không cần session: refundExpired onchain là permissionless và contract chỉ
// hoàn về đúng sender đã ghi trong claim, nên ai trigger cũng không đổi được
// đích đến. Ta chỉ tin trạng thái chain, không tin client.

const TX_HASH_REGEX = /^0x[a-fA-F0-9]{64}$/;

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => null);
    // refundTxHash chỉ để log/tham chiếu, txHash lưu vào DB luôn lấy từ event
    // ClaimRefunded onchain, không tin giá trị client gửi lên.
    const clientRefundTxHash =
      typeof body?.refundTxHash === "string" && TX_HASH_REGEX.test(body.refundTxHash)
        ? body.refundTxHash
        : null;

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Không tìm thấy claim." }, { status: 404 });
    }

    // Idempotent: đã refunded rồi -> trả lại kết quả cũ, không update lần 2.
    if (claimPayment.status === "refunded") {
      return NextResponse.json({
        ok: true,
        alreadyRefunded: true,
        refundTxHash: claimPayment.settlementTxHash,
      });
    }

    // Đã claimed thì không thể refund (tiền đã về người nhận), báo thân thiện.
    if (claimPayment.status === "claimed") {
      return NextResponse.json(
        { error: "Claim này đã được người nhận nhận trước đó, không thể hoàn tiền." },
        { status: 409 },
      );
    }

    const claimId = claimPayment.chainClaimId as Hex;

    // Chain là nguồn sự thật: chỉ vá DB khi onchain thật sự đã Refunded.
    const reconciled = await reconcileRefundFromChain(claimId);
    if (!reconciled.refunded) {
      return NextResponse.json(
        {
          error:
            "Chưa thấy giao dịch hoàn tiền onchain. Nếu vừa ký, chờ ít giây rồi thử lại; " +
            "claim chỉ hoàn được sau khi đã hết hạn.",
        },
        { status: 409 },
      );
    }

    // Bất biến SPEC.md §5: hoàn đúng về sender đã ghi trong claim. Contract đã
    // đảm bảo điều này (refundExpired chỉ trả cho stored.sender); kiểm tra lại
    // để phát hiện lệch dữ liệu DB↔chain trước khi ghi.
    if (reconciled.sender.toLowerCase() !== claimPayment.senderAddress.toLowerCase()) {
      console.error(
        `[refund] onchain refund sender ${reconciled.sender} != recorded sender ` +
          `${claimPayment.senderAddress} for claim ${params.id}`,
      );
      return NextResponse.json(
        { error: "Dữ liệu hoàn tiền không khớp, liên hệ hỗ trợ." },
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
      // Tiền đã hoàn onchain rồi, không nuốt txHash. Log để đối chiếu tay, vẫn
      // trả kết quả; lần gọi sau tự chữa DB qua reconcile ở trên (idempotent).
      console.error(
        `[refund] chain refunded tx=${refundTxHash} but DB update failed for claim ${params.id}:`,
        dbErr,
      );
    }

    if (clientRefundTxHash && clientRefundTxHash.toLowerCase() !== refundTxHash.toLowerCase()) {
      // Không chặn, chỉ ghi chú nếu hash client báo khác hash onchain thực tế.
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
    return NextResponse.json({ error: "Không xác nhận được hoàn tiền, thử lại." }, { status: 500 });
  }
}
