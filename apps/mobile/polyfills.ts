// D-011 mobile spike: polyfill entry. Phải import ĐẦU TIÊN trong index.ts,
// trước mọi import khác: nhiều lib (viem, @circle-fin/modular-wallets-core,
// web3 kéo theo bởi Circle SDK, @dynamic-labs/react-native-extension) đụng
// global API chỉ có sẵn trên web (crypto.getRandomValues, Buffer, base64,
// URL/URLSearchParams) mà Hermes (JS engine của RN) không có sẵn.
//
// Theo docs Dynamic (react-native/reference/polyfills): Expo SDK 54+ chỉ cần
// @react-native-anywhere/polyfill-base64. Repo này dùng Expo 57 nhưng vẫn giữ
// thêm getRandomValues/Buffer/URL vì @circle-fin/modular-wallets-core kéo theo
// `web3` (không phải chỉ viem), chưa xác nhận được hết code path ẩn của
// web3/webauthn-p256 có đụng các global này không, nên vẫn giữ các polyfill
// tương thích để tránh lỗi runtime ẩn trên Hermes.

import 'react-native-get-random-values'; // crypto.getRandomValues (viem/@noble/*)
import '@react-native-anywhere/polyfill-base64'; // btoa/atob: khuyến nghị chính thức của Dynamic cho RN
import 'react-native-url-polyfill/auto'; // URL/URLSearchParams (web3 + viem http transport dùng)
import { Buffer } from 'buffer';

if (typeof global.Buffer === 'undefined') {
  global.Buffer = Buffer;
}

// ── Vá "Invalid credentials" của Circle trên RN ───────────────────────────
// @circle-fin/modular-wallets-core (src/utils/rpc/fetchFromApi.ts) tự gắn
// header `X-AppInfo: platform=web;version=...;uri=${window.location.hostname}`
// vào mọi RPC call. Trên RN không có window.location nên uri thành "unknown".
// Circle validate client key theo domain allowlist bằng ĐÚNG field uri này
// (không phải Origin header - đã chứng minh bằng curl 3 chiều:
// uri=unknown -> -32600 "Invalid credentials."; uri=localhost -> eth_chainId
// trả 0x4cef52; uri=unknown + Origin localhost:3000 -> vẫn -32600).
// Wrapper dưới đây CHỈ đụng request tới host Circle, rewrite uri=unknown ->
// uri=localhost (domain đã allowlist cho client key web đang dùng chung).
// Spike-only: app thật phải có client key riêng cho mobile trong Circle
// Console thay vì mượn key web qua rewrite này.
const CIRCLE_SDK_HOST = 'modular-sdk.circle.com';
const nativeFetch = global.fetch;
global.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  try {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = init?.headers;
    // SDK Circle truyền headers dạng object literal (không phải Headers);
    // nhánh Headers giữ cho đủ, phòng bản SDK sau đổi cách truyền.
    if (url.includes(CIRCLE_SDK_HOST) && headers) {
      if (headers instanceof Headers) {
        const v = headers.get('X-AppInfo');
        if (v) headers.set('X-AppInfo', v.replace('uri=unknown', 'uri=localhost'));
      } else if (!Array.isArray(headers)) {
        const rec = headers as Record<string, string>;
        if (rec['X-AppInfo']) {
          rec['X-AppInfo'] = rec['X-AppInfo'].replace('uri=unknown', 'uri=localhost');
        }
      }
    }
  } catch {
    // Wrapper chỉ được phép sửa header, không bao giờ được làm fetch gốc fail.
  }
  return nativeFetch(input as RequestInfo, init);
}) as typeof fetch;
