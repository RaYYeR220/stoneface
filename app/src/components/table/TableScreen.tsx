"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Hex } from "viem";
import { categoryName, legalActions, maskScore, scoreCategory } from "@stoneface/engine";
import { useSession } from "@/lib/session-context";
import { useTable } from "@/lib/use-table";
import { useChipBalance, useMyCards } from "@/lib/use-private";
import { holeHandles, readTable, SeatStatus, Stage, STAGE_LABEL } from "@/lib/table";
import { crankStep, prove, type CrankOutcome } from "@/lib/crank";
import { ActionKind, buyIn, faucet, NO_PROOF, tableActions } from "@/lib/actions";
import { CHIP_UNIT, txUrl } from "@/lib/network";
import { Card } from "@/components/Card";
import { Disclaimer } from "@/components/Disclaimer";
import { HandLog } from "./HandLog";

const CRANKABLE = new Set([
  Stage.Dealing,
  Stage.BotStrength,
  Stage.BotChain,
  Stage.DealingBoard,
  Stage.Showdown,
  Stage.AwaitBots,
  Stage.AwaitBoard,
  Stage.AwaitShowdown,
]);
const chips = (n: number) => (n / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });

type Yours = Extract<CrankOutcome, { kind: "yours" }> & { key: string };
const pendingKey = (v: { stage: Stage; pending: readonly string[] }) => `${v.stage}:${v.pending.join()}`;

export function TableScreen({ id }: { id: bigint }) {
  const { account, wallet, sdk, topUp, refreshGas } = useSession();
  const { view, refresh } = useTable(id, 1500);
  const me = account?.address.toLowerCase() ?? "";
  const mySeat = view
    ? view.seats.findIndex((s) => s.status !== SeatStatus.Empty && (s.actor.toLowerCase() === me || s.owner.toLowerCase() === me))
    : -1;
  const seated = !!view && mySeat >= 0 && view.seats[mySeat].status === SeatStatus.Active;

  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [heldProof, setYours] = useState<Yours | null>(null);
  // A held proof is only good for the exact decryption step it was made for.
  const yours = heldProof && view && heldProof.key === pendingKey(view) ? heldProof : null;
  const [lastTx, setLastTx] = useState<Hex | null>(null);
  const [autoDeal, setAutoDeal] = useState(true);
  const lock = useRef(false);

  useEffect(() => {
    if (heldProof && !yours) setYours(null);
  }, [heldProof, yours]);

  // Push the hand forward whenever it waits on encrypted work or a decryption.
  useEffect(() => {
    if (!view || !sdk || !wallet || !seated || yours || lock.current) return;
    if (!CRANKABLE.has(view.stage)) return;
    lock.current = true;
    setStatus(STAGE_LABEL[view.stage]);
    crankStep(sdk, wallet, view, mySeat)
      .then((out) => {
        if (out.kind === "yours") setYours({ ...out, key: pendingKey(view) });
        if (out.kind === "progressed") setLastTx(out.tx);
        setError(null);
      })
      .catch((e) => setError(short(e)))
      .finally(() => {
        lock.current = false;
        setStatus(null);
        void refresh();
      });
  }, [view, sdk, wallet, seated, mySeat, yours, refresh]);

  // Deal the next hand after a short pause.
  const activeCount = view ? view.seats.filter((s) => s.status === SeatStatus.Active && s.stack > 0).length : 0;
  const idle = view?.stage === Stage.Idle;
  const handNo = view?.handNo ?? 0;
  useEffect(() => {
    if (!wallet || !seated || !autoDeal || !idle || activeCount < 2) return;
    const t = setTimeout(() => {
      if (lock.current) return;
      lock.current = true;
      setStatus("Starting the next hand");
      tableActions
        .startHand(wallet, id)
        .then(setLastTx)
        .catch((e) => setError(short(e)))
        .finally(() => {
          lock.current = false;
          setStatus(null);
          void refresh();
        });
    }, 4000);
    return () => clearTimeout(t);
  }, [wallet, seated, autoDeal, idle, activeCount, handNo, id, refresh]);

  const [allHandles, setAllHandles] = useState<Array<[Hex, Hex]>>([]);
  useEffect(() => {
    if (!view || view.handNo === 0) return;
    void Promise.all(view.seats.map((_, i) => holeHandles(id, i))).then(setAllHandles);
  }, [id, view?.handNo]); // eslint-disable-line react-hooks/exhaustive-deps
  const handles = mySeat >= 0 ? (allHandles[mySeat] ?? null) : null;
  const inHand = !!view && mySeat >= 0 && view.hand.seats[mySeat]?.inHand;
  const myCards = useMyCards(handles, seated && inHand && view?.handNo !== 0);
  const shownKey = view ? `${view.handNo}:${view.shown.join()}` : "";
  const [revealed, setRevealed] = useState<Record<number, [number, number]>>({});
  useEffect(() => {
    setRevealed({});
    if (!view || !sdk || view.stage !== Stage.Idle || allHandles.length === 0) return;
    const seats = view.shown.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
    if (seats.length === 0) return;
    void prove(sdk, seats.flatMap((i) => allHandles[i]))
      .then((d) => {
        const out: Record<number, [number, number]> = {};
        seats.forEach((seat, k) => (out[seat] = [Number(d.values[2 * k]), Number(d.values[2 * k + 1])]));
        setRevealed(out);
      })
      .catch(() => undefined);
  }, [shownKey, sdk, allHandles]); // eslint-disable-line react-hooks/exhaustive-deps

  const hand = yours?.after ?? view?.hand ?? null;
  const boardCards = useMemo(() => {
    if (!view) return [] as number[];
    const out = view.board.cards.slice(0, view.board.revealed);
    if (yours && yours.proof.kind === 1) out.push(...yours.preview.values.map(Number));
    return out;
  }, [view, yours]);

  const myTurn =
    !!view && seated && !!hand && hand.toAct === mySeat && (view.stage === Stage.Betting || !!yours);
  const legal = myTurn && hand ? legalActions(hand, mySeat) : null;

  const act = useCallback(
    async (kind: ActionKind, raiseTo = 0) => {
      if (!wallet || mySeat < 0 || lock.current) return;
      lock.current = true;
      setStatus("Sending your move");
      try {
        try {
          setLastTx(await tableActions.act(wallet, id, mySeat, kind, raiseTo, yours?.proof ?? NO_PROOF));
        } catch (e) {
          if (!yours) throw e;
          // Someone settled the pending step first; send the move on its own.
          await refresh();
          setLastTx(await tableActions.act(wallet, id, mySeat, kind, raiseTo, NO_PROOF));
        }
        setError(null);
      } catch (e) {
        setError(short(e));
      } finally {
        setYours(null);
        lock.current = false;
        setStatus(null);
        void refresh();
      }
    },
    [wallet, mySeat, id, yours, refresh],
  );

  if (!view) return <main className="p-10 text-[var(--muted)]">Loading table {id.toString()}…</main>;

  const myStrength =
    myCards && boardCards.length === 5 ? categoryName(scoreCategory(maskScore(boardCards, myCards[0], myCards[1]))) : null;

  return (
    <main className="mx-auto max-w-[1200px] px-6 py-8 space-y-6">
      <header className="flex items-baseline justify-between">
        <div>
          <Link href="/play" className="text-sm text-[var(--muted)]">
            ← Tables
          </Link>
          <h1 className="text-3xl font-medium tracking-tight">
            Table {id.toString()} · {view.cfg.maxSeats} seats · blinds {chips(view.cfg.smallBlind)}/{chips(view.cfg.bigBlind)} cUSDT
          </h1>
        </div>
        <div className="text-right text-sm text-[var(--muted)]">
          <div>Hand #{view.handNo}</div>
          <div>{status ?? STAGE_LABEL[view.stage]}</div>
          {lastTx && txUrl(lastTx) ? (
            <a className="underline" href={txUrl(lastTx)} target="_blank" rel="noreferrer">
              last transaction
            </a>
          ) : null}
        </div>
      </header>

      <section className="hair rounded-[var(--radius)] p-6 space-y-6">
        <div className="flex items-center gap-3">
          <span className="text-sm text-[var(--muted)] w-16">Board</span>
          {[0, 1, 2, 3, 4].map((i) =>
            i < boardCards.length ? (
              <Card key={i} card={boardCards[i]} />
            ) : i < view.board.dealt ? (
              <Card key={i} handle={view.board.handles[i]} />
            ) : (
              <div key={i} className="w-14 h-20 rounded-[var(--radius)] border border-dashed border-[var(--line)]" />
            ),
          )}
          <span className="ml-4 text-sm">
            Pot {chips(hand ? hand.seats.reduce((s, x) => s + x.committedTotal, 0) : 0)}
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          {view.seats.slice(0, view.cfg.maxSeats).map((s, i) => {
            const hs = hand?.seats[i];
            const isMe = i === mySeat;
            const toAct = hand?.toAct === i && (view.stage === Stage.Betting || view.stage === Stage.BotChain);
            return (
              <div key={i} className={`hair rounded-[var(--radius)] p-3 space-y-2 ${toAct ? "outline outline-2 outline-[var(--accent)]" : ""}`}>
                <div className="flex justify-between text-sm">
                  <span>
                    Seat {i + 1} {s.isBot ? "· bot" : ""} {isMe ? "· you" : ""} {view.button === i ? "· button" : ""}
                  </span>
                  <span className="mono">{s.status === SeatStatus.Empty ? "empty" : chips(hs?.inHand ? hs.stack : s.stack)}</span>
                </div>
                {hs?.inHand ? (
                  <div className="flex gap-2 items-center">
                    {isMe && myCards ? (
                      <>
                        <Card card={myCards[0]} dim={hs.folded} />
                        <Card card={myCards[1]} dim={hs.folded} />
                      </>
                    ) : revealed[i] ? (
                      <>
                        <Card card={revealed[i][0]} />
                        <Card card={revealed[i][1]} />
                      </>
                    ) : (
                      <>
                        <Card size="sm" handle={allHandles[i]?.[0]} dim={hs.folded} />
                        <Card size="sm" handle={allHandles[i]?.[1]} dim={hs.folded} />
                      </>
                    )}
                    <span className="text-xs text-[var(--muted)]">
                      {hs.folded ? "folded" : hs.allIn ? "all-in" : hs.committedStreet ? `bet ${chips(hs.committedStreet)}` : ""}
                    </span>
                  </div>
                ) : null}
                {s.isBot && hs?.inHand ? <p className="text-xs text-[var(--muted)]">Its cards can be decrypted by no one.</p> : null}
              </div>
            );
          })}
        </div>
      </section>

      {seated ? (
        <section className="hair rounded-[var(--radius)] p-6 space-y-4">
          {myStrength ? <p className="text-sm">You hold: {myStrength}</p> : null}
          {legal ? (
            <ActionBar legal={legal} onAct={act} bb={view.cfg.bigBlind} />
          ) : (
            <p className="text-sm text-[var(--muted)]">{view.stage === Stage.Idle ? "Waiting for the next hand." : "Not your turn."}</p>
          )}
          <div className="flex gap-3 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={autoDeal} onChange={(e) => setAutoDeal(e.target.checked)} /> Deal hands automatically
            </label>
            {view.stage === Stage.Idle && view.handNo > 0 && inHand && !view.shown[mySeat] ? (
              <button className="underline" onClick={() => wallet && tableActions.show(wallet, id, mySeat, 3).then(() => refresh())}>
                Show my last hand
              </button>
            ) : null}
            <button className="underline" onClick={() => wallet && tableActions.leave(wallet, id, mySeat).then(() => refresh())}>
              Leave table
            </button>
            {view.stage === Stage.Betting && hand?.toAct !== mySeat && Date.now() / 1000 > view.deadline ? (
              <button className="underline" onClick={() => wallet && tableActions.timeout(wallet, id).then(() => refresh())}>
                Clock ran out: move them on
              </button>
            ) : null}
          </div>
        </section>
      ) : (
        <JoinPanel
          id={id}
          view={view}
          onDone={() => {
            void refresh();
            void refreshGas();
          }}
          topUp={topUp}
        />
      )}

      {error ? <p className="text-sm text-[var(--warn)]">{error}</p> : null}
      <HandLog tableId={id} handNo={view.handNo} />
      <Disclaimer />
    </main>
  );
}

function ActionBar({
  legal,
  onAct,
  bb,
}: {
  legal: ReturnType<typeof legalActions>;
  onAct: (k: ActionKind, raiseTo?: number) => void;
  bb: number;
}) {
  const [size, setSize] = useState(legal.minRaiseTo);
  useEffect(() => setSize(legal.minRaiseTo), [legal.minRaiseTo]);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button className="hair px-4 py-2 rounded-[var(--radius)]" onClick={() => onAct(ActionKind.Fold)}>
        Fold
      </button>
      {legal.canCheck ? (
        <button className="hair px-4 py-2 rounded-[var(--radius)]" onClick={() => onAct(ActionKind.Check)}>
          Check
        </button>
      ) : null}
      {legal.canCall ? (
        <button className="hair px-4 py-2 rounded-[var(--radius)]" onClick={() => onAct(ActionKind.Call)}>
          Call {chips(legal.callAmount)}
        </button>
      ) : null}
      {legal.canRaise ? (
        <>
          <input
            type="range"
            min={legal.minRaiseTo}
            max={legal.maxRaiseTo}
            step={Math.max(1, Math.floor(bb / 2))}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
          />
          <button className="px-4 py-2 rounded-[var(--radius)] bg-[var(--accent)] text-white" onClick={() => onAct(ActionKind.Raise, size)}>
            {size >= legal.maxRaiseTo ? "All-in" : "Raise to"} {chips(size)}
          </button>
        </>
      ) : null}
    </div>
  );
}

function JoinPanel({
  id,
  view,
  onDone,
  topUp,
}: {
  id: bigint;
  view: NonNullable<ReturnType<typeof useTable>["view"]>;
  onDone: () => void;
  topUp: () => Promise<void>;
}) {
  const { account, wallet, sdk, refreshGas } = useSession();
  const [tick, setTick] = useState(0);
  const balance = useChipBalance(account?.address ?? null, tick);
  const empty = view.seats.slice(0, view.cfg.maxSeats).findIndex((s) => s.status === SeatStatus.Empty);
  const [amount, setAmount] = useState(view.cfg.maxBuyIn);
  const [step, setStep] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const sit = async () => {
    if (!account || !wallet || !sdk || empty < 0) return;
    setErr(null);
    try {
      setStep("Checking gas");
      await refreshGas();
      await topUp(); // the faucet only sends when the key is running low

      if (balance === null || balance < BigInt(amount) * CHIP_UNIT) {
        setStep("Getting 1,000 test cUSDT from the cashier");
        try {
          await faucet(wallet, account.address);
        } catch (e) {
          // The cashier pays once an hour; a recent payout is fine.
          if (!String((e as Error)?.message ?? e).includes("TooSoon")) throw e;
        }
        setTick((t) => t + 1);
      }
      setStep("Sending your encrypted buy-in");
      await buyIn(sdk, wallet, id, empty, amount, account.address);
      setStep("Network checking the buy-in");
      const s = (await readTable(id)).seats[empty];
      const d = await prove(sdk, [s.pendingOk]);
      await tableActions.confirmSeat(wallet, id, empty, d.cleartexts, d.proof);
      setStep(null);
      onDone();
    } catch (e) {
      setErr(short(e));
      setStep(null);
    }
  };

  return (
    <section className="hair rounded-[var(--radius)] p-6 space-y-3">
      <h2 className="text-xl">Sit down</h2>
      {empty < 0 ? (
        <p className="text-sm text-[var(--muted)]">This table is full.</p>
      ) : (
        <>
          <p className="text-sm text-[var(--muted)]">
            A session key in this browser plays for you, so there are no wallet popups. Test ETH and test cUSDT are handed out
            automatically. Your chip balance: {balance === null ? "…" : chips(Number(balance / CHIP_UNIT))} (encrypted on-chain, decrypted here).
          </p>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={view.cfg.minBuyIn}
              max={view.cfg.maxBuyIn}
              step={view.cfg.bigBlind}
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
            />
            <span className="mono">{chips(amount)} cUSDT</span>
            <button disabled={!!step} className="px-4 py-2 rounded-[var(--radius)] bg-[var(--accent)] text-white disabled:opacity-50" onClick={sit}>
              {step ?? `Sit in seat ${empty + 1}`}
            </button>
          </div>
        </>
      )}
      {err ? <p className="text-sm text-[var(--warn)]">{err}</p> : null}
    </section>
  );
}

function short(e: unknown): string {
  console.error(e);
  const m = e instanceof Error ? (e as Error & { shortMessage?: string }).shortMessage ?? e.message : String(e);
  return m.length > 220 ? `${m.slice(0, 220)}…` : m;
}
