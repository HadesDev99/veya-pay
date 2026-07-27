import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { normalizeUsername, validateUsername } from "@/lib/username";

// POST /api/usernames (cần session): đăng ký @username cho user đang đăng nhập
// (M6, TECHNICAL_SPEC.md §8 "POST /v1/usernames"). Username là dữ liệu public
// (§3: "Username is stored separately because it is public") nên KHÔNG mã hoá
// / blind index như alias email.
//
// Chống trùng dựa vào unique index của Postgres (P2002) chứ không phải check
// rồi ghi: hai request song song cùng xin 1 tên thì check-then-write vẫn lọt
// cả hai. Check trước chỉ để trả lỗi đẹp cho trường hợp thường.

export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json(
        { error: "Cần đăng nhập để đăng ký username." },
        { status: 401 },
      );
    }

    const body = await request.json().catch(() => null);
    const raw = typeof body?.username === "string" ? body.username : null;
    if (raw === null) {
      return NextResponse.json({ error: "Thiếu username." }, { status: 400 });
    }

    const username = normalizeUsername(raw);
    const invalid = validateUsername(username);
    if (invalid) {
      return NextResponse.json({ error: invalid }, { status: 400 });
    }

    const user = await prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) {
      return NextResponse.json({ error: "Không tìm thấy tài khoản." }, { status: 404 });
    }

    // Đã có username: không cho đổi trong hackathon scope (NEVER: "ENS clone /
    // username mua bán được" — đổi tên tự do mở đường cho squat/trade tên).
    if (user.username) {
      if (user.username === username) {
        return NextResponse.json({ username: user.username });
      }
      return NextResponse.json(
        { error: `Tài khoản của bạn đã dùng @${user.username}, chưa hỗ trợ đổi username.` },
        { status: 409 },
      );
    }

    const taken = await prisma.user.findUnique({ where: { username } });
    if (taken) {
      return NextResponse.json(
        { error: `@${username} đã có người dùng, chọn tên khác nhé.` },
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
      // P2002 = unique constraint: có request khác vừa lấy đúng tên này.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        return NextResponse.json(
          { error: `@${username} đã có người dùng, chọn tên khác nhé.` },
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
      { error: "Không đăng ký được username, thử lại." },
      { status: 500 },
    );
  }
}
