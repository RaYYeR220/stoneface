import Link from "next/link";
import { Disclaimer } from "@/components/Disclaimer";

export default function Home() {
  return (
    <main className="mx-auto max-w-[1200px] px-6 py-24 space-y-8">
      <h1 className="text-7xl font-medium tracking-tight">Losing hands stay hidden.</h1>
      <p className="text-xl text-[var(--muted)] max-w-[620px]">
        No-limit hold&apos;em where cards are dealt, held and judged under encryption. Nobody holds the deck order, and the bots
        play cards nobody can see.
      </p>
      <Link href="/play" className="inline-block px-6 py-3 rounded-[var(--radius)] bg-[var(--accent)] text-white">
        Sit down
      </Link>
      <Disclaimer />
    </main>
  );
}
