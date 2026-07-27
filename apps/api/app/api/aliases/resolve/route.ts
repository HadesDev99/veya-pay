import { NextRequest, NextResponse } from "next/server";
import { getAddress } from "viem";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { normalizeUsername, validateUsername } from "@/lib/username";
import { RESOLUTION_TTL_SECONDS, RESOLUTION_VERSION } from "@/lib/resolution";
import { signResolution } from "@/lib/verifier";


export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in to send funds." }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const rawHandle = typeof body?.handle === "string" ? body.handle : null;
    if (rawHandle === null) {
      return NextResponse.json({ error: "Recipient @username is required." }, { status: 400 });
    }

    const username = normalizeUsername(rawHandle.replace(/^@+/, ""));
    const invalid = validateUsername(username);
    if (invalid) {
      return NextResponse.json({ status: "invalid", error: invalid }, { status: 400 });
    }

    const user = await prisma.user.findUnique({ where: { username } });
    if (!user) {
      return NextResponse.json(
        { status: "not_found", error: `Could not find @${username}. Check the recipient username.` },
        { status: 404 },
      );
    }

    const recipient = getAddress(user.smartAccountAddress);
    const displayAlias = `@${username}`;
    const expiresAt = Math.floor(Date.now() / 1000) + RESOLUTION_TTL_SECONDS;

    const signature = await signResolution({
      aliasType: "username",
      aliasCommitment: username,
      displayAlias,
      recipient,
      version: RESOLUTION_VERSION,
      expiresAt,
    });

    return NextResponse.json({
      status: "ok",
      aliasType: "username",
      aliasCommitment: username,
      displayAlias,
      displayName: user.displayName,
      username: user.username,
      recipient,
      accountCreatedAt: user.createdAt.toISOString(),
      version: RESOLUTION_VERSION,
      expiresAt,
      signature,
    });
  } catch (err) {
    console.error(
      "POST /api/aliases/resolve failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Could not resolve the recipient. Try again." }, { status: 500 });
  }
}
