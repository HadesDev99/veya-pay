// D-011 mobile spike: Dynamic client singleton cho React Native.
//
// QUAN TRỌNG: gói RN chính thức
// là `@dynamic-labs/client` + `@dynamic-labs/react-native-extension` +
// `@dynamic-labs/viem-extension`, KHÁC với `@dynamic-labs-sdk/client` /
// `@dynamic-labs-sdk/evm` của SDK browser cũ. Kiến trúc mobile dùng client +
// .extend(...), không dùng Provider/hook-per-action của browser SDK.
//
// appOrigin: KHÔNG chỉ là giá trị định danh dev server như docs quickstart mô
// tả. Đọc source `manifestModule.js` + `react-native-extension/index.js`
// theo source SDK thấy webview ẩn của Dynamic dùng
// đúng giá trị này làm `aud` của JWT mint ra. Vì backend kiểm tra
// DYNAMIC_JWT_AUDIENCE, appOrigin phải là origin của API chứ không phải origin
// của Metro dev server.
//
// Bằng chứng (live-verify 22/07, log thật, không phải suy luận): lúc
// appOrigin còn để http://localhost:8081, app login xong, WalletProvider gọi
// endpoint session Dynamic và backend trả 401 (devserver.log).
// Log này xác nhận lỗi audience. Giá trị hiện lấy từ EXPO_PUBLIC_API_URL để
// cùng một cấu hình điều khiển cả API base URL lẫn audience.
//
// Side-effect đã kiểm tra (không suy đoán): grep
// node_modules/@dynamic-labs/{client,react-native-extension} chỉ thấy
// appOrigin được ghi vào `manifest.appOrigin` cho webview đọc lúc mint JWT,
// không thấy dùng cho deep link/redirect callback nào khác trong SDK. Spike
// chỉ dùng email OTP (không OAuth/social login) nên chưa phát hiện tác dụng
// phụ nào khác ngoài aud; nếu sau này thêm luồng dùng redirect/deep link,
// kiểm tra lại giả định này trước.
//
// Production thật sẽ cần domain thật + allowlist trên dashboard Dynamic
// (Security -> Allowed Origins).

import { createClient } from '@dynamic-labs/client';
import { ReactNativeExtension } from '@dynamic-labs/react-native-extension';
import { ViemExtension } from '@dynamic-labs/viem-extension';
import { arcTestnet } from 'viem/chains';

export const DYNAMIC_ENVIRONMENT_ID = process.env.EXPO_PUBLIC_DYNAMIC_ENVIRONMENT_ID ?? '';
export const APP_ORIGIN = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000').replace(
  /\/+$/,
  '',
);

// FIX (test tay lần 1): bridge sang Circle fail với lỗi thật từ webview Dynamic
// (webview.dynamicauth.com/4.93.0): {"rejectionReason":{"message":"Chain is
// required to create a V3 wallet"}}. Nguyên nhân: đọc source
// node_modules/@dynamic-labs/viem-extension/.../createWalletClientForDynamic.js
// thì trước khi dùng `chain` ta truyền, hàm LUÔN await
// `walletRequestChannel.request('getNetwork', { wallet })` sang webview trước
// (không điều kiện); webview không tự biết Arc Testnet (chain lạ, không nằm
// trong danh sách EVM network Dynamic hỗ trợ sẵn) nên request đó reject luôn,
// trước khi code kịp dùng `chain` do ta truyền. Docs Dynamic RN
// (react-native/chains/adding-custom-networks.mdx) xác nhận: network không hỗ
// trợ sẵn phải khai báo qua `evmNetworks` trong ClientProps, merge thêm vào
// dashboard chứ không thay thế. Khai báo ở đây (client-side, chỉ ảnh hưởng
// app RN này) thay vì sửa dashboard.
//
// Số liệu lấy nguyên từ viem/chains arcTestnet (không tự chế): id 5042002,
// nativeCurrency USDC/18 decimals (đúng native gas token của Arc Testnet, khác
// USDC ERC-20 thật 6 decimals mà VeyaPay thanh toán, xem apps/mobile/circle.ts).
const arcTestnetEvmNetwork = {
  chainId: arcTestnet.id,
  networkId: arcTestnet.id,
  name: arcTestnet.name,
  nativeCurrency: {
    name: arcTestnet.nativeCurrency.name,
    symbol: arcTestnet.nativeCurrency.symbol,
    decimals: arcTestnet.nativeCurrency.decimals,
  },
  rpcUrls: [...arcTestnet.rpcUrls.default.http],
  blockExplorerUrls: [arcTestnet.blockExplorers.default.url],
  // iconUrls là field bắt buộc của type EvmNetwork dù không ảnh hưởng
  // ký/bridge (chỉ Dynamic dùng để vẽ UI network-picker của họ). Data URI cố
  // định để không phụ thuộc CDN ngoài (tránh 404), cosmetic-only, spike chưa
  // cần icon thật.
  iconUrls: [
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%232775CA'/%3E%3C/svg%3E",
  ],
};

export const dynamicClient = createClient({
  environmentId: DYNAMIC_ENVIRONMENT_ID,
  appName: 'VeyaPay',
  evmNetworks: [arcTestnetEvmNetwork],
})
  // appOrigin thuộc ReactNativeExtensionProps, KHÔNG phải ClientProps: ví dụ
  // trong docs quickstart (createClient({..., appOrigin})) không khớp type
  // thật của SDK 4.93.0 (bắt tsc --noEmit mới lộ ra).
  .extend(ReactNativeExtension({ appOrigin: APP_ORIGIN }))
  .extend(ViemExtension());
