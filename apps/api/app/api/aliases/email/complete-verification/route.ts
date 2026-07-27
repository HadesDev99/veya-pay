import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { verifyAliasEmailVerifyToken } from "@/lib/claims";

// POST /api/aliases/email/complete-verification (cần session), M6 +
// TECHNICAL_SPEC.md §8. Hai điều kiện phải đúng cùng lúc:
//   1. token HMAC hợp lệ, đúng aliasId, chưa hết hạn -> chứng minh người bấm
//      link đọc được hộp thư đó;
//   2. alias.userId khớp session -> chứng minh chính tài khoản đã yêu cầu
//      verify, không phải người khác nhặt được link.
// Chỉ (1) là chưa đủ: link forward được. Chỉ (2) cũng chưa đủ: user tự khai
// email nào cũng verified.
//
// Là POST (không phải GET) để bot quét link trong hộp thư không tự verify hộ.

export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json(
        { error: "Cần đăng nhập bằng đúng tài khoản đã yêu cầu xác thực." },
        { status: 401 },
      );
    }

    const body = await request.json().catch(() => null);
    const aliasId = typeof body?.aliasId === "string" ? body.aliasId : null;
    const token = typeof body?.token === "string" ? body.token : null;
    if (!aliasId || !token) {
      return NextResponse.json({ error: "Link xác thực thiếu thông tin." }, { status: 400 });
    }

    const isValid = await verifyAliasEmailVerifyToken(token, aliasId);
    if (!isValid) {
      return NextResponse.json(
        { error: "Link xác thực không hợp lệ hoặc đã hết hạn. Gửi lại email nhé." },
        { status: 401 },
      );
    }

    const alias = await prisma.alias.findUnique({ where: { id: aliasId } });
    if (!alias || alias.type !== "email" || alias.revokedAt) {
      return NextResponse.json({ error: "Không tìm thấy email cần xác thực." }, { status: 404 });
    }

    if (alias.userId !== session.userId) {
      return NextResponse.json(
        { error: "Link xác thực không thuộc về tài khoản đang đăng nhập." },
        { status: 403 },
      );
    }

    // Đã verify rồi: no-op, bấm lại link cũ không phải lỗi.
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
    return NextResponse.json({ error: "Không xác thực được email, thử lại." }, { status: 500 });
  }
}
