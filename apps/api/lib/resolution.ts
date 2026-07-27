// EIP-712 typed-data cho signed resolution (M3, docs/TECHNICAL_SPEC.md §5).
// File này không chứa secret; API dùng để ký và mobile dựng cùng typed data:
// - server (lib/verifier.ts) ký bằng VERIFIER_PRIVATE_KEY
// - mobile verify bằng EXPO_PUBLIC_VERIFIER_ADDRESS trước khi hiển thị recipient
// - server (api/transfers/record) verify lại, không bao giờ trust client
// Dùng chung 1 nơi định nghĩa domain/types để chữ ký ký ở đâu cũng verify được,
// không lệch nhau.

import { arcTestnet } from "viem/chains";
import type { Address } from "viem";

/** Version resolver — tăng đơn điệu nếu địa chỉ nhận đổi (TECHNICAL_SPEC.md §10).
 * v1 địa chỉ smart account cố định nên luôn = 1. */
export const RESOLUTION_VERSION = 1;

/** Hạn ngắn của resolution: 5 phút giữa lúc resolve và lúc user ký transfer
 * (SPEC.md M3 / task). Quá hạn phải resolve lại. */
export const RESOLUTION_TTL_SECONDS = 5 * 60;

/** Chữ ký EIP-712 bind: alias type, cam kết alias canonical (username đã
 * normalize — public), displayAlias, recipient, version, expiration
 * (TECHNICAL_SPEC.md §5). */
export interface ResolutionMessage {
  aliasType: "username";
  /** Username đã normalize (lowercase) — "canonical alias commitment" ở §5.
   * Với username thì alias vốn public nên commit thẳng giá trị, không cần hash. */
  aliasCommitment: string;
  /** "@alice" — dạng hiển thị cho người dùng xác nhận. */
  displayAlias: string;
  recipient: Address;
  version: number;
  /** Unix seconds. */
  expiresAt: number;
}

export const resolutionDomain = {
  name: "VeyaPay Resolver",
  version: "1",
  chainId: arcTestnet.id,
} as const;

export const resolutionTypes = {
  Resolution: [
    { name: "aliasType", type: "string" },
    { name: "aliasCommitment", type: "string" },
    { name: "displayAlias", type: "string" },
    { name: "recipient", type: "address" },
    { name: "version", type: "uint256" },
    { name: "expiresAt", type: "uint256" },
  ],
} as const;

/** Dựng payload typedData nhất quán cho cả signTypedData lẫn verifyTypedData.
 * uint256 -> bigint theo yêu cầu của viem. */
export function buildResolutionTypedData(message: ResolutionMessage) {
  return {
    domain: resolutionDomain,
    types: resolutionTypes,
    primaryType: "Resolution" as const,
    message: {
      aliasType: message.aliasType,
      aliasCommitment: message.aliasCommitment,
      displayAlias: message.displayAlias,
      recipient: message.recipient,
      version: BigInt(message.version),
      expiresAt: BigInt(message.expiresAt),
    },
  } as const;
}
