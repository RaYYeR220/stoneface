"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { encodeAbiParameters, keccak256, toHex, decodeEventLog, type Hex } from "viem";
import { Footer, Nav } from "@/components/ui/Brand";
import { useSession } from "@/lib/session-context";
import { publicClient } from "@/lib/clients";
import { stonefaceTablesAbi } from "@/generated/abis";
import { TABLES } from "@/lib/network";

/** A private table for friends: no bots, an invite code that lives only in the link you share. */
export default function NewTable() {
  const router = useRouter();
  const { wallet, topUp } = useSession();
  const [seats, setSeats] = useState(2);
  const [bb, setBb] = useState(100);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const create = async () => {
    if (!wallet) return;
    setErr(null);
    try {
      setBusy("Checking gas");
      await topUp();
      setBusy("Opening the table");
      const code = toHex(crypto.getRandomValues(new Uint8Array(32)));
      const inviteHash = keccak256(encodeAbiParameters([{ type: "bytes32" }], [code]));
      const cfg = {
        smallBlind: bb / 2,
        bigBlind: bb,
        minBuyIn: bb * 20,
        maxBuyIn: bb * 100,
        maxSeats: seats,
        botSeats: 0,
        actionTimeout: 120,
        inviteHash,
      };
      const hash = await wallet.writeContract({
        address: TABLES,
        abi: stonefaceTablesAbi,
        functionName: "createTable",
        args: [cfg],
        gas: 3_000_000n,
        chain: wallet.chain,
        account: wallet.account!,
      } as never);
      const rc = await publicClient.waitForTransactionReceipt({ hash });
      const log = rc.logs
        .map((l) => {
          try {
            return decodeEventLog({ abi: stonefaceTablesAbi, data: l.data, topics: l.topics });
          } catch {
            return null;
          }
        })
        .find((d) => d?.eventName === "TableCreated");
      const id = (log?.args as { tableId?: bigint } | undefined)?.tableId;
      if (id === undefined) throw new Error("table created, but its id was not found in the receipt");
      router.push(`/table/${id}#invite=${code as Hex}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message.slice(0, 200) : String(e));
      setBusy(null);
    }
  };

  return (
    <>
      <Nav />
      <main className="mx-auto max-w-[1240px] px-6 pb-20">
        <section className="pt-10 pb-8 max-w-[720px]">
          <p className="eyebrow">private table</p>
          <h1 className="mt-3 text-[64px] leading-[0.95] font-medium tracking-[-0.045em]">Play your friends.</h1>
          <p className="mt-5 text-[17px] leading-relaxed text-[var(--ink-2)]">
            A table with no bots, unlisted in the lobby, with a random invite code in the link you share. The code goes on-chain when
            someone uses it, so treat the table as unlisted rather than secret. Same rules: nobody, you included, can see anyone
            else&apos;s cards.
          </p>
        </section>
        <section className="panel p-6 md:p-7 flex flex-wrap items-end gap-8">
          <label className="flex flex-col gap-2 text-[13px] text-[var(--ink-2)]">
            seats
            <div className="flex gap-2">
              {[2, 3, 4, 5, 6].map((n) => (
                <button key={n} className={`chip ${n === seats ? "!border-[var(--accent)] !text-[var(--accent)]" : ""}`} onClick={() => setSeats(n)}>
                  {n}
                </button>
              ))}
            </div>
          </label>
          <label className="flex flex-col gap-2 text-[13px] text-[var(--ink-2)]">
            big blind
            <div className="flex gap-2">
              {[100, 200, 500].map((n) => (
                <button key={n} className={`chip ${n === bb ? "!border-[var(--accent)] !text-[var(--accent)]" : ""}`} onClick={() => setBb(n)}>
                  {n / 100} cUSDT
                </button>
              ))}
            </div>
          </label>
          <button className="btn ml-auto" disabled={!!busy || !wallet} onClick={create}>
            {busy ?? "Open the table"} {!busy ? <span className="arr">→</span> : null}
          </button>
          {err ? <p className="w-full text-[13px] text-[var(--warn)]">{err}</p> : null}
        </section>
      </main>
      <Footer />
    </>
  );
}
