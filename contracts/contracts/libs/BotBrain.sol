// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint32} from "@fhevm/solidity/lib/FHE.sol";
import {HandEval} from "./HandEval.sol";

/// @title BotBrain
/// @notice The house bot. It plays its own hole cards without anyone being able to see them: its
/// strength, its betting state and every comparison stay encrypted, and only the action it takes is
/// ever decrypted. Mirrors packages/engine/src/bot.ts.
/// @dev Bots acting back to back are chained in one transaction (or a few, resumably). Each step
/// reads the encrypted betting state left by the previous bot, so a raise by one bot is priced in by
/// the next without decrypting anything in between.
library BotBrain {
    // Thresholds on the 0..15 strength scale.
    uint8 internal constant PRE_RAISE = 8;
    uint8 internal constant PRE_CALL = 4;
    uint8 internal constant PRE_CALL_BIG = 7;
    uint8 internal constant POST_RAISE = 9;
    uint8 internal constant POST_CALL = 5;
    uint8 internal constant POST_CALL_BIG = 9;
    uint8 internal constant BLUFF_BELOW = 20; // out of 256, after the flop when checked to
    uint8 internal constant MAX_RAISES = 2;
    uint8 internal constant BOARD_ONLY = 1;
    uint8 internal constant FLUSH_DRAW = 5;

    uint8 internal constant SKIP = 0;
    uint8 internal constant FOLD = 1;
    uint8 internal constant CHECK = 2;
    uint8 internal constant CALL = 3;
    uint8 internal constant RAISE = 4;

    struct Chain {
        euint32 curBet;
        euint32 minRaise;
        euint32 pot;
        euint8 raises;
    }

    struct Seat {
        euint32 committed;
        euint32 stack;
        ebool folded;
        ebool allIn;
        ebool acted;
    }

    // ---------------------------------------------------------------- strength

    /// @notice 0..13. Pairs 7 + (rank >> 1); other hands from rank sum, suitedness, gap and a high card.
    function preflopStrength(euint8 a, euint8 b) public returns (euint8) {
        euint8 ra = FHE.shr(a, uint8(2));
        euint8 rb = FHE.shr(b, uint8(2));
        euint8 hi = FHE.max(ra, rb);
        euint8 lo = FHE.min(ra, rb);
        euint8 pairStrength = FHE.add(FHE.shr(hi, uint8(1)), uint8(7));
        euint8 s = FHE.shr(FHE.add(hi, lo), uint8(2));
        s = FHE.add(s, FHE.asEuint8(FHE.eq(FHE.and(a, uint8(3)), FHE.and(b, uint8(3)))));
        s = FHE.add(s, FHE.asEuint8(FHE.le(FHE.sub(hi, lo), uint8(2))));
        s = FHE.add(s, FHE.asEuint8(FHE.ge(hi, uint8(10))));
        return FHE.select(FHE.eq(ra, rb), pairStrength, s);
    }

    /// @notice Strength after the flop: category strength, weak if the hole cards add nothing to the
    /// board, floored for a flush draw on the flop or turn.
    function postflopStrength(uint8[] memory board, euint8 a, euint8 b) public returns (euint8 s) {
        euint8 cat = HandEval.category(board, a, b);
        s = FHE.asEuint8(uint8(2));
        s = FHE.select(FHE.ge(cat, uint8(1)), FHE.asEuint8(uint8(6)), s);
        s = FHE.select(FHE.ge(cat, uint8(2)), FHE.asEuint8(uint8(9)), s);
        s = FHE.select(FHE.ge(cat, uint8(3)), FHE.asEuint8(uint8(11)), s);
        s = FHE.select(FHE.ge(cat, uint8(4)), FHE.asEuint8(uint8(12)), s);
        s = FHE.select(FHE.ge(cat, uint8(5)), FHE.asEuint8(uint8(13)), s);
        s = FHE.select(FHE.ge(cat, uint8(6)), FHE.asEuint8(uint8(15)), s);
        s = FHE.select(FHE.eq(cat, boardCategory(board)), FHE.asEuint8(BOARD_ONLY), s);

        if (board.length < 5) {
            uint8[4] memory suitCounts;
            for (uint256 i = 0; i < board.length; i++) suitCounts[board[i] & 3]++;
            euint8 sa = FHE.and(a, uint8(3));
            euint8 sb = FHE.and(b, uint8(3));
            ebool draw = FHE.asEbool(false);
            for (uint8 st = 0; st < 4; st++) {
                if (suitCounts[st] == 2) draw = FHE.or(draw, FHE.and(FHE.eq(sa, st), FHE.eq(sb, st)));
                else if (suitCounts[st] == 3) draw = FHE.or(draw, FHE.or(FHE.eq(sa, st), FHE.eq(sb, st)));
            }
            s = FHE.select(FHE.and(draw, FHE.lt(s, FLUSH_DRAW)), FHE.asEuint8(FLUSH_DRAW), s);
        }
    }

    /// @notice Category of the board cards on their own (3 to 5 cards), in plaintext.
    function boardCategory(uint8[] memory board) internal pure returns (uint8) {
        HandEval.BoardInfo memory info = HandEval.boardInfo(board);
        bool twoPairs = info.b2 != 0 && info.b2 & (info.b2 - 1) != 0;
        if (board.length == 5) {
            bool flush = info.hasFlushSuit && info.flushSuitCount == 5;
            uint16 e = (info.b1 << 1) | ((info.b1 >> 12) & 1);
            uint16 st = e & (e >> 1) & (e >> 2) & (e >> 3) & (e >> 4);
            if (flush && st != 0) return HandEval.STRAIGHT_FLUSH;
            if (info.b4 != 0) return HandEval.QUADS;
            if (info.b3 != 0 && twoPairs) return HandEval.FULL_HOUSE;
            if (flush) return HandEval.FLUSH;
            if (st != 0) return HandEval.STRAIGHT;
        }
        if (info.b4 != 0) return HandEval.QUADS;
        if (info.b3 != 0) return HandEval.TRIPS;
        if (twoPairs) return HandEval.TWO_PAIR;
        if (info.b2 != 0) return HandEval.PAIR;
        return HandEval.HIGH_CARD;
    }

    // ---------------------------------------------------------------- decisions

    /// @notice One bot decision, applied to the encrypted chain state in storage.
    /// @param seats   encrypted per-seat state of the bots in this chain
    /// @param me      seat deciding now
    /// @param chain   every bot seat in this chain (a full raise clears their "acted" flags)
    /// @param roll    uniform 8-bit roll for the bluff decision
    /// @return code    0 skip, 1 fold, 2 check, 3 call, 4 raise
    /// @return raiseTo total street commitment after a raise, else 0
    function step(
        Chain storage cs,
        Seat[6] storage seats,
        uint8 me,
        uint8[] memory chain,
        euint8 strength,
        euint8 roll,
        uint8 street,
        uint32 bigBlind
    ) public returns (euint8 code, euint32 raiseTo) {
        Seat storage s = seats[me];
        euint32 curBet = cs.curBet;
        euint32 zero = FHE.asEuint32(uint32(0));

        ebool needs = FHE.and(
            FHE.and(FHE.not(s.folded), FHE.not(s.allIn)),
            FHE.or(FHE.not(s.acted), FHE.lt(s.committed, curBet))
        );
        euint32 toCall = FHE.sub(curBet, s.committed);
        ebool free = FHE.eq(toCall, uint32(0));
        ebool canRaise = FHE.and(FHE.not(s.acted), FHE.gt(s.stack, toCall));

        ebool big = FHE.gt(FHE.shl(toCall, uint8(1)), cs.pot);
        euint8 callThreshold = street == 0
            ? FHE.select(big, FHE.asEuint8(PRE_CALL_BIG), FHE.asEuint8(PRE_CALL))
            : FHE.select(big, FHE.asEuint8(POST_CALL_BIG), FHE.asEuint8(POST_CALL));
        ebool callOk = FHE.ge(strength, callThreshold);
        ebool wantRaise = FHE.and(
            FHE.ge(strength, street == 0 ? PRE_RAISE : POST_RAISE),
            FHE.lt(cs.raises, MAX_RAISES)
        );
        if (street > 0) wantRaise = FHE.or(wantRaise, FHE.and(free, FHE.lt(roll, BLUFF_BELOW)));
        ebool doRaise = FHE.and(canRaise, wantRaise);

        euint8 c = FHE.select(callOk, FHE.asEuint8(CALL), FHE.asEuint8(FOLD));
        c = FHE.select(free, FHE.asEuint8(CHECK), c);
        c = FHE.select(doRaise, FHE.asEuint8(RAISE), c);
        code = FHE.select(needs, c, FHE.asEuint8(SKIP));

        euint32 target = street == 0
            ? FHE.select(FHE.eq(curBet, bigBlind), FHE.asEuint32(3 * bigBlind), FHE.mul(curBet, uint32(3)))
            : FHE.add(curBet, FHE.shr(FHE.mul(cs.pot, uint32(5)), uint8(3)));
        euint32 rTo = FHE.min(FHE.max(target, FHE.add(curBet, cs.minRaise)), FHE.add(s.committed, s.stack));

        ebool isRaise = FHE.and(needs, doRaise);
        ebool facing = FHE.and(FHE.and(needs, FHE.not(doRaise)), FHE.not(free));
        ebool isCall = FHE.and(facing, callOk);
        ebool isFold = FHE.and(facing, FHE.not(callOk));

        euint32 pay = FHE.select(
            isRaise,
            FHE.sub(rTo, s.committed),
            FHE.select(isCall, FHE.min(toCall, s.stack), zero)
        );
        euint32 stackAfter = FHE.sub(s.stack, pay);
        s.committed = FHE.allowThis(FHE.add(s.committed, pay));
        s.stack = FHE.allowThis(stackAfter);
        s.allIn = FHE.allowThis(FHE.or(s.allIn, FHE.and(FHE.or(isRaise, isCall), FHE.eq(stackAfter, uint32(0)))));
        s.folded = FHE.allowThis(FHE.or(s.folded, isFold));
        s.acted = FHE.allowThis(FHE.or(s.acted, needs));
        cs.pot = FHE.allowThis(FHE.add(cs.pot, pay));

        euint32 raiseSize = FHE.sub(rTo, curBet);
        ebool full = FHE.and(isRaise, FHE.ge(raiseSize, cs.minRaise));
        cs.minRaise = FHE.allowThis(FHE.select(full, raiseSize, cs.minRaise));
        cs.raises = FHE.allowThis(FHE.add(cs.raises, FHE.asEuint8(full)));
        cs.curBet = FHE.allowThis(FHE.select(isRaise, rTo, curBet));

        ebool keep = FHE.not(full);
        for (uint256 i = 0; i < chain.length; i++) {
            if (chain[i] == me) continue;
            seats[chain[i]].acted = FHE.allowThis(FHE.and(seats[chain[i]].acted, keep));
        }

        raiseTo = FHE.select(isRaise, rTo, zero);
    }
}
