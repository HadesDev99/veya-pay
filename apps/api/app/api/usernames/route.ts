import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { normalizeUsername, validateUsername } from "@/lib/username";


export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json(
        { error: "Sign in to register a username." },
        { status: 401 },
      );
    }

    const body = await request.json().catch(() => null);
    const raw = typeof body?.username === "string" ? body.username : null;
    if (raw === null) {
      return NextResponse.json({ error: "Username is required." }, { status: 400 });
    }

    const username = normalizeUsername(raw);
    const invalid = validateUsername(username);
    if (invalid) {
      return NextResponse.json({ error: invalid }, { status: 400 });
    }

    const user = await prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) {
      return NextResponse.json({ error: "Account not found." }, { status: 404 });
    }

    if (user.username) {
      if (user.username === username) {
        return NextResponse.json({ username: user.username });
      }
      return NextResponse.json(
        { error: `Your account already uses @${user.username}; changing usernames is not supported yet.` },
        { status: 409 },
      );
    }

    const taken = await prisma.user.findUnique({ where: { username } });
    if (taken) {
      return NextResponse.json(
        { error: `@${username} is already taken. Choose another username.` },
        { status: 409 },
      );
    }

    try {
      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { username },
      });
      return NextResponse.json({ username: updated.username });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        return NextResponse.json(
          { error: `@${username} is already taken. Choose another username.` },
          { status: 409 },
        );
      }
      throw err;
    }
  } catch (err) {
    console.error(
      "POST /api/usernames failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json(
      { error: "Could not register the username. Try again." },
      { status: 500 },
    );
  }
}
