import { RANK_CHARS, SUIT_SYMBOLS, cardRank, cardSuit } from "@stoneface/engine";

/** A face-up card, or a sealed one drawn from its ciphertext handle. */
export function Card({ card, handle, size = "md", dim = false }: { card?: number | null; handle?: string; size?: "sm" | "md" | "lg"; dim?: boolean }) {
  const dims = size === "lg" ? "w-20 h-28 text-3xl" : size === "sm" ? "w-9 h-12 text-sm" : "w-14 h-20 text-xl";
  if (card === undefined || card === null) {
    const hex = (handle ?? "").replace(/^0x/, "").slice(0, 24) || "····················";
    return (
      <div className={`${dims} hair rounded-[var(--radius)] bg-[var(--fg)] text-[var(--bg)] mono overflow-hidden p-1 leading-[1.05] break-all opacity-${dim ? 60 : 100}`} style={{ fontSize: size === "sm" ? 6 : 8 }} title="Sealed: nobody at this table can read this card">
        {hex}
      </div>
    );
  }
  const red = cardSuit(card) === 1 || cardSuit(card) === 2;
  return (
    <div className={`${dims} hair rounded-[var(--radius)] bg-white flex flex-col items-center justify-center ${red ? "text-[#c0362c]" : "text-[var(--fg)]"} ${dim ? "opacity-50" : ""}`}>
      <span className="font-semibold leading-none">{RANK_CHARS[cardRank(card)]}</span>
      <span className="leading-none">{SUIT_SYMBOLS[cardSuit(card)]}</span>
    </div>
  );
}
