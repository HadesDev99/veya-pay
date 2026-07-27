// Module resolve hook để `node --test` hiểu alias `@/…` của tsconfig.
//
// Vì sao cần: các file lib/ dùng alias `@/lib/…` (quy ước repo, next/tsc hiểu
// sẵn) nhưng Node thì không — chạy unit test trực tiếp sẽ ERR_MODULE_NOT_FOUND.
// Trước đây loader này được viết tay vào scratchpad mỗi lần chạy (xem header
// lib/dynamicProvision.test.ts); commit vào repo để test chạy lại được y hệt.
//
// Dùng:
//   cd apps/api && node --test --experimental-strip-types \
//     --loader ./scripts/alias-loader.mjs lib/<tên>.test.ts
//
// Chỉ phục vụ test. KHÔNG dính dáng gì tới `next build` (Next tự đọc tsconfig
// paths) và không được import từ code chạy thật.

import { pathToFileURL } from "node:url";

// cwd luôn là apps/api khi chạy test (khớp baseUrl của tsconfig).
const PROJECT_ROOT = pathToFileURL(`${process.cwd()}/`).href;

export function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    // '@/lib/claims' -> '<root>/lib/claims.ts'. Node cần đuôi file tường minh.
    return nextResolve(`${PROJECT_ROOT}${specifier.slice(2)}.ts`, context);
  }
  return nextResolve(specifier, context);
}
