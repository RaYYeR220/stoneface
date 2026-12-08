import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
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
  newHand,
  nextToAct,
  type HandState,
  type RulesErrorCode,
  type SeatSetup,
  type SeatState,
} from "../../packages/engine/src/index.ts";

const GAS = 16_000_000n;

interface Table {
  seats: SeatSetup[];
  button: number;
  sb: number;
  bb: number;
}

/** One harness step; Action.None advances the street. */
interface Step {
  seat: number;
  action: Action;
  raiseTo: number;
}

interface HandLike {
  street: number;
  button: number;
  smallBlind: number;
  bigBlind: number;
  toAct: number;
  curBet: number;
  minRaise: number;
  lastAggressor: number;
  raises: number;
  seats: readonly SeatState[];
}

const ADVANCE: Step = { seat: 0, action: Action.None, raiseTo: 0 };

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

function randomTable(rand: () => number): Table {
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  for (;;) {
    const bb = [2, 10, 20, 50][int(0, 3)];
    const sb = rand() < 0.15 ? bb : Math.max(1, Math.floor(bb / 2));
    // Now and then a deep table, to exercise uint32 amounts well past 2^16.
    const deep = rand() < 0.1;
    const seats: SeatSetup[] = [];
    for (let i = 0; i < MAX_SEATS; i++) {
      const r = rand();
      if (r < 0.2) seats.push({ occupied: false, isBot: false, stack: 0 });
      else if (r < 0.25) seats.push({ occupied: true, isBot: true, stack: 0 });
      else if (r < 0.45) seats.push({ occupied: true, isBot: rand() < 0.5, stack: int(1, 3 * bb) });
      else seats.push({ occupied: true, isBot: rand() < 0.5, stack: deep ? int(1, 500_000_000) : int(bb, 150 * bb) });
    }
    const inHand = seats.map((s, i) => (s.occupied && s.stack > 0 ? i : -1)).filter((i) => i >= 0);
    if (inHand.length >= 2) return { seats, button: inHand[int(0, inHand.length - 1)], sb, bb };
  }
}

/**
 * Plays a random legal hand on the TS model. Each segment is a street's worth of steps (with the
 * advance that opened it) and the model state when that street closed.
 */
function randomHand(rand: () => number, t: Table): { start: HandState; segments: { steps: Step[]; after: HandState }[] } {
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const start = newHand(t.seats, t.button, t.sb, t.bb);
  const segments: { steps: Step[]; after: HandState }[] = [];
  let h = start;
  let steps: Step[] = [];
  for (;;) {
    const turn = nextToAct(h);
    if (turn.handOver || (turn.streetClosed && h.street === Street.River)) break;
    if (turn.streetClosed) {
      segments.push({ steps, after: h });
      h = advanceStreet(h);
      steps = [ADVANCE];
      continue;
    }
    const legal = legalActions(h, h.toAct);
    const r = rand();
    let step: Step;
    if (r < (legal.canCall ? 0.3 : 0.05)) step = { seat: h.toAct, action: Action.Fold, raiseTo: 0 };
    else if (legal.canRaise && r < 0.5) {
      const q = rand();
      const to = q < 0.5 ? legal.minRaiseTo : q < 0.65 ? legal.maxRaiseTo : int(legal.minRaiseTo, legal.maxRaiseTo);
      step = { seat: h.toAct, action: Action.Raise, raiseTo: to };
    } else step = { seat: h.toAct, action: legal.canCheck ? Action.Check : Action.Call, raiseTo: 0 };
    h = applyAction(h, step.seat, step.action, step.raiseTo);
    steps.push(step);
  }
  segments.push({ steps, after: h });
  return { start, segments };
}

function handView(x: HandLike) {
  return {
    street: x.street,
    button: x.button,
    smallBlind: x.smallBlind,
    bigBlind: x.bigBlind,
    toAct: x.toAct,
    curBet: x.curBet,
    minRaise: x.minRaise,
    lastAggressor: x.lastAggressor,
    raises: x.raises,
    seats: x.seats.map((s) => ({
      occupied: s.occupied,
      isBot: s.isBot,
      inHand: s.inHand,
      folded: s.folded,
      allIn: s.allIn,
      acted: s.acted,
      stack: s.stack,
      committedStreet: s.committedStreet,
      committedTotal: s.committedTotal,
    })),
  };
}

function tableArgs(t: Table) {
  return [
    t.seats.map((s) => s.occupied),
    t.seats.map((s) => s.isBot),
    t.seats.map((s) => s.stack),
    t.button,
    t.sb,
    t.bb,
  ] as const;
}

function tsThrows(fn: () => unknown, code: RulesErrorCode): void {
  assert.throws(fn, (e: unknown) => e instanceof RulesError && e.code === code);
}

function reverts(code: RulesErrorCode) {
  return (e: unknown) => {
    assert.match(String((e as Error)?.message ?? e), new RegExp(`\\b${code}\\b`));
    return true;
  };
}

void describe("PokerRules", { concurrency: 1 }, async function () {
  const { viem } = await network.create();
  const harness = await viem.deployContract("RulesHarness");

  async function expectSame(ts: HandState, label: string): Promise<void> {
    const [chain, next, legal] = await Promise.all([
      harness.read.getHand(),
      harness.read.nextToAct(),
      harness.read.legalActions([ts.toAct]),
    ]);
    assert.deepEqual(handView(chain), handView(ts), label);
    const n = nextToAct(ts);
    assert.deepEqual([...next], [n.seat, n.streetClosed, n.handOver, n.runout], label);
    assert.deepEqual({ ...legal }, legalActions(ts, ts.toAct), label);
  }

  async function runSteps(steps: Step[]): Promise<void> {
    if (steps.length > 0) await harness.write.run([steps], { gas: GAS });
  }

  void it("replays 300 random TS-generated action sequences to identical state", async function () {
    const rand = mulberry32(0xc0ffee);
    let actions = 0;
    for (let n = 0; n < 300; n++) {
      const t = randomTable(rand);
      const { start, segments } = randomHand(rand, t);
      await harness.write.newHand([...tableArgs(t)], { gas: GAS });
      await expectSame(start, `hand ${n} after blinds`);
      for (const [k, seg] of segments.entries()) {
        await runSteps(seg.steps);
        await expectSame(seg.after, `hand ${n} segment ${k}`);
        actions += seg.steps.length;
      }
    }
    console.log(`replayed 300 hands, ${actions} steps`);
  });

  void it("rejects illegal actions", async function () {
    const t3: Table = {
      seats: [1000, 1000, 45, 0, 0, 0].map((stack, i) => ({ occupied: i < 3, isBot: false, stack })),
      button: 0,
      sb: 5,
      bb: 10,
    };
    const shortAllIn: Step[] = [
      { seat: 0, action: Action.Raise, raiseTo: 30 },
      { seat: 1, action: Action.Call, raiseTo: 0 },
      { seat: 2, action: Action.Raise, raiseTo: 45 },
    ];
    const cases: { name: string; prefix: Step[]; bad: Step; code: RulesErrorCode }[] = [
      { name: "out of turn", prefix: [], bad: { seat: 1, action: Action.Call, raiseTo: 0 }, code: "NotYourTurn" },
      { name: "check facing a bet", prefix: [], bad: { seat: 0, action: Action.Check, raiseTo: 0 }, code: "CannotCheck" },
      { name: "raise below the minimum", prefix: [], bad: { seat: 0, action: Action.Raise, raiseTo: 19 }, code: "RaiseTooSmall" },
      { name: "raise above the stack", prefix: [], bad: { seat: 0, action: Action.Raise, raiseTo: 1001 }, code: "RaiseTooLarge" },
      { name: "no action", prefix: [], bad: { seat: 0, action: Action.None, raiseTo: 0 }, code: "BadAction" },
      {
        name: "call with nothing owed",
        prefix: [
          { seat: 0, action: Action.Call, raiseTo: 0 },
          { seat: 1, action: Action.Call, raiseTo: 0 },
        ],
        bad: { seat: 2, action: Action.Call, raiseTo: 0 },
        code: "NothingToCall",
      },
      {
        name: "re-raise after a short all-in",
        prefix: shortAllIn,
        bad: { seat: 0, action: Action.Raise, raiseTo: 65 },
        code: "CannotRaise",
      },
    ];

    for (const c of cases) {
      let ts = newHand(t3.seats, t3.button, t3.sb, t3.bb);
      for (const s of c.prefix) ts = applyAction(ts, s.seat, s.action, s.raiseTo);
      tsThrows(() => applyAction(ts, c.bad.seat, c.bad.action, c.bad.raiseTo), c.code);

      await harness.write.newHand([...tableArgs(t3)], { gas: GAS });
      await runSteps(c.prefix);
      await assert.rejects(
        harness.write.act([c.bad.seat, c.bad.action, c.bad.raiseTo], { gas: GAS }),
        reverts(c.code),
        c.name,
      );
      await expectSame(ts, `${c.name}: state untouched`);
    }

    // Street flow.
    await harness.write.newHand([...tableArgs(t3)], { gas: GAS });
    tsThrows(() => advanceStreet(newHand(t3.seats, t3.button, t3.sb, t3.bb)), "StreetNotClosed");
    await assert.rejects(harness.write.advanceStreet({ gas: GAS }), reverts("StreetNotClosed"));
    await runSteps([
      { seat: 0, action: Action.Fold, raiseTo: 0 },
      { seat: 1, action: Action.Fold, raiseTo: 0 },
    ]);
    await assert.rejects(harness.write.advanceStreet({ gas: GAS }), reverts("HandOver"));
    assert.equal(await harness.read.uncontestedWinner(), 2);

    // Bad tables.
    const [occupied, isBot, stacks] = tableArgs(t3);
    const lonely = [true, false, false, false, false, false] as const;
    await assert.rejects(
      harness.write.newHand([[...lonely], [...isBot], [...stacks], 0, 5, 10], { gas: GAS }),
      reverts("NotEnoughPlayers"),
    );
    await assert.rejects(
      harness.write.newHand([[...occupied], [...isBot], [...stacks], 3, 5, 10], { gas: GAS }),
      reverts("BadButton"),
    );
    await assert.rejects(
      harness.write.newHand([[...occupied], [...isBot], [...stacks], 0, 20, 10], { gas: GAS }),
      reverts("BadBlinds"),
    );
    tsThrows(() => newHand(t3.seats, 3, 5, 10), "BadButton");
    tsThrows(() => newHand(t3.seats, 0, 20, 10), "BadBlinds");
  });

  void it("buildPots and distribute match TS on 300 random inputs", async function () {
    const rand = mulberry32(0x907);
    const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
    for (let n = 0; n < 300; n++) {
      const committed: number[] = [];
      const folded: boolean[] = [];
      for (let i = 0; i < MAX_SEATS; i++) {
        const r = rand();
        // Repeated levels are common at a real table, so draw from a few values most of the time.
        committed.push(r < 0.2 ? 0 : r < 0.6 ? [10, 25, 100, 400][int(0, 3)] : int(1, 100_000));
        folded.push(rand() < 0.3);
      }
      if (committed.every((c, i) => folded[i] || c === 0)) {
        committed[0] = int(1, 1000);
        folded[0] = false;
      }

      const pots = buildPots(committed, folded);
      const [amounts, eligible, count] = await harness.read.buildPots([committed, folded]);
      assert.equal(count, pots.length, `case ${n}`);
      for (let p = 0; p < MAX_SEATS; p++) {
        assert.equal(amounts[p], pots[p]?.amount ?? 0, `case ${n} pot ${p}`);
        assert.deepEqual([...eligible[p]], pots[p]?.eligible ?? new Array(MAX_SEATS).fill(false), `case ${n} pot ${p}`);
      }

      const winners = pots.map((pot) => {
        const seats = pot.eligible.map((e, i) => (e ? i : -1)).filter((i) => i >= 0);
        const picked = seats.filter(() => rand() < 0.5);
        if (picked.length === 0) picked.push(seats[int(0, seats.length - 1)]);
        return pot.eligible.map((_, i) => picked.includes(i));
      });
      const button = int(0, MAX_SEATS - 1);
      const payout = distribute(pots, winners, button);
      const rows = Array.from({ length: MAX_SEATS }, (_, p) => winners[p] ?? new Array<boolean>(MAX_SEATS).fill(false));
      const chainPayout = await harness.read.distribute([[...amounts], rows, count, button]);
      assert.deepEqual([...chainPayout], payout, `case ${n}`);
      assert.equal(
        payout.reduce((a, b) => a + b, 0),
        committed.reduce((a, b) => a + b, 0),
      );
    }

    const none = new Array<boolean>(MAX_SEATS).fill(false);
    tsThrows(() => buildPots([0, 50, 0, 0, 0, 0], [false, true, false, false, false, false]), "NoLiveContributor");
    await assert.rejects(
      harness.read.buildPots([
        [0, 50, 0, 0, 0, 0],
        [false, true, false, false, false, false],
      ]),
      reverts("NoLiveContributor"),
    );
    await assert.rejects(
      harness.read.distribute([[30, 0, 0, 0, 0, 0], Array.from({ length: MAX_SEATS }, () => none), 1, 0]),
      reverts("NoWinner"),
    );
  });
});
