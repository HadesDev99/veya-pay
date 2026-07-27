import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { normalizeUsername, validateUsername } from "@/lib/username";


export async function GET(_request: NextRequest, { params }: { params: { username: string } }) {
  try {
    const sessionToken = _request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in is required." }, { status: 401 });
    }

    const username = normalizeUsername(params.username ?? "");
    const invalid = validateUsername(username);
    if (invalid) {
      return NextResponse.json({ username, available: false, reason: invalid });
    }

    const existing = await prisma.user.findUnique({ where: { username } });
    if (existing) {
      return NextResponse.json({
        username,
        available: false,
        reason: `@${username} is already taken. Choose another username.`,
      });
    }

    return NextResponse.json({ username, available: true, reason: null });
  } catch (err) {
    console.error(
      "GET /api/usernames/[username] failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Could not check the username." }, { status: 500 });
  }
}
