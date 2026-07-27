// Polyfill PHẢI import đầu tiên (xem apps/mobile/polyfills.ts), trước cả
// expo-router/entry: nhiều lib (viem, Circle SDK, Dynamic RN extension) đụng
// global API (crypto.getRandomValues, Buffer, base64, URL) mà Hermes không có
// sẵn. expo-router/entry tự đăng ký root component trỏ vào app/_layout.tsx
// (KHÔNG còn dùng registerRootComponent(App) thủ công như spike cũ).
import './polyfills';
import 'expo-router/entry';
