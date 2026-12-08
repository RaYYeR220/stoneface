"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { readTable, SeatStatus, Stage, tableCount, type TableView } from "@/lib/table";
import { Disclaimer } from "@/components/Disclaimer";

const chips = (n: number) => (n / 100).toLocaleString();

export default function Lobby() {
  const [tables, setTables] = useState<TableView[] | null>(null);
  useEffect(() => {
    const load = async () => {
      const n = await tableCount();
      const views = await Promise.all(Array.from({ length: n }, (_, i) => readTable(BigInt(i + 1))));
      setTables(views);
    };
    void load();
    const t = setInterval(() => void load(), 6000);
    return () => clearInterval(t);
  }, []);

  return (
    <main className="mx-auto max-w-[1200px] px-6 py-10 space-y-6">
      <h1 className="text-4xl font-medium tracking-tight">Tables</h1>
      {tables === null ? <p className="text-[var(--muted)]">Reading the chain…</p> : null}
      <div className="grid md:grid-cols-2 gap-4">
        {tables?.map((t) => {
          const humans = t.seats.slice(0, t.cfg.maxSeats).filter((s) => s.status !== SeatStatus.Empty && !s.isBot).length;
          const open = t.seats.slice(0, t.cfg.maxSeats).filter((s) => s.status === SeatStatus.Empty).length;
          return (
            <Link key={t.id.toString()} href={`/table/${t.id}`} className="hair rounded-[var(--radius)] p-5 block space-y-1">
              <div className="flex justify-between">
                <span className="text-lg">
                  Table {t.id.toString()} · {t.cfg.maxSeats === 2 ? "Heads-up" : `${t.cfg.maxSeats}-max`}
                </span>
                <span className="text-sm text-[var(--muted)]">{t.stage === Stage.Idle ? "between hands" : `hand #${t.handNo}`}</span>
              </div>
              <div className="text-sm text-[var(--muted)]">
                Blinds {chips(t.cfg.smallBlind)}/{chips(t.cfg.bigBlind)} cUSDT · {t.cfg.botSeats} bot{t.cfg.botSeats === 1 ? "" : "s"} · {humans}{" "}
                player{humans === 1 ? "" : "s"} · {open} open seat{open === 1 ? "" : "s"}
              </div>
            </Link>
          );
        })}
      </div>
      <Disclaimer />
    </main>
  );
}
