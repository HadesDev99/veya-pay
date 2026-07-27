// iOS Universal Links verification file, phục vụ tại
// GET /.well-known/apple-app-site-association (S2 — bản iOS của
// assetlinks.json, xem app/.well-known/assetlinks.json/route.ts).
//
// Vì sao cần: link claim trong email mang token. Nếu chỉ có custom scheme
// veyapay:// thì bất kỳ app nào cũng khai được scheme đó, cài lên cùng máy là
// nuốt được token rồi chạy tiếp /verify-recipient -> /authorize và rút escrow
// về ví của nó. Universal Link buộc iOS kiểm tra file này trên chính domain và
// chỉ trao link cho app có đúng appID đã ký — scheme không có bước đó.
//
// Env-driven để không phải rebuild image khi đổi Team ID:
// - APPLE_APP_ID: "<TeamID>.<bundleId>", ví dụ ABCDE12345.xyz.veyapay.mobilespike.
//   Team ID lấy ở developer.apple.com > Membership details, hoặc
//   `eas credentials -p ios` (dòng Apple Team ID). Nhiều app ID cách nhau dấu
//   phẩy. Thiếu/sai định dạng -> 404, iOS bỏ qua universal link, deep link
//   scheme veyapay:// vẫn chạy như cũ (fail mềm, không vỡ demo).
//
// Yêu cầu của Apple mà route này phải giữ: path KHÔNG có đuôi .json,
// content-type application/json, phục vụ qua https, không redirect.

import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Team ID Apple: đúng 10 ký tự chữ HOA/số. Bundle id: reverse-DNS.
const APP_ID_REGEX = /^[A-Z0-9]{10}\.[A-Za-z0-9][A-Za-z0-9.-]*$/;

export async function GET() {
  const appIDs = (process.env.APPLE_APP_ID ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => APP_ID_REGEX.test(value));
  if (appIDs.length === 0) {
    return NextResponse.json(
      { error: "apple-app-site-association chưa cấu hình" },
      { status: 404 },
    );
  }
  return NextResponse.json(
    {
      applinks: {
        details: [
          {
            appIDs,
            // Chỉ 2 nhánh có deep link thật. KHÔNG mở rộng ra "/*": mọi path
            // khác của API phải ở lại browser.
            // comment: ASCII-only cho chắc — file này do hạ tầng Apple fetch và
            // parse, không phải người đọc.
            components: [
              { "/": "/claim/*", comment: "claim escrow from email link" },
              { "/": "/onboarding*", comment: "email verification at onboarding" },
            ],
          },
        ],
      },
    },
    {
      headers: {
        "content-type": "application/json",
        "cache-control": "public, max-age=300",
      },
    },
  );
}
