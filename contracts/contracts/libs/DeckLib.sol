// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint32} from "@fhevm/solidity/lib/FHE.sol";

/// @title DeckLib
/// @notice Deals cards from a 52-card deck without replacement, entirely under encryption.
/// @dev Card ids are 0..51: rank = id >> 2 (0 = deuce .. 12 = ace), suit = id & 3.
///
/// The library never materialises a shuffled deck. For the cards dealt so far, sorted ascending
/// as s[0] < s[1] < ..., it stores the encrypted gaps g[j] = s[j] - j: the number of cards still
/// in the deck that sit below s[j]. The gaps are non-decreasing. Card number t is drawn like this:
///
///   1. r = (rand26 * (52 - t)) >> 26 picks a uniform position among the 52 - t cards still in the
///      deck. Relative bias is at most (52 - t) / 2^26, about 7.7e-7, because 2^26 is not a multiple
///      of 52 - t.
///   2. p = #{ j : g[j] <= r } is the number of dealt cards below the card at that position, so the
///      card is v = r + p. Every comparison is independent and p is one FHE.sum, so the encrypted
///      depth per card does not grow with t.
///   3. The new gap list is the old one with r inserted at index p, and every entry after it
///      lowered by one. The comparisons from step 2 already say which entries move.
///
/// Each card is uniform over the cards not yet dealt, so the sequence is a uniformly random ordered
/// draw without replacement. No plaintext card exists anywhere, and nobody chooses the order.
library DeckLib {
    uint8 internal constant DECK_SIZE = 52;
    uint8 internal constant MAX_DEALT = 17; // 6 seats x 2 hole cards + 5 board cards
    uint8 internal constant RAND_BITS = 26;

    struct Deck {
        euint8[17] gaps;
        uint8 dealt;
    }

    error DeckExhausted();

    /// @notice Starts a fresh deck. Old handles stay in storage and are never read again.
    function reset(Deck storage d) public {
        d.dealt = 0;
    }

    /// @notice Deals n cards in one transaction. The caller decides who may decrypt them.
    /// @dev The gap list is kept in memory while dealing and written back once at the end.
    function deal(Deck storage d, uint8 n) public returns (euint8[] memory cards) {
        uint8 t = d.dealt;
        if (uint256(t) + n > MAX_DEALT) revert DeckExhausted();

        euint8[17] memory g;
        for (uint8 j = 0; j < t; j++) g[j] = d.gaps[j];

        cards = new euint8[](n);
        for (uint8 i = 0; i < n; i++) {
            cards[i] = _draw(g, t);
            t++;
        }

        for (uint8 j = 0; j < t; j++) d.gaps[j] = FHE.allowThis(g[j]);
        d.dealt = t;
    }

    /// @dev Draws card number t and updates the gap list g[0..t] in memory.
    function _draw(euint8[17] memory g, uint8 t) private returns (euint8 card) {
        euint32 raw = FHE.randEuint32(uint32(1) << RAND_BITS);
        euint8 r = FHE.asEuint8(FHE.shr(FHE.mul(raw, uint32(DECK_SIZE - t)), RAND_BITS));

        if (t == 0) {
            g[0] = r;
            return r;
        }

        // below[j] = g[j] <= r, a run of trues followed by falses because g is non-decreasing.
        ebool[17] memory below;
        euint8[] memory ones = new euint8[](t);
        for (uint8 j = 0; j < t; j++) {
            below[j] = FHE.le(g[j], r);
            ones[j] = FHE.asEuint8(below[j]);
        }
        card = FHE.add(r, FHE.sum(ones));

        // new[0] = below[0] ? g[0] : r
        // new[j] = below[j] ? g[j] : (below[j-1] ? r : g[j-1] - 1)
        // new[t] = below[t-1] ? r : g[t-1] - 1
        // g[j-1] - 1 is only selected when g[j-1] > r >= 0, so it never wraps when used.
        euint8 prevOld = g[0];
        g[0] = FHE.select(below[0], g[0], r);
        for (uint8 j = 1; j < t; j++) {
            euint8 old = g[j];
            euint8 moved = FHE.select(below[j - 1], r, FHE.sub(prevOld, 1));
            g[j] = FHE.select(below[j], old, moved);
            prevOld = old;
        }
        g[t] = FHE.select(below[t - 1], r, FHE.sub(prevOld, 1));
    }
}
