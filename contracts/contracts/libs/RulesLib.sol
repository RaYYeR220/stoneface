// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {PokerRules} from "./PokerRules.sol";

/// @title RulesLib
/// @notice Deployed (external) entry points to PokerRules, so the table contract links to one copy of
/// the betting rules instead of inlining them.
library RulesLib {
    function newHand(
        PokerRules.Hand storage h,
        bool[6] memory occupied,
        bool[6] memory isBot,
        uint32[6] memory stacks,
        uint8 button,
        uint32 sb,
        uint32 bb
    ) public {
        PokerRules.newHand(h, occupied, isBot, stacks, button, sb, bb);
    }

    function applyAction(PokerRules.Hand storage h, uint8 seat, PokerRules.Action action, uint32 raiseTo) public {
        PokerRules.applyAction(h, seat, action, raiseTo);
    }

    function advanceStreet(PokerRules.Hand storage h) public {
        PokerRules.advanceStreet(h);
    }

    function nextToAct(PokerRules.Hand storage h)
        public
        view
        returns (uint8 seat, bool streetClosed, bool handOver, bool runout)
    {
        return PokerRules.nextToAct(h);
    }

    function legalActions(PokerRules.Hand storage h, uint8 seat) public view returns (PokerRules.Legal memory) {
        return PokerRules.legalActions(h, seat);
    }

    function uncontestedWinner(PokerRules.Hand storage h) public view returns (uint8) {
        return PokerRules.uncontestedWinner(h);
    }

    function buildPots(uint32[6] memory committedTotal, bool[6] memory folded)
        public
        pure
        returns (uint32[6] memory amounts, bool[6][6] memory eligible, uint8 count)
    {
        return PokerRules.buildPots(committedTotal, folded);
    }

    function distribute(uint32[6] memory amounts, bool[6][6] memory winners, uint8 count, uint8 button)
        public
        pure
        returns (uint32[6] memory)
    {
        return PokerRules.distribute(amounts, winners, count, button);
    }
}
