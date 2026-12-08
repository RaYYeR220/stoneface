// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint16, euint32} from "@fhevm/solidity/lib/FHE.sol";

/// @title HandEval
/// @notice Scores a Texas Hold'em hand under encryption: a public board plus two encrypted hole cards.
/// @dev Mirrors packages/engine/src/maskEval.ts step for step (that file is fuzzed against a brute-force
/// evaluator). Rank sets are 13-bit masks held in euint16:
///
///   M1..M4  ranks held at least 1, 2, 3, 4 times across board and hole
///   F       ranks of the board's only possible flush suit that the player holds
///
/// Everything that depends only on the board is computed in plaintext, and categories the board makes
/// impossible are skipped. The score is category << 26 | t1 << 13 | t2 with masks as tie-breaks, so a
/// larger score is a better hand and equal scores split the pot.
library HandEval {
    uint8 internal constant HIGH_CARD = 0;
    uint8 internal constant PAIR = 1;
    uint8 internal constant TWO_PAIR = 2;
    uint8 internal constant TRIPS = 3;
    uint8 internal constant STRAIGHT = 4;
    uint8 internal constant FLUSH = 5;
    uint8 internal constant FULL_HOUSE = 6;
    uint8 internal constant QUADS = 7;
    uint8 internal constant STRAIGHT_FLUSH = 8;

    struct BoardInfo {
        uint16 b1;
        uint16 b2;
        uint16 b3;
        uint16 b4;
        bool hasFlushSuit;
        uint8 flushSuit;
        uint8 flushSuitCount;
        uint16 flushSuitMask;
        bool straightPossible;
        bool straightFlushPossible;
    }

    struct Masks {
        euint16 m1;
        euint16 m2;
        euint16 m3;
        euint16 m4;
        euint16 f;
        ebool fa;
        ebool fb;
        euint16 zero;
    }

    error BadBoard();

    // ---------------------------------------------------------------- board (plaintext)

    function boardInfo(uint8[] memory board) internal pure returns (BoardInfo memory info) {
        uint8[13] memory counts;
        uint8[4] memory suitCounts;
        uint16[4] memory suitMasks;
        for (uint256 i = 0; i < board.length; i++) {
            uint8 c = board[i];
            if (c >= 52) revert BadBoard();
            counts[c >> 2]++;
            suitCounts[c & 3]++;
            suitMasks[c & 3] |= uint16(1) << (c >> 2);
        }
        for (uint8 r = 0; r < 13; r++) {
            uint16 bit = uint16(1) << r;
            if (counts[r] >= 1) info.b1 |= bit;
            if (counts[r] >= 2) info.b2 |= bit;
            if (counts[r] >= 3) info.b3 |= bit;
            if (counts[r] >= 4) info.b4 |= bit;
        }
        for (uint8 s = 0; s < 4; s++) {
            if (suitCounts[s] >= 3) {
                info.hasFlushSuit = true;
                info.flushSuit = s;
                info.flushSuitCount = suitCounts[s];
                info.flushSuitMask = suitMasks[s];
            }
        }
        info.straightPossible = _windowHasThree(info.b1);
        info.straightFlushPossible = info.hasFlushSuit && _windowHasThree(info.flushSuitMask);
    }

    function _windowHasThree(uint16 m13) private pure returns (bool) {
        uint16 e = (m13 << 1) | ((m13 >> 12) & 1);
        for (uint8 k = 0; k <= 9; k++) {
            uint8 n;
            for (uint8 i = 0; i < 5; i++) if ((e >> (k + i)) & 1 == 1) n++;
            if (n >= 3) return true;
        }
        return false;
    }

    // ---------------------------------------------------------------- encrypted helpers

    function _clearLowest(euint16 x) private returns (euint16) {
        return FHE.and(x, FHE.sub(x, uint16(1)));
    }

    /// @dev Highest set bit as a one-hot mask: smear right, then xor with itself shifted.
    function _topbit(euint16 x) private returns (euint16) {
        euint16 y = FHE.or(x, FHE.shr(x, uint8(1)));
        y = FHE.or(y, FHE.shr(y, uint8(2)));
        y = FHE.or(y, FHE.shr(y, uint8(4)));
        y = FHE.or(y, FHE.shr(y, uint8(8)));
        return FHE.xor(y, FHE.shr(y, uint8(1)));
    }

    /// @dev The higher bit of a mask with one or two bits set.
    function _higherOfTwo(euint16 x) private returns (euint16) {
        euint16 c = _clearLowest(x);
        return FHE.select(FHE.ne(c, uint16(0)), c, x);
    }

    /// @dev Bit k set iff ace-low positions k..k+4 are all present (ranks k-1..k+3).
    function _straightBits(euint16 m13) private returns (euint16) {
        euint16 e = FHE.or(FHE.shl(m13, uint8(1)), FHE.and(FHE.shr(m13, uint8(12)), uint16(1)));
        euint16 s = FHE.and(e, FHE.shr(e, uint8(1)));
        s = FHE.and(s, FHE.shr(e, uint8(2)));
        s = FHE.and(s, FHE.shr(e, uint8(3)));
        return FHE.and(s, FHE.shr(e, uint8(4)));
    }

    function _pack(uint8 cat, euint16 t1) private returns (euint32) {
        return FHE.or(FHE.shl(FHE.asEuint32(t1), uint8(13)), uint32(cat) << 26);
    }

    function _pack(uint8 cat, euint16 t1, euint16 t2) private returns (euint32) {
        return FHE.or(_pack(cat, t1), FHE.asEuint32(t2));
    }

    function _masks(BoardInfo memory info, euint8 a, euint8 b) private returns (Masks memory m) {
        euint8 ra = FHE.shr(a, uint8(2));
        euint8 rb = FHE.shr(b, uint8(2));
        euint16 one = FHE.asEuint16(uint16(1));
        m.zero = FHE.asEuint16(uint16(0));
        euint16 mA = FHE.shl(one, ra);
        euint16 mB = FHE.shl(one, rb);
        euint16 pocket = FHE.select(FHE.eq(ra, rb), mA, m.zero);
        euint16 anyHole = FHE.or(mA, mB);

        m.m1 = FHE.or(anyHole, info.b1);

        m.m2 = FHE.or(FHE.and(anyHole, info.b1), pocket);
        if (info.b2 != 0) m.m2 = FHE.or(m.m2, info.b2);

        m.m3 = FHE.and(pocket, info.b1);
        if (info.b2 != 0) m.m3 = FHE.or(m.m3, FHE.and(anyHole, info.b2));
        if (info.b3 != 0) m.m3 = FHE.or(m.m3, info.b3);

        if (info.b2 != 0) {
            m.m4 = FHE.and(pocket, info.b2);
            if (info.b3 != 0) m.m4 = FHE.or(m.m4, FHE.and(anyHole, info.b3));
            if (info.b4 != 0) m.m4 = FHE.or(m.m4, info.b4);
        }

        if (info.hasFlushSuit) {
            m.fa = FHE.eq(FHE.and(a, uint8(3)), info.flushSuit);
            m.fb = FHE.eq(FHE.and(b, uint8(3)), info.flushSuit);
            m.f = FHE.or(
                FHE.or(FHE.select(m.fa, mA, m.zero), FHE.select(m.fb, mB, m.zero)),
                info.flushSuitMask
            );
        }
    }

    function _flushOk(BoardInfo memory info, Masks memory m) private returns (ebool) {
        if (info.flushSuitCount >= 5) return FHE.asEbool(true);
        if (info.flushSuitCount == 4) return FHE.or(m.fa, m.fb);
        return FHE.and(m.fa, m.fb);
    }

    // ---------------------------------------------------------------- public API

    /// @notice Encrypted score of the best five cards of a five-card public board plus two hole cards.
    function score(uint8[5] memory board, euint8 a, euint8 b) public returns (euint32 s) {
        uint8[] memory bd = new uint8[](5);
        for (uint256 i = 0; i < 5; i++) bd[i] = board[i];
        BoardInfo memory info = boardInfo(bd);
        Masks memory m = _masks(info, a, b);

        // High card: seven distinct ranks, keep the top five.
        s = _pack(HIGH_CARD, _clearLowest(_clearLowest(m.m1)));

        // One pair: five kickers, keep the top three.
        ebool isPair = FHE.ne(m.m2, uint16(0));
        s = FHE.select(isPair, _pack(PAIR, m.m2, _clearLowest(_clearLowest(FHE.xor(m.m1, m.m2)))), s);

        // Two pair: two or three pairs; with three, drop the lowest. Kicker: best remaining rank.
        euint16 c1 = _clearLowest(m.m2);
        ebool isTwo = FHE.ne(c1, uint16(0));
        euint16 twoT1 = FHE.select(FHE.ne(_clearLowest(c1), uint16(0)), c1, m.m2);
        s = FHE.select(isTwo, _pack(TWO_PAIR, twoT1, _topbit(FHE.xor(m.m1, twoT1))), s);

        // Trips without a full house: one trips rank and four kickers, keep the top two.
        ebool isTrips = FHE.ne(m.m3, uint16(0));
        s = FHE.select(isTrips, _pack(TRIPS, m.m3, _clearLowest(_clearLowest(FHE.xor(m.m1, m.m3)))), s);

        if (info.straightPossible) {
            euint16 st = _straightBits(m.m1);
            s = FHE.select(FHE.ne(st, uint16(0)), _pack(STRAIGHT, FHE.shl(_topbit(st), uint8(3))), s);
        }

        if (info.hasFlushSuit) {
            // F holds flushSuitCount + fa + fb ranks; keep the top five.
            euint16 f1 = _clearLowest(m.f);
            euint16 t1 = m.f;
            if (info.flushSuitCount >= 5) {
                t1 = FHE.select(FHE.and(m.fa, m.fb), _clearLowest(f1), FHE.select(FHE.or(m.fa, m.fb), f1, m.f));
            } else if (info.flushSuitCount == 4) {
                t1 = FHE.select(FHE.and(m.fa, m.fb), f1, m.f);
            }
            s = FHE.select(_flushOk(info, m), _pack(FLUSH, t1), s);
        }

        if (info.b2 != 0) {
            // Full house: the higher trips rank, then the best other rank held twice or more.
            euint16 fhT1 = _higherOfTwo(m.m3);
            euint32 fh = _pack(FULL_HOUSE, fhT1, _higherOfTwo(FHE.xor(m.m2, fhT1)));
            s = FHE.select(FHE.and(isTrips, isTwo), fh, s);

            ebool isQuads = FHE.ne(m.m4, uint16(0));
            s = FHE.select(isQuads, _pack(QUADS, m.m4, _topbit(FHE.xor(m.m1, m.m4))), s);
        }

        if (info.straightFlushPossible) {
            euint16 sf = _straightBits(m.f);
            s = FHE.select(FHE.ne(sf, uint16(0)), _pack(STRAIGHT_FLUSH, FHE.shl(_topbit(sf), uint8(3))), s);
        }
    }

    /// @notice Encrypted hand category (0 high card .. 8 straight flush) for a 3- to 5-card board.
    function category(uint8[] memory board, euint8 a, euint8 b) public returns (euint8 cat) {
        if (board.length < 3 || board.length > 5) revert BadBoard();
        BoardInfo memory info = boardInfo(board);
        Masks memory m = _masks(info, a, b);

        cat = FHE.asEuint8(HIGH_CARD);
        ebool isPair = FHE.ne(m.m2, uint16(0));
        cat = FHE.select(isPair, FHE.asEuint8(PAIR), cat);
        ebool isTwo = FHE.ne(_clearLowest(m.m2), uint16(0));
        cat = FHE.select(isTwo, FHE.asEuint8(TWO_PAIR), cat);
        ebool isTrips = FHE.ne(m.m3, uint16(0));
        cat = FHE.select(isTrips, FHE.asEuint8(TRIPS), cat);
        if (info.straightPossible) {
            cat = FHE.select(FHE.ne(_straightBits(m.m1), uint16(0)), FHE.asEuint8(STRAIGHT), cat);
        }
        if (info.hasFlushSuit) cat = FHE.select(_flushOk(info, m), FHE.asEuint8(FLUSH), cat);
        if (info.b2 != 0) {
            cat = FHE.select(FHE.and(isTrips, isTwo), FHE.asEuint8(FULL_HOUSE), cat);
            cat = FHE.select(FHE.ne(m.m4, uint16(0)), FHE.asEuint8(QUADS), cat);
        }
        if (info.straightFlushPossible) {
            cat = FHE.select(FHE.ne(_straightBits(m.f), uint16(0)), FHE.asEuint8(STRAIGHT_FLUSH), cat);
        }
    }
}
