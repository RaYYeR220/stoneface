// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @notice The Sepolia USDT test token: anyone may mint.
interface IMintableUSDT {
    function mint(address to, uint256 amount) external;
}

/// @notice An ERC-7984 wrapper around an ERC-20 (cUSDT around USDT on Sepolia).
interface IConfidentialWrapper {
    function wrap(address to, uint256 amount) external returns (bytes32);
}
