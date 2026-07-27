import { NextRequest, NextResponse } from "next/server";
import { getAddress, type Address, type Hex } from "viem";
import { prisma } from "@/lib/prisma";
import { verifyRecipientAuthToken } from "@/lib/claims";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { consumeWalletProof } from "@/lib/walletProof";
import { auditIntent } from "@/lib/intentAudit";
import { PolicyError } from "@/lib/intentPolicy";
import { assertOperationAllowlisted } from "@/lib/serviceSigner";
import { reconcileClaimFromChain, relayClaim, signClaimAuthorization } from "@/lib/verifier";

// POST (public, idempotent). Bước cuối của luồng claim: recipient đã verify
// email (bước /verify-recipient) và vừa tạo/đăng nhập passkey wallet ở
// client -> gửi recipientAuthToken + recipientAddress. Verifier ký EIP-712
// ClaimAuthorization rồi relayer submit claim() onchain (2 key tách biệt,
// xem lib/verifier.ts). Nếu claim đã claimed rồi thì trả lại kết quả cũ,
// không ký/relay lại (settle đúng 1 lần — SPEC.md §5).

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const AUTHORIZATION_DEADLINE_SECONDS = 5 * 60;

// D-012 A6 — đường ký CŨ được kéo vào tầm ngắm của intent layer.
//
// Route này ký EIP-712 (verifier key) + submit claim() (relayer key) TRƯỚC KHI
// D-012 tồn tại, tức backend ký thay người dùng mà không đi qua allowlist/audit
// nào. Ở đây thêm ĐÚNG hai thứ, KHÔNG đổi hành vi/response:
//   1. assertOperationAllowlisted('claim_settle') trước khi ký — cùng allowlist
//      tĩnh + selector mà executeAllowlistedCall dùng (lib/serviceSigner.ts).
//   2. auditIntent quanh relayClaim — mỗi lần backend ký để lại đúng 1 dòng.
//
// TODO (Phase B): chuyển hẳn relayClaim sang executeAllowlistedCall để hưởng
// cả kill switch + bind args (recipient ↔ intent.destinationAddress). Phiên này
// KHÔNG làm: relayClaim dùng RELAYER key riêng và có nhánh reconcile-khi-revert
// mà route đang phụ thuộc, refactor sẽ đụng luồng claim đang chạy demo.
//
// Recipient của claim có thể là người vãng lai KHÔNG có session ⇒ không có
// userId nội bộ để ghi. Dùng sentinel cố định; danh tính thật của lần settle
// này nằm ở ref (ClaimPayment.id) + txHash, tra ngược được. KHÔNG ghi email/
// alias của recipient vào audit (bất biến PII).
const AUDIT_USER_PUBLIC_RECIPIENT = "public-recipient";
// Route này chưa có intent layer nên chưa derive idempotency key (xem TODO).
const AUDIT_NO_IDEMPOTENCY_KEY = "-";

function randomNonce(): bigint {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let hex = "0x";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return BigInt(hex);
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => null);
    const recipientAuthToken =
      typeof body?.recipientAuthToken === "string" ? body.recipientAuthToken : null;
    const recipientAddress =
      typeof body?.recipientAddress === "string" ? body.recipientAddress : null;

    if (!recipientAuthToken) {
      return NextResponse.json({ error: "Thiếu token xác thực." }, { status: 400 });
    }
    if (!recipientAddress || !ADDRESS_REGEX.test(recipientAddress)) {
      return NextResponse.json({ error: "Địa chỉ ví nhận không hợp lệ." }, { status: 400 });
    }

    // F4 (fix bypass): recipient LUÔN phải chứng minh sở hữu address — kể cả
    // passkey. Client ký 1 challenge (nonce dùng-1-lần, bind claimId+address)
    // bằng chính ví/passkey của address đó; server verify qua verifyMessage
    // (EOA ecrecover HOẶC smart-account ERC-6492). KHÔNG còn nhận address tuỳ ý
    // proofless — trước đây ai có recipientAuthToken cũng chuyển được tiền tới
    // địa chỉ bất kỳ.
    const proofNonce =
      typeof body?.walletProof?.nonce === "string" ? body.walletProof.nonce : null;
    const proofSignature =
      typeof body?.walletProof?.signature === "string" ? body.walletProof.signature : null;

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Không tìm thấy claim." }, { status: 404 });
    }

    // Idempotent: đã claimed rồi -> trả lại kết quả cũ luôn, không ký/relay lại.
    if (claimPayment.status === "claimed") {
      return NextResponse.json({
        ok: true,
        settlementTxHash: claimPayment.settlementTxHash,
      });
    }

    const isValid = await verifyRecipientAuthToken(recipientAuthToken, params.id);
    if (!isValid) {
      return NextResponse.json(
        { error: "Token xác thực không hợp lệ hoặc đã hết hạn, xác thực lại email." },
        { status: 401 },
      );
    }

    if (claimPayment.status === "awaiting_deposit") {
      return NextResponse.json(
        { error: "Người gửi chưa hoàn tất chuyển tiền vào escrow." },
        { status: 409 },
      );
    }
    if (claimPayment.status !== "pending") {
      return NextResponse.json(
        { error: "Claim này không còn ở trạng thái có thể nhận." },
        { status: 409 },
      );
    }
    if (claimPayment.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: "Claim đã hết hạn." }, { status: 409 });
    }

    // Bắt buộc chứng minh sở hữu address (chống replay: nonce dùng-1-lần, TTL,
    // bind claimId + address). consumeWalletProof xoá nonce dù pass/fail.
    if (!proofNonce || !proofSignature) {
      return NextResponse.json(
        { error: "Thiếu chữ ký chứng minh sở hữu ví nhận." },
        { status: 400 },
      );
    }
    const proofOk = await consumeWalletProof({
      purpose: "claim",
      ref: params.id,
      address: recipientAddress,
      nonce: proofNonce,
      signature: proofSignature,
    });
    if (!proofOk) {
      return NextResponse.json(
        { error: "Chứng minh sở hữu ví không hợp lệ hoặc đã hết hạn, ký lại." },
        { status: 401 },
      );
    }

    const claimId = claimPayment.chainClaimId as Hex;
    const recipient = recipientAddress as Address;

    // Tự chữa: nếu lần authorize trước relay thành công nhưng update DB thất
    // bại, DB còn kẹt "pending" dù onchain đã Claimed. Đối chiếu chain trước
    // khi ký/relay lại (relay lại chắc chắn revert ClaimNotPending) — nếu đã
    // settle thì vá DB rồi trả luôn kết quả.
    const reconciled = await reconcileClaimFromChain(claimId);
    if (reconciled.settled) {
      await healClaimedDb(claimPayment.id, params.id, reconciled.recipient, reconciled.settlementTxHash);
      return NextResponse.json({ ok: true, settlementTxHash: reconciled.settlementTxHash });
    }

    // D-012 A6: chốt allowlist TRƯỚC khi verifier ký bất cứ thứ gì. Static
    // check (target escrow + selector của claim(...) tính từ ABI tĩnh) — throw
    // ở đây nghĩa là code/ABI đã lệch nhau, fail-closed về 500 ở catch ngoài
    // chứ KHÔNG ký tiếp.
    try {
      assertOperationAllowlisted("claim_settle");
    } catch (policyErr) {
      auditIntent({
        outcome: "rejected",
        operation: "claim_settle",
        userId: AUDIT_USER_PUBLIC_RECIPIENT,
        idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
        ref: claimPayment.id,
        reason: policyErr instanceof PolicyError ? policyErr.code : "policy_error",
      });
      throw policyErr;
    }

    const deadline = BigInt(Math.floor(Date.now() / 1000) + AUTHORIZATION_DEADLINE_SECONDS);
    const nonce = randomNonce();

    const signature = await signClaimAuthorization({ claimId, recipient, deadline, nonce });

    let receipt;
    try {
      receipt = await relayClaim({ claimId, recipient, deadline, nonce, signature });
    } catch (relayErr) {
      // Race hoặc DB lệch: 2 request /authorize song song có thể cùng qua các
      // check ở trên rồi 1 trong 2 revert ClaimNotPending onchain. Đối chiếu
      // chain — nếu đã Claimed thì vá DB + trả kết quả thay vì báo lỗi.
      const afterFail = await reconcileClaimFromChain(claimId).catch(
        () => ({ settled: false }) as const,
      );
      if (afterFail.settled) {
        auditIntent({
          outcome: "already_final",
          operation: "claim_settle",
          userId: AUDIT_USER_PUBLIC_RECIPIENT,
          idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
          ref: claimPayment.id,
          txHash: afterFail.settlementTxHash,
          reason: "chain_already_settled",
        });
        await healClaimedDb(claimPayment.id, params.id, afterFail.recipient, afterFail.settlementTxHash);
        return NextResponse.json({ ok: true, settlementTxHash: afterFail.settlementTxHash });
      }
      auditIntent({
        outcome: "rejected",
        operation: "claim_settle",
        userId: AUDIT_USER_PUBLIC_RECIPIENT,
        idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
        ref: claimPayment.id,
        reason: "relay_failed",
      });
      // relayErr đã là message thân thiện (friendlyRelayError trong relayClaim).
      console.error(`POST /api/claims/${params.id}/authorize relay failed:`, relayErr);
      const message =
        relayErr instanceof Error ? relayErr.message : "Không nhận được tiền, thử lại sau.";
      return NextResponse.json({ error: message }, { status: 502 });
    }

    const settlementTxHash = receipt.transactionHash;

    auditIntent({
      outcome: "accepted",
      operation: "claim_settle",
      userId: AUDIT_USER_PUBLIC_RECIPIENT,
      idempotencyKey: AUDIT_NO_IDEMPOTENCY_KEY,
      ref: claimPayment.id,
      txHash: settlementTxHash,
      actor: "relayer",
    });

    try {
      await prisma.claimPayment.update({
        where: { id: claimPayment.id },
        data: {
          status: "claimed",
          recipientAddress: recipient,
          settlementTxHash,
        },
      });
    } catch (dbErr) {
      // Tiền đã chuyển onchain — không được nuốt txHash. Log để đối chiếu tay,
      // vẫn trả receipt cho người nhận; lần authorize sau tự chữa DB qua
      // reconcileClaimFromChain ở đầu route.
      console.error(
        `[authorize] relay succeeded tx=${settlementTxHash} but DB update failed for claim ${params.id}:`,
        dbErr,
      );
    }

    // F4: nếu người nhận đang đăng nhập (có session) và vừa claim về ví NGOÀI
    // (khác chính smart account passkey của họ), lưu ví đó làm withdrawal
    // destination. Recipient vãng lai (không session) thì chỉ claim, KHÔNG ép
    // tạo account. linkExternalWalletIfLoggedIn tự bỏ qua nếu recipient trùng
    // smart account của user. Non-fatal.
    await linkExternalWalletIfLoggedIn(request, recipient).catch((linkErr) =>
      console.error(`[authorize] link wallet skipped for claim ${params.id}:`, linkErr),
    );

    return NextResponse.json({ ok: true, settlementTxHash });
  } catch (err) {
    console.error(`POST /api/claims/${params.id}/authorize failed:`, err);
    return NextResponse.json({ error: "Không nhận được tiền, thử lại sau." }, { status: 500 });
  }
}

/** F4: nếu request kèm session hợp lệ, lưu ví ngoài vừa claim làm withdrawal
 * destination của user đó. canControlFunds LUÔN false (bất biến §10). Idempotent
 * theo (userId, address): đã có thì re-verify + gỡ revoke, chưa có thì tạo. */
async function linkExternalWalletIfLoggedIn(
  request: NextRequest,
  address: Address,
): Promise<void> {
  const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(sessionToken);
  if (!session) return; // recipient vãng lai — chỉ claim, không link.

  // Ví trùng chính smart account passkey của user thì KHÔNG phải "ví ngoài" —
  // không lưu làm withdrawal destination (vô nghĩa + gây nhiễu).
  if (session.smartAccountAddress.toLowerCase() === address.toLowerCase()) return;

  const user = await prisma.user.findUnique({
    where: { smartAccountAddress: session.smartAccountAddress },
    select: { id: true },
  });
  if (!user) return;

  const normalized = getAddress(address);
  // upsert theo unique (userId, address) — race-safe, không tạo dòng trùng.
  await prisma.linkedWallet.upsert({
    where: { userId_address: { userId: user.id, address: normalized } },
    update: { verifiedAt: new Date(), revokedAt: null, canWithdrawTo: true, canControlFunds: false },
    create: {
      userId: user.id,
      address: normalized,
      canWithdrawTo: true,
      canControlFunds: false,
      canLogin: false,
      verifiedAt: new Date(),
    },
  });
}

/** Vá DB về "claimed" sau khi xác nhận chain đã settle. Nuốt lỗi DB (money đã
 * chuyển rồi, không được để lỗi DB chặn việc trả receipt) — chỉ log để đối
 * chiếu tay nếu cần. */
async function healClaimedDb(
  claimPaymentId: string,
  routeId: string,
  recipient: Address,
  settlementTxHash: Hex,
): Promise<void> {
  try {
    await prisma.claimPayment.update({
      where: { id: claimPaymentId },
      data: { status: "claimed", recipientAddress: recipient, settlementTxHash },
    });
  } catch (healErr) {
    console.error(
      `[authorize] chain settled tx=${settlementTxHash} but DB heal failed for claim ${routeId}:`,
      healErr,
    );
  }
}
