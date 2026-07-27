
import { arcTestnet } from "viem/chains";
import type { Address } from "viem";

export const RESOLUTION_VERSION = 1;

export const RESOLUTION_TTL_SECONDS = 5 * 60;

export interface ResolutionMessage {
  aliasType: "username";
  aliasCommitment: string;
  displayAlias: string;
  recipient: Address;
  version: number;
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
