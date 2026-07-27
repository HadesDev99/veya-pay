// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "./interfaces/IERC20.sol";

// No phone number, email, username or unsalted alias hash is stored onchain.
// See docs/TECHNICAL_SPEC.md §7 and docs/SECURITY_PRIVACY.md.

enum ClaimStatus {
    None,
    Pending,
    Claimed,
    Refunded
}

struct Claim {
    address sender;
    uint128 amount;
    uint64 expiresAt;
    ClaimStatus status;
}

interface IClaimEscrow {
    event ClaimCreated(bytes32 indexed claimId, address indexed sender, uint256 amount, uint64 expiresAt);
    event ClaimSettled(bytes32 indexed claimId, address indexed recipient, uint256 amount);
    event ClaimRefunded(bytes32 indexed claimId, address indexed sender, uint256 amount);

    function createClaim(bytes32 claimId, uint128 amount, uint64 expiresAt) external;

    function claim(
        bytes32 claimId,
        address recipient,
        uint64 authorizationDeadline,
        uint256 authorizationNonce,
        bytes calldata verifierSignature
    ) external;

    function refundExpired(bytes32 claimId) external;
}

/// @notice Escrows USDC for phone/email claim payments. The contract holds no
/// admin/owner role: no function can move a claim's balance anywhere other
/// than to the authorized recipient (via `claim`) or back to the recorded
/// sender after expiry (via `refundExpired`).
contract ClaimEscrow is IClaimEscrow {
    bytes32 private constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    // keccak256("ClaimAuthorization(bytes32 claimId,address recipient,uint64 deadline,uint256 nonce)")
    bytes32 private constant CLAIM_AUTHORIZATION_TYPEHASH =
        keccak256("ClaimAuthorization(bytes32 claimId,address recipient,uint64 deadline,uint256 nonce)");

    // secp256k1 curve order / 2, used to reject upper-range `s` (signature malleability).
    uint256 private constant SECP256K1_HALF_ORDER =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    IERC20 public immutable usdc;
    address public immutable verifier;
    bytes32 public immutable domainSeparator;

    mapping(bytes32 => Claim) public claims;

    error ZeroAddress();
    error ZeroAmount();
    error InvalidExpiry();
    error ClaimAlreadyExists();
    error ClaimNotPending();
    error ClaimExpired();
    error ClaimNotExpired();
    error AuthorizationExpired();
    error InvalidSignature();
    error TransferFailed();

    constructor(address usdc_, address verifier_) {
        if (usdc_ == address(0) || verifier_ == address(0)) revert ZeroAddress();

        usdc = IERC20(usdc_);
        verifier = verifier_;
        domainSeparator = keccak256(
            abi.encode(
                EIP712_DOMAIN_TYPEHASH,
                keccak256("VeyaPay ClaimEscrow"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    function createClaim(bytes32 claimId, uint128 amount, uint64 expiresAt) external override {
        if (claims[claimId].status != ClaimStatus.None) revert ClaimAlreadyExists();
        if (amount == 0) revert ZeroAmount();
        if (expiresAt <= block.timestamp) revert InvalidExpiry();

        claims[claimId] = Claim({sender: msg.sender, amount: amount, expiresAt: expiresAt, status: ClaimStatus.Pending});

        emit ClaimCreated(claimId, msg.sender, amount, expiresAt);

        _safeTransferFrom(msg.sender, address(this), amount);
    }

    function claim(
        bytes32 claimId,
        address recipient,
        uint64 authorizationDeadline,
        uint256 authorizationNonce,
        bytes calldata verifierSignature
    ) external override {
        Claim storage stored = claims[claimId];

        if (stored.status != ClaimStatus.Pending) revert ClaimNotPending();
        if (block.timestamp >= stored.expiresAt) revert ClaimExpired();
        if (block.timestamp > authorizationDeadline) revert AuthorizationExpired();

        bytes32 structHash = keccak256(
            abi.encode(CLAIM_AUTHORIZATION_TYPEHASH, claimId, recipient, authorizationDeadline, authorizationNonce)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));

        if (_recoverSigner(digest, verifierSignature) != verifier) revert InvalidSignature();

        uint256 amount = stored.amount;
        stored.status = ClaimStatus.Claimed;

        emit ClaimSettled(claimId, recipient, amount);

        _safeTransfer(recipient, amount);
    }

    function refundExpired(bytes32 claimId) external override {
        Claim storage stored = claims[claimId];

        if (stored.status != ClaimStatus.Pending) revert ClaimNotPending();
        if (block.timestamp < stored.expiresAt) revert ClaimNotExpired();

        address sender = stored.sender;
        uint256 amount = stored.amount;
        stored.status = ClaimStatus.Refunded;

        emit ClaimRefunded(claimId, sender, amount);

        _safeTransfer(sender, amount);
    }

    function _recoverSigner(bytes32 digest, bytes calldata signature) private pure returns (address) {
        if (signature.length != 65) revert InvalidSignature();

        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }

        // Reject malleable signatures (EIP-2).
        if (uint256(s) > SECP256K1_HALF_ORDER) revert InvalidSignature();
        if (v != 27 && v != 28) revert InvalidSignature();

        address signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert InvalidSignature();

        return signer;
    }

    function _safeTransfer(address to, uint256 amount) private {
        (bool success, bytes memory data) = address(usdc).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!success || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function _safeTransferFrom(address from, address to, uint256 amount) private {
        (bool success, bytes memory data) = address(usdc).call(abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
        if (!success || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}
