import { NextRequest, NextResponse } from "next/server";
import { createAuthChallenge } from "@/lib/session";

// POST: phát 1 challenge ngắn hạn (HMAC-signed, không lưu DB) ràng buộc theo
// smartAccountAddress client khai. Client phải ký challenge.message bằng
// chính passkey của address đó rồi gửi lại /api/auth/session để đổi lấy
// session, xem route.ts cùng thư mục cha. Không có phone/email ở đây nên
// không vi phạm bất biến PII (SPEC.md §5).

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const address = typeof body?.address === "string" ? body.address : null;

    if (!address || !ADDRESS_REGEX.test(address)) {
      return NextResponse.json(
        { error: "Địa chỉ smart account không hợp lệ." },
        { status: 400 },
      );
    }

    const { challenge, message } = await createAuthChallenge(address);

    return NextResponse.json({ challenge, message });
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : "Không tạo được challenge đăng nhập.";
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
