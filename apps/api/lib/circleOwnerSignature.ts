import {
  concatHex,
  encodeAbiParameters,
  encodePacked,
  hashMessage,
  keccak256,
  pad,
  parseErc6492Signature,
  recoverAddress,
  type Address,
  type Hex,
} from "viem";
import { isCircleMscaOwnedBy } from "@/lib/circleAccountAddress";

// Circle Weighted WebAuthn Multisig plugin constants used by the MSCA's
// replay-safe message hash (the signature returned by signMessage is an EOA
// signature over this hash, not an ERC-1271 signature over the plain message).
const CIRCLE_PLUGIN = "0x0000000C984AFf541D6cE86Bb697e68ec57873C8" as Address;
const DOMAIN_TYPE =
  "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract,bytes32 salt)";
const MODULE_TYPE = "CircleWeightedWebauthnMultisigMessage(bytes32 hash)";
const NAME = "Weighted Multisig Webauthn Plugin";
const VERSION = "1.0.0";

function circleReplaySafeHash(params: {
  address: Address;
  chainId: bigint;
  message: string;
}): Hex {
  const domainSeparator = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "bytes32" },
      ],
      [
        keccak256(encodePacked(["string"], [DOMAIN_TYPE])),
        keccak256(encodePacked(["string"], [NAME])),
        keccak256(encodePacked(["string"], [VERSION])),
        params.chainId,
        CIRCLE_PLUGIN,
        pad(params.address, { dir: "right" }),
      ],
    ),
  );
  const structHash = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }],
      [keccak256(encodePacked(["string"], [MODULE_TYPE])), hashMessage(params.message)],
    ),
  );
  return keccak256(concatHex(["0x1901", domainSeparator, structHash]));
}

/** CHỈ dùng cho test: dựng đúng replay-safe hash mà Circle MSCA ký, để test tự
 *  tạo được chữ ký giống hệt client thật mà không cần chạy SDK Circle. */
export function circleReplaySafeHashForTest(params: {
  address: Address;
  message: string;
}): Hex {
  return circleReplaySafeHash({
    address: params.address,
    chainId: ARC_CHAIN_ID,
    message: params.message,
  });
}

export type CircleOwnerProofResult =
  | { ok: true }
  | {
      ok: false;
      /** address_binding = MSCA client khai KHÔNG phải smart account của canonical
       *  EOA; signature = chữ ký không phải do canonical EOA tạo. */
      reason: "address_binding" | "signature";
      /** CHỈ để log phía server, KHÔNG trả ra client (rò thông tin recover). */
      recovered: RecoveredOwnerAddresses;
    };

/**
 * Owner-proof đầy đủ cho luồng đăng nhập Dynamic. HAI ràng buộc, thiếu cái nào
 * cũng fail:
 *
 *  1. RÀNG BUỘC ĐỊA CHỈ (bắt buộc): `mscaAddress` do client khai phải ĐÚNG BẰNG
 *     địa chỉ Circle MSCA suy ra từ `canonicalEoa` (canonical EOA lấy từ verified
 *     credentials của Dynamic, KHÔNG phải từ body). Không có bước này thì việc
 *     recover chữ ký là VÔ NGHĨA về mặt sở hữu: replay-safe hash là hàm thuần của
 *     (mscaAddress, chainId, message) nên attacker tính offline được và ký bằng
 *     EOA của chính mình cho một MSCA bất kỳ.
 *  2. SỞ HỮU KHOÁ: chữ ký phải recover ra đúng canonical EOA.
 *
 * Không gọi RPC ⇒ chạy đúng cả khi MSCA chưa deploy.
 */
export async function verifyCircleOwnerProof(params: {
  mscaAddress: Address;
  canonicalEoa: Address;
  message: string;
  signature: Hex;
}): Promise<CircleOwnerProofResult> {
  const recovered = await recoverCircleOwnerSignature(params);
  if (!isCircleMscaOwnedBy(params.mscaAddress, params.canonicalEoa)) {
    return { ok: false, reason: "address_binding", recovered };
  }
  const expected = params.canonicalEoa.toLowerCase();
  const signedByOwner =
    recovered.replaySafe === expected ||
    recovered.prefixedReplaySafe === expected ||
    recovered.plain === expected;
  return signedByOwner ? { ok: true } : { ok: false, reason: "signature", recovered };
}

export interface RecoveredOwnerAddresses {
  replaySafe: string | null;
  prefixedReplaySafe: string | null;
  plain: string | null;
}

/** CHỈ recover, KHÔNG chứng minh sở hữu MSCA. Muốn owner-proof thật thì dùng
 *  `verifyCircleOwnerProof` (có ràng buộc địa chỉ) hoặc, khi chưa biết trước
 *  owner, tự đối chiếu `computeCircleMscaAddress(recovered) == mscaAddress`
 *  (lib/walletProof.ts làm vậy vì đường claim không có canonical EOA từ JWT).
 *
 *  `canonicalEoa` KHÔNG tham gia phép recover (giữ lại để call site của luồng
 *  Dynamic truyền nguyên params) ⇒ optional. */
export async function recoverCircleOwnerSignature(params: {
  mscaAddress: Address;
  canonicalEoa?: Address;
  message: string;
  signature: Hex;
}): Promise<RecoveredOwnerAddresses> {
  // viem wraps signatures from undeployed smart accounts in ERC-6492
  // (factory + initData + the actual owner signature + magic suffix). ECDSA
  // recovery must run against the inner 65-byte signature.
  const ownerSignature = parseErc6492Signature(params.signature).signature;
  const replaySafeHash = circleReplaySafeHash({
    address: params.mscaAddress,
    chainId: ARC_CHAIN_ID,
    message: params.message,
  });
  const tryRecover = async (hash: Hex): Promise<string | null> => {
    try {
      return (await recoverAddress({ hash, signature: ownerSignature })).toLowerCase();
    } catch {
      return null;
    }
  };
  return {
    replaySafe: await tryRecover(replaySafeHash),
    // Dynamic RN signs the displayed 0x digest through personal_sign.
    prefixedReplaySafe: await tryRecover(hashMessage({ raw: replaySafeHash })),
    plain: await tryRecover(hashMessage(params.message)),
  };
}

// Arc Testnet chain id (Circle's replay-safe hash includes it).
const ARC_CHAIN_ID = BigInt(5042002);
