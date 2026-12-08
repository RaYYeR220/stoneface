import { userDecrypt } from "./helpers/stoneface.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { drawCards, maskCategory, maskScore, parseCards, rng, scoreCategory } from "../../packages/engine/src/index.ts";

const GAS = 16_000_000n;

void describe("HandEval", { concurrency: 1 }, async function () {
  const { fhevm, viem, networkHelpers } = await network.create();
  const [alice] = await viem.getWalletClients();
  const pc = await viem.getPublicClient();
  const user = alice.account.address;

  const lib = await viem.deployContract("HandEval");
  const h = await viem.deployContract("EvalHarness", [], { libraries: { HandEval: lib.address } });

  async function scoreOf(cards: number[]): Promise<{ score: number; hcu: number; depth: number; gas: number }> {
    const board = cards.slice(0, 5) as [number, number, number, number, number];
    const hash = await h.write.evalPlain([board, cards[5], cards[6]], { gas: GAS });
    const rc = await pc.waitForTransactionReceipt({ hash });
    const hcu = await fhevm.computeTransactionHCU(hash);
    const v = await userDecrypt({ fhevm, networkHelpers }, "Uint32", await h.read.lastScore(), h.address, user);
    return { score: Number(v), hcu: hcu.globalHCU, depth: hcu.maxHCUDepth, gas: Number(rc.gasUsed) };
  }

  void it("matches maskScore on targeted boards", async function () {
    const cases = [
      "2c 2d 2h 7s 7c Ac Kd",
      "2c 2d 7h 7s 9c 9d Kd",
      "2c 2d 2h 2s 9c Ad Kd",
      "2h 5h 9h Jh Kh Ah 3c",
      "2h 5h 9h Jh Kh 3c 4d",
      "Ah 2c 3d 4s 9h 5c Kd",
      "6h 7h 8h 9h Kc 5h Th",
      "Ac Kd Qh Js 9c Tc 2d",
      "7c 7d 7h Ks Kc 7s 2d",
      "3c 3d 9h 9s Qc 3h 9d",
      "Ts Js Qs Ks As 2c 3d",
    ];
    for (const c of cases) {
      const cards = parseCards(c);
      const { score } = await scoreOf(cards);
      assert.equal(score, maskScore(cards.slice(0, 5), cards[5], cards[6]), c);
    }
  });

  void it("plays the board: equal scores tie", async function () {
    const a = await scoreOf(parseCards("Ts Js Qs Ks As 2c 3d"));
    const b = await scoreOf(parseCards("Ts Js Qs Ks As 4h 5h"));
    assert.equal(a.score, b.score);
  });

  void it("matches maskScore on random hands and reports cost", async function () {
    const rand = rng(424242);
    const N = Number(process.env.EVAL_HANDS ?? 300);
    let maxHcu = 0, maxDepth = 0, maxGas = 0, sumGas = 0;
    for (let i = 0; i < N; i++) {
      const cards = drawCards(rand, 7);
      const r = await scoreOf(cards);
      assert.equal(r.score, maskScore(cards.slice(0, 5), cards[5], cards[6]), cards.join(","));
      maxHcu = Math.max(maxHcu, r.hcu); maxDepth = Math.max(maxDepth, r.depth); maxGas = Math.max(maxGas, r.gas); sumGas += r.gas;
    }
    console.log(JSON.stringify({ hands: N, maxHcu, maxDepth, maxGas, avgGas: Math.round(sumGas / N) }));
    assert.ok(maxHcu <= 10_000_000, `max HCU ${maxHcu}`);
    assert.ok(maxDepth <= 5_000_000, `max depth ${maxDepth}`);
  });

  void it("accepts real encrypted hole cards", async function () {
    const cards = parseCards("Ah Kh Qh Jh 2c Th 9d");
    const ea = await fhevm.helpers.encryptUint8({ value: cards[5], contractAddress: h.address, userAddress: user });
    const eb = await fhevm.helpers.encryptUint8({ value: cards[6], contractAddress: h.address, userAddress: user });
    const board = cards.slice(0, 5) as [number, number, number, number, number];
    await h.write.evalEncrypted([board, ea.externalEuint8, ea.inputProof, eb.externalEuint8, eb.inputProof], { gas: GAS });
    const v = await userDecrypt({ fhevm, networkHelpers }, "Uint32", await h.read.lastScore(), h.address, user);
    assert.equal(Number(v), maskScore(board, cards[5], cards[6]));
    assert.equal(scoreCategory(Number(v)), 8);
  });

  void it("category matches maskCategory on 3- to 5-card boards", async function () {
    const rand = rng(99);
    for (let i = 0; i < 90; i++) {
      const n = 3 + (i % 3);
      const cards = drawCards(rand, n + 2);
      await h.write.categoryPlain([cards.slice(0, n), cards[n], cards[n + 1]], { gas: GAS });
      const v = await userDecrypt({ fhevm, networkHelpers }, "Uint8", await h.read.lastCategory(), h.address, user);
      assert.equal(Number(v), maskCategory(cards.slice(0, n), cards[n], cards[n + 1]), cards.join(","));
    }
  });
});
