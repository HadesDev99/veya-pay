// MB4: claim flow — người nhận (đã đăng nhập email OTP + có smart account
// VeyaPay qua WalletProvider) nhận USDC từ escrow. Port ĐÚNG hợp đồng API mà
// backend đang cung cấp (KHÔNG đổi route/schema backend nào). Mobile dùng
// smart account Circle đã bridge từ Dynamic embedded EOA để ký owner proof.
//
// PHÁT HIỆN QUAN TRỌNG (đọc trước khi đổi code này) — "settle" KHÔNG PHẢI 1
// userOp mà client tự ký + sendCalls. Đọc kỹ
// apps/api/app/api/claims/[id]/authorize/route.ts + apps/api/lib/verifier.ts +
// apps/api/lib/walletProof.ts: recipient chỉ ký 1 MESSAGE (personal message qua
// account.signMessage, CÙNG cơ chế EIP-1271 apps/mobile/lib/dynamicSession.ts dùng
// cho session exchange), KHÔNG PHẢI ký/gửi transaction. Server verify chữ ký
// đó (verifyMessage, ERC-6492-aware) rồi TỰ ký EIP-712 ClaimAuthorization bằng
// verifier key + TỰ submit claim() onchain bằng relayer key riêng (2 key tách
// biệt, verifier không giữ tiền — docs/SECURITY_PRIVACY.md §2). Route
// /authorize trả thẳng settlementTxHash trong response HTTP, KHÔNG trả lại
// calldata/chữ ký verifier cho client tự dựng userOp — expose chữ ký đó cho
// client là đổi bề mặt API backend mà route hiện tại không cung cấp.
//
// Vậy: authorizeClaim() dưới đây làm ĐỦ cả "authorize" lẫn "settle" trong 1
// lần gọi HTTP. KHÔNG có hàm settleClaim()/sendCalls riêng — cố tách thêm 1
// hàm hoặc 1 userOp chỉ để khớp chữ trong đề bài sẽ tạo ra 1 bước KHÔNG tồn
// tại trong API thật (và không thể tồn tại nếu không đổi route /authorize).
// Luồng settle dùng owner proof của mobile và relayer API.
//
// Các endpoint dùng (đều PUBLIC — không cần cookie session VeyaPay, khác hẳn
// apps/mobile/lib/send.ts của M3/M4 gửi tiền):
//   - GET  /api/claims/:id                  — thông tin claim (đã redact).
//   - POST /api/claims/:id/verify-recipient — {token} (từ link email / deep
//     link ?token=) -> {recipientAuthToken}: chứng minh đã mở đúng lời mời.
//   - POST /api/claims/:id/wallet-challenge — {address} -> {message, nonce}.
//   - POST /api/claims/:id/authorize        — {recipientAuthToken,
//     recipientAddress, walletProof} -> {ok, settlementTxHash}.

import type { Address, Hex } from 'viem';
import type { ToCircleSmartAccountReturnType } from '@circle-fin/modular-wallets-core';

import { apiFetch } from './api';

export type ClaimStatus = 'awaiting_deposit' | 'pending' | 'claimed' | 'expired' | 'refunded';

export interface ClaimData {
  status: ClaimStatus;
  amountAtomic: string;
  aliasType: 'email' | 'phone';
  /** 'a***@domain.com' — KHÔNG BAO GIỜ là email thật (SPEC.md §5). */
  redactedAlias: string;
  /** ISO string (claimPayment.expiresAt.toISOString() phía server). */
  expiresAt: string;
  settlementTxHash: Hex | null;
  chainClaimId: Hex;
}

/** GET /api/claims/:id — public, không cần session. 404 -> ApiError thân
 * thiện "Không tìm thấy claim." (xem apps/mobile/lib/api.ts), đúng cho trường hợp
 * id không tồn tại (vd test qua deep link với id giả). */
export async function fetchClaim(id: string): Promise<ClaimData> {
  return apiFetch<ClaimData>(`/api/claims/${id}`);
}

/** Cùng điều kiện "isExpired" mobile claim flow dùng: status đã
 * "expired" HOẶC còn "pending" nhưng expiresAt đã qua (server chưa kịp cron
 * update — hackathon chưa có automation, xem SPEC.md M5). */
export function isClaimExpired(claim: ClaimData): boolean {
  return (
    claim.status === 'expired' ||
    (claim.status === 'pending' && new Date(claim.expiresAt).getTime() <= Date.now())
  );
}

/** '25000000' (atomic, 6 decimals) -> '25.00'. BigInt only (CLAUDE.md
 * convention), khớp formatUsdcAmount của mobile claim flow. */
export function formatUsdcAmount(amountAtomic: string): string {
  const atomic = BigInt(amountAtomic);
  const whole = atomic / BigInt(1_000_000);
  const frac = (atomic % BigInt(1_000_000)).toString().padStart(6, '0').slice(0, 2);
  return `${whole.toString()}.${frac}`;
}

/**
 * POST /api/claims/:id/verify-recipient — xác thực token từ link email/deep
 * link (?token=), trả recipientAuthToken (TTL 10 phút, xem
 * apps/api/lib/claims.ts signRecipientAuthToken) cho bước authorizeClaim. KHÔNG
 * cần đăng nhập — chỉ cần đúng token (chứng minh đã mở đúng hộp thư).
 */
export async function verifyRecipient(id: string, token: string): Promise<string> {
  const data = await apiFetch<{ recipientAuthToken: string }>(
    `/api/claims/${id}/verify-recipient`,
    { method: 'POST', body: JSON.stringify({ token }) },
  );
  return data.recipientAuthToken;
}

interface WalletChallengeResponse {
  message: string;
  nonce: string;
  expiresAt: number;
}

export interface AuthorizeResult {
  settlementTxHash: Hex;
}

/**
 * Bước cuối: xin challenge cho ĐÚNG địa chỉ smart account đang đăng nhập
 * (wallet-challenge, nonce dùng-1-lần bind claimId+address), ký bằng
 * account.signMessage (EIP-1271, owner Dynamic embedded EOA ký dưới nền —
 * cùng cơ chế apps/mobile/lib/dynamicSession.ts), rồi POST /authorize. Server
 * verify chữ ký + tự relay claim() onchain (xem "PHÁT HIỆN QUAN TRỌNG" ở đầu
 * file) — trả thẳng settlementTxHash, KHÔNG cần bước sendCalls/userOp riêng.
 *
 * Idempotent, an toàn để retry: nếu claim đã "claimed" (kể cả do lần gọi
 * trước), server short-circuit trả lại CÙNG settlementTxHash thay vì ký/relay
 * lại (xem route /authorize, đúng bất biến CLAUDE.md "settle đúng 1 lần").
 */
export async function authorizeClaim(params: {
  id: string;
  recipientAuthToken: string;
  account: ToCircleSmartAccountReturnType;
}): Promise<AuthorizeResult> {
  const address = params.account.address as Address;

  const challenge = await apiFetch<WalletChallengeResponse>(
    `/api/claims/${params.id}/wallet-challenge`,
    { method: 'POST', body: JSON.stringify({ address }) },
  );
  const signature = await params.account.signMessage({ message: challenge.message });

  const data = await apiFetch<{ ok: boolean; settlementTxHash: Hex }>(
    `/api/claims/${params.id}/authorize`,
    {
      method: 'POST',
      body: JSON.stringify({
        recipientAuthToken: params.recipientAuthToken,
        recipientAddress: address,
        walletProof: { nonce: challenge.nonce, signature },
      }),
    },
  );
  return { settlementTxHash: data.settlementTxHash };
}

/**
 * So khớp MỀM — KHÔNG PHẢI ranh giới bảo mật thật — giữa email đang đăng nhập
 * và redactedAlias của claim ('a***@domain.com', xem redact() trong
 * apps/api/lib/claims.ts: chỉ giữ ký tự đầu local-part + domain, phần còn lại đã
 * che vĩnh viễn theo SPEC.md §5). Dùng để cảnh báo UX "có vẻ sai email", KHÔNG
 * chặn cứng: ranh giới bảo mật thật là token (?token=, verifyRecipient) + chữ
 * ký sở hữu ví (authorizeClaim). redactedAlias không đủ dữ liệu để khẳng định
 * chắc chắn 2 email trùng nhau (có thể trùng ký tự đầu + domain nhưng khác
 * email thật).
 */
export function emailLooksMismatched(loggedInEmail: string, redactedAlias: string): boolean {
  const at = redactedAlias.indexOf('@');
  if (at <= 0) return false; // '***' hoặc format lạ — không đủ dữ liệu, đừng cảnh báo nhầm.
  const expectedFirstChar = redactedAlias[0]?.toLowerCase();
  const expectedDomain = redactedAlias.slice(at + 1).toLowerCase();

  const actual = loggedInEmail.trim().toLowerCase();
  const actualAt = actual.indexOf('@');
  if (actualAt <= 0) return false;

  return actual[0] !== expectedFirstChar || actual.slice(actualAt + 1) !== expectedDomain;
}
