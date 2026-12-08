// Measures what the README claims, on the in-process FHEVM mock, and writes results/bench.json.
// Every number in the README is rendered from this file (scripts/render-numbers.mjs).
import { writeFileSync } from "node:fs";
import { network } from "hardhat";
import { drawCards, maskScore, refScore, rng } from "../../packages/engine/src/index.ts";

const GAS = 16_000_000n;
const { viem, fhevm } = await network.create();
const [me] = await viem.getWalletClients();
const pc = await viem.getPublicClient();
const user = me.account.address;
const out: Record<string, unknown> = { generatedAt: new Date().toISOString() };

// 1. Dealing: no duplicates and a uniform distribution, from FHE randomness.
{
  const lib = await viem.deployContract("DeckLib");
  const h = await viem.deployContract("DeckHarness", [], { libraries: { DeckLib: lib.address } });
  const DEALS = Number(process.env.BENCH_DEALS ?? 300);
  const counts = new Array(52).fill(0);
  let duplicates = 0;
  for (let d = 0; d < DEALS; d++) {
    await h.write.newDeck();
    for (const n of [3, 3, 3, 2, 2, 1, 1, 1, 1]) await h.write.deal([n], { gas: GAS });
    const cards: number[] = [];
    for (let i = 0; i < 17; i++) {
      cards.push(Number(await fhevm.helpers.decryptUint8({ euint8: await h.read.cards([BigInt(i)]), contractAddress: h.address, userAddress: user })));
    }
    if (new Set(cards).size !== 17) duplicates++;
    for (const c of cards) counts[c]++;
  }
  const total = DEALS * 17;
  const expected = total / 52;
  const chi2 = counts.reduce((s, o) => s + (o - expected) ** 2 / expected, 0);
  out.deal = { decks: DEALS, cards: total, duplicates, chi2: Number(chi2.toFixed(2)), dof: 51, critical_p001: 87.97, min: Math.min(...counts), max: Math.max(...counts) };
  console.log("deal", out.deal);
}

// 2. Showdown scoring under encryption matches a brute-force evaluator.
{
  const evalLib = await viem.deployContract("HandEval");
  const h = await viem.deployContract("EvalHarness", [], { libraries: { HandEval: evalLib.address } });
  const rand = rng(31337);
  const HANDS = Number(process.env.BENCH_HANDS ?? 300);
  let mismatches = 0;
  let maxHcu = 0;
  let maxDepth = 0;
  let sumHcu = 0;
  for (let i = 0; i < HANDS; i++) {
    const c = drawCards(rand, 7);
    const hash = await h.write.evalPlain([c.slice(0, 5) as [number, number, number, number, number], c[5], c[6]], { gas: GAS });
    await pc.waitForTransactionReceipt({ hash });
    const hcu = await fhevm.computeTransactionHCU(hash);
    const v = Number(await fhevm.helpers.decryptUint32({ euint32: await h.read.lastScore(), contractAddress: h.address, userAddress: user }));
    if (v !== refScore(c) || v !== maskScore(c.slice(0, 5), c[5], c[6])) mismatches++;
    maxHcu = Math.max(maxHcu, hcu.globalHCU);
    maxDepth = Math.max(maxDepth, hcu.maxHCUDepth);
    sumHcu += hcu.globalHCU;
  }
  out.showdown = { hands: HANDS, mismatches, maxHcu, avgHcu: Math.round(sumHcu / HANDS), maxDepth };
  console.log("showdown", out.showdown);
}

// 3. The same bit-mask evaluator in TypeScript, fuzzed far harder.
{
  const rand = rng(7);
  const N = Number(process.env.BENCH_FUZZ ?? 1_000_000);
  let mismatches = 0;
  for (let i = 0; i < N; i++) {
    const c = drawCards(rand, 7);
    if (maskScore(c.slice(0, 5), c[5], c[6]) !== refScore(c)) mismatches++;
  }
  out.evaluatorFuzz = { hands: N, mismatches };
  console.log("fuzz", out.evaluatorFuzz);
}

writeFileSync("../results/bench.json", JSON.stringify(out, null, 2) + "\n");
console.log("wrote results/bench.json");
