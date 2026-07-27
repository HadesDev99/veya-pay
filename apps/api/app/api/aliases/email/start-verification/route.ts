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

// POST /api/aliases/email/start-verification (cần session), M6 +
// TECHNICAL_SPEC.md §8. Tạo Alias CHƯA verify (verifiedAt = null) rồi gửi
// magic-link. Email trần chỉ tồn tại trong biến local + body request gửi
// Resend: DB chỉ giữ encryptedValue + blindIndex + redactedValue, link chỉ
// mang aliasId + token HMAC, response chỉ trả bản đã che (SPEC.md §5).

/** Email đã thuộc về người khác. Không kèm danh tính chủ sở hữu: response
 * không được tiết lộ email đó là của ai (yêu cầu M6). */
class AliasTakenError extends Error {}

export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Cần đăng nhập để verify email." }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const rawEmail = typeof body?.email === "string" ? body.email : null;
    if (!rawEmail) {
      return NextResponse.json({ error: "Nhập email bạn muốn xác thực." }, { status: 400 });
    }

    let canonicalEmail: string;
    try {
      canonicalEmail = canonicalizeEmail(rawEmail);
    } catch {
      return NextResponse.json({ error: "Địa chỉ email không hợp lệ." }, { status: 400 });
    }
    if (!isValidEmailFormat(canonicalEmail)) {
      return NextResponse.json({ error: "Địa chỉ email không hợp lệ." }, { status: 400 });
    }

    const index = await blindIndex(canonicalEmail);
    const redactedValue = redact(canonicalEmail);

    // Mỗi tài khoản 1 email trong scope M6: đã verify rồi thì onboarding skip
    // bước này, không có UI đổi email.
    const alreadyVerified = await prisma.alias.findFirst({
      where: { userId: session.userId, type: "email", verifiedAt: { not: null }, revokedAt: null },
    });
    if (alreadyVerified) {
      return NextResponse.json(
        {
          error:
            alreadyVerified.blindIndex === index
              ? "Email này đã được xác thực cho tài khoản của bạn."
              : "Tài khoản của bạn đã xác thực một email khác.",
        },
        { status: 409 },
      );
    }

    const alias = await prisma.$transaction(async (tx) => {
      const existing = await tx.alias.findUnique({
        where: { type_blindIndex: { type: "email", blindIndex: index } },
      });

      // Đã verify bởi user khác: chặn, và message không được lộ chủ sở hữu.
      if (existing?.verifiedAt) {
        throw new AliasTakenError();
      }

      const encryptedValue = await encryptAlias(canonicalEmail);

      if (existing) {
        // Row chưa verify (của chính user, hoặc của user khác bỏ dở): cho
        // request hiện tại tiếp quản. Chưa verify = chưa chứng minh sở hữu,
        // nếu không cho tiếp quản thì chỉ cần gõ email của người khác là
        // khoá vĩnh viễn email đó. verifiedAt: null trong where để nếu có
        // request song song vừa verify xong thì updateMany trả count = 0
        // thay vì cướp mất alias đã verify.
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

      // Dọn các email chưa verify khác của user (đổi email giữa chừng) để
      // /onboarding chỉ còn đúng 1 email đang chờ.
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
    // MB8: https universal link khi PUBLIC_LINK_ORIGIN set, scheme khi local.
    const verifyLink = buildOnboardingVerifyLink(alias.id, token);

    await sendEmailVerificationEmail({ to: canonicalEmail, verifyLink });

    return NextResponse.json({ redactedValue });
  } catch (err) {
    if (err instanceof AliasTakenError) {
      return NextResponse.json(
        { error: "Email này đã được dùng cho một tài khoản VeyaPay khác." },
        { status: 409 },
      );
    }
    // P2002 = có request song song vừa tạo đúng (type, blindIndex) này.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return NextResponse.json(
        { error: "Email này vừa được dùng cho một tài khoản khác." },
        { status: 409 },
      );
    }
    console.error(
      "POST /api/aliases/email/start-verification failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json(
      { error: "Không gửi được email xác thực, thử lại." },
      { status: 500 },
    );
  }
}
