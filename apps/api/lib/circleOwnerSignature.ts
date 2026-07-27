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
      reason: "address_binding" | "signature";
      recovered: RecoveredOwnerAddresses;
    };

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

export async function recoverCircleOwnerSignature(params: {
  mscaAddress: Address;
  canonicalEoa?: Address;
  message: string;
  signature: Hex;
}): Promise<RecoveredOwnerAddresses> {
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
    prefixedReplaySafe: await tryRecover(hashMessage({ raw: replaySafeHash })),
    plain: await tryRecover(hashMessage(params.message)),
  };
}

const ARC_CHAIN_ID = BigInt(5042002);
