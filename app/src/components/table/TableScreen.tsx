"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Hex } from "viem";
import { categoryName, legalActions, maskScore, scoreCategory, type HandState } from "@stoneface/engine";
import { useSession } from "@/lib/session-context";
import { useTable } from "@/lib/use-table";
import { useChipBalance, useMyCards } from "@/lib/use-private";
import { holeHandles, openSeat, readTable, SeatStatus, Stage, STAGE_LABEL } from "@/lib/table";
import { confirmPendingSeat, crankStep, prove, type CrankOutcome } from "@/lib/crank";
import { ActionKind, buyIn, faucet, NO_PROOF, tableActions } from "@/lib/actions";
import { CHIP_UNIT, txUrl } from "@/lib/network";
import { Footer, Nav } from "@/components/ui/Brand";
import { CipherCard, EmptySlot } from "./CipherCard";
import { HandLog } from "./HandLog";
import { useAccount, useConnect, useDisconnect, useWalletClient } from "wagmi";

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
  // Consecutive failures of the same crank step. Any browser at the table may push a step, so a
  // step that loses a race to another one simply reverts; only a step that keeps failing is news.
  const crankFails = useRef<{ key: string; n: number }>({ key: "", n: 0 });

  useEffect(() => {
    if (heldProof && !yours) setYours(null);
  }, [heldProof, yours]);

  // Push the hand forward whenever it waits on encrypted work or a decryption.
  useEffect(() => {
    if (!view || !sdk || !wallet || !seated || yours || lock.current) return;
    if (!CRANKABLE.has(view.stage)) return;
    lock.current = true;
    setStatus(STAGE_LABEL[view.stage]);
    const step = `${view.handNo}:${pendingKey(view)}`;
    crankStep(sdk, wallet, view, mySeat)
      .then((out) => {
        if (out.kind === "yours") setYours({ ...out, key: pendingKey(view) });
        if (out.kind === "progressed") setLastTx(out.tx);
        crankFails.current = { key: "", n: 0 };
        setError(null);
      })
      .catch((e) => {
        const f = crankFails.current;
        crankFails.current = { key: step, n: f.key === step ? f.n + 1 : 1 };
        if (crankFails.current.n >= 3) setError(short(e));
        else console.warn("crank step lost a race, retrying", e);
      })
      .finally(() => {
        lock.current = false;
        setStatus(null);
        void refresh();
      });
  }, [view, sdk, wallet, seated, mySeat, yours, refresh]);

  // Settle any seat whose buy-in check has been left waiting (a closed tab, a reload), so nobody can
  // hold a seat hostage. The sit-down flow confirms its own seat within ~25 s, so wait well past that
  // rather than racing it for the same proof.
  const pendingSeat = view?.seats.some((s) => s.status === SeatStatus.Pending) ?? false;
  useEffect(() => {
    if (!pendingSeat || !view || !sdk || !wallet || lock.current) return;
    const t = setTimeout(() => {
      if (lock.current) return;
      lock.current = true;
      readTable(id)
        .then((fresh) => confirmPendingSeat(sdk, wallet, fresh))
        .catch(() => undefined)
        .finally(() => {
          lock.current = false;
          void refresh();
        });
    }, 45000);
    return () => clearTimeout(t);
  }, [pendingSeat, sdk, wallet]); // eslint-disable-line react-hooks/exhaustive-deps

  // Deal the next hand after a short pause.
  const activeCount = view ? view.seats.filter((s) => s.status === SeatStatus.Active && s.stack > 0).length : 0;
  const idle = view?.stage === Stage.Idle;
  const handNo = view?.handNo ?? 0;
  const sittingOut = !!view && mySeat >= 0 && !!view.seats[mySeat]?.sittingOut;
  useEffect(() => {
    if (!wallet || !seated || sittingOut || !autoDeal || !idle || activeCount < 2) return;
    // Retry until the lock is free: another step may be finishing when the timer first fires.
    const t = setInterval(() => {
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
    return () => clearInterval(t);
  }, [wallet, seated, sittingOut, autoDeal, idle, activeCount, handNo, id, refresh]);

  // If my own clock runs out with this tab still open, sit me out instead of holding up the table.
  const myClock = !!view && seated && view.stage === Stage.Betting && view.hand.toAct === mySeat ? view.deadline : 0;
  useEffect(() => {
    if (!myClock || !wallet) return;
    const t = setTimeout(
      () => {
        if (lock.current) return;
        lock.current = true;
        setAutoDeal(false);
        tableActions
          .timeout(wallet, id)
          .catch(() => undefined)
          .finally(() => {
            lock.current = false;
            void refresh();
          });
      },
      Math.max((myClock + 3) * 1000 - Date.now(), 0),
    );
    return () => clearTimeout(t);
  }, [myClock, wallet, id, refresh]);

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

  if (!view)
    return (
      <>
        <Nav />
        <main className="mx-auto max-w-[1240px] px-6 py-16 text-[var(--ink-3)]">Reading table {id.toString()} from the chain…</main>
      </>
    );

  const myStrength =
    myCards && boardCards.length === 5 ? categoryName(scoreCategory(maskScore(boardCards, myCards[0], myCards[1]))) : null;
  const pot = hand ? hand.seats.reduce((sum, x) => sum + x.committedTotal, 0) : 0;
  const stageLine =
    status ??
    (yours
      ? yours.proof.kind === 1
        ? "The network opened the board · your move posts its proof"
        : "The bots have acted · your move posts their proof"
      : STAGE_LABEL[view.stage]);

  return (
    <>
      <Nav />
      <main className="mx-auto max-w-[1240px] px-6 pb-16 space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4 pt-2">
          <div>
            <Link href="/play" className="eyebrow hover:text-[var(--ink)]">
              ← all tables
            </Link>
            <h1 className="mt-2 text-[40px] leading-none font-medium tracking-[-0.035em]">
              Table {id.toString()}
              <span className="text-[var(--ink-3)]">
                {" "}
                · {view.cfg.maxSeats === 2 ? "heads-up" : `${view.cfg.maxSeats}-max`} · {chips(view.cfg.smallBlind)}/{chips(view.cfg.bigBlind)} cUSDT
              </span>
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <span className="chip">
              <span className="w-[6px] h-[6px] rounded-full bg-[var(--accent)]" /> hand #{view.handNo}
            </span>
            {lastTx && txUrl(lastTx) ? (
              <a className="chip hover:border-[var(--ink)]" href={txUrl(lastTx)} target="_blank" rel="noreferrer">
                last transaction ↗
              </a>
            ) : null}
          </div>
        </header>

        <TableOval
          view={view}
          hand={hand}
          mySeat={mySeat}
          myCards={myCards}
          revealed={revealed}
          allHandles={allHandles}
          boardCards={boardCards}
          pot={pot}
          stageLine={stageLine}
          decrypting={!!handles && !myCards && seated && inHand}
        />

        {seated ? (
          <section className="panel p-5 md:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[15px] text-[var(--ink-2)]">
                {legal ? "Your move." : view.stage === Stage.Idle ? "Between hands." : "Waiting on the table."}
                {myStrength ? <span className="text-[var(--ink)]"> You hold {myStrength.toLowerCase()}.</span> : null}
              </p>
              <div className="flex flex-wrap items-center gap-4 text-[13px] text-[var(--ink-2)]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={autoDeal} onChange={(e) => setAutoDeal(e.target.checked)} /> deal automatically
                </label>
                {view.stage === Stage.Idle && view.handNo > 0 && inHand && !view.shown[mySeat] ? (
                  <button className="link" onClick={() => wallet && tableActions.show(wallet, id, mySeat, 3).then(() => refresh())}>
                    Show my last hand
                  </button>
                ) : null}
                {view.seats[mySeat]?.sittingOut ? (
                  <button
                    className="link !text-[var(--accent)]"
                    onClick={() =>
                      wallet &&
                      tableActions.sitIn(wallet, id, mySeat).then(() => {
                        setAutoDeal(true);
                        void refresh();
                      })
                    }
                  >
                    You&apos;re sitting out: deal me in
                  </button>
                ) : null}
                {view.stage === Stage.Betting && hand?.toAct !== mySeat && Date.now() / 1000 > view.deadline ? (
                  <button className="link" onClick={() => wallet && tableActions.timeout(wallet, id).then(() => refresh())}>
                    Their clock ran out: move on
                  </button>
                ) : null}
                <button className="link" onClick={() => wallet && tableActions.leave(wallet, id, mySeat).then(() => refresh())}>
                  Leave and cash out
                </button>
              </div>
            </div>
            {legal ? <ActionBar legal={legal} onAct={act} bb={view.cfg.bigBlind} busy={!!status} /> : null}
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

        {error ? <p className="text-[13px] text-[var(--warn)]">{error}</p> : null}
        {view.cfg.inviteHash !== `0x${"00".repeat(32)}` ? <InviteLink /> : null}
        <HandLog tableId={id} handNo={view.handNo} />
      </main>
      <Footer />
    </>
  );
}

const SEAT_ANGLE = (k: number, n: number) => 90 + (k * 360) / n; // you sit at the bottom

function TableOval({
  view,
  hand,
  mySeat,
  myCards,
  revealed,
  allHandles,
  boardCards,
  pot,
  stageLine,
  decrypting,
}: {
  view: NonNullable<ReturnType<typeof useTable>["view"]>;
  hand: HandState | null;
  mySeat: number;
  myCards: [number, number] | null;
  revealed: Record<number, [number, number]>;
  allHandles: Array<[Hex, Hex]>;
  boardCards: number[];
  pot: number;
  stageLine: string;
  decrypting: boolean;
}) {
  const n = view.cfg.maxSeats;
  const anchor = mySeat >= 0 ? mySeat : 0;
  return (
    <section className="relative w-full h-[620px] md:h-[600px] overflow-visible" aria-label="The table">
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true">
        <ellipse cx="500" cy="300" rx="430" ry="250" fill="none" stroke="rgba(21,20,15,.24)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <ellipse cx="500" cy="300" rx="387" ry="218" fill="none" stroke="rgba(21,20,15,.13)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      </svg>
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: "radial-gradient(45% 40% at 50% 50%, var(--ground-hi) 0%, rgba(247,246,242,0) 70%)" }}
      />

      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-4">
        <div className="flex gap-[10px]">
          {[0, 1, 2, 3, 4].map((i) =>
            i < boardCards.length ? (
              <CipherCard key={i} card={boardCards[i]} handle={view.board.handles[i]} width={54} />
            ) : i < view.board.dealt ? (
              <CipherCard key={i} handle={view.board.handles[i]} width={54} ring />
            ) : (
              <EmptySlot key={i} width={54} />
            ),
          )}
        </div>
        <div className="text-center">
          <div className="text-[14px] font-medium">{stageLine}</div>
          <div className="mono text-[11px] text-[var(--ink-3)] mt-1">
            pot {chips(pot)} cUSDT ·{" "}
            {view.board.dealt === 0 ? "no board card exists yet" : `${boardCards.length} of 5 board cards public`}
          </div>
        </div>
      </div>

      {view.seats.slice(0, n).map((s, i) => {
        const k = (i - anchor + n) % n;
        const a = (SEAT_ANGLE(k, n) * Math.PI) / 180;
        const x = 50 + 43 * Math.cos(a);
        const y = 50 + 41.6 * Math.sin(a);
        const hs = hand?.seats[i];
        const isMe = i === mySeat;
        const toAct = !!hand && hand.toAct === i && (view.stage === Stage.Betting || view.stage === Stage.BotChain || view.stage === Stage.AwaitBots);
        const empty = s.status === SeatStatus.Empty;
        const cards = isMe && myCards ? myCards : revealed[i] ?? null;
        const top = Math.sin(a) < -0.2;
        const label = empty ? `Seat ${i + 1} · open` : isMe ? `You · seat ${i + 1}` : `Seat ${i + 1} · ${s.isBot ? "bot" : "player"}`;
        const status = !hs?.inHand
          ? empty || view.stage === Stage.Idle
            ? ""
            : "waits for the next hand"
          : hs.folded
            ? "folded"
            : hs.allIn
              ? "all-in"
              : hs.committedStreet
                ? `bet ${chips(hs.committedStreet)}`
                : view.button === i
                  ? "dealer"
                  : "";
        return (
          <div
            key={i}
            className={`absolute -translate-x-1/2 -translate-y-1/2 flex ${top ? "flex-col-reverse" : "flex-col"} items-center gap-2`}
            style={{ left: `${x}%`, top: `${y}%` }}
          >
            {hs?.inHand ? (
              <div className="flex gap-[6px]">
                <CipherCard
                  card={cards ? cards[0] : null}
                  handle={allHandles[i]?.[0]}
                  width={isMe ? 58 : 44}
                  dim={hs.folded}
                  ring={isMe && decrypting}
                  title={isMe ? "Your card: decrypted on this device only" : s.isBot ? "Bot card: decryptable by no one" : "Sealed: only its owner can read it"}
                />
                <CipherCard
                  card={cards ? cards[1] : null}
                  handle={allHandles[i]?.[1]}
                  width={isMe ? 58 : 44}
                  dim={hs.folded}
                  ring={isMe && decrypting}
                />
              </div>
            ) : (
              <div style={{ height: 56 }} />
            )}
            <div className="flex flex-col items-center gap-1">
              <span
                className={`h-[28px] px-3 inline-flex items-center rounded-full text-[12.5px] font-medium ${
                  isMe
                    ? "bg-[var(--accent)] text-white"
                    : `bg-[var(--ground)] border ${toAct ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--hair-2)] text-[var(--ink-2)]"}`
                }`}
              >
                {label}
                {!empty ? <span className="mono ml-2 opacity-80">{chips(hs?.inHand && view.stage !== Stage.Idle ? hs.stack : s.stack)}</span> : null}
              </span>
              {status || toAct ? (
                <span className={`mono text-[11px] ${toAct ? "text-[var(--accent)]" : "text-[var(--ink-3)]"}`}>
                  {toAct ? (s.isBot ? "deciding blind" : isMe ? "your turn" : "to act") : status}
                </span>
              ) : null}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function InviteLink() {
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => setUrl(window.location.href), []);
  if (!url.includes("invite=")) return <p className="text-[13px] text-[var(--ink-3)]">Unlisted table: you need its invite link to sit here.</p>;
  return (
    <section className="panel p-5 flex flex-wrap items-center gap-3">
      <span className="text-[14px] font-medium">Unlisted table.</span>
      <span className="text-[14px] text-[var(--ink-2)]">Send this link to whoever should sit with you:</span>
      <code className="mono text-[11.5px] text-[var(--ink-3)] truncate max-w-[420px]">{url}</code>
      <button
        className="chip hover:border-[var(--ink)]"
        onClick={() => {
          void navigator.clipboard.writeText(url);
          setCopied(true);
        }}
      >
        {copied ? "copied" : "copy link"}
      </button>
    </section>
  );
}

function ActionBar({
  legal,
  onAct,
  bb,
  busy,
}: {
  legal: ReturnType<typeof legalActions>;
  onAct: (k: ActionKind, raiseTo?: number) => void;
  bb: number;
  busy: boolean;
}) {
  const [size, setSize] = useState(legal.minRaiseTo);
  useEffect(() => setSize(legal.minRaiseTo), [legal.minRaiseTo]);
  const allIn = size >= legal.maxRaiseTo;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button disabled={busy} className="btn-ghost" onClick={() => onAct(ActionKind.Fold)}>
        Fold
      </button>
      {legal.canCheck ? (
        <button disabled={busy} className="btn-ghost" onClick={() => onAct(ActionKind.Check)}>
          Check
        </button>
      ) : null}
      {legal.canCall ? (
        <button disabled={busy} className="btn-ghost" onClick={() => onAct(ActionKind.Call)}>
          Call <span className="mono ml-2 text-[13px]">{chips(legal.callAmount)}</span>
        </button>
      ) : null}
      {legal.canRaise ? (
        <div className="flex items-center gap-3 ml-auto">
          <input
            aria-label="Raise size"
            className="w-[180px]"
            type="range"
            min={legal.minRaiseTo}
            max={legal.maxRaiseTo}
            step={Math.max(1, Math.floor(bb / 2))}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
          />
          <button disabled={busy} className="btn" onClick={() => onAct(ActionKind.Raise, size)}>
            {allIn ? "All-in" : legal.canCheck ? "Bet" : "Raise to"} <span className="mono text-[13px]">{chips(size)}</span>
          </button>
        </div>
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
  const ext = useAccount();
  const { connect, connectors, isPending: connecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { data: extWallet } = useWalletClient();
  const [useOwnWallet, setUseOwnWallet] = useState(false);
  const owner = useOwnWallet && ext.address ? ext.address : (account?.address ?? null);
  const [tick, setTick] = useState(0);
  const balance = useChipBalance(account?.address ?? null, tick);
  const open = openSeat(view);
  const empty = open?.seat ?? -1;
  const [amount, setAmount] = useState(view.cfg.maxBuyIn);
  const [step, setStep] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const sit = async () => {
    if (!account || !wallet || !sdk || empty < 0 || !owner) return;
    if (useOwnWallet && !extWallet) {
      setErr("Connect your wallet first, or let this browser hold the chips.");
      return;
    }
    setErr(null);
    try {
      setStep("Checking gas");
      await refreshGas();
      await topUp(); // the faucet only sends when the key is running low

      if (useOwnWallet || balance === null || balance < BigInt(amount) * CHIP_UNIT) {
        setStep("Getting 1,000 test cUSDT from the cashier");
        try {
          await faucet(wallet, owner);
        } catch (e) {
          // The cashier pays once an hour; a recent payout is fine.
          if (!String((e as Error)?.message ?? e).includes("TooSoon")) throw e;
        }
        setTick((t) => t + 1);
      }
      if (open?.release) {
        // The player here walked away; their chips go back to their own wallet.
        setStep("Cashing out a player who left");
        await tableActions.leave(wallet, id, empty);
      }
      setStep(useOwnWallet ? "Confirm the encrypted buy-in in your wallet" : "Sending your encrypted buy-in");
      // The owner pays the buy-in and receives the cash-out; the session key plays.
      const invite = (new URLSearchParams(window.location.hash.slice(1)).get("invite") ??
        new URLSearchParams(window.location.search).get("invite")) as Hex | null;
      await buyIn(sdk, (useOwnWallet ? extWallet : wallet) as typeof wallet, id, empty, amount, account.address, invite ?? undefined);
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

  // A hand nobody is moving: the player to act let their clock run out, or an encrypted step has
  // sat unchanged for a while. Usually the player closed their tab mid-hand.
  const seen = useRef({ key: "", at: Date.now() });
  const viewKey = `${view.handNo}:${view.stage}:${view.pending.join()}`;
  if (seen.current.key !== viewKey) seen.current = { key: viewKey, at: Date.now() };
  const stalled =
    !open &&
    view.stage !== Stage.Idle &&
    (view.stage === Stage.Betting
      ? Date.now() / 1000 > view.deadline + 5
      : Date.now() - seen.current.at > 45_000);

  // Finish that hand from this browser: every step is open to anyone. The absent player is moved
  // on by the clock (checked once, then folded), and their seat is cashed out to them afterwards.
  const [autoSit, setAutoSit] = useState(false);
  const finish = async () => {
    if (!wallet || !sdk) return;
    setErr(null);
    try {
      setStep("Checking gas");
      await refreshGas();
      await topUp();
      for (let i = 0; i < 80; i++) {
        const v = await readTable(id);
        if (v.stage === Stage.Idle) break;
        if (v.stage === Stage.Betting) {
          if (Date.now() / 1000 <= v.deadline + 1) {
            setStep("Waiting for the absent player's clock");
            await sleep(3000);
          } else {
            setStep("Moving the absent player on");
            await tableActions.timeout(wallet, id).catch((e) => console.warn(e));
          }
          continue;
        }
        setStep(STAGE_LABEL[v.stage]);
        await crankStep(sdk, wallet, v, null).catch(async (e) => {
          console.warn(e);
          await sleep(2000);
        });
      }
      setStep(null);
      setAutoSit(true);
      onDone();
    } catch (e) {
      setErr(short(e));
      setStep(null);
    }
  };
  useEffect(() => {
    if (!autoSit || !open || step) return;
    setAutoSit(false);
    void sit();
  }, [autoSit, open, step]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="panel p-6 md:p-7 grid md:grid-cols-[1fr_auto] gap-6 items-center">
      <div className="space-y-2">
        <h2 className="text-[26px] font-medium tracking-[-0.03em]">Sit down</h2>
        {empty < 0 && !step && stalled ? (
          <p className="text-[15px] leading-relaxed text-[var(--ink-2)] max-w-[620px]">
            The player here walked away in the middle of a hand. Your browser can finish the hand for them, with their clock
            checking or folding for them, then cash their chips out to their own wallet and give you the seat.
          </p>
        ) : empty < 0 && !step ? (
          <p className="text-[15px] text-[var(--ink-2)]">This table is full. Pick another one from the lobby.</p>
        ) : (
          <p className="text-[15px] leading-relaxed text-[var(--ink-2)] max-w-[620px]">
            A session key in this browser plays for you, so there are no wallet popups. Test ETH for gas and 1,000 test cUSDT come
            automatically. Your chip balance is encrypted on-chain and decrypted only here:{" "}
            <span className="mono text-[var(--ink)]">{balance === null ? "…" : `${chips(Number(balance / CHIP_UNIT))} cUSDT`}</span>
          </p>
        )}
        {empty >= 0 ? (
          <div className="flex flex-wrap items-center gap-3 pt-1 text-[13px] text-[var(--ink-2)]">
            <span>Chips belong to</span>
            <button className={`chip ${!useOwnWallet ? "!border-[var(--accent)] !text-[var(--accent)]" : ""}`} onClick={() => setUseOwnWallet(false)}>
              this browser
            </button>
            <button
              className={`chip ${useOwnWallet ? "!border-[var(--accent)] !text-[var(--accent)]" : ""}`}
              onClick={() => {
                setUseOwnWallet(true);
                if (!ext.isConnected && connectors[0]) connect({ connector: connectors[0] });
              }}
            >
              {connecting ? "connecting…" : ext.address ? `my wallet ${ext.address.slice(0, 6)}…${ext.address.slice(-4)}` : "my wallet"}
            </button>
            {ext.isConnected ? (
              <button className="link" onClick={() => disconnect()}>
                disconnect
              </button>
            ) : null}
          </div>
        ) : null}
        {useOwnWallet ? (
          <p className="text-[13px] text-[var(--ink-3)] max-w-[620px]">
            Your wallet signs once, for the encrypted buy-in, and receives the cash-out. The session key still plays every hand, so
            there are no popups at the table.
          </p>
        ) : null}
        {err ? <p className="text-[13px] text-[var(--warn)]">{err}</p> : null}
      </div>
      {empty >= 0 || step ? (
        <div className="flex flex-col gap-3 md:items-end">
          <label className="flex items-center gap-3 text-[13px] text-[var(--ink-2)]">
            buy-in
            <input
              type="range"
              className="w-[180px]"
              min={view.cfg.minBuyIn}
              max={view.cfg.maxBuyIn}
              step={view.cfg.bigBlind}
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
            />
            <span className="mono text-[var(--ink)]">{chips(amount)} cUSDT</span>
          </label>
          <button disabled={!!step} className="btn" onClick={sit}>
            {step ?? `Sit in seat ${empty + 1}`} {!step ? <span className="arr">→</span> : null}
          </button>
        </div>
      ) : stalled ? (
        <div className="flex flex-col gap-3 md:items-end">
          <button className="btn" onClick={finish}>
            Finish the hand and sit <span className="arr">→</span>
          </button>
        </div>
      ) : null}
    </section>
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function short(e: unknown): string {
  console.error(e);
  const m = e instanceof Error ? (e as Error & { shortMessage?: string }).shortMessage ?? e.message : String(e);
  return m.length > 220 ? `${m.slice(0, 220)}…` : m;
}
