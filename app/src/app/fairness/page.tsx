"use client";
import { useEffect, useState } from "react";
import { RANK_CHARS, SUIT_SYMBOLS } from "@stoneface/engine";
import { publicClient } from "@/lib/clients";
import { stonefaceTablesAbi } from "@/generated/abis";
import { bench } from "@/generated/bench";
import { NETWORK, START_BLOCK, TABLES } from "@/lib/network";
import { Footer, Nav } from "@/components/ui/Brand";

const fmt = (n: number) => n.toLocaleString("en-US");

/** Every board card the network has ever opened on this deployment, counted per card. */
function useLiveCounts() {
  const [counts, setCounts] = useState<number[] | null>(null);
  useEffect(() => {
    const load = async () => {
      const logs = (await publicClient.getContractEvents({
        address: TABLES,
        abi: stonefaceTablesAbi,
        eventName: "BoardRevealed",
        fromBlock: START_BLOCK,
      } as never)) as unknown as { args: { cards: number[] } }[];
      const c = new Array(52).fill(0);
      for (const l of logs) for (const card of l.args.cards) c[Number(card)]++;
      setCounts(c);
    };
    void load().catch(() => setCounts(null));
    const t = setInterval(() => void load().catch(() => undefined), 20000);
    return () => clearInterval(t);
  }, []);
  return counts;
}

/** 13 × 4 field of cards, each mark sized by how often the card has come up. Not a chart: a deck. */
function DeckField({ counts }: { counts: number[] }) {
  const total = counts.reduce((a, b) => a + b, 0);
  const expected = total / 52 || 1;
  return (
    <div className="grid grid-cols-13 gap-[6px]" style={{ gridTemplateColumns: "repeat(13, minmax(0, 1fr))" }}>
      {[3, 2, 1, 0].flatMap((suit) =>
        Array.from({ length: 13 }, (_, rank) => {
          const id = rank * 4 + suit;
          const ratio = counts[id] / expected;
          const red = suit === 1 || suit === 2;
          return (
            <div
              key={id}
              className="aspect-[5/7] rounded-[4px] border border-[var(--hair-2)] bg-[var(--card)] flex flex-col items-center justify-center"
              title={`${RANK_CHARS[rank]}${SUIT_SYMBOLS[suit]}: ${counts[id]} times`}
            >
              <span className={`text-[12px] font-semibold ${red ? "text-[var(--accent)]" : ""}`}>
                {RANK_CHARS[rank]}
                {SUIT_SYMBOLS[suit]}
              </span>
              <span
                className="mt-1 rounded-full bg-[var(--ink)]"
                style={{ width: `${Math.max(3, Math.min(18, 8 * Math.sqrt(ratio)))}px`, height: `${Math.max(3, Math.min(18, 8 * Math.sqrt(ratio)))}px`, opacity: total ? 0.75 : 0.15 }}
              />
              <span className="mono text-[9px] text-[var(--ink-3)] mt-1">{counts[id]}</span>
            </div>
          );
        }),
      )}
    </div>
  );
}

export default function Fairness() {
  const live = useLiveCounts();
  const total = live ? live.reduce((a, b) => a + b, 0) : 0;
  const expected = total / 52;
  // χ² means something once every card is expected at least five times.
  const chi2 = live && total >= 260 ? live.reduce((s, o) => s + (o - expected) ** 2 / expected, 0) : null;

  return (
    <>
      <Nav />
      <main className="mx-auto max-w-[1240px] px-6 pb-20 space-y-10">
        <section className="pt-10 max-w-[820px]">
          <p className="eyebrow">fairness</p>
          <h1 className="mt-3 text-[64px] leading-[0.95] font-medium tracking-[-0.045em]">A deck nobody holds, dealt by no one.</h1>
          <p className="mt-5 text-[17px] leading-relaxed text-[var(--ink-2)]">
            There is no shuffled deck in Stoneface, not even an encrypted one. Each card is drawn on-chain, inside FHE, from the cards
            still in the deck at that moment, using randomness the network generates under encryption. Nobody can see a card when it is
            drawn, nobody can choose it, and no card repeats.
          </p>
        </section>

        <section className="grid md:grid-cols-3 gap-4">
          <div className="panel p-6">
            <p className="eyebrow">dealt under encryption</p>
            <p className="mt-2 text-[44px] font-medium tracking-[-0.04em]">{fmt(bench.deal.cards)}</p>
            <p className="text-[14px] text-[var(--ink-2)]">
              cards in {fmt(bench.deal.decks)} full decks, <b className="text-[var(--ink)]">{bench.deal.duplicates} duplicates</b>, χ² {bench.deal.chi2}{" "}
              (critical {bench.deal.critical_p001} at p = 0.001)
            </p>
          </div>
          <div className="panel p-6">
            <p className="eyebrow">showdowns judged blind</p>
            <p className="mt-2 text-[44px] font-medium tracking-[-0.04em]">{bench.showdown.mismatches} errors</p>
            <p className="text-[14px] text-[var(--ink-2)]">
              in {fmt(bench.showdown.hands)} hands scored under encryption against a brute-force evaluator, and{" "}
              {fmt(bench.evaluatorFuzz.hands)} more through the same algorithm in TypeScript
            </p>
          </div>
          <div className="panel p-6">
            <p className="eyebrow">largest bias between two cards</p>
            <p className="mt-2 text-[44px] font-medium tracking-[-0.04em]">7.7 × 10⁻⁷</p>
            <p className="text-[14px] text-[var(--ink-2)]">
              relative, from mapping a 26-bit random value onto the cards left. Every card is otherwise uniform over the cards not yet
              dealt.
            </p>
          </div>
        </section>

        <section className="panel p-6 md:p-8 space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="text-[26px] font-medium tracking-[-0.03em]">Every board card opened so far</h2>
            <p className="mono text-[12px] text-[var(--ink-3)]">
              {NETWORK} · {fmt(total)} cards{chi2 !== null ? ` · χ² ${chi2.toFixed(1)} over 51 degrees of freedom` : " · too few yet for a χ² test"}
            </p>
          </div>
          {live ? <DeckField counts={live} /> : <p className="text-[var(--ink-3)]">Reading the chain…</p>}
          <p className="text-[13px] text-[var(--ink-3)]">
            Read live from the table contract&apos;s BoardRevealed events. Hole cards are not in this count: most of them are never
            revealed, by design.
          </p>
        </section>

        <section className="grid md:grid-cols-2 gap-8 text-[15px] leading-relaxed text-[var(--ink-2)]">
          <div className="space-y-3">
            <h3 className="text-[20px] font-medium text-[var(--ink)]">How a card is drawn</h3>
            <p>
              The contract keeps the cards dealt so far as an encrypted sorted list. To deal the next card it asks the network for an
              encrypted random value and scales it to a position among the cards still in the deck. One encrypted count of how many
              dealt cards sit below that position turns it into the card itself, and the card is slotted into the list. All of it runs
              on ciphertext; no step ever produces a plaintext card.
            </p>
            <p>
              Flop, turn and river are drawn only when their street opens, so they do not exist while the betting before them runs.
            </p>
          </div>
          <div className="space-y-3">
            <h3 className="text-[20px] font-medium text-[var(--ink)]">How a showdown is judged</h3>
            <p>
              Each remaining hand is scored under encryption against the public board. For every pot the contract computes the encrypted
              best score and one bit per hand: is this the best? Only those bits are decrypted, with the network&apos;s signatures
              checked on-chain. The winners&apos; cards are then opened; losing hands never are.
            </p>
            <p>
              Every hand has a receipt that lists each of these transactions and checks, live, which cards anyone may decrypt.
            </p>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
