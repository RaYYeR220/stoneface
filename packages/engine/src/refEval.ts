/**
 * Reference evaluator: tries every 5-card subset and keeps the best. Slow and obviously correct;
 * it is the oracle the bit-mask evaluator (and the on-chain one) is checked against.
 */
import { HandCategory, cardRank, cardSuit, packScore } from "./cards.ts";

function bitsOf(ranks: number[]): number {
  let m = 0;
  for (const r of ranks) m |= 1 << r;
  return m;
}

/** Highest card of a 5-rank straight, or -1. Handles the A-2-3-4-5 wheel (high card = 5, rank 3). */
function straightHigh(rankMask: number): number {
  for (let high = 12; high >= 4; high--) {
    const need = 0b11111 << (high - 4);
    if ((rankMask & need) === need) return high;
  }
  const wheel = (1 << 12) | 0b1111;
  return (rankMask & wheel) === wheel ? 3 : -1;
}

/** Score of exactly five cards. */
export function score5(cards: number[]): number {
  if (cards.length !== 5) throw new Error("score5 needs five cards");
  const ranks = cards.map(cardRank);
  const flush = cards.every((c) => cardSuit(c) === cardSuit(cards[0]));
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const distinct = bitsOf(ranks);
  const high = counts.size === 5 ? straightHigh(distinct) : -1;

  const byCount = (n: number) => [...counts].filter(([, c]) => c === n).map(([r]) => r).sort((x, y) => y - x);
  const quads = byCount(4);
  const trips = byCount(3);
  const pairs = byCount(2);
  const singles = byCount(1);

  if (flush && high >= 0) return packScore(HandCategory.StraightFlush, 1 << high, 0);
  if (quads.length) return packScore(HandCategory.Quads, 1 << quads[0], bitsOf(singles));
  if (trips.length && pairs.length) return packScore(HandCategory.FullHouse, 1 << trips[0], 1 << pairs[0]);
  if (flush) return packScore(HandCategory.Flush, distinct, 0);
  if (high >= 0) return packScore(HandCategory.Straight, 1 << high, 0);
  if (trips.length) return packScore(HandCategory.Trips, 1 << trips[0], bitsOf(singles));
  if (pairs.length === 2) return packScore(HandCategory.TwoPair, bitsOf(pairs), bitsOf(singles));
  if (pairs.length === 1) return packScore(HandCategory.Pair, 1 << pairs[0], bitsOf(singles));
  return packScore(HandCategory.HighCard, distinct, 0);
}

/** Best score over all 5-card subsets of 5 to 7 cards. */
export function refScore(cards: number[]): number {
  const n = cards.length;
  if (n < 5 || n > 7) throw new Error("refScore needs 5 to 7 cards");
  let best = -1;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const s = score5([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (s > best) best = s;
          }
  return best;
}
