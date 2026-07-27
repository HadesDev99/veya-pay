import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { verifyDepositAndInvite } from "@/lib/claimNotify";

// POST (cần session, senderAddress phải khớp): bước 2 của luồng gửi
// email-claim. Client đã tự ký approve+createClaim (batched userOp) và có
// depositTxHash — logic verify onchain + gửi email nằm trong verifyDepositAndInvite
// (lib/claimNotify.ts, dùng chung với Agent API F2). Idempotent theo depositTxHash.
//
// note (tuỳ chọn, dùng cho batch payout F3): lời nhắn chèn vào email mời, đã
// escape trong lib/email.ts. KHÔNG lên onchain/calldata/DB (bất biến SPEC §5).

const MAX_NOTE_LENGTH = 280;

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Cần đăng nhập để xác nhận giao dịch." }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    // reconcile=true (F3 retry an toàn): không có tx cụ thể, server đối chiếu
    // claims(claimId) onchain thay vì verify receipt — tránh nạp escrow 2 lần.
    const reconcile = body?.reconcile === true;
    const depositTxHash = typeof body?.depositTxHash === "string" ? body.depositTxHash : null;
    if (!reconcile && !depositTxHash) {
      return NextResponse.json({ error: "Thiếu hoặc sai định dạng depositTxHash." }, { status: 400 });
    }

    const rawNote = typeof body?.note === "string" ? body.note : null;
    if (rawNote !== null && rawNote.length > MAX_NOTE_LENGTH) {
      return NextResponse.json(
        { error: `Lời nhắn quá dài (tối đa ${MAX_NOTE_LENGTH} ký tự).` },
        { status: 400 },
      );
    }
    const note = rawNote && rawNote.trim().length > 0 ? rawNote : null;

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Không tìm thấy claim." }, { status: 404 });
    }

    if (claimPayment.senderAddress.toLowerCase() !== session.smartAccountAddress.toLowerCase()) {
      return NextResponse.json({ error: "Địa chỉ ví không khớp claim này." }, { status: 403 });
    }

    const result = await verifyDepositAndInvite({
      claimPayment,
      depositTxHash: reconcile ? null : depositTxHash,
      note,
    });
    if (!result.ok) {
      // code (vd "not_deposited") để client retry biết cần nạp escrow.
      return NextResponse.json(
        { error: result.error, ...(result.code ? { code: result.code } : {}) },
        { status: result.status },
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(
      "POST /api/claims/[id]/notify failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Không xác nhận được giao dịch, thử lại." }, { status: 500 });
  }
}
