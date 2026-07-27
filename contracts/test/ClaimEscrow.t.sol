// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ClaimEscrow, IClaimEscrow, ClaimStatus} from "../src/ClaimEscrow.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

contract ClaimEscrowTest is Test {
    bytes32 private constant CLAIM_AUTHORIZATION_TYPEHASH =
        keccak256("ClaimAuthorization(bytes32 claimId,address recipient,uint64 deadline,uint256 nonce)");

    ClaimEscrow escrow;
    MockERC20 usdc;

    uint256 verifierPk = 0xA11CE;
    address verifier;

    address sender = makeAddr("sender");
    address recipient = makeAddr("recipient");
    address stranger = makeAddr("stranger");

    uint128 constant AMOUNT = 25_000_000; // 25 USDC at 6 decimals

    function setUp() public {
        verifier = vm.addr(verifierPk);
        usdc = new MockERC20();
        escrow = new ClaimEscrow(address(usdc), verifier);

        usdc.mint(sender, 1_000_000_000);
        vm.prank(sender);
        usdc.approve(address(escrow), type(uint256).max);
    }

    // ---- helpers ----

    function _createClaim(bytes32 claimId, uint128 amount, uint64 expiresAt) internal {
        vm.prank(sender);
        escrow.createClaim(claimId, amount, expiresAt);
    }

    function _sign(uint256 pk, bytes32 claimId, address to, uint64 deadline, uint256 nonce)
        internal
        view
        returns (bytes memory)
    {
        bytes32 structHash = keccak256(abi.encode(CLAIM_AUTHORIZATION_TYPEHASH, claimId, to, deadline, nonce));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", escrow.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _claimStatus(bytes32 claimId) internal view returns (ClaimStatus status) {
        (,,, status) = escrow.claims(claimId);
    }

    // ---- createClaim ----

    function test_createClaim_success() public {
        bytes32 claimId = keccak256("claim-1");
        uint64 expiresAt = uint64(block.timestamp + 1 days);

        vm.expectEmit(true, true, false, true, address(escrow));
        emit IClaimEscrow.ClaimCreated(claimId, sender, AMOUNT, expiresAt);

        _createClaim(claimId, AMOUNT, expiresAt);

        (address storedSender, uint128 storedAmount, uint64 storedExpiry, ClaimStatus status) = escrow.claims(claimId);
        assertEq(storedSender, sender);
        assertEq(storedAmount, AMOUNT);
        assertEq(storedExpiry, expiresAt);
        assertEq(uint8(status), uint8(ClaimStatus.Pending));

        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
        assertEq(usdc.balanceOf(sender), 1_000_000_000 - AMOUNT);
    }

    function test_createClaim_duplicateClaimIdReverts() public {
        bytes32 claimId = keccak256("claim-dup");
        uint64 expiresAt = uint64(block.timestamp + 1 days);

        _createClaim(claimId, AMOUNT, expiresAt);

        vm.expectRevert(ClaimEscrow.ClaimAlreadyExists.selector);
        _createClaim(claimId, AMOUNT, expiresAt);
    }

    function test_createClaim_claimIdCannotBeReusedAfterSettlement() public {
        bytes32 claimId = keccak256("claim-reuse");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        bytes memory sig = _sign(verifierPk, claimId, recipient, expiresAt, 1);
        escrow.claim(claimId, recipient, expiresAt, 1, sig);

        vm.expectRevert(ClaimEscrow.ClaimAlreadyExists.selector);
        _createClaim(claimId, AMOUNT, expiresAt);
    }

    function test_createClaim_zeroAmountReverts() public {
        vm.expectRevert(ClaimEscrow.ZeroAmount.selector);
        _createClaim(keccak256("claim-zero"), 0, uint64(block.timestamp + 1 days));
    }

    function test_createClaim_invalidExpiryReverts() public {
        vm.expectRevert(ClaimEscrow.InvalidExpiry.selector);
        _createClaim(keccak256("claim-past"), AMOUNT, uint64(block.timestamp));
    }

    // ---- claim ----

    function test_claim_validSignatureSettles() public {
        bytes32 claimId = keccak256("claim-settle");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        uint64 authDeadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = _sign(verifierPk, claimId, recipient, authDeadline, 1);

        vm.expectEmit(true, true, false, true, address(escrow));
        emit IClaimEscrow.ClaimSettled(claimId, recipient, AMOUNT);

        escrow.claim(claimId, recipient, authDeadline, 1, sig);

        assertEq(uint8(_claimStatus(claimId)), uint8(ClaimStatus.Claimed));
        assertEq(usdc.balanceOf(recipient), AMOUNT);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_claim_wrongSignerReverts() public {
        bytes32 claimId = keccak256("claim-wrong-signer");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        uint256 attackerPk = 0xBEEF;
        bytes memory sig = _sign(attackerPk, claimId, recipient, expiresAt, 1);

        vm.expectRevert(ClaimEscrow.InvalidSignature.selector);
        escrow.claim(claimId, recipient, expiresAt, 1, sig);
    }

    function test_claim_wrongRecipientReverts() public {
        bytes32 claimId = keccak256("claim-wrong-recipient");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        // signature authorizes `recipient`, attacker tries to redirect to `stranger`
        bytes memory sig = _sign(verifierPk, claimId, recipient, expiresAt, 1);

        vm.expectRevert(ClaimEscrow.InvalidSignature.selector);
        escrow.claim(claimId, stranger, expiresAt, 1, sig);
    }

    function test_claim_expiredAuthorizationDeadlineReverts() public {
        bytes32 claimId = keccak256("claim-auth-expired");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        uint64 authDeadline = uint64(block.timestamp + 10 minutes);
        bytes memory sig = _sign(verifierPk, claimId, recipient, authDeadline, 1);

        vm.warp(block.timestamp + 11 minutes);

        vm.expectRevert(ClaimEscrow.AuthorizationExpired.selector);
        escrow.claim(claimId, recipient, authDeadline, 1, sig);
    }

    function test_claim_replayedAuthorizationReverts() public {
        bytes32 claimId = keccak256("claim-replay");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        uint64 authDeadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = _sign(verifierPk, claimId, recipient, authDeadline, 1);

        escrow.claim(claimId, recipient, authDeadline, 1, sig);

        vm.expectRevert(ClaimEscrow.ClaimNotPending.selector);
        escrow.claim(claimId, recipient, authDeadline, 1, sig);
    }

    function test_claim_afterClaimExpiryReverts() public {
        bytes32 claimId = keccak256("claim-expired-settle");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        uint64 authDeadline = expiresAt + 1 days;
        bytes memory sig = _sign(verifierPk, claimId, recipient, authDeadline, 1);

        vm.warp(expiresAt);

        vm.expectRevert(ClaimEscrow.ClaimExpired.selector);
        escrow.claim(claimId, recipient, authDeadline, 1, sig);
    }

    // ---- refundExpired ----

    function test_refundExpired_success() public {
        bytes32 claimId = keccak256("claim-refund");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        vm.warp(expiresAt);

        vm.expectEmit(true, true, false, true, address(escrow));
        emit IClaimEscrow.ClaimRefunded(claimId, sender, AMOUNT);

        escrow.refundExpired(claimId);

        assertEq(uint8(_claimStatus(claimId)), uint8(ClaimStatus.Refunded));
        assertEq(usdc.balanceOf(sender), 1_000_000_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_refundExpired_beforeExpiryReverts() public {
        bytes32 claimId = keccak256("claim-refund-early");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        vm.expectRevert(ClaimEscrow.ClaimNotExpired.selector);
        escrow.refundExpired(claimId);
    }

    function test_refundExpired_duplicateReverts() public {
        bytes32 claimId = keccak256("claim-refund-dup");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        vm.warp(expiresAt);
        escrow.refundExpired(claimId);

        vm.expectRevert(ClaimEscrow.ClaimNotPending.selector);
        escrow.refundExpired(claimId);
    }

    function test_refundExpired_afterSettlementReverts() public {
        bytes32 claimId = keccak256("claim-refund-after-settle");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        bytes memory sig = _sign(verifierPk, claimId, recipient, expiresAt, 1);
        escrow.claim(claimId, recipient, expiresAt, 1, sig);

        vm.warp(expiresAt);

        vm.expectRevert(ClaimEscrow.ClaimNotPending.selector);
        escrow.refundExpired(claimId);
    }

    // ---- invariant: refund always to recorded sender, admin cannot withdraw escrow ----

    function test_refund_alwaysGoesToRecordedSenderRegardlessOfCaller() public {
        bytes32 claimId = keccak256("claim-refund-caller");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        vm.warp(expiresAt);

        // stranger triggers the refund, but funds must land on the original sender.
        vm.prank(stranger);
        escrow.refundExpired(claimId);

        assertEq(usdc.balanceOf(sender), 1_000_000_000);
        assertEq(usdc.balanceOf(stranger), 0);
    }

    function test_adminCannotWithdrawEscrowBalance() public {
        bytes32 claimId = keccak256("claim-admin");
        uint64 expiresAt = uint64(block.timestamp + 1 days);
        _createClaim(claimId, AMOUNT, expiresAt);

        address admin = address(this);

        // The deployer/admin has no privileged path to move funds: refunding
        // someone else's still-pending claim before expiry reverts...
        vm.expectRevert(ClaimEscrow.ClaimNotExpired.selector);
        escrow.refundExpired(claimId);

        // ...and even after expiry, calling refundExpired as the admin still
        // pays out to the recorded sender, never to the caller.
        vm.warp(expiresAt);
        escrow.refundExpired(claimId);

        assertEq(usdc.balanceOf(admin), 0);
        assertEq(usdc.balanceOf(sender), 1_000_000_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_claimsDefaultToNoneBeforeAnyDeposit() public view {
        (address storedSender, uint128 amount, uint64 expiresAt, ClaimStatus status) =
            escrow.claims(bytes32(uint256(1)));

        assertEq(storedSender, address(0));
        assertEq(amount, 0);
        assertEq(expiresAt, 0);
        assertEq(uint8(status), uint8(ClaimStatus.None));
    }
}
