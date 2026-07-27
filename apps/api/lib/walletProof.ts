// Server-only. Chứng minh sở hữu ví cho F4/M4: người nhận (claim) hoặc user
// (link ví trong /settings/wallets) ký 1 message do server phát, server đối
// chiếu địa chỉ. KHÔNG bao giờ giữ key ví — chỉ verify chữ ký.
//
// Chấp nhận 3 loại ví: EOA thường, Circle MSCA (kể cả CHƯA deploy — đường claim
// của mobile), và smart account đã deploy theo cấu hình khác (ERC-1271 onchain).
// Chi tiết + lý do thứ tự nhánh: xem verifyWalletProofSignature ở cuối file.
//
// CHỐNG REPLAY (bất biến F4): nonce phát 1 lần, dùng-1-lần (xoá khi consume),
// TTL ngắn, message bind (purpose + ref = claimId|userId + address). Cùng chữ
// ký không dùng lại được cho claim/ref khác. Lưu in-memory theo nonce (KHÔNG
// đổi schema DB, giống agentNotes) — chấp nhận mất khi restart (single container
// hackathon); khi đó user chỉ cần ký lại, không vỡ bảo mật.

import { createPublicClient, getAddress, http, type Address, type Hex } from "viem";
import { arcTestnet } from "viem/chains";
import { isCircleMscaOwnedBy } from "@/lib/circleAccountAddress";
import { recoverCircleOwnerSignature } from "@/lib/circleOwnerSignature";

export type ProofPurpose = "claim" | "link";

const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 phút — thừa cho connect + ký.

// Bind proof vào đúng chain + app để chống replay xuyên chain / xuyên dApp:
// chữ ký ký trên Arc cho VeyaPay không dùng lại được ở chain/app khác.
const PROOF_CHAIN_ID = arcTestnet.id; // 5042002
const PROOF_DOMAIN = "veyapay";

interface StoredChallenge {
  purpose: ProofPurpose;
  ref: string; // claimId (claim) hoặc userId (link)
  address: string; // lowercased
  nonce: string;
  expiresAt: number;
}

const globalForProof = globalThis as unknown as {
  walletProofChallenges?: Map<string, StoredChallenge>;
};
const store: Map<string, StoredChallenge> = globalForProof.walletProofChallenges ?? new Map();
if (!globalForProof.walletProofChallenges) {
  globalForProof.walletProofChallenges = store;
}

function sweep(now: number): void {
  const expired: string[] = [];
  store.forEach((value, key) => {
    if (value.expiresAt <= now) expired.push(key);
  });
  expired.forEach((key) => store.delete(key));
}

function randomNonce(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let hex = "0x";
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0");
  return hex;
}

/** Message người dùng ký. Deterministic để server dựng lại y hệt khi verify.
 * Con người đọc được (personal_sign hiện rõ mục đích + ref + address). */
export function buildProofMessage(c: {
  purpose: ProofPurpose;
  ref: string;
  address: string;
  nonce: string;
  expiresAt: number;
}): string {
  return [
    "VeyaPay — chứng minh sở hữu ví",
    `domain: ${PROOF_DOMAIN}`,
    `chainId: ${PROOF_CHAIN_ID}`,
    `purpose: ${c.purpose}`,
    `ref: ${c.ref}`,
    `address: ${c.address.toLowerCase()}`,
    `nonce: ${c.nonce}`,
    `expires: ${c.expiresAt}`,
  ].join("\n");
}

/** Phát 1 challenge (nonce dùng-1-lần) cho (purpose, ref, address). Trả message
 * để client ký + nonce để gửi kèm khi verify. */
export function issueWalletChallenge(params: {
  purpose: ProofPurpose;
  ref: string;
  address: string;
}): { message: string; nonce: string; expiresAt: number } {
  const now = Date.now();
  sweep(now);
  const address = getAddress(params.address); // validate + checksum, ném nếu sai
  const nonce = randomNonce();
  const expiresAt = now + CHALLENGE_TTL_MS;
  store.set(nonce, {
    purpose: params.purpose,
    ref: params.ref,
    address: address.toLowerCase(),
    nonce,
    expiresAt,
  });
  const message = buildProofMessage({
    purpose: params.purpose,
    ref: params.ref,
    address,
    nonce,
    expiresAt,
  });
  return { message, nonce, expiresAt };
}

/** Consume-once + verify. Trả true chỉ khi: nonce tồn tại (chưa dùng), khớp
 * (purpose, ref, address), chưa hết hạn, và chữ ký chứng minh được sở hữu
 * address (verifyWalletProofSignature — EOA / Circle MSCA / ERC-1271 onchain).
 * Luôn xoá nonce (dù pass hay fail) để không thử lại nhiều lần. */
export async function consumeWalletProof(params: {
  purpose: ProofPurpose;
  ref: string;
  address: string;
  nonce: string;
  signature: string;
}): Promise<boolean> {
  const now = Date.now();
  const entry = store.get(params.nonce);
  // Consume-once: xoá ngay bất kể kết quả.
  if (entry) store.delete(params.nonce);
  if (!entry) return false;
  if (entry.expiresAt <= now) return false;
  if (entry.purpose !== params.purpose) return false;
  if (entry.ref !== params.ref) return false;

  let candidate: string;
  try {
    candidate = getAddress(params.address).toLowerCase();
  } catch {
    return false;
  }
  if (entry.address !== candidate) return false;

  const message = buildProofMessage({
    purpose: entry.purpose,
    ref: entry.ref,
    address: entry.address,
    nonce: entry.nonce,
    expiresAt: entry.expiresAt,
  });

  const method = await verifyWalletProofSignature({
    address: entry.address,
    message,
    signature: params.signature,
  });
  if (method === null) {
    console.warn(
      `[walletProof] TỪ CHỐI purpose=${entry.purpose} ref=${entry.ref} address=${entry.address}`,
    );
    return false;
  }
  console.info(
    `[walletProof] OK method=${method} purpose=${entry.purpose} ref=${entry.ref} address=${entry.address}`,
  );
  return true;
}

/** Nhánh nào đã chấp nhận chữ ký. CHỈ để log/debug phía server, KHÔNG trả ra client. */
export type WalletProofMethod = "eoa" | "circle_msca" | "onchain_1271";

/**
 * Chứng minh `address` sở hữu chữ ký trên `message`. Trả tên nhánh đã chấp nhận,
 * hoặc null nếu KHÔNG chứng minh được. Thuần (không đụng store/nonce) để test
 * được; `consumeWalletProof` mới là chỗ ràng buộc nonce/purpose/ref/expiry.
 *
 * BA nhánh, rẻ + cục bộ trước, RPC sau cùng:
 *
 *  1. EOA thường (ví ngoài, F4): recover personal_sign, PHẢI bằng địa chỉ khai.
 *
 *  2. Circle MSCA, KỂ CẢ CHƯA DEPLOY (đường claim của mobile). Client ký qua
 *     toCircleSmartAccount().signMessage() ⇒ owner EOA ký trên replay-safe hash
 *     của MSCA. Ở đây recover owner theo cả 3 dạng ký rồi ĐÒI
 *     computeCircleMscaAddress(owner) == địa chỉ khai.
 *     VÌ SAO KHÔNG DÙNG verifyMessage CHO CA NÀY:
 *       - MSCA chưa deploy: ERC-6492 chỉ kích hoạt khi truyền factory+factoryData,
 *         mà viem verifyMessage ở đây không có ⇒ luôn false.
 *       - MSCA đã deploy: shim `sign` của mobile (apps/mobile/circle.ts) trả về
 *         personal_sign trên digest, nhưng wrapEoaSignature của SDK Circle chỉ
 *         gắn cờ "đã bọc EIP-191" (v+32) cho đường userOp; đường ERC-1271 giữ
 *         v=27/28 nghĩa là "ký thẳng digest". Plugin vì thế recover trên digest
 *         raw, ra địa chỉ khác owner ⇒ isValidSignature trả 0xffffffff.
 *     Ràng buộc địa chỉ derive là chứng minh sở hữu ĐẦY ĐỦ (xem
 *     lib/circleAccountAddress.ts): attacker giữ EOA A chỉ derive ra MSCA(A),
 *     muốn qua mặt với địa chỉ V của nạn nhân thì phải tìm preimage của CREATE2
 *     ⇒ bất khả thi. Ký bừa cũng chỉ recover ra owner ngẫu nhiên, không nhắm
 *     được vào V.
 *
 *  3. Fallback onchain: smart account ĐÃ deploy dùng cấu hình khác (không khớp
 *     công thức Circle), vd passkey/WebAuthn owner của bản web. Lỗi RPC ⇒ trả
 *     null (fail-closed), KHÔNG ném ra ngoài làm route trả 500.
 */
export async function verifyWalletProofSignature(params: {
  address: string;
  message: string;
  signature: string;
}): Promise<WalletProofMethod | null> {
  let declared: string;
  try {
    declared = getAddress(params.address).toLowerCase();
  } catch {
    return null; // địa chỉ khai không hợp lệ — fail closed.
  }
  const signature = params.signature as Hex;

  // Gỡ vỏ ERC-6492 (nếu có) + recover 1 chữ ký ECDSA trên 3 hash khả dĩ. Nhánh
  // `plain` = recover personal_sign(message), tức CHÍNH là phép thử của EOA
  // thường ⇒ 1 lần gọi phục vụ cả nhánh 1 lẫn nhánh 2.
  const recovered = await recoverCircleOwnerSignature({
    mscaAddress: declared as Address,
    message: params.message,
    signature,
  });

  // 1. EOA thường: BẮT BUỘC địa chỉ recover == địa chỉ khai.
  if (recovered.plain !== null && recovered.plain === declared) return "eoa";

  // 2. Circle MSCA: BẮT BUỘC địa chỉ derive từ owner recover == địa chỉ khai.
  // Không có nhánh nào chỉ cần "chữ ký hợp lệ".
  for (const owner of [recovered.replaySafe, recovered.prefixedReplaySafe, recovered.plain]) {
    if (owner !== null && isCircleMscaOwnedBy(declared, owner)) return "circle_msca";
  }

  // 3. Fallback onchain (ERC-1271 cho account đã deploy, cấu hình ngoài Circle).
  const rpcUrl = process.env.ARC_TESTNET_RPC;
  if (!rpcUrl) {
    console.warn(
      `[walletProof] cục bộ không khớp và thiếu ARC_TESTNET_RPC ⇒ bỏ qua fallback onchain; address=${declared}`,
    );
    return null;
  }
  console.warn(
    `[walletProof] cục bộ không khớp, thử onchain; address=${declared} recovered=${JSON.stringify(recovered)}`,
  );
  try {
    const publicClient = createPublicClient({ chain: arcTestnet, transport: http(rpcUrl) });
    const ok = await publicClient.verifyMessage({
      address: getAddress(declared) as Address,
      message: params.message,
      signature,
    });
    return ok ? "onchain_1271" : null;
  } catch (err) {
    // RPC hỏng KHÔNG được biến thành 500 ở route — chứng minh thất bại là đủ.
    console.warn(
      `[walletProof] fallback onchain lỗi RPC: ${err instanceof Error ? err.message : "unknown"}`,
    );
    return null;
  }
}
