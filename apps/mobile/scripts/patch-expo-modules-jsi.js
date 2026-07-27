#!/usr/bin/env node
// Postinstall: tái áp patch 1 dòng cho bug Swift thật trong expo-modules-jsi
// trên combo Expo SDK 57 / Xcode 26.3 (xem README mục "Known native constraint").
// npm install ghi đè node_modules/ nên patch không persist qua lần cài lại;
// script này chạy sau mỗi `npm install` (khai báo ở package.json "postinstall")
// để tự vá lại, no-op nếu file đã vá rồi, không bao giờ làm postinstall fail
// (một patch thiếu không nên chặn cả team cài dependency).
//
// Lỗi gốc: node_modules/expo-modules-jsi/apple/Sources/ExpoModulesJSI/Coding/
// JavaScriptCodable+Date.swift dùng `abs(milliseconds)` trên kiểu Double,
// Swift 26.3 không tự suy luận được overload -> "type of expression is
// ambiguous without a type annotation". Fix: đổi sang `.magnitude` (cùng ngữ
// nghĩa cho Double, không cần suy luận overload).

const fs = require('fs');
const path = require('path');

const TARGET = path.join(
  __dirname,
  '..',
  'node_modules',
  'expo-modules-jsi',
  'apple',
  'Sources',
  'ExpoModulesJSI',
  'Coding',
  'JavaScriptCodable+Date.swift',
);

const BROKEN =
  'guard milliseconds.isFinite, abs(milliseconds) <= maxJavaScriptDateMilliseconds else {';
const FIXED =
  'guard milliseconds.isFinite, milliseconds.magnitude <= maxJavaScriptDateMilliseconds else {';

function main() {
  try {
    if (!fs.existsSync(TARGET)) {
      // Bình thường nếu chưa `npx expo prebuild -p ios` / chưa cài trên máy
      // này (không có node_modules cho iOS), hoặc package đã lên version mới
      // đã fix. Không phải lỗi, không chặn postinstall.
      console.log(
        '[patch-expo-modules-jsi] Không thấy file (bỏ qua, có thể chưa prebuild iOS hoặc package đã tự fix): ' +
          TARGET,
      );
      return;
    }

    const content = fs.readFileSync(TARGET, 'utf8');

    if (content.includes(FIXED) && !content.includes(BROKEN)) {
      console.log('[patch-expo-modules-jsi] Đã vá từ trước, no-op.');
      return;
    }

    if (!content.includes(BROKEN)) {
      console.warn(
        '[patch-expo-modules-jsi] Không tìm thấy dòng lỗi mong đợi trong file, bỏ qua patch. ' +
          'Có thể bản expo-modules-jsi mới đã đổi nội dung file này. Nếu native build fail với lỗi Swift ' +
          '"type of expression is ambiguous" trong JavaScriptCodable+Date.swift, kiểm tra thủ công. File: ' +
          TARGET,
      );
      return;
    }

    const patched = content.split(BROKEN).join(FIXED);
    fs.writeFileSync(TARGET, patched, 'utf8');
    console.log('[patch-expo-modules-jsi] Đã vá xong: ' + TARGET);
  } catch (err) {
    // Không bao giờ để lỗi ở đây làm fail cả `npm install` của team.
    console.warn('[patch-expo-modules-jsi] Bỏ qua do lỗi không mong đợi khi patch: ' + String(err));
  }
}

main();
