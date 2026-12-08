"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { cardLabel } from "@stoneface/engine";
import { publicClient } from "@/lib/clients";
import { stonefaceTablesAbi } from "@/generated/abis";
import { START_BLOCK, TABLES, txUrl } from "@/lib/network";

interface Line {
  key: string;
  text: string;
  tx: string;
}

const ACTIONS = ["", "folds", "checks", "calls", "raises to", ""];
const chips = (n: bigint | number) => (Number(n) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });

/** The public record of the current hand, straight from contract events. */
export function HandLog({ tableId, handNo }: { tableId: bigint; handNo: number }) {
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(() => {
    if (!handNo) return;
    let stop = false;
    const load = async () => {
      const filter = { address: TABLES, abi: stonefaceTablesAbi, fromBlock: START_BLOCK, args: { tableId, handNo } } as const;
      const [acted, boards, settled] = await Promise.all([
        publicClient.getContractEvents({ ...filter, eventName: "Acted" } as never),
        publicClient.getContractEvents({ ...filter, eventName: "BoardRevealed" } as never),
        publicClient.getContractEvents({ ...filter, eventName: "HandSettled" } as never),
      ]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const all = [...(acted as any[]), ...(boards as any[]), ...(settled as any[])].sort((a, b) =>
        a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : Number(a.blockNumber - b.blockNumber),
      );
      const out: Line[] = all.map((e) => {
        const a = e.args;
        let text = "";
        if (e.eventName === "Acted") {
          const verb = ACTIONS[Number(a.action)];
          text = `Seat ${Number(a.seat) + 1}${a.bot ? " (bot)" : ""} ${verb}${Number(a.action) === 4 ? ` ${chips(a.raiseTo)}` : ""}`;
        } else if (e.eventName === "BoardRevealed") {
          text = `Board: ${(a.cards as number[]).map((c) => cardLabel(Number(c))).join(" ")} (decrypted by the network, proof checked on-chain)`;
        } else {
          const won = (a.payout as bigint[]).map((p, i) => (p > 0n ? `seat ${i + 1} wins ${chips(p)}` : "")).filter(Boolean);
          text = `${won.join(", ")}${a.showdown ? " at a showdown judged under encryption" : " uncontested"}`;
        }
        return { key: `${e.transactionHash}-${e.logIndex}`, text, tx: e.transactionHash };
      });
      if (!stop) setLines(out);
    };
    void load();
    const t = setInterval(() => void load(), 4000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [tableId, handNo]);

  if (!handNo) return null;
  return (
    <section className="panel p-5 md:p-6">
      <div className="flex items-baseline justify-between mb-3">
        <h3 className="text-[15px] font-medium">Hand #{handNo}, as recorded on-chain</h3>
        <Link className="link text-[13px]" href={`/hand/${tableId}/${handNo}`}>
          Verify this hand
        </Link>
      </div>
      <ol className="divide-y divide-[var(--hair)]">
        {lines.length === 0 ? <li className="py-2 text-[13px] text-[var(--ink-3)]">Nothing yet.</li> : null}
        {lines.map((l) => (
          <li key={l.key} className="py-2 flex justify-between gap-4 text-[14px]">
            <span className="text-[var(--ink-2)]">{l.text}</span>
            {txUrl(l.tx) ? (
              <a className="mono text-[11.5px] text-[var(--ink-3)] hover:text-[var(--accent)] shrink-0" href={txUrl(l.tx)} target="_blank" rel="noreferrer">
                {l.tx.slice(0, 10)} ↗
              </a>
            ) : (
              <span className="mono text-[11.5px] text-[var(--ink-3)] shrink-0">{l.tx.slice(0, 10)}</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
