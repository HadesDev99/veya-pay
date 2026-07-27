// Server-only. Rút địa chỉ ví từ verified_credentials của Dynamic JWT ĐÃ VERIFY.
// Chỉ xử lý dữ liệu ví (địa chỉ public onchain) — KHÔNG chạm email/oauth PII.
//
//  - canonical EOA = ví embedded do Dynamic quản lý (có embeddedWalletId). Đây là
//    signer canonical cho MỌI identity, kể cả user login bằng ví ngoài
//    (AUTH_WALLET_SPEC "Canonical identity and wallet").
//  - external address = ví Web3 người dùng tự kết nối (không có embeddedWalletId).
//    Dùng làm subject cho provider external_wallet.

import type { AuthProvider } from "@prisma/client";
import type { DynamicVerifiedCredential } from "@/lib/dynamicJwt";

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

function normalizeEvm(address: string | null): string | null {
  if (!address || !ADDRESS_REGEX.test(address)) return null;
  return address.toLowerCase();
}

/** Canonical Dynamic embedded EOA (lowercase) hoặc null nếu không có.
 *  Ưu tiên credential có embeddedWalletId (định danh chắc chắn ví Dynamic WaaS);
 *  fallback nhận diện qua walletProvider === "embeddedWallet" — credential của
 *  chính ví embedded (nhất là khi nạp từ Dynamic API) có thể không kèm
 *  embeddedWalletId. Cả 2 nguồn credential đều do Dynamic attest (JWT đã verify
 *  hoặc Dynamic API xác thực bằng server token), KHÔNG phải client khai ⇒
 *  walletProvider là tín hiệu tin cậy. */
export function pickCanonicalEoa(
  credentials: DynamicVerifiedCredential[],
): string | null {
  for (const c of credentials) {
    if (c.embeddedWalletId) {
      const addr = normalizeEvm(c.address);
      if (addr) return addr;
    }
  }
  for (const c of credentials) {
    if (isEmbeddedWallet(c)) {
      const addr = normalizeEvm(c.address);
      if (addr) return addr;
    }
  }
  return null;
}

/** Ví có phải embedded (Dynamic WaaS) không — signer canonical, KHÔNG phải ví
 *  ngoài. Nhận diện qua embeddedWalletId HOẶC walletProvider === embeddedWallet. */
function isEmbeddedWallet(c: DynamicVerifiedCredential): boolean {
  return Boolean(c.embeddedWalletId) || c.walletProvider === "embeddedWallet";
}

/** Địa chỉ ví ngoài đã Dynamic attest (lowercase) hoặc null. Ví KHÔNG embedded
 *  (không phải Dynamic WaaS) và có địa chỉ EVM hợp lệ. */
export function pickExternalAddress(
  credentials: DynamicVerifiedCredential[],
): string | null {
  for (const c of credentials) {
    if (!isEmbeddedWallet(c)) {
      const addr = normalizeEvm(c.address);
      if (addr) return addr;
    }
  }
  return null;
}

// ─── Provider provenance (Phase 4A) ─────────────────────────────────────────
// KHÔNG tin provider client khai. Phương thức đăng nhập PHẢI được chứng minh bằng
// verified_credentials trong JWT ĐÃ VERIFY. Hàm dưới rút tập provider có bằng
// chứng; route chỉ ghi AuthIdentity với provider nằm trong tập này.
//
// Bằng chứng theo `format` của credential (docs Dynamic "Distinguishing Login
// Methods"):
//   - google        ⇐ format=oauth  + oauthProvider=google
//   - email_otp      ⇐ format=email
//   - external_wallet⇐ ví blockchain KHÔNG embedded (ví người dùng tự kết nối)
// Ví embedded (Dynamic WaaS) là signer canonical, KHÔNG tính là "phương thức đăng
// nhập" — mọi identity đều có nó nên nó không phân biệt được provider.

/** Tập AuthProvider (google | email_otp | external_wallet) được JWT chứng minh. */
export function deriveProvenProviders(
  credentials: DynamicVerifiedCredential[],
): Set<AuthProvider> {
  const proven = new Set<AuthProvider>();
  for (const c of credentials) {
    const format = c.format;
    if (format === "oauth" && c.oauthProvider === "google") {
      proven.add("google");
    } else if (format === "email") {
      proven.add("email_otp");
    } else if (
      // Ví ngoài: format blockchain (hoặc thiếu format nhưng có address ví) +
      // KHÔNG embedded + địa chỉ EVM hợp lệ.
      (format === "blockchain" || format === null) &&
      !isEmbeddedWallet(c) &&
      normalizeEvm(c.address) !== null
    ) {
      proven.add("external_wallet");
    }
  }
  return proven;
}

/**
 * Chốt provider sẽ ghi: chỉ chấp nhận nếu ĐÃ được JWT chứng minh (anti-spoof).
 *  - hint (client khai) chỉ để phân biệt khi user có nhiều credential; KHÔNG bao
 *    giờ bịa ra provider không có bằng chứng.
 *  - hint có nhưng không có bằng chứng ⇒ null (route trả 422).
 *  - không hint + đúng 1 provider có bằng chứng ⇒ suy ra provider đó.
 *  - không hint + nhiều provider ⇒ null (route trả 400, cần chỉ định).
 */
export function resolveProvenProvider(
  hint: AuthProvider | null,
  proven: Set<AuthProvider>,
): AuthProvider | null {
  if (hint !== null) {
    return proven.has(hint) ? hint : null;
  }
  if (proven.size === 1) {
    return proven.values().next().value ?? null;
  }
  return null;
}
