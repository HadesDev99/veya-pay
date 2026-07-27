import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { normalizeUsername, validateUsername } from "@/lib/username";

// GET /api/usernames/:username (cần session): chỉ trả "còn trống hay không"
// cho form onboarding gõ tới đâu báo tới đó. KHÔNG trả địa chỉ/nhận diện chủ
// sở hữu — resolve @username sang smart account là việc của M3
// (POST /v1/aliases/resolve, TECHNICAL_SPEC.md §8), làm ở đây là ngoài scope
// M6 và biến endpoint này thành directory quét được ẩn danh.

export async function GET(_request: NextRequest, { params }: { params: { username: string } }) {
  try {
    const sessionToken = _request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Cần đăng nhập." }, { status: 401 });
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
        reason: `@${username} đã có người dùng, chọn tên khác nhé.`,
      });
    }

    return NextResponse.json({ username, available: true, reason: null });
  } catch (err) {
    console.error(
      "GET /api/usernames/[username] failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Không kiểm tra được username." }, { status: 500 });
  }
}
