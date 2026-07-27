import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { verifyDepositAndInvite } from "@/lib/claimNotify";


const MAX_NOTE_LENGTH = 280;

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in to confirm the transaction." }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const reconcile = body?.reconcile === true;
    const depositTxHash = typeof body?.depositTxHash === "string" ? body.depositTxHash : null;
    if (!reconcile && !depositTxHash) {
      return NextResponse.json({ error: "Missing or invalid depositTxHash." }, { status: 400 });
    }

    const rawNote = typeof body?.note === "string" ? body.note : null;
    if (rawNote !== null && rawNote.length > MAX_NOTE_LENGTH) {
      return NextResponse.json(
        { error: `The note is too long (maximum ${MAX_NOTE_LENGTH} characters).` },
        { status: 400 },
      );
    }
    const note = rawNote && rawNote.trim().length > 0 ? rawNote : null;

    const claimPayment = await prisma.claimPayment.findUnique({ where: { id: params.id } });
    if (!claimPayment) {
      return NextResponse.json({ error: "Claim not found." }, { status: 404 });
    }

    if (claimPayment.senderAddress.toLowerCase() !== session.smartAccountAddress.toLowerCase()) {
      return NextResponse.json({ error: "The wallet address does not match this claim." }, { status: 403 });
    }

    const result = await verifyDepositAndInvite({
      claimPayment,
      depositTxHash: reconcile ? null : depositTxHash,
      note,
    });
    if (!result.ok) {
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
    return NextResponse.json({ error: "Could not confirm the transaction. Try again." }, { status: 500 });
  }
}
