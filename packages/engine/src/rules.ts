import { Action, MAX_SEATS, NO_SEAT, Street, type HandState, type SeatState } from "./types.ts";

/**
 * No-limit hold'em betting: blinds, legal actions, turn order and street flow.
 *
 * contracts/libs/PokerRules.sol implements the same rules and its tests replay this model against
 * it, so a rule change here needs the same change there. Nothing in this module mutates its
 * arguments: newHand, applyAction and advanceStreet return a new HandState.
 */

export type RulesErrorCode =
  | "BadBlinds"
  | "BadButton"
  | "NotEnoughPlayers"
  | "NotYourTurn"
  | "BadAction"
  | "CannotCheck"
  | "NothingToCall"
  | "CannotRaise"
  | "RaiseTooSmall"
  | "RaiseTooLarge"
  | "HandOver"
  | "StreetNotClosed"
  | "NoMoreStreets"
  | "NoWinner"
  | "NotEligible"
  | "NoLiveContributor";

/** A rule violation. `code` matches the custom error name in PokerRules.sol. */
export class RulesError extends Error {
  readonly code: RulesErrorCode;

  constructor(code: RulesErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "RulesError";
    this.code = code;
  }
}

export interface SeatSetup {
  occupied: boolean;
  isBot: boolean;
  stack: number;
}

export interface LegalActions {
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  /** Chips a call puts in: the amount owed, or the whole stack if that is less. */
  callAmount: number;
  canRaise: boolean;
  /** Smallest legal "raise to"; equals maxRaiseTo when the stack is short of a full raise. */
  minRaiseTo: number;
  /** All-in, as a total street commitment. */
  maxRaiseTo: number;
}

export interface NextToAct {
  seat: number;
  streetClosed: boolean;
  handOver: boolean;
  /** Betting is finished for the hand: deal the rest of the board without action. */
  runout: boolean;
}

const UINT32_MAX = 0xffff_ffff;
const MAX_RAISES = 255;

const NO_ACTIONS: LegalActions = {
  canFold: false,
  canCheck: false,
  canCall: false,
  callAmount: 0,
  canRaise: false,
  minRaiseTo: 0,
  maxRaiseTo: 0,
};

function assertChips(n: number, what: string): void {
  if (!Number.isInteger(n) || n < 0 || n > UINT32_MAX) throw new RangeError(`${what} must be a uint32, got ${n}`);
}

function isLive(s: SeatState): boolean {
  return s.inHand && !s.folded;
}

function isActive(s: SeatState): boolean {
  return s.inHand && !s.folded && !s.allIn;
}

function commit(s: SeatState, amount: number): void {
  s.stack -= amount;
  s.committedStreet += amount;
  s.committedTotal += amount;
  if (s.stack === 0) s.allIn = true;
}

function nextInHand(h: HandState, from: number): number {
  for (let k = 1; k <= MAX_SEATS; k++) {
    const s = (from + k) % MAX_SEATS;
    if (h.seats[s].inHand) return s;
  }
  return NO_SEAT;
}

function streetStart(h: HandState): number {
  if (h.street === Street.Preflop) return (blindSeats(h).bb + 1) % MAX_SEATS;
  return (h.button + 1) % MAX_SEATS;
}

export function cloneHand(h: HandState): HandState {
  return { ...h, seats: h.seats.map((s) => ({ ...s })) };
}

/** Heads-up the button posts the small blind; otherwise the blinds are the next two seats in the hand. */
export function blindSeats(h: HandState): { sb: number; bb: number } {
  const players = h.seats.filter((s) => s.inHand).length;
  const sb = players === 2 ? h.button : nextInHand(h, h.button);
  return { sb, bb: nextInHand(h, sb) };
}

/**
 * Deals in every occupied seat with chips and posts the blinds. `seats` may be shorter than
 * MAX_SEATS; missing seats are empty. The button must be a seat that is in the hand.
 */
export function newHand(seats: SeatSetup[], button: number, smallBlind: number, bigBlind: number): HandState {
  if (seats.length > MAX_SEATS) throw new RangeError(`at most ${MAX_SEATS} seats`);
  assertChips(smallBlind, "smallBlind");
  assertChips(bigBlind, "bigBlind");
  if (bigBlind === 0 || smallBlind > bigBlind) throw new RulesError("BadBlinds");
  if (!Number.isInteger(button) || button < 0 || button >= MAX_SEATS) throw new RulesError("BadButton");

  const all: SeatState[] = [];
  for (let i = 0; i < MAX_SEATS; i++) {
    const { occupied, isBot, stack } = seats[i] ?? { occupied: false, isBot: false, stack: 0 };
    assertChips(stack, `seat ${i} stack`);
    all.push({
      occupied,
      isBot,
      inHand: occupied && stack > 0,
      folded: false,
      allIn: false,
      acted: false,
      stack,
      committedStreet: 0,
      committedTotal: 0,
    });
  }
  if (all.filter((s) => s.inHand).length < 2) throw new RulesError("NotEnoughPlayers");
  if (!all[button].inHand) throw new RulesError("BadButton");

  const h: HandState = {
    street: Street.Preflop,
    button,
    smallBlind,
    bigBlind,
    toAct: NO_SEAT,
    curBet: 0,
    minRaise: bigBlind,
    lastAggressor: NO_SEAT,
    raises: 0,
    seats: all,
  };
  // A short blind is all-in; the bet to match is whichever blind is larger.
  const { sb, bb } = blindSeats(h);
  const sbPosted = Math.min(smallBlind, all[sb].stack);
  commit(all[sb], sbPosted);
  const bbPosted = Math.min(bigBlind, all[bb].stack);
  commit(all[bb], bbPosted);
  h.curBet = Math.max(sbPosted, bbPosted);
  h.toAct = nextToAct(h).seat;
  return h;
}

export function needsToAct(h: HandState, seat: number): boolean {
  const s = h.seats[seat];
  return isActive(s) && (!s.acted || s.committedStreet < h.curBet);
}

/**
 * The first seat clockwise from toAct that needs to act. With toAct = NO_SEAT the scan starts where
 * the street starts: the seat after the big blind preflop, the seat after the button later.
 *
 * The scan includes toAct itself. A seat never needs to act straight after its own action, so in
 * applyAction this finds the next player, and on a settled hand it returns toAct unchanged.
 *
 * Betting is over for the street once nobody needs to act, and also when a single player could
 * still bet but owes nothing: every opponent is all-in, so no bet could be answered.
 */
export function nextToAct(h: HandState): NextToAct {
  let live = 0;
  let active = 0;
  let lone = NO_SEAT;
  h.seats.forEach((s, i) => {
    if (isLive(s)) live++;
    if (isActive(s)) {
      active++;
      lone = i;
    }
  });
  if (live <= 1) return { seat: NO_SEAT, streetClosed: true, handOver: true, runout: false };

  let seat = NO_SEAT;
  if (active > 1 || (active === 1 && h.seats[lone].committedStreet < h.curBet)) {
    const start = h.toAct === NO_SEAT ? streetStart(h) : h.toAct;
    for (let k = 0; k < MAX_SEATS; k++) {
      const s = (start + k) % MAX_SEATS;
      if (needsToAct(h, s)) {
        seat = s;
        break;
      }
    }
  }
  const streetClosed = seat === NO_SEAT;
  return { seat, streetClosed, handOver: false, runout: streetClosed && active <= 1 };
}

/** Everything is false unless it is `seat`'s turn. */
export function legalActions(h: HandState, seat: number): LegalActions {
  if (h.toAct === NO_SEAT || seat !== h.toAct) return { ...NO_ACTIONS };
  const s = h.seats[seat];
  const owed = h.curBet - s.committedStreet;
  const callAmount = Math.min(owed, s.stack);
  // A raise needs a stack beyond the call, an open action (no full raise since this seat last
  // acted) and at least one opponent who is not all-in and could answer it.
  const canRaise =
    !s.acted && s.stack > callAmount && h.seats.some((o, i) => i !== seat && isActive(o));
  const maxRaiseTo = canRaise ? s.committedStreet + s.stack : 0;
  return {
    canFold: true,
    canCheck: owed === 0,
    canCall: owed > 0,
    callAmount,
    canRaise,
    minRaiseTo: canRaise ? Math.min(h.curBet + h.minRaise, maxRaiseTo) : 0,
    maxRaiseTo,
  };
}

/**
 * Applies one action for the seat to act. For Raise, `raiseTo` is the new total street commitment.
 * A raise of at least the last full raise reopens the action for everyone else still able to bet;
 * a short all-in raise lifts the bet but leaves minRaise and everyone's `acted` flag alone.
 */
export function applyAction(h: HandState, seat: number, action: Action, raiseTo = 0): HandState {
  if (h.toAct === NO_SEAT || seat !== h.toAct) throw new RulesError("NotYourTurn", `seat ${seat}, to act ${h.toAct}`);
  const next = cloneHand(h);
  const s = next.seats[seat];
  const owed = next.curBet - s.committedStreet;

  switch (action) {
    case Action.Fold:
      s.folded = true;
      break;
    case Action.Check:
      if (owed !== 0) throw new RulesError("CannotCheck", `seat ${seat} owes ${owed}`);
      break;
    case Action.Call:
      if (owed === 0) throw new RulesError("NothingToCall");
      commit(s, Math.min(owed, s.stack));
      break;
    case Action.Raise: {
      assertChips(raiseTo, "raiseTo");
      const legal = legalActions(next, seat);
      if (!legal.canRaise) throw new RulesError("CannotRaise", `seat ${seat}`);
      if (raiseTo > legal.maxRaiseTo) throw new RulesError("RaiseTooLarge", `${raiseTo} > ${legal.maxRaiseTo}`);
      if (raiseTo < legal.minRaiseTo) throw new RulesError("RaiseTooSmall", `${raiseTo} < ${legal.minRaiseTo}`);
      commit(s, raiseTo - s.committedStreet);
      const increment = raiseTo - next.curBet;
      if (increment >= next.minRaise) {
        next.minRaise = increment;
        next.lastAggressor = seat;
        if (next.raises < MAX_RAISES) next.raises++;
        next.seats.forEach((o, i) => {
          if (i !== seat && isActive(o)) o.acted = false;
        });
      }
      next.curBet = raiseTo;
      break;
    }
    default:
      throw new RulesError("BadAction", `action ${action}`);
  }

  s.acted = true;
  next.toAct = nextToAct(next).seat;
  return next;
}

/** Moves to the next street once the current one is closed. */
export function advanceStreet(h: HandState): HandState {
  const turn = nextToAct(h);
  if (turn.handOver) throw new RulesError("HandOver");
  if (h.street === Street.River) throw new RulesError("NoMoreStreets");
  if (!turn.streetClosed) throw new RulesError("StreetNotClosed", `seat ${turn.seat} to act`);

  const next = cloneHand(h);
  next.street = (h.street + 1) as Street;
  for (const s of next.seats) {
    s.committedStreet = 0;
    if (isActive(s)) s.acted = false;
  }
  next.curBet = 0;
  next.minRaise = next.bigBlind;
  next.raises = 0;
  next.lastAggressor = NO_SEAT;
  next.toAct = NO_SEAT;
  next.toAct = nextToAct(next).seat;
  return next;
}

/** The only seat that has not folded, or NO_SEAT while two or more remain. */
export function uncontestedWinner(h: HandState): number {
  let winner = NO_SEAT;
  for (let i = 0; i < h.seats.length; i++) {
    if (!isLive(h.seats[i])) continue;
    if (winner !== NO_SEAT) return NO_SEAT;
    winner = i;
  }
  return winner;
}
