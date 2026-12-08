import { userDecrypt } from "./helpers/stoneface.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import {
  type ChainSeat,
  type ChainState,
  boardCategory,
  drawCards,
  postflopStrength,
  preflopStrength,
  rng,
  runChain,
} from "../../packages/engine/src/index.ts";

const GAS = 16_000_000n;
const BB = 100;

interface Scenario {
  street: number;
  chain: number[];
  cs: ChainState;
  seats: ChainSeat[];
  strengths: number[];
  rolls: number[];
}

function scenario(rand: () => number): Scenario {
  const r = (n: number) => Math.floor(rand() * n);
  const street = r(4);
  const n = 2 + r(4);
  const chain = [0, 1, 2, 3, 4, 5].sort(() => rand() - 0.5).slice(0, n).sort((x, y) => x - y);
  const curBet = street === 0 ? (rand() < 0.5 ? BB : BB * (2 + r(6))) : rand() < 0.4 ? 0 : 50 * (1 + r(20));
  const minRaise = curBet > 0 ? Math.max(BB, Math.min(curBet, BB * (1 + r(3)))) : BB;
  const pot = curBet * (1 + r(3)) + r(2000);
  const seats: ChainSeat[] = chain.map(() => {
    const folded = rand() < 0.15;
    const allIn = !folded && rand() < 0.1;
    const committed = rand() < 0.5 ? 0 : Math.min(curBet, 50 * r(Math.floor(curBet / 50) + 1));
    const stack = allIn ? 0 : rand() < 0.15 ? r(curBet + 1) : 100 + r(20000);
    return { committed, stack, folded, allIn, acted: rand() < 0.4 };
  });
  return {
    street,
    chain,
    cs: { street, bigBlind: BB, curBet, minRaise, pot, raises: r(3) },
    seats,
    strengths: chain.map(() => r(16)),
    rolls: chain.map(() => r(256)),
  };
}

void describe("BotBrain", { concurrency: 1 }, async function () {
  const { fhevm, viem, networkHelpers } = await network.create();
  const [alice] = await viem.getWalletClients();
  const user = alice.account.address;
  const pc = await viem.getPublicClient();

  const evalLib = await viem.deployContract("HandEval");
  const botLib = await viem.deployContract("BotBrain", [], { libraries: { HandEval: evalLib.address } });
  const h = await viem.deployContract("BotHarness", [], { libraries: { BotBrain: botLib.address } });

  const d8 = async (v: `0x${string}`) =>
    Number(await userDecrypt({ fhevm, networkHelpers }, "Uint8", v, h.address, user));
  const d32 = async (v: `0x${string}`) =>
    Number(await userDecrypt({ fhevm, networkHelpers }, "Uint32", v, h.address, user));
  const dB = async (v: `0x${string}`) =>
    userDecrypt({ fhevm, networkHelpers }, "Bool", v, h.address, user);

  void it("preflop strength matches the model", async function () {
    const rand = rng(1);
    for (let i = 0; i < 80; i++) {
      const [a, b] = drawCards(rand, 2);
      await h.write.strengthPre([a, b], { gas: GAS });
      assert.equal(await d8(await h.read.lastStrength()), preflopStrength(a, b), `${a},${b}`);
    }
  });

  void it("board category matches the model", async function () {
    const rand = rng(2);
    for (let i = 0; i < 200; i++) {
      const board = drawCards(rand, 3 + (i % 3));
      assert.equal(await h.read.boardCategory([board]), boardCategory(board), board.join(","));
    }
  });

  void it("postflop strength matches the model", async function () {
    const rand = rng(3);
    for (let i = 0; i < 120; i++) {
      const n = 3 + (i % 3);
      const cards = drawCards(rand, n + 2);
      await h.write.strengthPost([cards.slice(0, n), cards[n], cards[n + 1]], { gas: GAS });
      assert.equal(await d8(await h.read.lastStrength()), postflopStrength(cards.slice(0, n), cards[n], cards[n + 1]), cards.join(","));
    }
  });

  void it("a chain of bots matches the model, decision by decision", async function () {
    const rand = rng(4);
    const N = Number(process.env.CHAIN_CASES ?? 60);
    for (let k = 0; k < N; k++) {
      const sc = scenario(rand);
      await h.write.setChain([sc.cs.curBet, sc.cs.minRaise, sc.cs.pot, sc.cs.raises], { gas: GAS });
      for (let i = 0; i < sc.chain.length; i++) {
        const s = sc.seats[i];
        await h.write.setSeat([sc.chain[i], s.committed, s.stack, s.folded, s.allIn, s.acted], { gas: GAS });
      }
      for (let i = 0; i < sc.chain.length; i++) {
        const hash = await h.write.runChain([sc.chain, sc.strengths, sc.rolls, sc.street, BB, i, i + 1], { gas: GAS });
        if (k === 0 && i === 0) {
          const rc = await pc.waitForTransactionReceipt({ hash });
          const hcu = await fhevm.computeTransactionHCU(hash);
          console.log("one bot step", JSON.stringify({ gas: Number(rc.gasUsed), hcu: hcu.globalHCU, depth: hcu.maxHCUDepth }));
        }
      }

      const cs = { ...sc.cs };
      const seats = sc.seats.map((s) => ({ ...s }));
      const want = runChain(cs, seats, sc.strengths, sc.rolls);
      const tag = JSON.stringify(sc);
      for (let i = 0; i < sc.chain.length; i++) {
        const [code, raiseTo] = await h.read.decision([sc.chain[i]]);
        assert.equal(await d8(code), want[i].code, `code seat ${sc.chain[i]} ${tag}`);
        assert.equal(await d32(raiseTo), want[i].raiseTo, `raiseTo seat ${sc.chain[i]} ${tag}`);
        const [committed, stack, folded, allIn, acted] = await h.read.seatView([sc.chain[i]]);
        assert.deepEqual(
          [await d32(committed), await d32(stack), await dB(folded), await dB(allIn), await dB(acted)],
          [seats[i].committed, seats[i].stack, seats[i].folded, seats[i].allIn, seats[i].acted],
          `seat ${sc.chain[i]} ${tag}`,
        );
      }
      const [curBet, minRaise, pot, raises] = await h.read.chainView();
      assert.deepEqual(
        [await d32(curBet), await d32(minRaise), await d32(pot), await d8(raises)],
        [cs.curBet, cs.minRaise, cs.pot, cs.raises],
        `chain ${tag}`,
      );
    }
  });
});
