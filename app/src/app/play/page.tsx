"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { openSeat, readTable, SeatStatus, Stage, tableCount, type TableView } from "@/lib/table";
import { Footer, Nav } from "@/components/ui/Brand";
import { useSession } from "@/lib/session-context";

const chips = (n: number) => (n / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });

/** A table seen from above: one dot per seat, filled for players, ringed for bots. */
function MiniTable({ t }: { t: TableView }) {
  const n = t.cfg.maxSeats;
  return (
    <svg viewBox="0 0 160 96" className="w-[160px] h-[96px] shrink-0" aria-hidden="true">
      <ellipse cx="80" cy="48" rx="62" ry="32" fill="none" stroke="rgba(21,20,15,.22)" />
      <ellipse cx="80" cy="48" rx="54" ry="26" fill="none" stroke="rgba(21,20,15,.1)" />
      {t.seats.slice(0, n).map((s, i) => {
        const a = ((90 + (i * 360) / n) * Math.PI) / 180;
        const x = 80 + 66 * Math.cos(a);
        const y = 48 + 36 * Math.sin(a);
        if (s.status === SeatStatus.Empty) return <circle key={i} cx={x} cy={y} r="5" fill="none" stroke="rgba(21,20,15,.3)" strokeDasharray="2 2" />;
        if (s.isBot) return <circle key={i} cx={x} cy={y} r="5" fill="#f1efea" stroke="#15140f" />;
        return <circle key={i} cx={x} cy={y} r="5" fill="#2d4bff" />;
      })}
    </svg>
  );
}

export default function Lobby() {
  const { account } = useSession();
  const [tables, setTables] = useState<TableView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const load = async () => {
      try {
        const n = await tableCount();
        setTables(await Promise.all(Array.from({ length: n }, (_, i) => readTable(BigInt(i + 1)))));
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    const t = setInterval(() => void load(), 6000);
    return () => clearInterval(t);
  }, []);

  const me = account?.address.toLowerCase();
  const sorted = tables
    ? [...tables].sort((a, b) => {
        const mineA = a.seats.some((s) => s.actor.toLowerCase() === me) ? -1 : 0;
        const mineB = b.seats.some((s) => s.actor.toLowerCase() === me) ? -1 : 0;
        return mineA - mineB || a.cfg.maxSeats - b.cfg.maxSeats;
      })
    : null;

  return (
    <>
      <Nav />
      <main className="mx-auto max-w-[1240px] px-6 pb-20">
        <section className="pt-10 pb-10 max-w-[760px]">
          <p className="eyebrow">open tables · Sepolia</p>
          <h1 className="mt-3 text-[64px] leading-[0.95] font-medium tracking-[-0.045em]">Pick a seat.</h1>
          <p className="mt-5 text-[17px] leading-relaxed text-[var(--ink-2)]">
            Heads-up against one bot is the quickest way in, or <Link className="link" href="/new">open an unlisted table</Link> for friends. Every table deals from a deck nobody holds; bots fill the empty seats and
            play cards nobody can read. You need nothing installed: gas and test chips are handed out when you sit.
          </p>
        </section>
        {error ? <p className="text-[13px] text-[var(--warn)] mb-4">Could not read the tables: {error}</p> : null}
        {sorted === null ? <p className="text-[var(--ink-3)]">Reading the chain…</p> : null}
        <div className="grid md:grid-cols-2 gap-4">
          {sorted?.filter((t) => t.cfg.inviteHash === `0x${"00".repeat(32)}` || t.seats.some((s) => s.actor.toLowerCase() === me)).map((t) => {
            const seats = t.seats.slice(0, t.cfg.maxSeats);
            const humans = seats.filter((s) => s.status !== SeatStatus.Empty && !s.isBot).length;
            // A seat left idle past the release window counts as open: sitting there cashes the old player out.
            const empty = seats.filter((s) => s.status === SeatStatus.Empty).length;
            const open = empty > 0 ? empty : openSeat(t) ? 1 : 0;
            const mine = seats.some((s) => s.actor.toLowerCase() === me);
            return (
              <Link
                key={t.id.toString()}
                href={`/table/${t.id}`}
                className="panel p-5 flex items-center gap-5 transition-colors hover:border-[var(--ink)]"
              >
                <MiniTable t={t} />
                <div className="flex-1 space-y-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[20px] font-medium tracking-[-0.02em]">
                      {t.cfg.maxSeats === 2 ? "Heads-up" : `${t.cfg.maxSeats}-max`}{" "}
                      <span className="text-[var(--ink-3)]">· table {t.id.toString()}</span>
                    </span>
                    {mine ? <span className="chip !h-[22px] !text-[11.5px] !text-[var(--accent)] !border-[var(--accent)]">your seat</span> : null}
                  </div>
                  <div className="text-[14px] text-[var(--ink-2)]">
                    blinds {chips(t.cfg.smallBlind)}/{chips(t.cfg.bigBlind)} cUSDT · buy-in {chips(t.cfg.minBuyIn)}–{chips(t.cfg.maxBuyIn)}
                  </div>
                  <div className="mono text-[11.5px] text-[var(--ink-3)]">
                    {t.cfg.botSeats} bot{t.cfg.botSeats === 1 ? "" : "s"} · {humans} player{humans === 1 ? "" : "s"} · {open} open ·{" "}
                    {t.stage === Stage.Idle ? `${t.handNo} hands played` : `hand #${t.handNo} running`}
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </main>
      <Footer />
    </>
  );
}
