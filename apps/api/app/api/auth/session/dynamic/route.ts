import { NextRequest, NextResponse } from "next/server";
import { verifyDynamicAccessToken, DynamicJwtError } from "@/lib/dynamicJwt";
import {
  resolveVerifiedCredentials,
  DynamicCredentialError,
} from "@/lib/dynamicUserApi";
import {
  pickCanonicalEoa,
  pickExternalAddress,
  deriveProvenProviders,
  resolveProvenProvider,
} from "@/lib/dynamicCredential";
import {
  provisionDynamicUser,
  OwnerMismatchError,
  AddressConflictError,
} from "@/lib/dynamicProvision";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
} from "@/lib/session";
import type { AuthProvider } from "@prisma/client";
import { isCircleMscaOwnedBy } from "@/lib/circleAccountAddress";

// POST: login/signup qua Dynamic (D-011 Phase 3). Luồng:
//  1. VERIFY Dynamic access token (RS256/JWKS + iss/aud/exp/scope) — không trust.
//  2. Rút canonical embedded EOA từ verified_credentials + chốt provider theo BẰNG
//     CHỨNG trong JWT (KHÔNG tin body.provider — Phase 4A). subject = Dynamic sub
//     cho MỌI provider; external_wallet còn cần verified external credential.
//  3. BẮT BUỘC mscaAddress == địa chỉ Circle MSCA suy ra từ canonicalEoa
//     (CREATE2 cục bộ). Dynamic đã xác thực identity + embedded EOA nên login
//     không bắt user ký lại một owner-proof dư thừa.
//  4. provisionDynamicUser: idempotent + race-safe, tạo/khôi phục User +
//     AuthIdentity + canonical EOA + primary MSCA trong 1 transaction.
//  5. Phát session cookie.
//
// KHÔNG có phone/email ở luồng này (chỉ sub + địa chỉ ví public). KHÔNG log token/PII.

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const ALLOWED_PROVIDERS: readonly AuthProvider[] = [
  "google",
  "email_otp",
  "external_wallet",
];

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const accessToken =
      typeof body?.accessToken === "string" ? body.accessToken : null;
    const mscaRaw = typeof body?.mscaAddress === "string" ? body.mscaAddress : null;
    const providerRaw = typeof body?.provider === "string" ? body.provider : null;

    if (!mscaRaw || !ADDRESS_REGEX.test(mscaRaw)) {
      return NextResponse.json(
        { error: "Địa chỉ smart account không hợp lệ." },
        { status: 400 },
      );
    }
    // provider chỉ là HINT (client khai) để phân biệt khi nhiều credential. Sai
    // enum ⇒ 400; còn tính hợp lệ thực sự phải khớp BẰNG CHỨNG trong JWT (dưới).
    if (providerRaw !== null && !ALLOWED_PROVIDERS.includes(providerRaw as AuthProvider)) {
      return NextResponse.json(
        { error: "Provider không hợp lệ." },
        { status: 400 },
      );
    }
    const providerHint =
      providerRaw !== null ? (providerRaw as AuthProvider) : null;
    const mscaAddress = mscaRaw.toLowerCase();

    // 1. Verify Dynamic access token.
    let identity;
    try {
      identity = await verifyDynamicAccessToken(accessToken);
    } catch (err) {
      if (err instanceof DynamicJwtError) {
        const status = err.code === "config_missing" ? 500 : 401;
        return NextResponse.json(
          { error: "Xác thực Dynamic thất bại.", code: err.code },
          { status },
        );
      }
      throw err;
    }

    // 2. Nạp verified credentials. Token thật bị minify ⇒ lấy từ Dynamic API (keyed
    // theo sub đã verify, xác thực bằng server token). Token đầy đủ dùng mảng JWT.
    let credentials;
    try {
      credentials = await resolveVerifiedCredentials(identity);
    } catch (err) {
      if (err instanceof DynamicCredentialError) {
        const status =
          err.code === "config_missing" ? 500 : err.code === "api_error" ? 502 : 401;
        return NextResponse.json(
          { error: "Không nạp được thông tin ví từ Dynamic.", code: err.code },
          { status },
        );
      }
      throw err;
    }

    // Canonical EOA + subject. KHÓA = Dynamic sub cho MỌI provider;
    // external wallet chỉ là linked credential, không thay khóa identity.
    const canonicalEoa = pickCanonicalEoa(credentials);
    if (!canonicalEoa) {
      return NextResponse.json(
        { error: "JWT Dynamic thiếu embedded EOA (canonical signer)." },
        { status: 422 },
      );
    }
    const dynamicSubject = identity.subject;

    // 2b. PROVIDER PROVENANCE (Phase 4A): chốt provider theo BẰNG CHỨNG trong JWT,
    // KHÔNG tin body.provider. Client không thể khai google thành email_otp (hoặc
    // ngược lại) mà không có verified credential tương ứng.
    const proven = deriveProvenProviders(credentials);
    if (proven.size === 0) {
      return NextResponse.json(
        {
          error:
            "JWT Dynamic không chứng minh phương thức đăng nhập nào được hỗ trợ.",
        },
        { status: 422 },
      );
    }
    const provider = resolveProvenProvider(providerHint, proven);
    if (!provider) {
      // hint có nhưng không có bằng chứng ⇒ 422 (spoof); không hint + nhiều
      // credential ⇒ 400 (cần chỉ định để phân biệt).
      if (providerHint !== null) {
        return NextResponse.json(
          { error: "Phương thức đăng nhập không có bằng chứng trong JWT Dynamic." },
          { status: 422 },
        );
      }
      return NextResponse.json(
        { error: "Cần chỉ định phương thức đăng nhập (nhiều credential đã liên kết)." },
        { status: 400 },
      );
    }

    // external_wallet: ví ngoài là LINKED credential (không phải khóa user). Đã
    // được deriveProvenProviders xác nhận có; rút lại địa chỉ để ghi linked credential.
    let externalAddress: string | undefined;
    if (provider === "external_wallet") {
      const external = pickExternalAddress(credentials);
      if (!external) {
        return NextResponse.json(
          { error: "JWT Dynamic thiếu ví ngoài đã xác thực cho provider external_wallet." },
          { status: 422 },
        );
      }
      externalAddress = external;
    }

    // 3. Client không được tự chọn smart account. Canonical EOA lấy từ
    // verified credentials của Dynamic; phép CREATE2 phải suy ra đúng MSCA.
    if (!isCircleMscaOwnedBy(mscaAddress, canonicalEoa)) {
      return NextResponse.json(
        { error: "Địa chỉ smart account không thuộc về ví đã đăng nhập." },
        { status: 401 },
      );
    }

    // 4. Provision idempotent + race-safe. Restore đối chiếu owner (fix #3) + chỉ
    // nhận identity còn canLogin (fix #4).
    let user;
    try {
      ({ user } = await provisionDynamicUser({
        provider,
        dynamicSubject,
        canonicalEoa,
        mscaAddress,
        externalAddress,
      }));
    } catch (err) {
      // Owner đã xác thực khác dữ liệu đã lưu, hoặc address đã gắn user khác ⇒ 409.
      if (err instanceof OwnerMismatchError || err instanceof AddressConflictError) {
        return NextResponse.json({ error: err.message }, { status: 409 });
      }
      throw err;
    }

    // 5. Session. Địa chỉ trong session = primary MSCA (địa chỉ nhận).
    const token = await createSessionToken({
      userId: user.id,
      smartAccountAddress: user.smartAccountAddress,
    });

    const response = NextResponse.json({
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        smartAccountAddress: user.smartAccountAddress,
      },
    });
    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
    });
    return response;
  } catch (err) {
    console.error("POST /api/auth/session/dynamic failed:", err);
    return NextResponse.json(
      {
        error: "Không tạo được session, thử lại.",
        // Keep production responses generic; local development needs the real
        // failure to distinguish DB/session configuration from wallet proof.
        ...(process.env.NODE_ENV !== "production" && {
          detail: err instanceof Error ? err.message : String(err),
        }),
      },
      { status: 500 },
    );
  }
}
