import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  Action,
  MAX_SEATS,
  NO_SEAT,
  RulesError,
  Street,
  advanceStreet,
  applyAction,
  buildPots,
  distribute,
  legalActions,
  needsToAct,
  newHand,
  nextToAct,
  uncontestedWinner,
  type HandState,
  type RulesErrorCode,
  type SeatSetup,
} from "../src/index.ts";

const EMPTY: SeatSetup = { occupied: false, isBot: false, stack: 0 };

/** Six seats with the given stacks; undefined means an empty seat. */
function table(stacks: (number | undefined)[]): SeatSetup[] {
  const seats: SeatSetup[] = [];
  for (let i = 0; i < MAX_SEATS; i++) {
    const stack = stacks[i];
    seats.push(stack === undefined ? EMPTY : { occupied: true, isBot: false, stack });
  }
  return seats;
}

function throwsCode(fn: () => unknown, code: RulesErrorCode): void {
  assert.throws(fn, (e: unknown) => e instanceof RulesError && e.code === code);
}

function act(h: HandState, action: Action, raiseTo = 0): HandState {
  return applyAction(h, h.toAct, action, raiseTo);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

void describe("betting rules", () => {
  void it("HU preflop: button posts SB and acts first; BB has option", () => {
    let h = newHand(table([1000, , , 1000]), 3, 5, 10);
    assert.equal(h.seats[3].committedStreet, 5);
    assert.equal(h.seats[3].stack, 995);
    assert.equal(h.seats[0].committedStreet, 10);
    assert.equal(h.curBet, 10);
    assert.equal(h.minRaise, 10);
    assert.equal(h.toAct, 3);
    assert.ok(h.seats.every((s) => !s.acted));

    assert.deepEqual(legalActions(h, 3), {
      canFold: true,
      canCheck: false,
      canCall: true,
      callAmount: 5,
      canRaise: true,
      minRaiseTo: 20,
      maxRaiseTo: 1000,
    });
    assert.equal(legalActions(h, 0).canFold, false);
    throwsCode(() => applyAction(h, 0, Action.Check), "NotYourTurn");

    h = act(h, Action.Call);
    assert.equal(h.toAct, 0);
    const option = legalActions(h, 0);
    assert.ok(option.canCheck && option.canRaise && !option.canCall);
    assert.equal(option.minRaiseTo, 20);

    h = act(h, Action.Check);
    assert.deepEqual(nextToAct(h), { seat: NO_SEAT, streetClosed: true, handOver: false, runout: false });
    assert.equal(h.toAct, NO_SEAT);
  });

  void it("3-handed blinds and UTG order", () => {
    // Seat 5 is occupied but busted, so it sits the hand out.
    let h = newHand(table([, 500, 500, , 500, 0]), 4, 5, 10);
    assert.deepEqual(
      h.seats.map((s) => s.inHand),
      [false, true, true, false, true, false],
    );
    assert.equal(h.seats[1].committedStreet, 5);
    assert.equal(h.seats[2].committedStreet, 10);
    assert.equal(h.toAct, 4, "three-handed, the button is under the gun");

    h = act(h, Action.Call);
    assert.equal(h.toAct, 1);
    h = act(h, Action.Call);
    assert.equal(h.toAct, 2);
    assert.ok(needsToAct(h, 2), "the big blind keeps the option");
    h = act(h, Action.Check);
    assert.ok(nextToAct(h).streetClosed);

    h = newHand(table([300, 300, 300, 300, 300, 300]), 2, 5, 10);
    assert.equal(h.seats[3].committedStreet, 5);
    assert.equal(h.seats[4].committedStreet, 10);
    assert.equal(h.toAct, 5);
  });

  void it("min-raise rule and full raise reopens action", () => {
    let h = newHand(table([1000, 1000, 1000]), 0, 5, 10);
    assert.equal(h.toAct, 0);
    h = act(h, Action.Raise, 30);
    assert.equal(h.minRaise, 20);
    assert.equal(h.lastAggressor, 0);
    assert.equal(h.raises, 1);

    assert.equal(legalActions(h, 1).minRaiseTo, 50);
    throwsCode(() => act(h, Action.Raise, 45), "RaiseTooSmall");
    h = act(h, Action.Call);

    assert.equal(h.toAct, 2);
    h = act(h, Action.Raise, 80);
    assert.equal(h.minRaise, 50);
    assert.equal(h.lastAggressor, 2);
    assert.equal(h.raises, 2);
    assert.ok(!h.seats[0].acted && !h.seats[1].acted, "a full raise reopens the action");

    assert.equal(h.toAct, 0);
    const legal = legalActions(h, 0);
    assert.ok(legal.canRaise);
    assert.equal(legal.callAmount, 50);
    assert.equal(legal.minRaiseTo, 130);
    throwsCode(() => act(h, Action.Raise, 129), "RaiseTooSmall");
    throwsCode(() => act(h, Action.Raise, 1001), "RaiseTooLarge");
    throwsCode(() => act(h, Action.Check), "CannotCheck");
    h = act(h, Action.Call);
    h = act(h, Action.Call);
    assert.ok(nextToAct(h).streetClosed);
    assert.deepEqual(
      h.seats.slice(0, 3).map((s) => s.committedTotal),
      [80, 80, 80],
    );
  });

  void it("short all-in does not reopen betting", () => {
    let h = newHand(table([1000, 1000, 45]), 0, 5, 10);
    h = act(h, Action.Raise, 30);
    h = act(h, Action.Call);
    assert.equal(h.toAct, 2);
    const shove = legalActions(h, 2);
    assert.equal(shove.minRaiseTo, 45, "a stack short of a full raise may still go all-in");
    assert.equal(shove.maxRaiseTo, 45);
    h = act(h, Action.Raise, 45);
    assert.ok(h.seats[2].allIn);
    assert.equal(h.curBet, 45);
    assert.equal(h.minRaise, 20);
    assert.equal(h.lastAggressor, 0);
    assert.equal(h.raises, 1);

    assert.equal(h.toAct, 0);
    const facing = legalActions(h, 0);
    assert.ok(facing.canCall && !facing.canRaise);
    assert.equal(facing.callAmount, 15);
    throwsCode(() => act(h, Action.Raise, 65), "CannotRaise");
    h = act(h, Action.Call);
    assert.ok(!legalActions(h, 1).canRaise);
    h = act(h, Action.Call);
    assert.deepEqual(nextToAct(h), { seat: NO_SEAT, streetClosed: true, handOver: false, runout: false });

    // A seat that has not acted yet may still raise over a short all-in, and a full raise then
    // reopens the original raiser.
    h = newHand(table([40, 1000, 1000, 1000]), 0, 5, 10);
    assert.equal(h.toAct, 3);
    h = act(h, Action.Raise, 30);
    h = act(h, Action.Raise, 40);
    assert.equal(h.minRaise, 20);
    assert.equal(h.toAct, 1);
    assert.equal(legalActions(h, 1).minRaiseTo, 60);
    h = act(h, Action.Raise, 60);
    assert.equal(h.lastAggressor, 1);
    assert.equal(h.toAct, 2);
    h = act(h, Action.Call);
    assert.equal(h.toAct, 3);
    assert.ok(legalActions(h, 3).canRaise);
  });

  void it("fold to one player ends hand", () => {
    let h = newHand(table([100, 100, 100]), 0, 5, 10);
    h = act(h, Action.Fold);
    assert.equal(uncontestedWinner(h), NO_SEAT);
    h = act(h, Action.Fold);
    assert.deepEqual(nextToAct(h), { seat: NO_SEAT, streetClosed: true, handOver: true, runout: false });
    assert.equal(h.toAct, NO_SEAT);
    assert.equal(uncontestedWinner(h), 2);
    throwsCode(() => advanceStreet(h), "HandOver");
    throwsCode(() => applyAction(h, 2, Action.Check), "NotYourTurn");

    const pots = buildPots(
      h.seats.map((s) => s.committedTotal),
      h.seats.map((s) => s.folded),
    );
    assert.deepEqual(pots, [{ amount: 15, eligible: [false, false, true, false, false, false] }]);
    assert.deepEqual(distribute(pots, [pots[0].eligible], h.button), [0, 0, 15, 0, 0, 0]);
  });

  void it("street advance resets and postflop order", () => {
    let h = newHand(table([1000, , , 1000]), 3, 5, 10);
    throwsCode(() => advanceStreet(h), "StreetNotClosed");
    h = act(h, Action.Raise, 30);
    h = act(h, Action.Call);
    h = advanceStreet(h);
    assert.equal(h.street, Street.Flop);
    assert.equal(h.toAct, 0, "heads-up the big blind acts first after the flop");
    assert.equal(h.curBet, 0);
    assert.equal(h.minRaise, 10);
    assert.equal(h.raises, 0);
    assert.equal(h.lastAggressor, NO_SEAT);
    for (const s of [h.seats[0], h.seats[3]]) {
      assert.equal(s.committedStreet, 0);
      assert.equal(s.committedTotal, 30);
      assert.equal(s.acted, false);
    }
    const open = legalActions(h, 0);
    assert.ok(open.canCheck && open.canRaise);
    assert.equal(open.minRaiseTo, 10);

    h = act(h, Action.Check);
    h = act(h, Action.Raise, 25);
    assert.equal(h.minRaise, 25);
    h = act(h, Action.Call);
    for (const street of [Street.Turn, Street.River]) {
      h = advanceStreet(h);
      assert.equal(h.street, street);
      assert.equal(h.toAct, 0);
      h = act(h, Action.Check);
      h = act(h, Action.Check);
    }
    throwsCode(() => advanceStreet(h), "NoMoreStreets");

    // The small blind folded, so the big blind is first after the button on the flop.
    h = newHand(table([500, 500, 500]), 0, 5, 10);
    h = act(h, Action.Call);
    h = act(h, Action.Fold);
    h = act(h, Action.Check);
    h = advanceStreet(h);
    assert.equal(h.toAct, 2);
    assert.equal(h.seats[1].acted, true, "folded seats are left alone");
  });

  void it("runout when all but one are all-in", () => {
    let h = newHand(table([200, 100, 1000]), 0, 5, 10);
    h = act(h, Action.Raise, 200);
    h = act(h, Action.Call);
    assert.ok(h.seats[1].allIn);
    assert.equal(h.seats[1].committedTotal, 100);
    const last = legalActions(h, 2);
    assert.ok(last.canCall && !last.canRaise, "nobody is left to answer a raise");
    h = act(h, Action.Call);
    assert.deepEqual(nextToAct(h), { seat: NO_SEAT, streetClosed: true, handOver: false, runout: true });
    for (const street of [Street.Flop, Street.Turn, Street.River]) {
      h = advanceStreet(h);
      assert.equal(h.street, street);
      assert.equal(h.toAct, NO_SEAT);
      assert.ok(nextToAct(h).runout);
    }
    throwsCode(() => advanceStreet(h), "NoMoreStreets");
    assert.deepEqual(
      buildPots(
        h.seats.map((s) => s.committedTotal),
        h.seats.map((s) => s.folded),
      ).map((p) => p.amount),
      [300, 200],
    );

    // Heads-up big blind all-in for less than the small blind: nothing left to bet.
    h = newHand(table([1000, 5]), 0, 10, 20);
    assert.equal(h.curBet, 10);
    assert.ok(h.seats[1].allIn);
    assert.equal(h.toAct, NO_SEAT);
    assert.ok(nextToAct(h).runout);
    assert.deepEqual(
      buildPots(
        h.seats.map((s) => s.committedTotal),
        h.seats.map((s) => s.folded),
      ),
      [
        { amount: 10, eligible: [true, true, false, false, false, false] },
        { amount: 5, eligible: [true, false, false, false, false, false] },
      ],
    );

    // Small blind all-in for less than the big blind: the big blind has nobody to raise against.
    h = newHand(table([6, 1000]), 0, 10, 20);
    assert.equal(h.curBet, 20);
    assert.equal(h.toAct, NO_SEAT);
    assert.ok(nextToAct(h).runout);
  });

  void it("side pots with short all-in and odd chip", () => {
    const folded = [false, false, false, true, false, false];
    const pots = buildPots([25, 100, 100, 30, 0, 0], folded);
    assert.deepEqual(pots, [
      { amount: 100, eligible: [true, true, true, false, false, false] },
      { amount: 155, eligible: [false, true, true, false, false, false] },
    ]);

    const none = [false, false, false, false, false, false];
    const only = (...seats: number[]) => none.map((_, i) => seats.includes(i));
    // Seat 0 wins the main pot; 1 and 2 chop the side pot and the odd chip goes left of the button.
    assert.deepEqual(distribute(pots, [only(0), only(1, 2)], 1), [100, 77, 78, 0, 0, 0]);
    assert.deepEqual(distribute(pots, [only(0), only(1, 2)], 2), [100, 78, 77, 0, 0, 0]);
    // Three-way chop of 100 and two-way of 155, button on seat 2: seats 0 then 1 get the odd chips.
    assert.deepEqual(distribute(pots, [only(0, 1, 2), only(1, 2)], 2), [34, 111, 110, 0, 0, 0]);

    // An uncalled top layer is a pot of its own that only its owner can win.
    const refund = buildPots([25, 120, 100, 30, 0, 0], folded);
    assert.deepEqual(
      refund.map((p) => p.amount),
      [100, 155, 20],
    );
    assert.deepEqual(refund[2].eligible, only(1));

    throwsCode(() => distribute(pots, [only(0), only(0, 1)], 0), "NotEligible");
    throwsCode(() => distribute(pots, [only(0), none], 0), "NoWinner");
  });

  void it("chips conserved over 10,000 random legal action sequences", () => {
    const rand = mulberry32(0x5707e);
    const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
    let showdowns = 0;
    let uncontested = 0;
    let runouts = 0;

    for (let hand = 0; hand < 10_000; hand++) {
      const bigBlind = [2, 10, 20, 50][int(0, 3)];
      const smallBlind = rand() < 0.15 ? bigBlind : Math.max(1, Math.floor(bigBlind / 2));
      const seats: SeatSetup[] = [];
      for (let i = 0; i < MAX_SEATS; i++) {
        const r = rand();
        if (r < 0.2) seats.push(EMPTY);
        else if (r < 0.25) seats.push({ occupied: true, isBot: true, stack: 0 });
        else if (r < 0.45) seats.push({ occupied: true, isBot: rand() < 0.5, stack: int(1, 3 * bigBlind) });
        else seats.push({ occupied: true, isBot: rand() < 0.5, stack: int(bigBlind, 150 * bigBlind) });
      }
      const inHand = seats.map((s, i) => (s.occupied && s.stack > 0 ? i : -1)).filter((i) => i >= 0);
      if (inHand.length < 2) {
        assert.throws(() => newHand(seats, 0, smallBlind, bigBlind), RulesError);
        continue;
      }
      const button = inHand[int(0, inHand.length - 1)];
      const initial = seats.map((s) => s.stack);
      const initialTotal = initial.reduce((a, b) => a + b, 0);

      let h = newHand(seats, button, smallBlind, bigBlind);
      let ranOut = false;
      for (let steps = 0; ; steps++) {
        assert.ok(steps < 500, "hand does not terminate");
        h.seats.forEach((s, i) => {
          assert.equal(s.stack + s.committedTotal, initial[i]);
          assert.ok(s.committedStreet <= h.curBet);
        });
        const turn = nextToAct(h);
        if (turn.handOver) {
          uncontested++;
          break;
        }
        if (turn.streetClosed) {
          if (turn.runout) ranOut = true;
          if (h.street === Street.River) {
            showdowns++;
            break;
          }
          h = advanceStreet(h);
          continue;
        }
        assert.equal(turn.seat, h.toAct);
        const legal = legalActions(h, h.toAct);
        const r = rand();
        if (r < (legal.canCall ? 0.3 : 0.05)) h = act(h, Action.Fold);
        else if (legal.canRaise && r < 0.5) {
          const q = rand();
          const to =
            q < 0.5
              ? legal.minRaiseTo
              : q < 0.65
                ? legal.maxRaiseTo
                : int(legal.minRaiseTo, legal.maxRaiseTo);
          h = act(h, Action.Raise, to);
        } else h = act(h, legal.canCheck ? Action.Check : Action.Call);
      }

      const committed = h.seats.map((s) => s.committedTotal);
      const pots = buildPots(
        committed,
        h.seats.map((s) => s.folded),
      );
      const potTotal = pots.reduce((a, p) => a + p.amount, 0);
      const committedTotal = committed.reduce((a, b) => a + b, 0);
      assert.equal(potTotal, committedTotal);

      const solo = uncontestedWinner(h);
      const winners = pots.map((p) => {
        if (solo !== NO_SEAT) {
          assert.deepEqual(
            p.eligible,
            p.eligible.map((_, i) => i === solo),
          );
        }
        const eligible = p.eligible.map((e, i) => (e ? i : -1)).filter((i) => i >= 0);
        assert.ok(eligible.length > 0);
        const picked = eligible.filter(() => rand() < 0.5);
        if (picked.length === 0) picked.push(eligible[int(0, eligible.length - 1)]);
        return p.eligible.map((_, i) => picked.includes(i));
      });
      const payout = distribute(pots, winners, h.button);
      assert.equal(
        payout.reduce((a, b) => a + b, 0),
        committedTotal,
      );
      const finalTotal = h.seats.reduce((a, s, i) => a + s.stack + payout[i], 0);
      assert.equal(finalTotal, initialTotal);
      if (ranOut) runouts++;
    }
    assert.ok(showdowns > 1000 && uncontested > 1000 && runouts > 500, `${showdowns}/${uncontested}/${runouts}`);
  });
});
