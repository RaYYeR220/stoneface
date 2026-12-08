/**
 * Bit-mask hand evaluator for "public board + two private hole cards".
 *
 * This is the plaintext twin of contracts/libs/HandEval.sol and follows it step for step: every
 * value derived from a hole card is something the contract computes under encryption, and every
 * value derived only from the board is plain. Rank sets are 13-bit masks (bit r = rank r).
 *
 *   M1..M4   ranks held at least 1, 2, 3 and 4 times across board + hole
 *   F        ranks of the board's only possible flush suit that we hold
 *   topbit   highest set bit, by smearing right and xoring
 *   straight shift-and over the 14-bit ace-low extension of a rank mask
 *
 * Categories the board makes impossible are skipped (no flush without three suited board cards,
 * no full house or quads without a board pair, no straight without three board ranks in a window),
 * which is also what keeps the encrypted version cheap.
 */
import { HandCategory, cardRank, cardSuit, packScore } from "./cards.ts";

export interface BoardInfo {
  /** Board ranks held at least 1/2/3/4 times. */
  B1: number;
  B2: number;
  B3: number;
  B4: number;
  /** Suit with at least three board cards, or -1. */
  flushSuit: number;
  flushSuitCount: number;
  /** Ranks of flushSuit on the board. */
  flushSuitMask: number;
  /** Some 5-rank window (ace low included) holds at least three board ranks. */
  straightPossible: boolean;
  /** Same, using only flushSuit board ranks. */
  straightFlushPossible: boolean;
  pairOnBoard: boolean;
}

/** Ace-low extension: bit 0 = ace, bit r + 1 = rank r. */
export function aceLow(m13: number): number {
  return ((m13 << 1) | ((m13 >> 12) & 1)) & 0x3fff;
}

/** Bit k set iff ranks k-1..k+3 (ace-low coordinates k..k+4) are all present. */
export function straightBits(m13: number): number {
  const e = aceLow(m13);
  return e & (e >> 1) & (e >> 2) & (e >> 3) & (e >> 4);
}

function windowHasThree(m13: number): boolean {
  const e = aceLow(m13);
  for (let k = 0; k <= 9; k++) {
    let n = 0;
    for (let i = 0; i < 5; i++) if ((e >> (k + i)) & 1) n++;
    if (n >= 3) return true;
  }
  return false;
}

export function boardInfo(board: number[]): BoardInfo {
  const counts = new Array(13).fill(0);
  const suitCounts = [0, 0, 0, 0];
  const suitMasks = [0, 0, 0, 0];
  for (const c of board) {
    counts[cardRank(c)]++;
    suitCounts[cardSuit(c)]++;
    suitMasks[cardSuit(c)] |= 1 << cardRank(c);
  }
  let B1 = 0, B2 = 0, B3 = 0, B4 = 0;
  for (let r = 0; r < 13; r++) {
    if (counts[r] >= 1) B1 |= 1 << r;
    if (counts[r] >= 2) B2 |= 1 << r;
    if (counts[r] >= 3) B3 |= 1 << r;
    if (counts[r] >= 4) B4 |= 1 << r;
  }
  const flushSuit = suitCounts.findIndex((n) => n >= 3);
  const flushSuitMask = flushSuit >= 0 ? suitMasks[flushSuit] : 0;
  return {
    B1, B2, B3, B4,
    flushSuit,
    flushSuitCount: flushSuit >= 0 ? suitCounts[flushSuit] : 0,
    flushSuitMask,
    straightPossible: windowHasThree(B1),
    straightFlushPossible: flushSuit >= 0 && windowHasThree(flushSuitMask),
    pairOnBoard: B2 !== 0,
  };
}

/** Highest set bit of a mask up to 16 bits, as a one-hot mask (0 for 0). */
export function topbit(x: number): number {
  let y = x | (x >> 1);
  y |= y >> 2;
  y |= y >> 4;
  y |= y >> 8;
  return y ^ (y >> 1);
}

/** The k highest set bits. */
export function topk(x: number, k: number): number {
  let acc = 0;
  let rem = x;
  for (let i = 0; i < k; i++) {
    const h = topbit(rem);
    acc |= h;
    rem ^= h;
  }
  return acc;
}

/** The encrypted intermediate values, exposed for tests. */
export interface HoleMasks {
  M1: number;
  M2: number;
  M3: number;
  M4: number;
  /** Flush-suit ranks we hold (board + suited hole cards), 0 if no flush suit. */
  F: number;
  /** At least five cards of the flush suit. */
  flushOk: boolean;
}

export function holeMasks(info: BoardInfo, a: number, b: number): HoleMasks {
  const ra = cardRank(a), rb = cardRank(b);
  const mA = 1 << ra, mB = 1 << rb;
  const pocket = ra === rb ? mA : 0;
  const any = mA | mB;
  const M1 = info.B1 | any;
  const M2 = info.B2 | (info.B1 & any) | pocket;
  const M3 = info.B3 | (info.B2 & any) | (info.B1 & pocket);
  const M4 = info.B4 | (info.B3 & any) | (info.B2 & pocket);

  let F = 0;
  let flushOk = false;
  if (info.flushSuit >= 0) {
    const fa = cardSuit(a) === info.flushSuit;
    const fb = cardSuit(b) === info.flushSuit;
    F = info.flushSuitMask | (fa ? mA : 0) | (fb ? mB : 0);
    if (info.flushSuitCount >= 5) flushOk = true;
    else if (info.flushSuitCount === 4) flushOk = fa || fb;
    else flushOk = fa && fb;
  }
  return { M1, M2, M3, M4, F, flushOk };
}

function atLeastTwoBits(x: number): boolean {
  return (x & (x - 1)) !== 0;
}

/** x with its lowest set bit cleared. */
export function clearLowest(x: number): number {
  return x & (x - 1);
}

/** The higher bit of a mask with one or two bits set. */
function higherOfTwo(x: number): number {
  const c = clearLowest(x);
  return c !== 0 ? c : x;
}

/**
 * Score of the best five of board + hole. Board must have exactly five cards.
 *
 * Each category's tie-break is computed with the cheapest formula that is right whenever that
 * category is the one that ends up selected. With seven cards the bit counts are then fixed: a
 * high-card hand has seven distinct ranks, a one-pair hand five kickers, trips four, and so on,
 * so "keep the top k" becomes "clear the lowest bit" a known number of times.
 */
export function maskScore(board: number[], a: number, b: number): number {
  if (board.length !== 5) throw new Error("maskScore needs a five-card board");
  const info = boardInfo(board);
  const { M1, M2, M3, M4, F } = holeMasks(info, a, b);

  // Evaluated from the weakest category up; a stronger category that holds overrides.
  // High card: seven distinct ranks, keep the top five.
  let score = packScore(HandCategory.HighCard, clearLowest(clearLowest(M1)), 0);

  // One pair: five kickers, keep the top three.
  if (M2 !== 0) score = packScore(HandCategory.Pair, M2, clearLowest(clearLowest(M1 ^ M2)));

  // Two pair: two or three pairs; with three, drop the lowest. Kicker: best remaining rank.
  if (atLeastTwoBits(M2)) {
    const c1 = clearLowest(M2);
    const t1 = clearLowest(c1) !== 0 ? c1 : M2;
    score = packScore(HandCategory.TwoPair, t1, topbit(M1 ^ t1));
  }

  // Trips (no full house): one trips rank and four kickers, keep the top two.
  if (M3 !== 0) score = packScore(HandCategory.Trips, M3, clearLowest(clearLowest(M1 ^ M3)));

  if (info.straightPossible) {
    const s = straightBits(M1);
    if (s !== 0) score = packScore(HandCategory.Straight, topbit(s) << 3, 0);
  }

  // Flush: F holds sc + fa + fb ranks; keep the top five.
  if (info.flushSuit >= 0) {
    const fa = cardSuit(a) === info.flushSuit;
    const fb = cardSuit(b) === info.flushSuit;
    const sc = info.flushSuitCount;
    const flushOk = sc >= 5 || (sc === 4 && (fa || fb)) || (sc === 3 && fa && fb);
    if (flushOk) {
      const c1 = clearLowest(F);
      const c2 = clearLowest(c1);
      let t1 = F;
      if (sc === 5) t1 = fa && fb ? c2 : fa || fb ? c1 : F;
      else if (sc === 4) t1 = fa && fb ? c1 : F;
      score = packScore(HandCategory.Flush, t1, 0);
    }
  }

  if (info.pairOnBoard) {
    // Full house: the higher trips rank, then the best other rank held twice or more.
    if (M3 !== 0 && atLeastTwoBits(M2)) {
      const t1 = higherOfTwo(M3);
      score = packScore(HandCategory.FullHouse, t1, higherOfTwo(M2 ^ t1));
    }
    if (M4 !== 0) score = packScore(HandCategory.Quads, M4, topbit(M1 ^ M4));
  }

  if (info.straightFlushPossible) {
    const sf = straightBits(F);
    if (sf !== 0) score = packScore(HandCategory.StraightFlush, topbit(sf) << 3, 0);
  }

  return score;
}

/** Category of the best hand from a 3- to 5-card board plus two hole cards (no tie-breaks). */
export function maskCategory(board: number[], a: number, b: number): HandCategory {
  if (board.length < 3 || board.length > 5) throw new Error("maskCategory needs 3 to 5 board cards");
  const info = boardInfo(board);
  const { M1, M2, M3, M4, F, flushOk } = holeMasks(info, a, b);
  if (info.straightFlushPossible && straightBits(F) !== 0) return HandCategory.StraightFlush;
  if (info.pairOnBoard && M4 !== 0) return HandCategory.Quads;
  if (info.pairOnBoard && M3 !== 0 && atLeastTwoBits(M2)) return HandCategory.FullHouse;
  if (info.flushSuit >= 0 && flushOk) return HandCategory.Flush;
  if (info.straightPossible && straightBits(M1) !== 0) return HandCategory.Straight;
  if (M3 !== 0) return HandCategory.Trips;
  if (atLeastTwoBits(M2)) return HandCategory.TwoPair;
  if (M2 !== 0) return HandCategory.Pair;
  return HandCategory.HighCard;
}
