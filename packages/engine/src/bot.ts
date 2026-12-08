/**
 * The house bot, in plaintext. contracts/libs/BotBrain.sol runs exactly this policy under
 * encryption: the bot's cards, its strength and every intermediate value stay encrypted, and only
 * the action it takes is decrypted. Nobody, including whoever deployed it, can see what it holds.
 */
import { HandCategory, cardRank, cardSuit } from "./cards.ts";
import { maskCategory } from "./maskEval.ts";
import { refScore } from "./refEval.ts";
import { scoreCategory } from "./cards.ts";

export const BOT = {
  preflop: { raise: 8, call: 4, callBig: 7 },
  postflop: { raise: 9, call: 5, callBig: 9 },
  /** Bet when checked to after the flop if an 8-bit roll is below this (about 8%). */
  bluffBelow: 20,
  maxRaisesPerStreet: 2,
  /** Strength by category, from high card to straight flush. */
  categoryStrength: [2, 6, 9, 11, 12, 13, 15, 15, 15],
  /** Strength when the hole cards add nothing to what the board shows. */
  boardOnly: 1,
  /** Floor for a flush draw on the flop or turn. */
  flushDraw: 5,
} as const;

export enum BotCode {
  Skip = 0,
  Fold = 1,
  Check = 2,
  Call = 3,
  Raise = 4,
}

/** 0..13. Pairs 7 + (rank >> 1); other hands from rank sum, suitedness, connectedness, a high card. */
export function preflopStrength(a: number, b: number): number {
  const ra = cardRank(a), rb = cardRank(b);
  const hi = Math.max(ra, rb), lo = Math.min(ra, rb);
  if (ra === rb) return 7 + (hi >> 1);
  const suited = cardSuit(a) === cardSuit(b) ? 1 : 0;
  const connected = hi - lo <= 2 ? 1 : 0;
  const broadway = hi >= 10 ? 1 : 0;
  return ((hi + lo) >> 2) + suited + connected + broadway;
}

/** Category of the board cards on their own (3 to 5 cards). */
export function boardCategory(board: number[]): HandCategory {
  if (board.length === 5) return scoreCategory(refScore(board));
  const counts = new Map<number, number>();
  for (const c of board) counts.set(cardRank(c), (counts.get(cardRank(c)) ?? 0) + 1);
  const v = [...counts.values()].sort((x, y) => y - x);
  if (v[0] === 4) return HandCategory.Quads;
  if (v[0] === 3) return HandCategory.Trips;
  if (v[0] === 2 && v[1] === 2) return HandCategory.TwoPair;
  if (v[0] === 2) return HandCategory.Pair;
  return HandCategory.HighCard;
}

/** Four cards of one suit using at least one hole card (flop and turn only). */
export function hasFlushDraw(board: number[], a: number, b: number): boolean {
  if (board.length >= 5) return false;
  const counts = [0, 0, 0, 0];
  for (const c of board) counts[cardSuit(c)]++;
  const sa = cardSuit(a), sb = cardSuit(b);
  for (let s = 0; s < 4; s++) {
    if (counts[s] === 2 && sa === s && sb === s) return true;
    if (counts[s] === 3 && (sa === s || sb === s)) return true;
  }
  return false;
}

export function postflopStrength(board: number[], a: number, b: number): number {
  const cat = maskCategory(board, a, b);
  let s: number = BOT.categoryStrength[cat];
  if (cat === boardCategory(board)) s = BOT.boardOnly;
  if (hasFlushDraw(board, a, b) && s < BOT.flushDraw) s = BOT.flushDraw;
  return s;
}

export function botStrength(board: number[], a: number, b: number): number {
  return board.length === 0 ? preflopStrength(a, b) : postflopStrength(board, a, b);
}

/** Betting state the bot chain carries from one bot to the next. */
export interface ChainState {
  street: number;
  bigBlind: number;
  curBet: number;
  minRaise: number;
  pot: number;
  raises: number;
}

export interface ChainSeat {
  committed: number;
  stack: number;
  folded: boolean;
  allIn: boolean;
  acted: boolean;
}

export interface BotDecision {
  code: BotCode;
  /** Total street commitment after a raise; 0 for any other action. */
  raiseTo: number;
}

/**
 * One bot's decision, applied to the chain state in place. `others` are the chain's other bots,
 * whose "acted" flag a full raise clears. Mirrors BotBrain.step.
 */
export function botStep(cs: ChainState, me: ChainSeat, others: ChainSeat[], strength: number, roll: number): BotDecision {
  const needs = !me.folded && !me.allIn && (!me.acted || me.committed < cs.curBet);
  const toCall = cs.curBet - me.committed;
  const free = toCall === 0;
  const canRaise = !me.acted && me.stack > toCall;
  const thr = cs.street === 0 ? BOT.preflop : BOT.postflop;
  const big = toCall * 2 > cs.pot;
  const callOk = strength >= (big ? thr.callBig : thr.call);
  const wantRaise = strength >= thr.raise && cs.raises < BOT.maxRaisesPerStreet;
  const bluff = cs.street > 0 && free && roll < BOT.bluffBelow;
  const doRaise = canRaise && (wantRaise || bluff);

  let code: BotCode = BotCode.Fold;
  if (callOk) code = BotCode.Call;
  if (free) code = BotCode.Check;
  if (doRaise) code = BotCode.Raise;
  if (!needs) code = BotCode.Skip;

  const target =
    cs.street === 0
      ? cs.curBet === cs.bigBlind
        ? 3 * cs.bigBlind
        : 3 * cs.curBet
      : cs.curBet + ((cs.pot * 5) >> 3);
  const minTo = cs.curBet + cs.minRaise;
  const cap = me.committed + me.stack;
  const raiseTo = Math.min(Math.max(target, minTo), cap);

  const isRaise = code === BotCode.Raise;
  const isCall = code === BotCode.Call;
  const isFold = code === BotCode.Fold;
  const pay = isRaise ? raiseTo - me.committed : isCall ? Math.min(toCall, me.stack) : 0;

  me.committed += pay;
  me.stack -= pay;
  cs.pot += pay;
  if ((isRaise || isCall) && me.stack === 0) me.allIn = true;
  if (isFold) me.folded = true;
  if (needs) me.acted = true;

  if (isRaise) {
    const full = raiseTo - cs.curBet >= cs.minRaise;
    if (full) {
      cs.minRaise = raiseTo - cs.curBet;
      cs.raises += 1;
      for (const o of others) o.acted = false;
    }
    cs.curBet = raiseTo;
  }

  return { code, raiseTo: isRaise ? raiseTo : 0 };
}

/** Runs a chain of bots in order. Mirrors BotBrain over several steps. */
export function runChain(cs: ChainState, seats: ChainSeat[], strengths: number[], rolls: number[]): BotDecision[] {
  return seats.map((me, i) => botStep(cs, me, seats.filter((_, j) => j !== i), strengths[i], rolls[i]));
}
