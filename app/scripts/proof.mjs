// Writes PROOF.md from what the Sepolia deployment actually did: every hand settled on-chain, each
// transaction of it with an explorer link, the gas it used and when it landed. Nothing typed by hand.
//
//   node scripts/proof.mjs            (from app/; reads ../contracts/deployments/sepolia.json)
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, fallback, http } from "viem";
import { sepolia } from "viem/chains";

const root = new URL("../../", import.meta.url);
const dep = JSON.parse(readFileSync(new URL("contracts/deployments/sepolia.json", root), "utf8"));
const { abi } = JSON.parse(
  readFileSync(new URL("contracts/artifacts/contracts/StonefaceTables.sol/StonefaceTables.json", root), "utf8"),
);
const TABLES = dep.contracts.StonefaceTables;
const pc = createPublicClient({
  chain: sepolia,
  transport: fallback([
    http("https://ethereum-sepolia-rpc.publicnode.com"),
    http("https://sepolia.drpc.org"),
    http("https://1rpc.io/sepolia"),
  ]),
});

const tx = (h) => `[${h.slice(0, 10)}…](https://sepolia.etherscan.io/tx/${h})`;
const addr = (a) => `[${a.slice(0, 6)}…${a.slice(-4)}](https://sepolia.etherscan.io/address/${a}#code)`;
const ACTION = ["-", "fold", "check", "call", "raise"];

// ---------------------------------------------------------------- logs
// A few blocks back: the public RPC nodes behind one URL can disagree about the head by a block or two.
const latest = (await pc.getBlockNumber()) - 3n;
const logs = [];
for (let from = BigInt(dep.startBlock); from <= latest; from += 5000n) {
  const to = from + 4999n > latest ? latest : from + 4999n;
  logs.push(...(await pc.getContractEvents({ address: TABLES, abi, fromBlock: from, toBlock: to })));
}
logs.sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : Number(a.blockNumber - b.blockNumber)));

// ---------------------------------------------------------------- group by hand
const hands = new Map(); // "table:hand" -> { table, hand, txs: Map(hash -> {block, notes[]}), settled }
const key = (t, h) => `${t}:${h}`;
const seatLog = []; // buy-ins, confirmations and cash-outs, in order
for (const l of logs) {
  const a = l.args;
  const seatNote = {
    SeatPending: () => `table ${a.tableId}, seat ${Number(a.seat) + 1}: encrypted buy-in of ${a.buyIn} chips sent, waiting for the network's check`,
    SeatConfirmed: () => `table ${a.tableId}, seat ${Number(a.seat) + 1}: buy-in check ${a.ok ? "passed, seated" : "failed, refunded"}`,
    CashedOut: () => `table ${a.tableId}, seat ${Number(a.seat) + 1}: cashed out ${a.chipsAmount} chips to the owner as a confidential transfer`,
    SatOut: () => `table ${a.tableId}, seat ${Number(a.seat) + 1}: clock ran out, sitting out`,
    Owed: () => `${a.chipsAmount} chips recorded as owed`,
  }[l.eventName];
  if (seatNote) seatLog.push({ hash: l.transactionHash, block: l.blockNumber, note: seatNote(), owner: a.owner, event: l.eventName });
  if (a.handNo === undefined || a.tableId === undefined) continue;
  const k = key(a.tableId, a.handNo);
  if (!hands.has(k)) hands.set(k, { table: Number(a.tableId), hand: Number(a.handNo), txs: new Map(), settled: null, seats: new Set() });
  const h = hands.get(k);
  if (!h.txs.has(l.transactionHash)) h.txs.set(l.transactionHash, { block: l.blockNumber, notes: [] });
  const notes = h.txs.get(l.transactionHash).notes;
  switch (l.eventName) {
    case "HandStarted":
      notes.push("hand starts");
      break;
    case "HoleDealt":
      h.seats.add(Number(a.seat));
      notes.push(`hole cards dealt to seat ${Number(a.seat) + 1}`);
      break;
    case "BoardDealt":
      notes.push(`${a.cards.length} board card${a.cards.length === 1 ? "" : "s"} drawn, still encrypted`);
      break;
    case "BotsDecided":
      notes.push(`bot${a.seats.length === 1 ? "" : "s"} ${a.seats.map((s) => s + 1).join(", ")} decided blind`);
      break;
    case "Acted":
      notes.push(`seat ${Number(a.seat) + 1}${a.bot ? " (bot)" : ""} ${ACTION[Number(a.action)]}${Number(a.action) === 4 ? ` to ${a.raiseTo}` : ""}`);
      break;
    case "BoardRevealed":
      notes.push(`board opened with the network's proof (${a.cards.length} card${a.cards.length === 1 ? "" : "s"})`);
      break;
    case "ShowdownJudged":
      notes.push(`showdown judged under encryption (${a.winnerBits.length} winner bit${a.winnerBits.length === 1 ? "" : "s"})`);
      break;
    case "HandSettled":
      h.settled = { showdown: a.showdown, shown: a.shown, payout: a.payout.map(Number) };
      notes.push(a.showdown ? "pot paid after the showdown" : "pot paid, no showdown");
      break;
    case "Shown":
      notes.push(`seat ${Number(a.seat) + 1} chose to show`);
      break;
    default:
      break;
  }
}

const settled = [...hands.values()].filter((h) => h.settled);
if (settled.length === 0) {
  console.error("no settled hand on this deployment yet");
  process.exit(1);
}

// ---------------------------------------------------------------- receipts and times
const blocks = new Map();
const blockTime = async (n) => {
  if (!blocks.has(n)) blocks.set(n, Number((await pc.getBlock({ blockNumber: n })).timestamp));
  return blocks.get(n);
};
const gas = new Map();
const sender = new Map();
const hashes = [...new Set([...settled.flatMap((h) => [...h.txs.keys()]), ...seatLog.map((e) => e.hash)])];
for (let i = 0; i < hashes.length; i += 6) {
  await Promise.all(
    hashes.slice(i, i + 6).map(async (hsh) => {
      const rc = await pc.getTransactionReceipt({ hash: hsh });
      gas.set(hsh, Number(rc.gasUsed));
      sender.set(hsh, rc.from.toLowerCase());
    }),
  );
}
for (const h of settled) {
  const list = [...h.txs.entries()];
  h.start = await blockTime(list[0][1].block);
  h.end = await blockTime(list[list.length - 1][1].block);
  for (const [, v] of list) v.time = await blockTime(v.block);
}

// ---------------------------------------------------------------- write
const m = (n) => `${(n / 1e6).toFixed(2)}M`;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const showdowns = settled.filter((h) => h.settled.showdown);
const durations = settled.map((h) => h.end - h.start);
const txCount = settled.reduce((n, h) => n + h.txs.size, 0);
const maxSeats = Math.max(...settled.map((h) => h.seats.size));
const maxGas = Math.max(...hashes.map((h) => gas.get(h)));

let out = `# Proof: hands played on Sepolia

Generated by \`app/scripts/proof.mjs\` from the events of the live deployment; nothing here is typed by hand.
Rerun it to refresh.

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

Table contract ${addr(TABLES)} (verified), chips: Sepolia cUSDT \`${dep.tokens.cusdt}\` (ERC-7984).

- **${settled.length}** hands settled on-chain, **${showdowns.length}** of them at a showdown judged under encryption.
- **${txCount}** transactions in those hands; the largest used **${m(maxGas)}** gas.
- Up to **${maxSeats}** seats dealt in one hand.
- Median time from the first transaction of a hand to its payout: **${Math.round(median(durations))} s** (block times; it includes the network's decryptions and the player thinking).

Every hand also has a receipt page in the app, at \`/hand/<table>/<hand>\`, which asks the access-control list live who may decrypt each card.

`;
for (const h of settled.sort((a, b) => a.start - b.start)) {
  const winners = h.settled.payout.map((p, i) => (p > 0 ? `seat ${i + 1} +${p}` : null)).filter(Boolean).join(", ");
  out += `## Table ${h.table}, hand #${h.hand}\n\n`;
  out += `${h.seats.size} seats dealt · ${h.settled.showdown ? "showdown" : "no showdown"} · paid: ${winners || "-"} · ${h.end - h.start} s · [receipt](https://stoneface-poker.vercel.app/hand/${h.table}/${h.hand})\n\n`;
  out += `| # | Transaction | What happened | Gas | +s |\n|---|---|---|---|---|\n`;
  let i = 1;
  for (const [hsh, v] of h.txs) {
    out += `| ${i++} | ${tx(hsh)} | ${v.notes.join("; ")} | ${m(gas.get(hsh))} | ${v.time - h.start} |\n`;
  }
  out += "\n";
}
if (seatLog.length) {
  out += "## Seats: buy-ins and cash-outs\n\n";
  out += "Buy-ins arrive as encrypted cUSDT transfers; the table learns only whether the amount matched. ";
  out += "Cash-outs leave as confidential transfers.\n\n";
  out += "| Transaction | What happened | Gas |\n|---|---|---|\n";
  for (const e of seatLog) {
    // A cash-out sent by someone other than the seat's owner is the idle-seat release.
    const released = e.event === "CashedOut" && sender.get(e.hash) !== e.owner.toLowerCase();
    const note = released ? `${e.note}, released by another player after the table sat idle` : e.note;
    out += `| ${tx(e.hash)} | ${note} | ${m(gas.get(e.hash))} |\n`;
  }
  out += "\n";
}
writeFileSync(new URL("PROOF.md", root), out);
console.log(`PROOF.md: ${settled.length} hands, ${txCount} transactions`);
