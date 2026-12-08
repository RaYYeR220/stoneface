import { RulesError } from "./rules.ts";
import { MAX_SEATS, type Pot } from "./types.ts";

/**
 * Splits everything committed this hand into a main pot and side pots.
 *
 * Each pot is one layer between consecutive contribution levels of the players still in. Every seat
 * pays into a layer up to its own contribution, folded seats included, but only players who reached
 * the top of the layer may win it. Because the levels are the live contributions themselves, each
 * layer loses at least one eligible player, so no two pots share an eligible set. A top layer with a
 * single eligible seat is an uncalled bet and goes back to that seat through distribute.
 *
 * Mirrors PokerRules.buildPots.
 */
export function buildPots(committedTotal: number[], folded: boolean[]): Pot[] {
  const n = committedTotal.length;
  if (folded.length !== n) throw new RangeError("committedTotal and folded differ in length");

  const levels = [...new Set(committedTotal.filter((c, i) => !folded[i] && c > 0))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    const eligible = new Array<boolean>(n);
    for (let i = 0; i < n; i++) {
      const c = committedTotal[i];
      if (c > prev) amount += Math.min(c, level) - prev;
      eligible[i] = !folded[i] && c >= level;
    }
    pots.push({ amount, eligible });
    prev = level;
  }

  // A folded seat can only be above every live contribution in a hand-built input; its excess
  // still has to land somewhere, so it joins the top pot.
  const excess = committedTotal.reduce((sum, c) => sum + Math.max(0, c - prev), 0);
  if (excess > 0) {
    if (pots.length === 0) throw new RulesError("NoLiveContributor");
    pots[pots.length - 1].amount += excess;
  }
  return pots;
}

/**
 * Pays each pot out to its winners (`winners[pot][seat]`, a non-empty subset of that pot's
 * eligible seats). A pot splits evenly; the odd chips go one each to the winners nearest the
 * button's left, clockwise. Returns the payout per seat.
 *
 * Mirrors PokerRules.distribute.
 */
export function distribute(pots: Pot[], winners: boolean[][], button: number): number[] {
  if (winners.length !== pots.length) throw new RangeError("one winners row per pot");
  const n = pots.length > 0 ? pots[0].eligible.length : MAX_SEATS;
  const payout = new Array<number>(n).fill(0);

  pots.forEach((pot, p) => {
    const order: number[] = [];
    for (let k = 1; k <= n; k++) {
      const s = (button + k) % n;
      if (!winners[p][s]) continue;
      if (!pot.eligible[s]) throw new RulesError("NotEligible", `seat ${s} in pot ${p}`);
      order.push(s);
    }
    if (order.length === 0) throw new RulesError("NoWinner", `pot ${p}`);
    const share = Math.floor(pot.amount / order.length);
    let odd = pot.amount % order.length;
    for (const s of order) {
      payout[s] += share;
      if (odd > 0) {
        payout[s]++;
        odd--;
      }
    }
  });
  return payout;
}
