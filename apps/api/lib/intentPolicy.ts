// D-012 — CHỐT CHẶN cho backend signer. Server-only, KHÔNG import từ client.
//
// Bất biến CLAUDE.md: "Backend được ký/gửi transaction theo D-012, nhưng chỉ cho
// authenticated intent đã bind đủ user/operation/destination/token/amount/chain/
// expiry/idempotency và call allowlist; tuyệt đối không có arbitrary signing
// endpoint."
//
// File này là NƠI DUY NHẤT định nghĩa "backend được phép ký cái gì". Mọi thứ đi
// qua lib/serviceSigner.ts phải qua assertAllowlistedCall ở đây trước.
//
// LUẬT KHÔNG ĐƯỢC PHÁ:
//  1. KHÔNG có hàm nào trong file này nhận calldata / message / typed-data tự do
//     từ caller. Chỉ nhận (target, selector) rời rạc và so với allowlist tĩnh.
//     Thêm một hàm kiểu `signArbitrary(data)` = biến VeyaPay thành arbitrary
//     signing endpoint.
//  2. Allowlist là hằng số trong code, KHÔNG đọc từ request/DB, và so khớp bằng
//     SELECTOR tính từ ABI tĩnh chứ không bằng tên hàm dạng string: tên hàm chỉ
//     là nhãn ở tầng TypeScript, thứ thật sự đi lên chain là 4 byte đầu calldata.
//  3. idempotencyKey do SERVER derive (deriveIdempotencyKey), KHÔNG bao giờ
//     nhận từ client — client tự chọn key = tự mở khoá replay.
//  4. Mọi kiểm tra fail-closed: sai/thiếu/không rõ ⇒ throw PolicyError.

import { getAbiItem, toFunctionSelector, type Address, type Hex } from "viem";
import { arcTestnet } from "viem/chains";
import { claimEscrowAbi, getEscrowAddress, getUsdcAddress } from "@/lib/claims";

export type IntentOperation =
  | "claim_refund"
  | "claim_settle"
  | "direct_transfer"
  | "claim_deposit";

/** Intent đã được validate: bind đủ user + operation + đích + token + số tiền +
 * chain + hạn + idempotency. Không có field nào chứa PII (email/phone/alias) —
 * chỉ id, địa chỉ onchain và số atomic. */
export interface AuthorizedIntent {
  userId: string;
  operation: IntentOperation;
  sourceAddress: Address;
  destinationAddress: Address;
  tokenAddress: Address;
  amountAtomic: string;
  chainId: number;
  expiresAtUnix: number;
  idempotencyKey: string;
  /** Khoá nghiệp vụ (ClaimPayment.id) — cuid vô nghĩa, an toàn để log. */
  ref: string;
}

export type PolicyErrorCode =
  | "chain_mismatch"
  | "source_mismatch"
  | "destination_mismatch"
  | "amount_mismatch"
  | "token_mismatch"
  | "expired_intent"
  | "not_allowlisted";

export class PolicyError extends Error {
  readonly code: PolicyErrorCode;

  constructor(code: PolicyErrorCode, message: string) {
    super(message);
    this.name = "PolicyError";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Call allowlist
// ---------------------------------------------------------------------------

/** Tên hàm ClaimEscrow backend được phép gọi. KHÔNG có hàm admin/rút tiền nào ở
 * đây — contract cũng không có, và allowlist này là lớp chặn thứ hai.
 *
 * Danh sách này chỉ là ĐẦU VÀO để tính selector ngay bên dưới; thứ được so khớp
 * lúc chạy là selector, không phải chuỗi tên. */
const ESCROW_FUNCTION_NAMES = ["createClaim", "claim", "refundExpired"] as const;

/** Selector 4 byte (keccak của signature) tính TỪ ABI TĨNH trong lib/claims.ts.
 * Tính một lần lúc load module: ABI là hằng số biên dịch, không phụ thuộc env,
 * nên sai lệch ABI↔allowlist nổ ngay lúc khởi động chứ không đợi tới lúc ký. */
const ESCROW_SELECTORS: ReadonlySet<Hex> = new Set(
  ESCROW_FUNCTION_NAMES.map((name) =>
    toFunctionSelector(getAbiItem({ abi: claimEscrowAbi, name })),
  ),
);

// USDC (transfer/approve) ĐÃ BỊ GỠ khỏi allowlist active ở Phase A: không route
// nào của backend signer cần gọi ERC-20 trực tiếp, mà một allowlist "để dành"
// đúng nghĩa là một lỗ hổng ngồi chờ. Khi Phase B thật sự cần (vd direct
// transfer do backend ký), thêm lại KÈM binding args: selector transfer phải đi
// cùng assert args[0] === intent.destinationAddress và args[1] === số atomic của
// intent — cho qua selector mà không bind args = backend ký chuyển tiền đi đâu
// cũng được (xem OPERATION_SPECS trong lib/serviceSigner.ts).

/** Chặn mọi call không nằm trong allowlist (target + selector). Địa chỉ và
 * selector so sánh lowercase để không phụ thuộc casing. Throw PolicyError
 * 'not_allowlisted' cho MỌI trường hợp không khớp — không có nhánh "cho qua
 * nếu không chắc". */
export function assertAllowlistedCall(target: Address, selector: Hex): void {
  if (target.toLowerCase() !== getEscrowAddress().toLowerCase()) {
    throw new PolicyError(
      "not_allowlisted",
      "Địa chỉ hợp đồng đích không nằm trong allowlist D-012.",
    );
  }

  if (!ESCROW_SELECTORS.has(selector.toLowerCase() as Hex)) {
    throw new PolicyError(
      "not_allowlisted",
      `Selector '${selector}' không nằm trong allowlist của ClaimEscrow.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Validate intent
// ---------------------------------------------------------------------------

/** Sự thật lấy từ session đã verify (cookie HMAC) — KHÔNG từ request body. */
export interface IntentSessionFacts {
  userId: string;
  smartAccountAddress: string;
}

/** Sự thật lấy từ DB — KHÔNG từ request body. Client chỉ được phép "khẳng định
 * lại" các giá trị này; lệch một ly là từ chối. */
export interface IntentDbFacts {
  destinationAddress: string;
  amountAtomic: string;
}

/** Intent client gửi lên. KHÔNG có idempotencyKey (server derive) và KHÔNG có
 * userId (lấy từ session). */
export interface RequestedIntent {
  operation: IntentOperation;
  sourceAddress: string;
  destinationAddress: string;
  tokenAddress: string;
  amountAtomic: string;
  chainId: number;
  expiresAtUnix: number;
  ref: string;
}

/** Cửa sổ sống tối đa của một intent (giây). Ngắn để chữ ký/ý định không nằm
 * chờ lâu rồi bị dùng lại ở thời điểm hoàn cảnh đã khác. */
export const INTENT_MAX_TTL_SECONDS = 120;

/** Kiểm tra intent theo đúng thứ tự: chain → source → destination → amount →
 * token → expiry. Trả về intent đã chuẩn hoá (địa chỉ lowercase) CHƯA có
 * idempotencyKey; caller gọi deriveIdempotencyKey để hoàn tất.
 *
 * `nowUnix` tách ra tham số để unit test tất định, mặc định là giờ hệ thống. */
export function validateIntent(
  session: IntentSessionFacts,
  requested: RequestedIntent,
  dbFacts: IntentDbFacts,
  nowUnix: number = Math.floor(Date.now() / 1000),
): Omit<AuthorizedIntent, "idempotencyKey"> {
  if (requested.chainId !== arcTestnet.id) {
    throw new PolicyError(
      "chain_mismatch",
      `Intent phải ở Arc Testnet (chainId ${arcTestnet.id}).`,
    );
  }

  const source = requested.sourceAddress.toLowerCase();
  if (source !== session.smartAccountAddress.toLowerCase()) {
    throw new PolicyError(
      "source_mismatch",
      "Nguồn của intent không khớp smart account trong phiên đăng nhập.",
    );
  }

  const destination = requested.destinationAddress.toLowerCase();
  if (destination !== dbFacts.destinationAddress.toLowerCase()) {
    throw new PolicyError(
      "destination_mismatch",
      "Đích của intent không khớp dữ liệu đã ghi nhận.",
    );
  }

  // So sánh dạng string atomic (USDC 6 decimals) — KHÔNG parse float, KHÔNG
  // so sánh BigInt-normalized: '100' và '0100' là hai thứ khác nhau về canonical
  // form, ta chỉ chấp nhận đúng chuỗi DB đang giữ.
  if (requested.amountAtomic !== dbFacts.amountAtomic) {
    throw new PolicyError("amount_mismatch", "Số tiền của intent không khớp dữ liệu đã ghi nhận.");
  }

  const token = requested.tokenAddress.toLowerCase();
  if (token !== getUsdcAddress().toLowerCase()) {
    throw new PolicyError("token_mismatch", "Intent chỉ hỗ trợ token USDC đã cấu hình.");
  }

  // Hạn phải ở tương lai VÀ không quá xa (chống intent "sống mãi").
  if (
    !Number.isFinite(requested.expiresAtUnix) ||
    requested.expiresAtUnix <= nowUnix ||
    requested.expiresAtUnix > nowUnix + INTENT_MAX_TTL_SECONDS
  ) {
    throw new PolicyError(
      "expired_intent",
      `Hạn của intent phải nằm trong ${INTENT_MAX_TTL_SECONDS} giây tới.`,
    );
  }

  return {
    userId: session.userId,
    operation: requested.operation,
    sourceAddress: source as Address,
    destinationAddress: destination as Address,
    tokenAddress: token as Address,
    amountAtomic: requested.amountAtomic,
    chainId: requested.chainId,
    expiresAtUnix: requested.expiresAtUnix,
    ref: requested.ref,
  };
}

// ---------------------------------------------------------------------------
// Idempotency key (SERVER derive)
// ---------------------------------------------------------------------------

/** Các field quyết định "đây có phải cùng một hành động không". Cố tình KHÔNG
 * gồm expiresAtUnix: hai lần bấm cách nhau vài giây có hạn khác nhau nhưng vẫn
 * là cùng một hành động ⇒ phải ra cùng key thì single-flight mới chặn được.
 *
 * Lưu ý phạm vi: key này CHỈ để nhận diện + khoá single-flight (lib/intentLock.ts),
 * KHÔNG phải bản ghi dedup bền. Không có bảng nào lưu "key này đã dùng rồi", nên
 * gọi lại sau khi khoá nhả vẫn đi tiếp — chặn double-spend thật nằm ở reconcile
 * onchain trước khi ký + compare-and-set trên DB sau khi ký. */
export type IdempotencyKeyInput = Pick<
  AuthorizedIntent,
  "operation" | "userId" | "ref" | "amountAtomic" | "destinationAddress" | "chainId"
>;

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error(
      "Thiếu SESSION_SECRET trong env — không derive được idempotency key. Xem apps/api/.env.example.",
    );
  }
  return secret;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Domain separation: SESSION_SECRET còn keyed cho session token (lib/session.ts)
 * và có thể cho HMAC khác về sau. Prefix cố định này đảm bảo cùng một secret
 * nhưng khác mục đích thì không bao giờ ra cùng digest — không có chuyện một
 * chuỗi ở miền khác vô tình trùng canonical string của intent. Đổi prefix =
 * đổi toàn bộ key đang lưu hành, nên phải bump "v1" chứ đừng sửa tại chỗ. */
const IDEMPOTENCY_DOMAIN = "veyapay-intent-idempotency-v1|";

/** Chuỗi canonical đưa vào HMAC. Tất định theo nội dung nghiệp vụ, địa chỉ
 * lowercase để casing không sinh ra key khác. */
function canonicalIntentString(input: IdempotencyKeyInput): string {
  return [
    IDEMPOTENCY_DOMAIN + input.operation,
    input.userId,
    input.ref,
    input.amountAtomic,
    input.destinationAddress.toLowerCase(),
    String(input.chainId),
  ].join("|");
}

/** HMAC-SHA256(canonical) keyed bằng SESSION_SECRET, hex.
 *
 * SERVER derive — KHÔNG nhận idempotencyKey từ client. Nếu client tự chọn key
 * thì nó chỉ cần đổi key là gọi lại được cùng một hành động ⇒ mất hoàn toàn
 * chống double-spend. Keyed (HMAC) chứ không phải hash trần để client không tự
 * tính trước được key của người khác.
 *
 * Dùng Web Crypto giống lib/session.ts (chạy được cả Node lẫn Edge runtime). */
export async function deriveIdempotencyKey(input: IdempotencyKeyInput): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(getSessionSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(canonicalIntentString(input)),
  );
  return bytesToHex(new Uint8Array(signature));
}
