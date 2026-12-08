// Rewrites every <!-- num:KEY --> … <!-- /num --> block in the docs from results/bench.json,
// so no number in the README or docs is typed by hand.
import { readFileSync, writeFileSync } from "node:fs";

const b = JSON.parse(readFileSync(new URL("../results/bench.json", import.meta.url), "utf8"));
const dep = JSON.parse(readFileSync(new URL("../contracts/deployments/sepolia.json", import.meta.url), "utf8"));
const scan = (a) =>
  `[${a}](https://sepolia.etherscan.io/address/${a}#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/${a})`;
const ORDER = ["StonefaceTables", "HandCrypto", "DeckLib", "HandEval", "BotBrain", "RulesLib", "Cashier"];
const n = (x) => Number(x).toLocaleString("en-US");
const m = (x) => `${(x / 1e6).toFixed(2)}M`;

const blocks = {
  deal: `Dealt <b>${n(b.deal.cards)}</b> cards in <b>${n(b.deal.decks)}</b> full 17-card decks on the FHEVM mock: <b>${n(b.deal.duplicates)}</b> duplicates; χ² = <b>${b.deal.chi2}</b> over 52 cards (${b.deal.dof} degrees of freedom; the 0.1% critical value is ${b.deal.critical_p001}). Every card came up between <b>${n(b.deal.min)}</b> and <b>${n(b.deal.max)}</b> times against an expectation of ${(b.deal.cards / 52).toFixed(1)}.`,
  showdown: `<b>${n(b.evaluatorFuzz.hands)}</b> random deals through the TypeScript evaluator: <b>${n(b.evaluatorFuzz.mismatches)}</b> differences from brute force. <b>${n(b.showdown.hands)}</b> random hands scored under encryption on the FHEVM mock: <b>${n(b.showdown.mismatches)}</b> differences, at most <b>${m(b.showdown.maxHcu)}</b> HCU per hand (limit 20M per transaction) and an encrypted depth of <b>${m(b.showdown.maxDepth)}</b> (limit 5M).`,
  contracts: ["| Contract | Sepolia address |", "|---|---|", ...ORDER.map((k) => `| ${k} | ${scan(dep.contracts[k])} |`)].join("\n"),
  headline: `${n(b.deal.cards)} cards dealt under encryption: ${n(b.deal.duplicates)} duplicates. ${n(b.evaluatorFuzz.hands)} hands scored by the showdown evaluator: ${n(b.evaluatorFuzz.mismatches)} differences from brute force.`,
};

for (const file of ["README.md", "docs/FAIRNESS.md", "JUDGES.md"]) {
  let text;
  try {
    text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  } catch {
    continue;
  }
  const next = text.replace(/<!-- num:(\w+) -->[\s\S]*?<!-- \/num -->/g, (all, key) =>
    key in blocks ? `<!-- num:${key} -->\n${blocks[key]}\n<!-- /num -->` : all,
  );
  if (next !== text) {
    writeFileSync(new URL(`../${file}`, import.meta.url), next);
    console.log("updated", file);
  }
}
