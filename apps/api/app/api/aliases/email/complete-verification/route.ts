import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { verifyAliasEmailVerifyToken } from "@/lib/claims";


export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json(
        { error: "Sign in with the account that requested verification." },
        { status: 401 },
      );
    }

    const body = await request.json().catch(() => null);
    const aliasId = typeof body?.aliasId === "string" ? body.aliasId : null;
    const token = typeof body?.token === "string" ? body.token : null;
    if (!aliasId || !token) {
      return NextResponse.json({ error: "The verification link is missing required information." }, { status: 400 });
    }

    const isValid = await verifyAliasEmailVerifyToken(token, aliasId);
    if (!isValid) {
      return NextResponse.json(
        { error: "The verification link is invalid or expired. Send a new email." },
        { status: 401 },
      );
    }

    const alias = await prisma.alias.findUnique({ where: { id: aliasId } });
    if (!alias || alias.type !== "email" || alias.revokedAt) {
      return NextResponse.json({ error: "The email awaiting verification was not found." }, { status: 404 });
    }

    if (alias.userId !== session.userId) {
      return NextResponse.json(
        { error: "The verification link does not belong to the signed-in account." },
        { status: 403 },
      );
    }

    if (alias.verifiedAt) {
      return NextResponse.json({ ok: true, redactedValue: alias.redactedValue });
    }

    await prisma.alias.updateMany({
      where: { id: alias.id, userId: session.userId, verifiedAt: null },
      data: { verifiedAt: new Date() },
    });

    return NextResponse.json({ ok: true, redactedValue: alias.redactedValue });
  } catch (err) {
    console.error(
      "POST /api/aliases/email/complete-verification failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Could not verify the email. Try again." }, { status: 500 });
  }
}
