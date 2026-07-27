import { NextRequest, NextResponse } from "next/server";
import { getAddress } from "viem";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { normalizeUsername, validateUsername } from "@/lib/username";
import { RESOLUTION_TTL_SECONDS, RESOLUTION_VERSION } from "@/lib/resolution";
import { signResolution } from "@/lib/verifier";

// POST /api/aliases/resolve (cần session): resolve "@handle" -> smart account
// người nhận, trả về Resolution ký EIP-712 (M3, docs/TECHNICAL_SPEC.md §5).
//
// §5: username không tồn tại -> not_found, KHÔNG cho tạo claim (khác email/phone
// "claimable_unregistered"). Chữ ký để client hiển thị recipient thật cho user
// xác nhận TRƯỚC khi ký transfer, chống server/DNS/proxy tráo địa chỉ.

export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Cần đăng nhập để gửi tiền." }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const rawHandle = typeof body?.handle === "string" ? body.handle : null;
    if (rawHandle === null) {
      return NextResponse.json({ error: "Thiếu @username người nhận." }, { status: 400 });
    }

    // Cho phép nhập kèm "@" đầu (UX), normalize bỏ đi trước khi validate/lookup.
    const username = normalizeUsername(rawHandle.replace(/^@+/, ""));
    const invalid = validateUsername(username);
    if (invalid) {
      return NextResponse.json({ status: "invalid", error: invalid }, { status: 400 });
    }

    const user = await prisma.user.findUnique({ where: { username } });
    if (!user) {
      // §5: username không có -> not_found, không tạo claim escrow.
      return NextResponse.json(
        { status: "not_found", error: `Không tìm thấy @${username}. Kiểm tra lại tên người nhận.` },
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

    // Shape khớp Resolution ở TECHNICAL_SPEC.md §5. aliasCommitment trả kèm để
    // client dựng lại đúng payload đã ký khi verifyTypedData.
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
    return NextResponse.json({ error: "Không resolve được người nhận, thử lại." }, { status: 500 });
  }
}
