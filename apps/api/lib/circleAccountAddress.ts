
import {
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  getContractAddress,
  keccak256,
  pad,
  parseAbiParameters,
  type Address,
  type Hex,
} from "viem";

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

const FACTORY_ADDRESS = "0x0000000DF7E6c9Dc387cAFc5eCBfa6c3a6179AdD" as Address;
const UPGRADABLE_MSCA_ADDRESS =
  "0xA70F1296869DA9D7CB69578123F21888E6dB2B62" as Address;
const WEIGHTED_MULTISIG_PLUGIN =
  "0x0000000C984AFf541D6cE86Bb697e68ec57873C8" as Address;
const WEIGHTED_MULTISIG_PLUGIN_MANIFEST_HASH =
  "0xa043327d77a74c1c55cfa799284b831fe09535a88b9f5fa4173d334e5ba0fd91" as Hex;

const SALT = pad("0x", { size: 32 });
const OWNER_WEIGHT = BigInt(1);
const THRESHOLD_WEIGHT = BigInt(1);

const PROXY_CREATION_CODE =
  "0x60806040526102d38038038061001481610194565b92833981019060408183031261018f5780516001600160a01b03811680820361018f5760208381015190936001600160401b03821161018f570184601f8201121561018f5780519061006d610068836101cf565b610194565b9582875285838301011161018f57849060005b83811061017b57505060009186010152813b15610163577f360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc80546001600160a01b03191682179055604051907fbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b600080a28351156101455750600080848461012c96519101845af4903d1561013c573d61011c610068826101cf565b908152600081943d92013e6101ea565b505b6040516085908161024e8239f35b606092506101ea565b9250505034610154575061012e565b63b398979f60e01b8152600490fd5b60249060405190634c9c8ce360e01b82526004820152fd5b818101830151888201840152869201610080565b600080fd5b6040519190601f01601f191682016001600160401b038111838210176101b957604052565b634e487b7160e01b600052604160045260246000fd5b6001600160401b0381116101b957601f01601f191660200190565b9061021157508051156101ff57805190602001fd5b604051630a12f52160e11b8152600490fd5b81511580610244575b610222575090565b604051639996b31560e01b81526001600160a01b039091166004820152602490fd5b50803b1561021a56fe60806040527f360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc54600090819081906001600160a01b0316368280378136915af43d82803e15604b573d90f35b3d90fdfea26469706673582212204c5a8d3706486893377786ce0546dcd68cc8da5f34f8cc074c787db78fc29df764736f6c63430008180033" as Hex;

const PLUGIN_INSTALL_DATA_ABI = [
  { name: "initialOwners", type: "address[]" },
  { name: "ownerWeights", type: "uint256[]" },
  {
    name: "initialPublicKeyOwners",
    type: "tuple[]",
    components: [
      { name: "x", type: "uint256" },
      { name: "y", type: "uint256" },
    ],
  },
  { name: "publicKeyOwnerWeights", type: "uint256[]" },
  { name: "thresholdWeight", type: "uint256" },
] as const;

const INITIALIZE_UPGRADABLE_MSCA_ABI = [
  {
    type: "function",
    name: "initializeUpgradableMSCA",
    stateMutability: "nonpayable",
    inputs: [
      { name: "plugins", type: "address[]" },
      { name: "manifestHashes", type: "bytes32[]" },
      { name: "pluginInstallData", type: "bytes[]" },
    ],
    outputs: [],
  },
] as const;

export function computeCircleMscaAddress(ownerEoa: string): string {
  if (!ADDRESS_REGEX.test(ownerEoa)) {
    throw new Error("computeCircleMscaAddress: invalid owner EOA.");
  }

  const pluginInstallData = encodeAbiParameters(PLUGIN_INSTALL_DATA_ABI, [
    [ownerEoa as Address],
    [OWNER_WEIGHT],
    [],
    [],
    THRESHOLD_WEIGHT,
  ]);
  const initializeData = encodeFunctionData({
    abi: INITIALIZE_UPGRADABLE_MSCA_ABI,
    functionName: "initializeUpgradableMSCA",
    args: [
      [WEIGHTED_MULTISIG_PLUGIN],
      [WEIGHTED_MULTISIG_PLUGIN_MANIFEST_HASH],
      [pluginInstallData],
    ],
  });

  const sender = pad(ownerEoa as Address);
  const mixedSalt = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }],
      [sender, SALT],
    ),
  );
  const bytecode = encodePacked(
    ["bytes", "bytes"],
    [
      PROXY_CREATION_CODE,
      encodeAbiParameters(parseAbiParameters("address, bytes"), [
        UPGRADABLE_MSCA_ADDRESS,
        initializeData,
      ]),
    ],
  );

  return getContractAddress({
    bytecode,
    from: FACTORY_ADDRESS,
    opcode: "CREATE2",
    salt: mixedSalt,
  }).toLowerCase();
}

export function isCircleMscaOwnedBy(
  mscaAddress: string,
  ownerEoa: string,
): boolean {
  if (!ADDRESS_REGEX.test(mscaAddress) || !ADDRESS_REGEX.test(ownerEoa)) {
    return false;
  }
  return computeCircleMscaAddress(ownerEoa) === mscaAddress.toLowerCase();
}
