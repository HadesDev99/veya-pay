import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import {
  blindIndex,
  canonicalizeEmail,
  encryptAlias,
  isValidEmailFormat,
  redact,
  signAliasEmailVerifyToken,
} from "@/lib/claims";
import { buildOnboardingVerifyLink } from "@/lib/appLink";
import { sendEmailVerificationEmail } from "@/lib/email";


class AliasTakenError extends Error {}

export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in to verify your email." }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const rawEmail = typeof body?.email === "string" ? body.email : null;
    if (!rawEmail) {
      return NextResponse.json({ error: "Enter the email address you want to verify." }, { status: 400 });
    }

    let canonicalEmail: string;
    try {
      canonicalEmail = canonicalizeEmail(rawEmail);
    } catch {
      return NextResponse.json({ error: "Invalid email address." }, { status: 400 });
    }
    if (!isValidEmailFormat(canonicalEmail)) {
      return NextResponse.json({ error: "Invalid email address." }, { status: 400 });
    }

    const index = await blindIndex(canonicalEmail);
    const redactedValue = redact(canonicalEmail);

    const alreadyVerified = await prisma.alias.findFirst({
      where: { userId: session.userId, type: "email", verifiedAt: { not: null }, revokedAt: null },
    });
    if (alreadyVerified) {
      return NextResponse.json(
        {
          error:
            alreadyVerified.blindIndex === index
              ? "This email is already verified for your account."
              : "Your account has already verified a different email address.",
        },
        { status: 409 },
      );
    }

    const alias = await prisma.$transaction(async (tx) => {
      const existing = await tx.alias.findUnique({
        where: { type_blindIndex: { type: "email", blindIndex: index } },
      });

      if (existing?.verifiedAt) {
        throw new AliasTakenError();
      }

      const encryptedValue = await encryptAlias(canonicalEmail);

      if (existing) {
        const updated = await tx.alias.updateMany({
          where: { id: existing.id, verifiedAt: null },
          data: { userId: session.userId, encryptedValue, redactedValue, revokedAt: null },
        });
        if (updated.count === 0) {
          throw new AliasTakenError();
        }
      } else {
        await tx.alias.create({
          data: {
            userId: session.userId,
            type: "email",
            encryptedValue,
            blindIndex: index,
            redactedValue,
          },
        });
      }

      await tx.alias.deleteMany({
        where: {
          userId: session.userId,
          type: "email",
          verifiedAt: null,
          blindIndex: { not: index },
        },
      });

      return tx.alias.findUniqueOrThrow({
        where: { type_blindIndex: { type: "email", blindIndex: index } },
      });
    });

    const token = await signAliasEmailVerifyToken(alias.id);
    const verifyLink = buildOnboardingVerifyLink(alias.id, token);

    await sendEmailVerificationEmail({ to: canonicalEmail, verifyLink });

    return NextResponse.json({ redactedValue });
  } catch (err) {
    if (err instanceof AliasTakenError) {
      return NextResponse.json(
        { error: "This email is already used by another VeyaPay account." },
        { status: 409 },
      );
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return NextResponse.json(
        { error: "This email was just used by another account." },
        { status: 409 },
      );
    }
    console.error(
      "POST /api/aliases/email/start-verification failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json(
      { error: "Could not send the verification email. Try again." },
      { status: 500 },
    );
  }
}
