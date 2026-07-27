// Android App Links verification file, phục vụ tại
// GET /.well-known/assetlinks.json (MB8 universal links).
//
// Env-driven để không phải rebuild image khi đổi fingerprint:
// - ANDROID_PACKAGE_NAME: applicationId của APK (mặc định khớp
//   apps/mobile/app.json android.package)
// - ANDROID_CERT_SHA256: SHA256 cert fingerprint từ `eas credentials -p android`,
//   nhiều fingerprint cách nhau dấu phẩy. Thiếu → 404 (autoVerify fail mềm,
//   deep link scheme veyapay:// vẫn hoạt động).

import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const fingerprints = (process.env.ANDROID_CERT_SHA256 ?? "")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter((value) => /^[A-F0-9:]{95}$/.test(value));
  if (fingerprints.length === 0) {
    return NextResponse.json(
      { error: "assetlinks chưa cấu hình" },
      { status: 404 },
    );
  }
  const packageName =
    process.env.ANDROID_PACKAGE_NAME ?? "xyz.veyapay.mobilespike";
  return NextResponse.json(
    [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: packageName,
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ],
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
