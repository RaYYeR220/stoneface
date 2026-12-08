"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { parseAbi, type Hex } from "viem";
import { cardLabel, categoryName, maskScore, scoreCategory } from "@stoneface/engine";
import { publicClient } from "@/lib/clients";
import { stonefaceTablesAbi } from "@/generated/abis";
import { ACL, START_BLOCK, TABLES, txUrl } from "@/lib/network";
import { useSession } from "@/lib/session-context";
import { prove } from "@/lib/crank";
import { Footer, Nav } from "@/components/ui/Brand";
import { CipherCard } from "@/components/table/CipherCard";

const aclAbi = parseAbi([
  "function isAllowedForDecryption(bytes32 handle) view returns (bool)",
  "function isAllowed(bytes32 handle, address account) view returns (bool)",
]);
const chips = (n: bigint | number) => (Number(n) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });
const ACTION = ["", "folds", "checks", "calls", "raises to", ""];

interface Step {
  key: string;
  block: bigint;
  index: number;
  tx: Hex;
  title: string;
  detail: string;
  handles: Hex[];
}

interface SeatCards {
  seat: number;
  handles: [Hex, Hex];
  public: [boolean, boolean];
  mine: boolean;
  cards: [number, number] | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function HandReceipt({ tableId, handNo }: { tableId: bigint; handNo: number }) {
  const { sdk, account } = useSession();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [seats, setSeats] = useState<SeatCards[]>([]);
  const [board, setBoard] = useState<number[]>([]);
  const [settled, setSettled] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    (async () => {
      try {
        const filter = { address: TABLES, abi: stonefaceTablesAbi, fromBlock: START_BLOCK, args: { tableId, handNo } } as const;
        const names = ["HandStarted", "HoleDealt", "Acted", "BotsDecided", "BoardDealt", "BoardRevealed", "ShowdownJudged", "HandSettled", "Shown"];
        const all = (
          await Promise.all(names.map((eventName) => publicClient.getContractEvents({ ...filter, eventName } as never)))
        ).flat() as any[];
        all.sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : Number(a.blockNumber - b.blockNumber)));

        const out: Step[] = [];
        const holes: Record<number, [Hex, Hex]> = {};
        const cards: number[] = [];
        let settle: any = null;
        for (const e of all) {
          const a = e.args;
          const base = { key: `${e.transactionHash}-${e.logIndex}`, block: e.blockNumber, index: e.logIndex, tx: e.transactionHash };
          switch (e.eventName) {
            case "HandStarted":
              out.push({ ...base, title: "Hand started", detail: `Blinds posted; seat ${Number(a.button) + 1} has the button.`, handles: [] });
              break;
            case "HoleDealt":
              holes[Number(a.seat)] = [a.card0, a.card1];
              out.push({
                ...base,
                title: `Two cards dealt to seat ${Number(a.seat) + 1}`,
                detail: "Drawn under encryption from the cards still in the deck. These are the ciphertext handles.",
                handles: [a.card0, a.card1],
              });
              break;
            case "Acted":
              out.push({
                ...base,
                title: `Seat ${Number(a.seat) + 1}${a.bot ? " (bot)" : ""} ${ACTION[Number(a.action)]}${Number(a.action) === 4 ? ` ${chips(a.raiseTo)}` : ""}`,
                detail: a.bot ? "Decided on cards no one can read; only this action was decrypted." : "A player's move.",
                handles: [],
              });
              break;
            case "BotsDecided":
              out.push({
                ...base,
                title: `Bots decided blind (seats ${(a.seats as number[]).map((s) => Number(s) + 1).join(", ")})`,
                detail: "Each bot read its own encrypted cards and priced in the previous bot's move, all in one transaction. Only these action handles were opened.",
                handles: a.decisions,
              });
              break;
            case "BoardDealt":
              out.push({
                ...base,
                title: `${(a.cards as Hex[]).length === 3 ? "Flop" : "Board card"} dealt under encryption`,
                detail: "These cards did not exist before this transaction.",
                handles: a.cards,
              });
              break;
            case "BoardRevealed":
              cards.push(...(a.cards as number[]).map(Number));
              out.push({
                ...base,
                title: `Board opened: ${(a.cards as number[]).map((c) => cardLabel(Number(c))).join(" ")}`,
                detail: "Decrypted by the network; its signatures were checked on-chain before anyone could act on it.",
                handles: [],
              });
              break;
            case "ShowdownJudged":
              out.push({
                ...base,
                title: "Showdown judged under encryption",
                detail: "Every hand was scored without being decrypted. Only one bit per hand per pot was opened: is this the best hand?",
                handles: a.winnerBits,
              });
              break;
            case "HandSettled":
              settle = a;
              out.push({
                ...base,
                title: (a.payout as bigint[])
                  .map((p, i) => (p > 0n ? `Seat ${i + 1} wins ${chips(p)}` : ""))
                  .filter(Boolean)
                  .join(", "),
                detail: a.showdown ? "Paid from the proven winner bits. Winning hands are shown; losing hands stay sealed." : "Everyone else folded; no card was opened.",
                handles: [],
              });
              break;
            case "Shown":
              out.push({ ...base, title: `Seat ${Number(a.seat) + 1} chose to show`, detail: "Opened by its owner after the hand.", handles: [] });
              break;
          }
        }

        const me = account?.address;
        const seatCards: SeatCards[] = [];
        for (const [seatStr, h] of Object.entries(holes)) {
          const seat = Number(seatStr);
          const pub = (await Promise.all(
            h.map((x) => publicClient.readContract({ address: ACL, abi: aclAbi, functionName: "isAllowedForDecryption", args: [x] })),
          )) as [boolean, boolean];
          const mine = me ? await publicClient.readContract({ address: ACL, abi: aclAbi, functionName: "isAllowed", args: [h[0], me] }) : false;
          seatCards.push({ seat, handles: h, public: pub, mine, cards: null });
        }
        if (!stop) {
          setSteps(out);
          setSeats(seatCards);
          setBoard(cards);
          setSettled(settle);
        }

        if (sdk) {
          for (const sc of seatCards) {
            try {
              if (sc.public[0] && sc.public[1]) {
                const d = await prove(sdk, sc.handles, 3);
                sc.cards = [Number(d.values[0]), Number(d.values[1])];
              } else if (sc.mine) {
                await sdk.permits.grantPermit([TABLES]);
                const r = (await sdk.decryption.decryptValues(sc.handles.map((x) => ({ encryptedValue: x, contractAddress: TABLES })) as never)) as Record<string, unknown>;
                sc.cards = [Number(r[sc.handles[0]]), Number(r[sc.handles[1]])];
              }
            } catch {
              /* leave sealed */
            }
          }
          if (!stop) setSeats([...seatCards]);
        }
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      stop = true;
    };
  }, [tableId, handNo, sdk, account]);

  return (
    <>
      <Nav />
      <main className="mx-auto max-w-[1240px] px-6 pb-20">
        <section className="pt-8 pb-8">
          <Link href={`/table/${tableId}`} className="eyebrow hover:text-[var(--ink)]">
            ← table {tableId.toString()}
          </Link>
          <h1 className="mt-3 text-[56px] leading-[0.95] font-medium tracking-[-0.045em]">Hand #{handNo}, verified.</h1>
          <p className="mt-4 max-w-[680px] text-[17px] leading-relaxed text-[var(--ink-2)]">
            Everything below is read straight from the chain: the events this hand left behind and, for every card, what the
            network&apos;s access-control list says about who may decrypt it. Nothing here asks you to trust this website.
          </p>
        </section>
        {error ? <p className="text-[13px] text-[var(--warn)]">{error}</p> : null}
        {steps === null ? <p className="text-[var(--ink-3)]">Reading the chain…</p> : null}

        {seats.length ? (
          <section className="panel p-6 mb-6">
            <h2 className="text-[18px] font-medium mb-4">Who can open each hand</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {seats.map((s) => {
                const opened = s.public[0] && s.public[1];
                const score = s.cards && board.length === 5 ? categoryName(scoreCategory(maskScore(board, s.cards[0], s.cards[1]))) : null;
                const won = settled ? (settled.payout as bigint[])[s.seat] > 0n : false;
                return (
                  <div key={s.seat} className="flex gap-4 items-center">
                    <div className="flex gap-[6px]">
                      <CipherCard card={s.cards?.[0] ?? null} handle={s.handles[0]} width={44} />
                      <CipherCard card={s.cards?.[1] ?? null} handle={s.handles[1]} width={44} />
                    </div>
                    <div className="text-[13.5px] leading-snug">
                      <div className="font-medium">
                        Seat {s.seat + 1}
                        {won ? <span className="text-[var(--accent)]"> · won</span> : null}
                      </div>
                      <div className="text-[var(--ink-2)]">
                        {opened
                          ? `Public: shown${score ? `, ${score.toLowerCase()}` : ""}`
                          : s.mine
                            ? "Sealed to everyone but you"
                            : "Sealed: not publicly decryptable"}
                      </div>
                      <div className="mono text-[10.5px] text-[var(--ink-3)]">{s.handles[0].slice(0, 14)}…</div>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-5 text-[12.5px] text-[var(--ink-3)]">
              &ldquo;Sealed&rdquo; is the ACL&apos;s answer to <span className="mono">isAllowedForDecryption(handle)</span> on{" "}
              <span className="mono">{ACL.slice(0, 10)}…</span>, checked live.
            </p>
          </section>
        ) : null}

        <ol className="panel divide-y divide-[var(--hair)]">
          {steps?.map((s, i) => (
            <li key={s.key} className="p-5 grid grid-cols-[28px_1fr_auto] gap-4">
              <span className="mono text-[12px] text-[var(--ink-3)] pt-[3px]">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <div className="text-[15px] font-medium">{s.title}</div>
                <div className="text-[13.5px] text-[var(--ink-2)] mt-1">{s.detail}</div>
                {s.handles.length ? (
                  <div className="mono text-[10.5px] text-[var(--ink-3)] mt-2 break-all">
                    {s.handles.map((h) => `${h.slice(0, 18)}…`).join("  ")}
                  </div>
                ) : null}
              </div>
              {txUrl(s.tx) ? (
                <a className="mono text-[11.5px] text-[var(--ink-3)] hover:text-[var(--accent)]" href={txUrl(s.tx)} target="_blank" rel="noreferrer">
                  {s.tx.slice(0, 10)} ↗
                </a>
              ) : (
                <span className="mono text-[11.5px] text-[var(--ink-3)]">{s.tx.slice(0, 10)}</span>
              )}
            </li>
          ))}
        </ol>
      </main>
      <Footer />
    </>
  );
}
