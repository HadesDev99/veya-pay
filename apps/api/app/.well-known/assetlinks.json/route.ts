
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const fingerprints = (process.env.ANDROID_CERT_SHA256 ?? "")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter((value) => /^[A-F0-9:]{95}$/.test(value));
  if (fingerprints.length === 0) {
    return NextResponse.json(
      { error: "assetlinks is not configured" },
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
