import Link from "next/link";
import { Footer, Nav } from "@/components/ui/Brand";

const ROWS: Array<[string, string, string]> = [
  ["Your hole cards", "you, on this device", "only if you win a showdown or press Show"],
  ["Another player's hole cards", "that player", "only if they win a showdown or press Show"],
  ["A bot's hole cards", "no one, the bot included", "only if the bot wins a showdown"],
  ["The deck order", "it never exists", "never"],
  ["Board cards", "everyone, once their street opens", "street by street"],
  ["A bot's reasoning", "no one", "never: only its action is opened"],
  ["Who won each pot", "everyone", "at the showdown"],
  ["Your cUSDT balance", "you", "never"],
  ["Stacks, bets, the pot", "everyone", "always, as at any table"],
];

const STEPS: Array<[string, string]> = [
  ["Deal", "Two cards per seat, drawn under encryption. Your browser decrypts yours with a key only you hold."],
  ["Bots read their cards", "Each bot works out how strong its hand is without decrypting it."],
  ["Betting", "You act from the browser. Bots acting back to back decide together in one transaction; only their moves are opened."],
  ["The board", "Each street's cards are drawn when it opens, then decrypted by the network with signatures checked on-chain."],
  ["Showdown", "Hands are scored under encryption. Only the winner of each pot is decrypted; the winner shows, the rest stay sealed."],
];

export default function How() {
  return (
    <>
      <Nav />
      <main className="mx-auto max-w-[1240px] px-6 pb-20 space-y-14">
        <section className="pt-10 max-w-[860px]">
          <p className="eyebrow">how it works</p>
          <h1 className="mt-3 text-[64px] leading-[0.95] font-medium tracking-[-0.045em]">A poker room with no one to trust.</h1>
          <p className="mt-5 text-[17px] leading-relaxed text-[var(--ink-2)]">
            In 2008 an insider at UltimateBet was found to have used a &ldquo;superuser&rdquo; account that showed him every player&apos;s
            hole cards; the regulator later put the losses at $22.1 million. Every online poker room is a server that sees every card.
            Stoneface runs on Ethereum with Zama&apos;s fully homomorphic encryption, so cards are dealt, held, bet on and judged while they
            stay encrypted. There is no server that sees them, and no superuser to become.
          </p>
        </section>

        <section className="grid md:grid-cols-5 gap-4">
          {STEPS.map(([t, d], i) => (
            <div key={t} className="panel p-5">
              <p className="mono text-[11.5px] text-[var(--ink-3)]">{String(i + 1).padStart(2, "0")}</p>
              <h3 className="mt-2 text-[18px] font-medium">{t}</h3>
              <p className="mt-2 text-[14px] leading-relaxed text-[var(--ink-2)]">{d}</p>
            </div>
          ))}
        </section>

        <section className="panel overflow-hidden">
          <div className="p-6 md:p-8 pb-3">
            <h2 className="text-[26px] font-medium tracking-[-0.03em]">Who can see what</h2>
          </div>
          <div className="divide-y divide-[var(--hair)]">
            <div className="grid grid-cols-3 gap-4 px-6 md:px-8 py-3 eyebrow">
              <span>value</span>
              <span>who can decrypt it</span>
              <span>public when</span>
            </div>
            {ROWS.map(([v, who, when]) => (
              <div key={v} className="grid grid-cols-3 gap-4 px-6 md:px-8 py-3 text-[14.5px]">
                <span className="font-medium">{v}</span>
                <span className="text-[var(--ink-2)]">{who}</span>
                <span className="text-[var(--ink-2)]">{when}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="grid md:grid-cols-2 gap-10 text-[15px] leading-relaxed text-[var(--ink-2)]">
          <div className="space-y-3">
            <h3 className="text-[20px] font-medium text-[var(--ink)]">Nothing to install, no popups</h3>
            <p>
              A session key in your browser sits at the table for you: it signs your moves and the permit that lets you decrypt your own
              cards, so the game never opens a wallet popup. Test ETH for gas and test cUSDT are handed out when you sit down. Your
              buy-in travels as an encrypted transfer of Zama&apos;s confidential cUSDT token; the table only learns whether it matched.
            </p>
            <p>
              No server runs the game. Any browser at the table pushes the hand forward, and your move can carry the network&apos;s
              pending proof so most turns take a single transaction.
            </p>
          </div>
          <div className="space-y-3">
            <h3 className="text-[20px] font-medium text-[var(--ink)]">What it does not protect</h3>
            <p>
              Your cards are decrypted on your device, so malware on your computer can read them off your screen, which is how the
              superuser attacks reported against high-stakes players in October 2026 worked. Bets, timing and the winner&apos;s cards are
              public, as at any table. The bots&apos; strategy is public code; their cards are not.
            </p>
            <p>
              <Link className="link" href="/fairness">
                Fairness
              </Link>{" "}
              ·{" "}
              <a className="link" href="https://github.com/RaYYeR220/stoneface/blob/main/docs/THREAT_MODEL.md" target="_blank" rel="noreferrer">
                Threat model
              </a>
            </p>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
