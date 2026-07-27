// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console} from "forge-std/Script.sol";
import {ClaimEscrow} from "../src/ClaimEscrow.sol";

/// @notice Deploys ClaimEscrow. Reads USDC token address and verifier address
/// from env vars so no address is hardcoded per network.
///
/// Usage:
///   USDC_ADDRESS=0x... VERIFIER_ADDRESS=0x... forge script script/Deploy.s.sol \
///     --rpc-url $ARC_TESTNET_RPC --broadcast
contract DeployScript is Script {
    function run() external returns (ClaimEscrow escrow) {
        address usdc = vm.envAddress("USDC_ADDRESS");
        address verifier = vm.envAddress("VERIFIER_ADDRESS");

        vm.startBroadcast();
        escrow = new ClaimEscrow(usdc, verifier);
        vm.stopBroadcast();

        console.log("ClaimEscrow deployed at:", address(escrow));
        console.log("USDC:", usdc);
        console.log("Verifier:", verifier);
    }
}
