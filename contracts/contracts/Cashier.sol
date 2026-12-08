// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IConfidentialWrapper, IMintableUSDT} from "./interfaces/ITestTokens.sol";

/// @title Cashier
/// @notice Hands out test chips in one transaction: mints test USDT to itself, wraps it into the
/// confidential cUSDT token and credits the recipient. The recipient's balance is encrypted from the
/// moment it lands.
contract Cashier {
    using SafeERC20 for IERC20;

    uint256 public constant AMOUNT = 1_000e6; // 1,000 cUSDT (6 decimals)
    uint256 public constant COOLDOWN = 1 hours;

    IMintableUSDT public immutable usdt;
    IConfidentialWrapper public immutable cusdt;

    mapping(address => uint256) public lastPayout;

    event Paid(address indexed to, uint256 amount);

    error TooSoon(uint256 readyAt);

    constructor(IMintableUSDT usdt_, IConfidentialWrapper cusdt_) {
        usdt = usdt_;
        cusdt = cusdt_;
    }

    function readyAt(address to) public view returns (uint256) {
        uint256 last = lastPayout[to];
        return last == 0 ? 0 : last + COOLDOWN;
    }

    function faucet(address to) external {
        uint256 ready = readyAt(to);
        if (block.timestamp < ready) revert TooSoon(ready);
        lastPayout[to] = block.timestamp;

        usdt.mint(address(this), AMOUNT);
        IERC20(address(usdt)).forceApprove(address(cusdt), AMOUNT);
        cusdt.wrap(to, AMOUNT);
        emit Paid(to, AMOUNT);
    }
}
