// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint32} from "@fhevm/solidity/lib/FHE.sol";
import {DeckLib} from "./DeckLib.sol";
import {HandEval} from "./HandEval.sol";
import {BotBrain} from "./BotBrain.sol";
import {PokerRules} from "./PokerRules.sol";

/// @title HandCrypto
/// @notice The encrypted half of a hand: dealing, bots reading and playing their cards, and judging
/// the showdown. Every step is resumable: it does as much as the remaining gas allows and reports
/// whether it finished. The table contract decides what comes next.
library HandCrypto {
    uint8 internal constant MAX_SEATS = 6;
    uint8 internal constant MAX_BOTS_PER_TX = 3; // keeps the encrypted dependency depth under the cap

    // FHE compute (HCU) a transaction may spend is capped at 20M by the network; stay well inside it.
    uint256 internal constant HCU_BUDGET = 16_000_000;
    uint256 internal constant HCU_CARD_BASE = 321_000; // measured: a card costs base + slope × cards already out
    uint256 internal constant HCU_CARD_SLOPE = 252_000;
    uint8 internal constant MAX_STRENGTHS_PER_TX = 4;
    uint8 internal constant MAX_SCORES_PER_TX = 2;

    // Gas each unit needs before it is started (the first unit of a call always runs).
    uint256 internal constant GAS_HOLE = 5_000_000;
    uint256 internal constant GAS_BOARD_CARD = 4_000_000;
    uint256 internal constant GAS_STRENGTH = 4_000_000;
    uint256 internal constant GAS_BOT = 5_000_000;
    uint256 internal constant GAS_EVAL = 9_000_000;

    error ShortCleartexts();

    /// @dev Encrypted state of the current hand.
    struct Secret {
        DeckLib.Deck deck;
        euint8[2][6] hole;
        euint8[5] board;
        euint8[6] strength;
        BotBrain.Chain chain;
        BotBrain.Seat[6] botSeats;
        euint8[6] codes;
        euint32[6] raiseTos;
        euint32[6] scores;
        ebool[6][6] winners; // [pot][seat]
    }

    /// @dev Plaintext bookkeeping of the current hand.
    struct Progress {
        uint8 holeDealt; // bitmask of seats holding cards
        uint8 boardDealt;
        uint8 boardTarget;
        uint8 boardRevealed;
        uint8[5] boardClear;
        uint8 strengthDone; // bitmask of bots that have read this street
        uint8 evalDone; // bitmask of contenders scored
        uint8 chainCursor;
        uint8[] chainSeats;
        bool runout;
        uint8 potCount;
        uint32[6] potAmounts;
        bool[6][6] potEligible;
        bool[6] shown;
        bytes32[] pending; // handles awaiting public decryption, in proof order
        address[6] owners; // who held each seat in this hand, for Show
        address[6] actors;
    }

    // ------------------------------------------------------------------ dealing

    /// @notice Two cards to every seat in the hand. Humans (owner and session key) may decrypt their
    /// own; bot cards are readable by no account at all.
    /// @return done whether every seat holds two cards
    /// @return dealtNow bitmask of seats dealt in this call
    function dealHole(
        Secret storage sec,
        Progress storage pr,
        PokerRules.Hand storage h,
        address[6] memory owners,
        address[6] memory actors
    ) public returns (bool done, uint8 dealtNow) {
        uint256 spent;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            if (!h.seats[i].inHand || pr.holeDealt & (uint8(1) << i) != 0) continue;
            uint256 cost = 2 * HCU_CARD_BASE + HCU_CARD_SLOPE * (2 * uint256(sec.deck.dealt) + 1);
            if (dealtNow != 0 && (gasleft() < GAS_HOLE || spent + cost > HCU_BUDGET)) return (false, dealtNow);
            spent += cost;
            euint8[] memory cards = DeckLib.deal(sec.deck, 2);
            for (uint8 c = 0; c < 2; c++) {
                sec.hole[i][c] = FHE.allowThis(cards[c]);
                if (!h.seats[i].isBot) {
                    FHE.allow(cards[c], owners[i]);
                    if (actors[i] != owners[i]) FHE.allow(cards[c], actors[i]);
                }
            }
            pr.holeDealt |= uint8(1) << i;
            dealtNow |= uint8(1) << i;
        }
        done = true;
    }

    /// @notice Deals board cards up to `boardTarget`; once there, opens them for public decryption.
    /// @return done whether the target was reached
    function dealBoard(Secret storage sec, Progress storage pr) public returns (bool done) {
        bool did;
        uint256 spent;
        while (pr.boardDealt < pr.boardTarget) {
            uint256 cost = HCU_CARD_BASE + HCU_CARD_SLOPE * uint256(sec.deck.dealt);
            if (did && (gasleft() < GAS_BOARD_CARD || spent + cost > HCU_BUDGET)) return false;
            spent += cost;
            euint8[] memory cards = DeckLib.deal(sec.deck, 1);
            sec.board[pr.boardDealt] = FHE.allowThis(cards[0]);
            pr.boardDealt++;
            did = true;
        }
        for (uint8 i = pr.boardRevealed; i < pr.boardDealt; i++) {
            FHE.makePubliclyDecryptable(sec.board[i]);
            pr.pending.push(euint8.unwrap(sec.board[i]));
        }
        return true;
    }

    // ------------------------------------------------------------------ bots

    /// @notice Each live bot reads its own hand against the revealed board, under encryption.
    function computeStrengths(Secret storage sec, Progress storage pr, PokerRules.Hand storage h)
        public
        returns (bool done)
    {
        uint8[] memory board = new uint8[](pr.boardRevealed);
        for (uint8 i = 0; i < pr.boardRevealed; i++) board[i] = pr.boardClear[i];
        uint8 n;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            PokerRules.Seat storage s = h.seats[i];
            if (!s.inHand || !s.isBot || s.folded || s.allIn || pr.strengthDone & (uint8(1) << i) != 0) continue;
            if (n > 0 && (n == MAX_STRENGTHS_PER_TX || gasleft() < GAS_STRENGTH)) return false;
            euint8 st = board.length == 0
                ? BotBrain.preflopStrength(sec.hole[i][0], sec.hole[i][1])
                : BotBrain.postflopStrength(board, sec.hole[i][0], sec.hole[i][1]);
            sec.strength[i] = FHE.allowThis(st);
            pr.strengthDone |= uint8(1) << i;
            n++;
        }
        return true;
    }

    /// @notice Sets up the bots that act back to back from `first` until a human who can act, with
    /// the betting state they start from (public so far) moved into encrypted form.
    function startChain(Secret storage sec, Progress storage pr, PokerRules.Hand storage h, uint8 first) public {
        delete pr.chainSeats;
        pr.chainCursor = 0;
        sec.chain.curBet = FHE.allowThis(FHE.asEuint32(h.curBet));
        sec.chain.minRaise = FHE.allowThis(FHE.asEuint32(h.minRaise));
        sec.chain.pot = FHE.allowThis(FHE.asEuint32(pot(h)));
        sec.chain.raises = FHE.allowThis(FHE.asEuint8(h.raises > 250 ? 250 : h.raises));

        for (uint8 k = 0; k < MAX_SEATS; k++) {
            uint8 i = uint8((uint256(first) + k) % MAX_SEATS);
            PokerRules.Seat storage s = h.seats[i];
            if (!s.inHand || s.folded || s.allIn) continue;
            if (!s.isBot) break;
            pr.chainSeats.push(i);
            BotBrain.Seat storage b = sec.botSeats[i];
            b.committed = FHE.allowThis(FHE.asEuint32(s.committedStreet));
            b.stack = FHE.allowThis(FHE.asEuint32(s.stack));
            b.folded = FHE.allowThis(FHE.asEbool(false));
            b.allIn = FHE.allowThis(FHE.asEbool(false));
            b.acted = FHE.allowThis(FHE.asEbool(s.acted));
        }
    }

    /// @notice Lets the chained bots decide. When all have, their decisions (and nothing else) are
    /// opened for public decryption, two handles per bot: action code, then raise-to.
    /// @return done whether every bot in the chain has decided
    function runChain(Secret storage sec, Progress storage pr, PokerRules.Hand storage h)
        public
        returns (bool done)
    {
        uint8[] memory seats = pr.chainSeats;
        uint8 street = h.street;
        uint32 bb = h.bigBlind;
        uint8 n;
        while (pr.chainCursor < seats.length) {
            if (n == MAX_BOTS_PER_TX || (n > 0 && gasleft() < GAS_BOT)) return false;
            uint8 seat = seats[pr.chainCursor];
            (euint8 code, euint32 raiseTo) =
                BotBrain.step(sec.chain, sec.botSeats, seat, seats, sec.strength[seat], FHE.randEuint8(), street, bb);
            sec.codes[seat] = FHE.allowThis(code);
            sec.raiseTos[seat] = FHE.allowThis(raiseTo);
            pr.chainCursor++;
            n++;
        }
        for (uint256 k = 0; k < seats.length; k++) {
            FHE.makePubliclyDecryptable(sec.codes[seats[k]]);
            FHE.makePubliclyDecryptable(sec.raiseTos[seats[k]]);
            pr.pending.push(euint8.unwrap(sec.codes[seats[k]]));
            pr.pending.push(euint32.unwrap(sec.raiseTos[seats[k]]));
        }
        return true;
    }

    // ------------------------------------------------------------------ showdown

    /// @notice Scores every hand still in, under encryption.
    function scoreContenders(Secret storage sec, Progress storage pr, PokerRules.Hand storage h)
        public
        returns (bool done, uint8 scoredNow)
    {
        uint8[5] memory board = pr.boardClear;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            if (!h.seats[i].inHand || h.seats[i].folded || pr.evalDone & (uint8(1) << i) != 0) continue;
            if (scoredNow > 0 && (scoredNow == MAX_SCORES_PER_TX || gasleft() < GAS_EVAL)) return (false, scoredNow);
            sec.scores[i] = FHE.allowThis(HandEval.score(board, sec.hole[i][0], sec.hole[i][1]));
            pr.evalDone |= uint8(1) << i;
            scoredNow++;
        }
        return (true, scoredNow);
    }

    /// @notice Builds the pots and, for each pot with two or more eligible hands, one encrypted
    /// "this hand is the best" bit per eligible seat. Only those bits are opened for decryption.
    function resolvePots(Secret storage sec, Progress storage pr, PokerRules.Hand storage h) public {
        uint32[6] memory committed;
        bool[6] memory folded;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            committed[i] = h.seats[i].committedTotal;
            folded[i] = !h.seats[i].inHand || h.seats[i].folded;
        }
        (uint32[6] memory amounts, bool[6][6] memory eligible, uint8 count) = PokerRules.buildPots(committed, folded);
        pr.potAmounts = amounts;
        pr.potEligible = eligible;
        pr.potCount = count;

        for (uint8 p = 0; p < count; p++) {
            euint32 best;
            uint8 n;
            for (uint8 i = 0; i < MAX_SEATS; i++) {
                if (!eligible[p][i]) continue;
                best = n == 0 ? sec.scores[i] : FHE.max(best, sec.scores[i]);
                n++;
            }
            if (n < 2) continue;
            for (uint8 i = 0; i < MAX_SEATS; i++) {
                if (!eligible[p][i]) continue;
                ebool won = FHE.eq(sec.scores[i], best);
                sec.winners[p][i] = FHE.allowThis(won);
                FHE.makePubliclyDecryptable(won);
                pr.pending.push(ebool.unwrap(won));
            }
        }
    }

    /// @notice Reads the proven winner bits (in `pending` order) back into a [pot][seat] table, and
    /// opens every hand that won a contested pot for everyone to see. Losing hands stay sealed.
    function readWinners(Secret storage sec, Progress storage pr, bytes memory cleartexts)
        public
        returns (bool[6][6] memory winners)
    {
        uint256 k;
        for (uint8 p = 0; p < pr.potCount; p++) {
            uint8 eligible;
            uint8 only;
            for (uint8 i = 0; i < MAX_SEATS; i++) {
                if (pr.potEligible[p][i]) {
                    eligible++;
                    only = i;
                }
            }
            if (eligible == 1) {
                winners[p][only] = true;
                continue;
            }
            for (uint8 i = 0; i < MAX_SEATS; i++) {
                if (!pr.potEligible[p][i]) continue;
                bool won = word(cleartexts, k++) != 0;
                winners[p][i] = won;
                if (won && !pr.shown[i]) {
                    pr.shown[i] = true;
                    FHE.makePubliclyDecryptable(sec.hole[i][0]);
                    FHE.makePubliclyDecryptable(sec.hole[i][1]);
                }
            }
        }
    }

    // ------------------------------------------------------------------ helpers

    function pot(PokerRules.Hand storage h) internal view returns (uint32 total) {
        for (uint8 i = 0; i < MAX_SEATS; i++) total += h.seats[i].committedTotal;
    }

    /// @dev The k-th 32-byte word of an ABI-encoded list of static values.
    function word(bytes memory data, uint256 k) internal pure returns (uint256 v) {
        if (data.length < 32 * (k + 1)) revert ShortCleartexts();
        assembly ("memory-safe") {
            v := mload(add(data, add(32, mul(32, k))))
        }
    }
}
