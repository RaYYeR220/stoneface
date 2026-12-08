// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {PokerRules} from "../libs/PokerRules.sol";

/// @dev Test harness: one hand driven through PokerRules, with views to compare against the TS model.
contract RulesHarness {
    struct Step {
        uint8 seat;
        PokerRules.Action action; // None advances the street
        uint32 raiseTo;
    }

    PokerRules.Hand private hand;

    function newHand(
        bool[6] memory occupied,
        bool[6] memory isBot,
        uint32[6] memory stacks,
        uint8 button,
        uint32 sb,
        uint32 bb
    ) external {
        PokerRules.newHand(hand, occupied, isBot, stacks, button, sb, bb);
    }

    function act(uint8 seat, PokerRules.Action action, uint32 raiseTo) external {
        PokerRules.applyAction(hand, seat, action, raiseTo);
    }

    function advanceStreet() external {
        PokerRules.advanceStreet(hand);
    }

    /// @notice Runs several actions and street advances in one transaction.
    function run(Step[] calldata steps) external {
        for (uint256 i = 0; i < steps.length; i++) {
            Step calldata s = steps[i];
            if (s.action == PokerRules.Action.None) PokerRules.advanceStreet(hand);
            else PokerRules.applyAction(hand, s.seat, s.action, s.raiseTo);
        }
    }

    function getHand() external view returns (PokerRules.Hand memory) {
        return hand;
    }

    function nextToAct() external view returns (uint8 seat, bool streetClosed, bool handOver, bool runout) {
        return PokerRules.nextToAct(hand);
    }

    function needsToAct(uint8 seat) external view returns (bool) {
        return PokerRules.needsToAct(hand, seat);
    }

    function legalActions(uint8 seat) external view returns (PokerRules.Legal memory) {
        return PokerRules.legalActions(hand, seat);
    }

    function uncontestedWinner() external view returns (uint8) {
        return PokerRules.uncontestedWinner(hand);
    }

    function buildPots(uint32[6] memory committedTotal, bool[6] memory folded)
        external
        pure
        returns (uint32[6] memory amounts, bool[6][6] memory eligible, uint8 count)
    {
        return PokerRules.buildPots(committedTotal, folded);
    }

    function distribute(uint32[6] memory amounts, bool[6][6] memory winners, uint8 count, uint8 button)
        external
        pure
        returns (uint32[6] memory payout)
    {
        return PokerRules.distribute(amounts, winners, count, button);
    }
}
