import { NextRequest, NextResponse } from "next/server";
import { BaseError, type Hex } from "viem";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { auditIntent } from "@/lib/intentAudit";
import { InFlightError, withIntentLock } from "@/lib/intentLock";
import {
  PolicyError,
  deriveIdempotencyKey,
  validateIntent,
  type AuthorizedIntent,
  type RequestedIntent,
} from "@/lib/intentPolicy";
import {
  ChainExecutionError,
  SignerDisabledError,
  executeAllowlistedCall,
  isBackendSignerEnabled,
} from "@/lib/serviceSigner";
import { reconcileRefundFromChain } from "@/lib/verifier";

export const dynamic = "force-dynamic";

// D-012 Phase A — route intent ĐẦU TIÊN dùng backend signer.
//
// Khác gì POST /api/claims/[id]/refund (route cũ, KHÔNG đụng tới)? Route cũ là
// "người gửi đã tự ký refundExpired qua smart account rồi, server chỉ vá DB
// theo chain". Route này là "người gửi uỷ quyền cho backend ký hộ" — nên nó
// phải gánh toàn bộ lớp bảo vệ mà route cũ không cần: session, policy bind,
// idempotency, single-flight, allowlist, audit.
//
// Thứ tự cố định (đổi thứ tự là mở lỗ hổng):
//   1. session          — chưa đăng nhập thì không có gì để nói (401)
//   2. kill switch      — tính năng tắt thì dừng NGAY, chưa chạm DB/RPC (503)
//   3. shape + regex    — rác thì loại sớm (400)
//   4. quyền + trạng thái theo DB (403/404/409)
//   5. policy bind      — client chỉ được khẳng định lại sự thật của DB (403)
//   6. idempotency key server-derive + single-flight (409)
//   7. reconcile chain TRƯỚC KHI KÝ — chain là nguồn sự thật (200 already_final)
//   8. ký đúng 1 call trong allowlist (502/503)
//   9. reconcile lại + compare-and-set DB + audit (200)

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const ATOMIC_REGEX = /^[0-9]+$/;

const OPERATION = "claim_refund" as const;
const LOCK_TTL_MS = 120_000;
const ARCSCAN_TX_BASE = "https://testnet.arcscan.app/tx";

function fail(status: number, code: string, error: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, code, error, ...extra }, { status });
}

/** Log lỗi RPC AN TOÀN. BaseError của viem có metaMessages + `url` của
 * transport, mà ARC_TESTNET_RPC hoàn toàn có thể chứa API key trong URL — in
 * nguyên err là rò secret vào log. shortMessage đủ để chẩn đoán. */
function rpcErrorLabel(err: unknown): string {
  return err instanceof BaseError ? err.shortMessage : String(err);
}

interface ParsedBody {
  claimPaymentId: string;
  destination: string;
  token: string;
  amountAtomic: string;
  chainId: number;
  expiresAtUnix: number;
}

/** Validate shape thô. Trả null nếu bất kỳ field nào sai — KHÔNG "sửa hộ" giá
 * trị client gửi lên (coerce số từ string, trim địa chỉ...): dữ liệu mơ hồ đi
 * vào lớp policy là cách hay nhất để lọt một thứ mình không định cho phép. */
function parseBody(raw: unknown): ParsedBody | null {
  if (typeof raw !== "object" || raw === null) return null;
  const body = raw as Record<string, unknown>;

  const { claimPaymentId, destination, token, amountAtomic, chainId, expiresAtUnix } = body;

  if (typeof claimPaymentId !== "string" || claimPaymentId.length === 0) return null;
  if (typeof destination !== "string" || !ADDRESS_REGEX.test(destination)) return null;
  if (typeof token !== "string" || !ADDRESS_REGEX.test(token)) return null;
  if (typeof amountAtomic !== "string" || !ATOMIC_REGEX.test(amountAtomic)) return null;
  if (typeof chainId !== "number" || !Number.isInteger(chainId)) return null;
  if (typeof expiresAtUnix !== "number" || !Number.isInteger(expiresAtUnix)) return null;

  return { claimPaymentId, destination, token, amountAtomic, chainId, expiresAtUnix };
}

export async function POST(request: NextRequest) {
  try {
    // --- 1. Session -------------------------------------------------------
    const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value);
    if (!session) {
      return fail(401, "unauthorized", "Cần đăng nhập để thực hiện thao tác này.");
    }

    // --- 2. Kill switch ---------------------------------------------------
    // Tính năng tắt ⇒ dừng ngay, TRƯỚC khi chạm DB/RPC: không tốn query, không
    // lộ qua chênh lệch thời gian phản hồi rằng claimPaymentId nào có thật.
    // 401 vẫn đứng trước 503 (chưa đăng nhập thì không được biết gì về hệ
    // thống). serviceSigner vẫn kiểm lại lần hai — defense in depth cho route
    // khác quên kiểm.
    if (!isBackendSignerEnabled()) {
      return fail(503, "signer_disabled", "Tính năng hoàn tiền tự động đang tạm tắt.");
    }

    // --- 3. Shape ---------------------------------------------------------
    const parsed = parseBody(await request.json().catch(() => null));
    if (!parsed) {
      return fail(400, "malformed", "Dữ liệu yêu cầu không hợp lệ.");
    }

    // --- 4. Quyền + trạng thái theo DB ------------------------------------
    const claimPayment = await prisma.claimPayment.findUnique({
      where: { id: parsed.claimPaymentId },
    });
    if (!claimPayment) {
      return fail(404, "not_found", "Không tìm thấy claim.");
    }

    // Chỉ chính người gửi mới uỷ quyền hoàn tiền được. So sánh với session
    // (đã verify HMAC), KHÔNG với địa chỉ client tự khai trong body.
    if (
      claimPayment.senderAddress.toLowerCase() !== session.smartAccountAddress.toLowerCase()
    ) {
      return fail(403, "source_mismatch", "Bạn không phải người gửi của claim này.");
    }

    // Đã ở trạng thái cuối theo DB — trả lại kết quả cũ, không ký lần nữa
    // (settle/refund đúng 1 lần, SPEC.md §5).
    if (claimPayment.status === "refunded" || claimPayment.status === "claimed") {
      return fail(
        409,
        "already_final",
        claimPayment.status === "refunded"
          ? "Claim này đã được hoàn tiền trước đó."
          : "Claim này đã được người nhận nhận, không thể hoàn tiền.",
        { status: claimPayment.status, txHash: claimPayment.settlementTxHash ?? null },
      );
    }

    // Chỉ claim đang 'pending' VÀ đã quá hạn mới hoàn được. Các trạng thái khác
    // (awaiting_deposit: chưa có tiền trong escrow; expired: đã rời khỏi luồng
    // pending) đều chưa/không đủ điều kiện — gộp vào 'not_expired' kèm lý do rõ.
    //
    // ⚠️ COUPLING: gate này và compare-and-set trong healRefundedInDb() cùng
    // giả định "claim hoàn được luôn mang status 'pending'". Nếu sau này có cron
    // tự chuyển claim hết hạn sang 'expired' thì PHẢI sửa CẢ HAI cùng lúc —
    // sửa mỗi gate thì CAS lặng lẽ update 0 hàng (tiền hoàn onchain mà DB vẫn
    // 'expired'); sửa mỗi CAS thì route từ chối mọi claim đã bị cron đánh dấu.
    if (claimPayment.status !== "pending") {
      return fail(
        409,
        "not_expired",
        `Claim đang ở trạng thái '${claimPayment.status}', chưa đủ điều kiện hoàn tiền.`,
      );
    }
    if (claimPayment.expiresAt.getTime() > Date.now()) {
      return fail(409, "not_expired", "Claim chưa hết hạn nên chưa hoàn tiền được.");
    }

    // --- 5. Policy bind ---------------------------------------------------
    // Đích của refund LUÔN là sender ghi trong claim (bất biến CLAUDE.md:
    // "Refund chỉ về đúng sender đã ghi trong claim"). Lấy từ DB, không từ body.
    const requested: RequestedIntent = {
      operation: OPERATION,
      sourceAddress: session.smartAccountAddress,
      destinationAddress: parsed.destination,
      tokenAddress: parsed.token,
      amountAtomic: parsed.amountAtomic,
      chainId: parsed.chainId,
      expiresAtUnix: parsed.expiresAtUnix,
      ref: claimPayment.id,
    };

    let validated: Omit<AuthorizedIntent, "idempotencyKey">;
    try {
      validated = validateIntent(
        { userId: session.userId, smartAccountAddress: session.smartAccountAddress },
        requested,
        {
          destinationAddress: claimPayment.senderAddress,
          amountAtomic: claimPayment.amountAtomic,
        },
      );
    } catch (err) {
      if (err instanceof PolicyError) {
        auditIntent({
          outcome: "rejected",
          operation: OPERATION,
          userId: session.userId,
          idempotencyKey: "-", // chưa derive được: intent chưa hợp lệ
          ref: claimPayment.id,
          reason: err.code,
        });
        return fail(403, "policy_rejected", err.message, { reason: err.code });
      }
      throw err;
    }

    // --- 6. Idempotency + single-flight -----------------------------------
    // idempotencyKey ở đây là KHOÁ SINGLE-FLIGHT, không phải bản ghi dedup bền:
    // không có bảng nào lưu "key đã dùng", nên khoá nhả xong là gọi lại được.
    // Cái chặn double-refund thật sự là reconcile onchain ở bước 7 + CAS ở bước
    // 9. Key cũng KHÔNG trả về client (nó là giá trị nội bộ derive từ
    // SESSION_SECRET, client không dùng được vào việc gì).
    const idempotencyKey = await deriveIdempotencyKey(validated);
    const intent: AuthorizedIntent = { ...validated, idempotencyKey };

    try {
      return await withIntentLock(idempotencyKey, LOCK_TTL_MS, async () => {
        const chainClaimId = claimPayment.chainClaimId as Hex;

        // --- 7. Reconcile TRƯỚC KHI KÝ ------------------------------------
        // DB có thể lệch chain (worker/refund tay đã chạy nhưng update DB hỏng).
        // Ký thêm một lần nữa lúc này chỉ tổ tốn gas và chắc chắn revert.
        //
        // RPC lỗi ⇒ ChainExecutionError (502), KHÔNG phải 500: đây là sự cố
        // chain/mạng chứ không phải bug server, và tuyệt đối KHÔNG được ký khi
        // chưa đọc được trạng thái thật.
        let before: Awaited<ReturnType<typeof reconcileRefundFromChain>>;
        try {
          before = await reconcileRefundFromChain(chainClaimId);
        } catch (rpcErr) {
          console.error(
            `[intent-claim-refund] reconcile trước khi ký thất bại: ${rpcErrorLabel(rpcErr)}`,
          );
          throw new ChainExecutionError(
            "Không đọc được trạng thái claim onchain, thử lại sau ít giây.",
          );
        }
        if (before.refunded) {
          // Cùng một chốt như nhánh sau-ký: chain nói đã hoàn, nhưng hoàn về ĐÚNG
          // sender ghi trong claim chưa? Lệch ⇒ DB↔chain sai nghiêm trọng (nhầm
          // chainClaimId, DB bị sửa tay...). KHÔNG được im lặng vá DB rồi báo
          // thành công — làm vậy là ghi nhận "đã hoàn tiền cho người này" trong
          // khi tiền đã về ví khác. Mirror route cũ /api/claims/[id]/refund.
          if (
            before.sender.toLowerCase() !== claimPayment.senderAddress.toLowerCase()
          ) {
            console.error(
              `[intent-claim-refund] onchain sender ${before.sender} != recorded ` +
                `${claimPayment.senderAddress} for claim ${claimPayment.id} (trước khi ký)`,
            );
            auditIntent({
              outcome: "rejected",
              operation: OPERATION,
              userId: session.userId,
              idempotencyKey,
              ref: claimPayment.id,
              reason: "sender_mismatch",
            });
            return fail(409, "sender_mismatch", "Dữ liệu hoàn tiền không khớp, liên hệ hỗ trợ.");
          }

          await healRefundedInDb(claimPayment.id, before.refundTxHash);
          auditIntent({
            outcome: "already_final",
            operation: OPERATION,
            userId: session.userId,
            idempotencyKey,
            ref: claimPayment.id,
            txHash: before.refundTxHash,
            reason: "chain_already_refunded",
          });
          return NextResponse.json({
            ok: true,
            operation: OPERATION,
            status: "already_final",
            txHash: before.refundTxHash,
            arcscanUrl: `${ARCSCAN_TX_BASE}/${before.refundTxHash}`,
          });
        }

        // --- 8. Ký đúng 1 call trong allowlist -----------------------------
        // Route KHÔNG truyền target/abi/functionName: chỉ nói operation nào +
        // args typed của nó, serviceSigner tự tra map tĩnh (D-012, VÀNG-1).
        const executed = await executeAllowlistedCall(intent, {
          operation: OPERATION,
          chainClaimId,
        });

        // --- 9. Reconcile lại + compare-and-set ----------------------------
        // Chain vẫn là nguồn sự thật: lấy txHash từ event ClaimRefunded thay vì
        // tin hash mình vừa gửi, và verify tiền đã về đúng sender.
        //
        // Tới đây tx ĐÃ thành công (receipt.status === 'success'). Nếu RPC chết
        // đúng lúc này thì KHÔNG được nuốt txHash và KHÔNG được trả lỗi — tiền
        // đã chuyển rồi. Rơi về hash vừa gửi, bỏ qua bước đối chiếu sender.
        let after: Awaited<ReturnType<typeof reconcileRefundFromChain>> = { refunded: false };
        try {
          after = await reconcileRefundFromChain(chainClaimId);
        } catch (rpcErr) {
          console.error(
            `[intent-claim-refund] reconcile sau khi ký thất bại (tx=${executed.txHash}, ` +
              `tx đã success onchain): ${rpcErrorLabel(rpcErr)}`,
          );
        }
        const txHash = after.refunded ? after.refundTxHash : executed.txHash;

        if (
          after.refunded &&
          after.sender.toLowerCase() !== claimPayment.senderAddress.toLowerCase()
        ) {
          // Không bao giờ nên xảy ra (contract chỉ hoàn về stored.sender). Nếu
          // xảy ra thì DB↔chain lệch nghiêm trọng — không tự vá, báo để soi tay.
          console.error(
            `[intent-claim-refund] onchain sender ${after.sender} != recorded ` +
              `${claimPayment.senderAddress} for claim ${claimPayment.id}`,
          );
          return fail(502, "chain_failed", "Dữ liệu hoàn tiền không khớp, liên hệ hỗ trợ.", {
            txHash,
          });
        }

        await healRefundedInDb(claimPayment.id, txHash);

        auditIntent({
          outcome: "accepted",
          operation: OPERATION,
          userId: session.userId,
          idempotencyKey,
          ref: claimPayment.id,
          txHash,
          actor: executed.signerAddress,
        });

        return NextResponse.json({
          ok: true,
          operation: OPERATION,
          status: "executed",
          txHash,
          arcscanUrl: `${ARCSCAN_TX_BASE}/${txHash}`,
        });
      });
    } catch (err) {
      if (err instanceof InFlightError) {
        return fail(409, "in_flight", err.message);
      }
      if (err instanceof SignerDisabledError) {
        // Bình thường không tới được đây: kill switch đã chặn ở bước 2. Nhánh
        // này bắt trường hợp flag bị tắt GIỮA CHỪNG (giữa lúc check và lúc ký).
        // Vẫn ghi audit: intent này hợp lệ và LẼ RA đã được ký nếu kill switch
        // còn bật — cần thấy được trong log khi bật/tắt tính năng.
        auditIntent({
          outcome: "rejected",
          operation: OPERATION,
          userId: session.userId,
          idempotencyKey,
          ref: parsed.claimPaymentId,
          reason: "signer_disabled",
        });
        return fail(503, "signer_disabled", "Tính năng hoàn tiền tự động đang tạm tắt.");
      }
      if (err instanceof ChainExecutionError) {
        auditIntent({
          outcome: "rejected",
          operation: OPERATION,
          userId: session.userId,
          idempotencyKey,
          ref: parsed.claimPaymentId,
          reason: "chain_failed",
        });
        return fail(502, "chain_failed", err.message);
      }
      if (err instanceof PolicyError) {
        // Allowlist lần hai trong serviceSigner chặn — không nên tới được đây.
        auditIntent({
          outcome: "rejected",
          operation: OPERATION,
          userId: session.userId,
          idempotencyKey,
          ref: parsed.claimPaymentId,
          reason: err.code,
        });
        return fail(403, "policy_rejected", err.message, { reason: err.code });
      }
      throw err;
    }
  } catch (err) {
    console.error(
      "POST /api/intents/claim-refund failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return fail(500, "internal_error", "Không xử lý được yêu cầu, thử lại.");
  }
}

/** Compare-and-set: chỉ hàng còn 'pending' mới bị ghi đè. Hai luồng cùng chạy
 * thì luồng thứ hai update 0 hàng thay vì đè lên kết quả của luồng thứ nhất.
 * Lỗi DB KHÔNG được nuốt txHash — tiền đã chuyển onchain rồi, log để đối chiếu
 * tay, lần gọi sau tự chữa qua reconcile.
 *
 * ⚠️ COUPLING (xem gate `status !== "pending"` ở đầu route): điều kiện WHERE
 * status:'pending' phải đi cùng gate đó. Thêm cron chuyển claim hết hạn sang
 * 'expired' mà quên chỗ này ⇒ CAS im lặng update 0 hàng, chain đã hoàn tiền mà
 * DB vẫn kẹt trạng thái cũ. Sửa thì sửa cả hai. */
async function healRefundedInDb(claimPaymentId: string, txHash: Hex): Promise<void> {
  try {
    await prisma.claimPayment.updateMany({
      where: { id: claimPaymentId, status: "pending" },
      data: { status: "refunded", settlementTxHash: txHash },
    });
  } catch (dbErr) {
    console.error(
      `[intent-claim-refund] chain refunded tx=${txHash} but DB update failed for ` +
        `claim ${claimPaymentId}:`,
      dbErr,
    );
  }
}
