// Server-only. Provisioning idempotent + concurrency-safe cho login Dynamic
// (D-011 Phase 3). Map 1 Dynamic user (đã xác thực qua JWT + verified embedded
// EOA, với MSCA được backend kiểm tra bằng CREATE2) sang đúng 1 VeyaPay user,
// tạo/khôi phục canonical EOA signer +
// primary MSCA (Circle) trong 1 transaction.
//
// BẤT BIẾN (theo review Phase 3):
//  - KHÓA USER = Dynamic `sub` (opaque, ổn định qua MỌI method: google/email_otp/
//    external_wallet). 1 Dynamic user ↔ 1 VeyaPay user — KHÔNG fragment. Khóa này
//    được thực thi ở DB bằng `User.dynamicUserId @unique` (độc lập provider) ⇒ 2
//    request đồng thời cùng sub nhưng KHÁC provider vẫn chỉ 1 bên tạo được User,
//    bên kia P2002 (finding #2). Địa chỉ ví ngoài chỉ là linked credential
//    (Wallet kind=external_eoa), KHÔNG phải khóa.
//  - Restore chỉ nhận credential còn `canLogin` (identity bị tắt KHÔNG đăng nhập được).
//  - Restore PHẢI đối chiếu canonical EOA + primary MSCA vừa chứng minh khớp dữ
//    liệu đã lưu; lệch ⇒ REJECT (đổi signer/primary là flow migration riêng, không
//    âm thầm ở đây).
//  - KHÔNG merge 2 user theo PII. Fresh login trùng sub ⇒ KHÔI PHỤC, không tạo
//    smart account thứ 2.
//  - canControlFunds LUÔN false (CHECK DB #6). Backend không giữ key, không ký thay.
//  - Caller PHẢI truyền address đã lowercase + đã kiểm tra từ JWT verified và
//    phép suy MSCA từ canonical EOA. Hàm này KHÔNG tự tin address client khai.

import { Prisma, type AuthProvider } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export interface ProvisionInput {
  /** Method login (google | email_otp | external_wallet). */
  provider: AuthProvider;
  /** Dynamic `sub` — KHÓA USER (opaque, mọi provider). Server lấy từ JWT đã verify. */
  dynamicSubject: string;
  /** Canonical EOA signer (Dynamic embedded EOA) — đã lowercase. */
  canonicalEoa: string;
  /** Primary receive Circle MSCA — đã lowercase, đã kiểm tra từ canonical EOA. */
  mscaAddress: string;
  /** external_wallet: địa chỉ ví ngoài đã Dynamic attest (lowercase) — linked credential. */
  externalAddress?: string;
  /** Tên hiển thị khởi tạo (không PII). Mặc định derive từ MSCA. */
  displayName?: string;
}

export interface ProvisionResult {
  user: {
    id: string;
    username: string | null;
    displayName: string;
    smartAccountAddress: string;
  };
  /** true nếu vừa tạo mới, false nếu khôi phục user sẵn có (idempotent). */
  created: boolean;
}

/** Owner (EOA/MSCA) vừa xác thực KHÔNG khớp dữ liệu đã lưu của user ⇒ từ chối. */
export class OwnerMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OwnerMismatchError";
  }
}

/** Địa chỉ ví (EOA/MSCA) đã active trên user KHÁC ⇒ không link chéo được. */
export class AddressConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AddressConflictError";
  }
}

const ADDRESS_REGEX = /^0x[a-f0-9]{40}$/;

/** P2002 (unique violation) có đụng cột `field` không. Postgres trả `meta.target`
 *  là mảng tên cột (đôi khi là tên constraint string) — kiểm cả 2 dạng. */
function p2002TargetIncludes(
  err: Prisma.PrismaClientKnownRequestError,
  field: string,
): boolean {
  const target = err.meta?.target;
  if (Array.isArray(target)) return target.includes(field);
  if (typeof target === "string") return target.includes(field);
  return false;
}

function assertLowerAddress(label: string, value: string): void {
  if (!ADDRESS_REGEX.test(value)) {
    throw new Error(
      `${label} phải là địa chỉ EVM lowercase hợp lệ (0x + 40 hex). Caller phải canonicalize trước.`,
    );
  }
}

interface RestoredUser {
  user: ProvisionResult["user"];
  canonicalEoa: string | null;
  mscaAddress: string | null;
}

/** Tìm user theo Dynamic sub qua AuthIdentity còn `canLogin` + chưa revoke, kèm
 *  canonical EOA + primary MSCA đang active để đối chiếu owner. */
async function restoreBySubject(subject: string): Promise<RestoredUser | null> {
  const identity = await prisma.authIdentity.findFirst({
    where: { subject, canLogin: true, revokedAt: null },
    select: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          smartAccountAddress: true,
          wallets: {
            where: { revokedAt: null },
            select: { address: true, isCanonicalSigner: true, isPrimaryReceive: true },
          },
        },
      },
    },
  });
  if (!identity) return null;
  const { wallets, ...user } = identity.user;
  return {
    user,
    canonicalEoa: wallets.find((w) => w.isCanonicalSigner)?.address ?? null,
    mscaAddress: wallets.find((w) => w.isPrimaryReceive)?.address ?? null,
  };
}

/** Đối chiếu owner vừa xác thực với dữ liệu đã lưu; lệch ⇒ ném OwnerMismatchError. */
function assertOwnerMatches(
  restored: RestoredUser,
  provenEoa: string,
  provenMsca: string,
): void {
  if (restored.canonicalEoa !== null && restored.canonicalEoa !== provenEoa) {
    throw new OwnerMismatchError(
      "Canonical EOA vừa xác thực khác signer đã lưu — đổi signer cần flow migration riêng.",
    );
  }
  if (restored.mscaAddress !== null && restored.mscaAddress !== provenMsca) {
    throw new OwnerMismatchError(
      "Smart account vừa xác thực khác primary receive đã lưu — không đổi âm thầm.",
    );
  }
}

/**
 * Idempotent + race-safe. Trả về VeyaPay user cho Dynamic sub đã xác thực.
 * KHÔNG bao giờ tạo smart account thứ 2 cho cùng sub. Concurrency: 2 request
 * fresh-login cùng sub ⇒ đúng 1 tạo được (unique constraints), bên thua bắt P2002
 * rồi đọc lại (kèm đối chiếu owner).
 */
export async function provisionDynamicUser(
  input: ProvisionInput,
): Promise<ProvisionResult> {
  const subject = input.dynamicSubject.trim();
  if (subject === "") throw new Error("dynamicSubject rỗng — không provision được.");
  const canonicalEoa = input.canonicalEoa.toLowerCase();
  const mscaAddress = input.mscaAddress.toLowerCase();
  assertLowerAddress("canonicalEoa", canonicalEoa);
  assertLowerAddress("mscaAddress", mscaAddress);
  if (canonicalEoa === mscaAddress) {
    throw new Error("canonicalEoa và mscaAddress không được trùng (signer ≠ smart account).");
  }

  let externalAddress: string | null = null;
  if (input.provider === "external_wallet") {
    if (!input.externalAddress) {
      throw new Error("provider external_wallet cần externalAddress (linked credential).");
    }
    externalAddress = input.externalAddress.toLowerCase();
    assertLowerAddress("externalAddress", externalAddress);
    if (externalAddress === canonicalEoa || externalAddress === mscaAddress) {
      throw new Error("externalAddress không được trùng canonical EOA / MSCA.");
    }
  }

  const displayName =
    input.displayName?.trim() || `Người dùng ${mscaAddress.slice(0, 6)}`;

  // Fast path: đã có credential còn hiệu lực ⇒ đối chiếu owner rồi khôi phục.
  const existing = await restoreBySubject(subject);
  if (existing) {
    assertOwnerMatches(existing, canonicalEoa, mscaAddress);
    return { user: existing.user, created: false };
  }

  try {
    const createdUser = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        // dynamicUserId = Dynamic sub, @unique độc lập provider ⇒ race 2 provider
        // khác nhau cùng sub chỉ 1 bên tạo được User, bên kia P2002 (finding #2).
        data: { displayName, smartAccountAddress: mscaAddress, dynamicUserId: subject },
        select: {
          id: true,
          username: true,
          displayName: true,
          smartAccountAddress: true,
        },
      });

      await tx.authIdentity.create({
        data: {
          userId: user.id,
          provider: input.provider,
          subject, // Dynamic sub — khóa user
          canLogin: true,
          verifiedAt: new Date(),
        },
      });

      // Canonical EOA signer (dynamic_eoa, isCanonicalSigner). Là signer, KHÔNG
      // phải địa chỉ nhận.
      const eoaWallet = await tx.wallet.create({
        data: {
          userId: user.id,
          kind: "dynamic_eoa",
          address: canonicalEoa,
          isCanonicalSigner: true,
          verifiedAt: new Date(),
        },
        select: { id: true },
      });

      // Primary MSCA (Circle): địa chỉ nhận. signerWalletId trỏ canonical EOA
      // (composite FK ép CÙNG userId — finding #5). canControlFunds=false (CHECK #6).
      await tx.wallet.create({
        data: {
          userId: user.id,
          kind: "circle_msca",
          address: mscaAddress,
          signerWalletId: eoaWallet.id,
          isPrimaryReceive: true,
          verifiedAt: new Date(),
        },
      });

      // external_wallet: ghi ví ngoài như linked credential (external_eoa). KHÔNG
      // là signer, KHÔNG primary receive, KHÔNG control funds.
      if (externalAddress) {
        await tx.wallet.create({
          data: {
            userId: user.id,
            kind: "external_eoa",
            address: externalAddress,
            verifiedAt: new Date(),
          },
        });
      }

      return user;
    });
    return { user: createdUser, created: true };
  } catch (err) {
    // Race hoặc address đụng user khác. Unique constraint ⇒ P2002.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const raced = await restoreBySubject(subject);
      if (raced) {
        // Bên khác vừa tạo user CÙNG sub ⇒ đối chiếu owner rồi trả về.
        assertOwnerMatches(raced, canonicalEoa, mscaAddress);
        return { user: raced.user, created: false };
      }
      // restoreBySubject rỗng nhưng vẫn P2002 trên dynamicUserId ⇒ Dynamic user này
      // ĐÃ tồn tại nhưng identity còn hiệu lực đăng nhập không có (bị revoke/disable).
      // KHÔNG tạo user thứ 2 cho cùng sub (finding #2) ⇒ từ chối rõ ràng.
      if (p2002TargetIncludes(err, "dynamicUserId")) {
        throw new OwnerMismatchError(
          "Tài khoản Dynamic này đã tồn tại nhưng phương thức đăng nhập bị vô hiệu hoá.",
        );
      }
      // Còn lại ⇒ EOA/MSCA/external address đã active ở user khác.
      throw new AddressConflictError(
        "Địa chỉ ví đã gắn user khác — không thể link chéo (anti-takeover).",
      );
    }
    throw err;
  }
}
