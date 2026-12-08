import { userDecrypt } from "./helpers/stoneface.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";

// chi-square critical value, 51 degrees of freedom, p = 0.001
const CHI2_CRIT_51_P001 = 87.97;
const GAS = 16_000_000n;

void describe("DeckLib", { concurrency: 1 }, async function () {
  const { fhevm, viem, networkHelpers } = await network.create();
  const [alice] = await viem.getWalletClients();
  const pc = await viem.getPublicClient();
  const user = alice.account.address;

  async function deployHarness() {
    const lib = await viem.deployContract("DeckLib");
    return viem.deployContract("DeckHarness", [], { libraries: { DeckLib: lib.address } });
  }

  async function readCards(h: Awaited<ReturnType<typeof deployHarness>>): Promise<number[]> {
    const n = Number(await h.read.cardCount());
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const handle = await h.read.cards([BigInt(i)]);
      out.push(Number(await userDecrypt({ fhevm, networkHelpers }, "Uint8", handle, h.address, user)));
    }
    return out;
  }

  void it("deals 17 distinct cards in [0,52)", async function () {
    const h = await deployHarness();
    for (const n of [3, 3, 3, 3, 3, 1, 1]) await h.write.deal([n], { gas: GAS });
    const cards = await readCards(h);
    assert.equal(cards.length, 17);
    assert.equal(new Set(cards).size, 17, `duplicate in ${cards.join(",")}`);
    for (const c of cards) assert.ok(c >= 0 && c < 52, `out of range ${c}`);
  });

  void it("reports HCU and gas for each card position", async function () {
    const h = await deployHarness();
    const rows: Array<{ t: number; hcu: number; depth: number; gas: number }> = [];
    for (let t = 0; t < 17; t++) {
      const hash = await h.write.deal([1], { gas: GAS });
      const rc = await pc.waitForTransactionReceipt({ hash });
      const hcu = await fhevm.computeTransactionHCU(hash);
      rows.push({ t, hcu: hcu.globalHCU, depth: hcu.maxHCUDepth, gas: Number(rc.gasUsed) });
    }
    console.log("per-card cost", JSON.stringify(rows));
    for (const r of rows) assert.ok(r.hcu <= 20_000_000 && r.depth <= 5_000_000);
  });

  void it("is uniform over many deals (chi-square, 52 bins)", async function () {
    const h = await deployHarness();
    const counts = new Array(52).fill(0);
    const DEALS = Number(process.env.DECK_DEALS ?? 60);
    for (let d = 0; d < DEALS; d++) {
      await h.write.newDeck();
      for (const n of [4, 4, 4, 1]) await h.write.deal([n], { gas: GAS });
      const cards = await readCards(h);
      assert.equal(new Set(cards).size, 13);
      for (const c of cards) counts[c]++;
    }
    const total = DEALS * 13;
    const expected = total / 52;
    const chi2 = counts.reduce((s, o) => s + (o - expected) ** 2 / expected, 0);
    console.log(`chi2=${chi2.toFixed(2)} over ${total} cards`);
    assert.ok(chi2 < CHI2_CRIT_51_P001, `chi2 ${chi2}`);
  });
});
