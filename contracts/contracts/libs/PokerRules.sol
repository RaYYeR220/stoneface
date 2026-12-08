// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @title PokerRules
/// @notice No-limit hold'em betting for up to six seats: blinds, legal actions, turn order, street
/// flow, side pots and payouts. Plaintext only; the cards live elsewhere.
/// @dev Mirrors packages/engine/src/rules.ts and pots.ts, which are the test oracle: the tests replay
/// random TypeScript hands against this library and compare every field. Change both together.
/// Seats are indexed 0..5 clockwise. Chip totals at a table must fit in uint32.
library PokerRules {
    uint8 internal constant MAX_SEATS = 6;
    uint8 internal constant NO_SEAT = 255;

    uint8 internal constant PREFLOP = 0;
    uint8 internal constant FLOP = 1;
    uint8 internal constant TURN = 2;
    uint8 internal constant RIVER = 3;

    /// @dev Raise covers an opening bet too; its amount is the new total street commitment.
    enum Action {
        None,
        Fold,
        Check,
        Call,
        Raise
    }

    /// @dev One storage slot.
    struct Seat {
        bool occupied;
        bool isBot;
        bool inHand;
        bool folded;
        bool allIn;
        bool acted; // since the last full raise on this street
        uint32 stack;
        uint32 committedStreet;
        uint32 committedTotal;
    }

    struct Hand {
        uint8 street;
        uint8 button;
        uint32 smallBlind;
        uint32 bigBlind;
        uint8 toAct;
        uint32 curBet; // highest street commitment
        uint32 minRaise; // size of the last full raise, at least the big blind
        uint8 lastAggressor;
        uint8 raises; // full raises this street, saturating
        Seat[6] seats;
    }

    struct Legal {
        bool canFold;
        bool canCheck;
        bool canCall;
        uint32 callAmount;
        bool canRaise;
        uint32 minRaiseTo;
        uint32 maxRaiseTo;
    }

    error BadBlinds();
    error BadButton();
    error NotEnoughPlayers();
    error NotYourTurn();
    error BadAction();
    error CannotCheck();
    error NothingToCall();
    error CannotRaise();
    error RaiseTooSmall();
    error RaiseTooLarge();
    error HandOver();
    error StreetNotClosed();
    error NoMoreStreets();
    error NoWinner();
    error NoLiveContributor();

    // ---------------------------------------------------------------- hand flow

    /// @notice Deals in every occupied seat with chips and posts the blinds. Heads-up the button
    /// posts the small blind and acts first preflop. A short blind is all-in.
    function newHand(
        Hand storage h,
        bool[6] memory occupied,
        bool[6] memory isBot,
        uint32[6] memory stacks,
        uint8 button,
        uint32 sb,
        uint32 bb
    ) internal {
        if (bb == 0 || sb > bb) revert BadBlinds();
        if (button >= MAX_SEATS) revert BadButton();
        uint8 players;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            bool inHand = occupied[i] && stacks[i] > 0;
            h.seats[i] = Seat(occupied[i], isBot[i], inHand, false, false, false, stacks[i], 0, 0);
            if (inHand) players++;
        }
        if (players < 2) revert NotEnoughPlayers();
        if (!h.seats[button].inHand) revert BadButton();

        h.street = PREFLOP;
        h.button = button;
        h.smallBlind = sb;
        h.bigBlind = bb;
        h.toAct = NO_SEAT;
        h.minRaise = bb;
        h.lastAggressor = NO_SEAT;
        h.raises = 0;

        (uint8 sbSeat, uint8 bbSeat) = blindSeats(h);
        uint32 sbPosted = _postBlind(h, sbSeat, sb);
        uint32 bbPosted = _postBlind(h, bbSeat, bb);
        h.curBet = sbPosted > bbPosted ? sbPosted : bbPosted;
        (uint8 next, , , ) = nextToAct(h);
        h.toAct = next;
    }

    /// @notice Applies one action for the seat to act. A raise of at least the last full raise
    /// reopens the action for everyone else still able to bet; a short all-in raise lifts the bet
    /// but leaves minRaise and every `acted` flag alone.
    function applyAction(Hand storage h, uint8 seat, Action action, uint32 raiseTo) internal {
        if (seat >= MAX_SEATS || seat != h.toAct) revert NotYourTurn();
        Seat memory s = h.seats[seat];
        uint32 curBet = h.curBet;
        uint32 owed = curBet - s.committedStreet;

        if (action == Action.Fold) {
            s.folded = true;
        } else if (action == Action.Check) {
            if (owed != 0) revert CannotCheck();
        } else if (action == Action.Call) {
            if (owed == 0) revert NothingToCall();
            _commit(s, owed < s.stack ? owed : s.stack);
        } else if (action == Action.Raise) {
            Legal memory legal = legalActions(h, seat);
            if (!legal.canRaise) revert CannotRaise();
            if (raiseTo > legal.maxRaiseTo) revert RaiseTooLarge();
            if (raiseTo < legal.minRaiseTo) revert RaiseTooSmall();
            _commit(s, raiseTo - s.committedStreet);
            uint32 increment = raiseTo - curBet;
            if (increment >= h.minRaise) {
                h.minRaise = increment;
                h.lastAggressor = seat;
                if (h.raises < type(uint8).max) h.raises++;
                _reopen(h, seat);
            }
            h.curBet = raiseTo;
        } else {
            revert BadAction();
        }

        s.acted = true;
        h.seats[seat] = s;
        (uint8 next, , , ) = nextToAct(h);
        h.toAct = next;
    }

    /// @notice Moves to the next street once the current one is closed.
    function advanceStreet(Hand storage h) internal {
        (, bool streetClosed, bool handOver, ) = nextToAct(h);
        if (handOver) revert HandOver();
        if (h.street >= RIVER) revert NoMoreStreets();
        if (!streetClosed) revert StreetNotClosed();

        h.street++;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            Seat storage s = h.seats[i];
            if (!s.inHand) continue;
            s.committedStreet = 0;
            if (!s.folded && !s.allIn) s.acted = false;
        }
        h.curBet = 0;
        h.minRaise = h.bigBlind;
        h.raises = 0;
        h.lastAggressor = NO_SEAT;
        h.toAct = NO_SEAT;
        (uint8 next, , , ) = nextToAct(h);
        h.toAct = next;
    }

    // ---------------------------------------------------------------- queries

    function needsToAct(Hand storage h, uint8 seat) internal view returns (bool) {
        Seat storage s = h.seats[seat];
        return s.inHand && !s.folded && !s.allIn && (!s.acted || s.committedStreet < h.curBet);
    }

    /// @notice The first seat clockwise from toAct (inclusive) that needs to act. With toAct =
    /// NO_SEAT the scan starts where the street starts: after the big blind preflop, after the
    /// button later. A seat never needs to act straight after its own action, so on a settled hand
    /// this returns toAct unchanged.
    /// @dev The street is also closed when a single player could still bet but owes nothing: every
    /// opponent is all-in and no bet could be answered. `runout` means betting is over for the hand.
    function nextToAct(Hand storage h)
        internal
        view
        returns (uint8 seat, bool streetClosed, bool handOver, bool runout)
    {
        uint8 live;
        uint8 active;
        uint8 lone;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            Seat storage s = h.seats[i];
            if (!s.inHand || s.folded) continue;
            live++;
            if (!s.allIn) {
                active++;
                lone = i;
            }
        }
        if (live <= 1) return (NO_SEAT, true, true, false);

        seat = NO_SEAT;
        if (active > 1 || (active == 1 && h.seats[lone].committedStreet < h.curBet)) {
            uint8 start = h.toAct == NO_SEAT ? _streetStart(h) : h.toAct;
            for (uint8 k = 0; k < MAX_SEATS; k++) {
                uint8 i = (start + k) % MAX_SEATS;
                if (needsToAct(h, i)) {
                    seat = i;
                    break;
                }
            }
        }
        streetClosed = seat == NO_SEAT;
        runout = streetClosed && active <= 1;
    }

    /// @notice Everything is false unless it is `seat`'s turn.
    function legalActions(Hand storage h, uint8 seat) internal view returns (Legal memory l) {
        if (seat >= MAX_SEATS || seat != h.toAct) return l;
        Seat memory s = h.seats[seat];
        uint32 owed = h.curBet - s.committedStreet;
        l.canFold = true;
        l.canCheck = owed == 0;
        l.canCall = owed > 0;
        l.callAmount = owed < s.stack ? owed : s.stack;
        // A raise needs a stack beyond the call, an open action and an opponent who can answer it.
        l.canRaise = !s.acted && s.stack > l.callAmount && _otherActive(h, seat);
        if (l.canRaise) {
            l.maxRaiseTo = s.committedStreet + s.stack;
            uint256 minTo = uint256(h.curBet) + h.minRaise;
            l.minRaiseTo = minTo < l.maxRaiseTo ? uint32(minTo) : l.maxRaiseTo;
        }
    }

    /// @notice Heads-up the button posts the small blind; otherwise the next two seats in the hand.
    function blindSeats(Hand storage h) internal view returns (uint8 sbSeat, uint8 bbSeat) {
        uint8 players;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            if (h.seats[i].inHand) players++;
        }
        sbSeat = players == 2 ? h.button : _nextInHand(h, h.button);
        bbSeat = _nextInHand(h, sbSeat);
    }

    /// @notice The only seat that has not folded, or NO_SEAT while two or more remain.
    function uncontestedWinner(Hand storage h) internal view returns (uint8 winner) {
        winner = NO_SEAT;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            Seat storage s = h.seats[i];
            if (!s.inHand || s.folded) continue;
            if (winner != NO_SEAT) return NO_SEAT;
            winner = i;
        }
    }

    // ---------------------------------------------------------------- pots

    /// @notice Main pot and side pots, `count` of them, smallest contribution level first. Each pot
    /// is the layer between consecutive live contribution levels; folded chips count toward it but
    /// folded seats are never eligible. A top pot with one eligible seat is an uncalled bet.
    function buildPots(uint32[6] memory committedTotal, bool[6] memory folded)
        internal
        pure
        returns (uint32[6] memory amounts, bool[6][6] memory eligible, uint8 count)
    {
        uint32[6] memory levels;
        (levels, count) = _liveLevels(committedTotal, folded);
        uint32 prev;
        for (uint8 p = 0; p < count; p++) {
            uint32 level = levels[p];
            uint32 amount;
            for (uint8 i = 0; i < MAX_SEATS; i++) {
                uint32 c = committedTotal[i];
                if (c > prev) amount += (c < level ? c : level) - prev;
                eligible[p][i] = !folded[i] && c >= level;
            }
            amounts[p] = amount;
            prev = level;
        }
        // Only a folded seat can sit above every live level; its excess joins the top pot.
        uint32 excess;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            if (committedTotal[i] > prev) excess += committedTotal[i] - prev;
        }
        if (excess > 0) {
            if (count == 0) revert NoLiveContributor();
            amounts[count - 1] += excess;
        }
    }

    /// @notice Pays each pot to its winners (`winners[pot][seat]`), which the caller takes from that
    /// pot's eligible seats. A pot splits evenly; odd chips go one each to the winners nearest the
    /// button's left, clockwise.
    function distribute(uint32[6] memory amounts, bool[6][6] memory winners, uint8 count, uint8 button)
        internal
        pure
        returns (uint32[6] memory payout)
    {
        for (uint8 p = 0; p < count; p++) {
            uint32 n;
            for (uint8 i = 0; i < MAX_SEATS; i++) {
                if (winners[p][i]) n++;
            }
            if (n == 0) revert NoWinner();
            uint32 share = amounts[p] / n;
            uint32 odd = amounts[p] % n;
            for (uint8 k = 1; k <= MAX_SEATS; k++) {
                uint8 i = uint8((uint256(button) + k) % MAX_SEATS);
                if (!winners[p][i]) continue;
                payout[i] += share;
                if (odd > 0) {
                    payout[i]++;
                    odd--;
                }
            }
        }
    }

    // ---------------------------------------------------------------- internals

    function _commit(Seat memory s, uint32 amount) private pure {
        s.stack -= amount;
        s.committedStreet += amount;
        s.committedTotal += amount;
        if (s.stack == 0) s.allIn = true;
    }

    function _postBlind(Hand storage h, uint8 seat, uint32 blind) private returns (uint32 posted) {
        Seat memory s = h.seats[seat];
        posted = blind < s.stack ? blind : s.stack;
        _commit(s, posted);
        h.seats[seat] = s;
    }

    /// @dev After a full raise, everyone else who can still bet has to act again.
    function _reopen(Hand storage h, uint8 raiser) private {
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            if (i == raiser) continue;
            Seat storage o = h.seats[i];
            if (o.acted && o.inHand && !o.folded && !o.allIn) o.acted = false;
        }
    }

    function _otherActive(Hand storage h, uint8 seat) private view returns (bool) {
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            if (i == seat) continue;
            Seat storage o = h.seats[i];
            if (o.inHand && !o.folded && !o.allIn) return true;
        }
        return false;
    }

    function _nextInHand(Hand storage h, uint8 from) private view returns (uint8) {
        for (uint8 k = 1; k <= MAX_SEATS; k++) {
            uint8 i = (from + k) % MAX_SEATS;
            if (h.seats[i].inHand) return i;
        }
        return NO_SEAT;
    }

    function _streetStart(Hand storage h) private view returns (uint8) {
        if (h.street == PREFLOP) {
            (, uint8 bbSeat) = blindSeats(h);
            return (bbSeat + 1) % MAX_SEATS;
        }
        return (h.button + 1) % MAX_SEATS;
    }

    /// @dev Distinct positive contributions of seats that have not folded, ascending.
    function _liveLevels(uint32[6] memory committedTotal, bool[6] memory folded)
        private
        pure
        returns (uint32[6] memory levels, uint8 n)
    {
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            uint32 c = committedTotal[i];
            if (folded[i] || c == 0) continue;
            uint8 j = n;
            bool seen;
            for (uint8 k = 0; k < n; k++) {
                if (levels[k] == c) {
                    seen = true;
                    break;
                }
            }
            if (seen) continue;
            while (j > 0 && levels[j - 1] > c) {
                levels[j] = levels[j - 1];
                j--;
            }
            levels[j] = c;
            n++;
        }
    }
}
