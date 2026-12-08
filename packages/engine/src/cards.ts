/** Card ids are 0..51. rank = id >> 2 (0 = deuce .. 12 = ace), suit = id & 3. */

export const RANK_CHARS = "23456789TJQKA";
export const SUIT_CHARS = "cdhs";
export const SUIT_SYMBOLS = ["♣", "♦", "♥", "♠"];

export function cardRank(card: number): number {
  return card >> 2;
}

export function cardSuit(card: number): number {
  return card & 3;
}

export function makeCard(rank: number, suit: number): number {
  return (rank << 2) | suit;
}

/** "As", "Td", "2c" */
export function cardLabel(card: number): string {
  return RANK_CHARS[cardRank(card)] + SUIT_CHARS[cardSuit(card)];
}

/** Parses "As" / "td" into a card id. */
export function parseCard(label: string): number {
  const r = RANK_CHARS.indexOf(label[0].toUpperCase());
  const s = SUIT_CHARS.indexOf(label[1].toLowerCase());
  if (r < 0 || s < 0 || label.length !== 2) throw new Error(`bad card ${label}`);
  return makeCard(r, s);
}

export function parseCards(labels: string): number[] {
  return labels.trim().split(/\s+/).map(parseCard);
}

export enum HandCategory {
  HighCard = 0,
  Pair = 1,
  TwoPair = 2,
  Trips = 3,
  Straight = 4,
  Flush = 5,
  FullHouse = 6,
  Quads = 7,
  StraightFlush = 8,
}

export const CATEGORY_NAMES = [
  "High card",
  "Pair",
  "Two pair",
  "Three of a kind",
  "Straight",
  "Flush",
  "Full house",
  "Four of a kind",
  "Straight flush",
];

export function categoryName(cat: number): string {
  return CATEGORY_NAMES[cat] ?? "Unknown";
}

/**
 * Hand scores are comparable integers: category << 26 | t1 << 13 | t2, where t1 and t2 are
 * 13-bit rank masks used as tie-breaks. Two masks with the same number of bits compare the same
 * way as their sorted rank lists, so plain integer comparison orders hands correctly.
 */
export function packScore(cat: number, t1: number, t2: number): number {
  return cat * 2 ** 26 + t1 * 2 ** 13 + t2;
}

export function scoreCategory(score: number): number {
  return Math.floor(score / 2 ** 26);
}

/** Deterministic PRNG for tests and simulations (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Draws n distinct cards uniformly. */
export function drawCards(rand: () => number, n: number): number[] {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rand() * (52 - i));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck.slice(0, n);
}
