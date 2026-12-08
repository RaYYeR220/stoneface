import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import type { Address, Hex } from "viem";
import { rng } from "../../packages/engine/src/index.ts";
import {
  Act,
  CHIP_UNIT,
  GAS,
  NO_PROOF,
  Stage,
  buyInData,
  crank,
  deployStoneface,
  fund,
  houseDeposit,
  inviteHash,
  proveHandles,
  sendChips,
  sit,
  stageOf,
  tableConfig,
  totalChips,
  userDecrypt,
} from "./helpers/stoneface.ts";

const SEAT_ACTIVE = 2;

void describe("Stoneface seats and money", { concurrency: 1 }, async function () {
  const { fhevm, viem, networkHelpers } = await network.create();
  const [house, bob, carol, dave] = await viem.getWalletClients();
  const env = await deployStoneface(viem, house.account.address);
  const { tables, cusdt } = env;

  await fund(env, house.account.address, 10_000_000_000n);
  for (const w of [bob, carol, dave]) await fund(env, w.account.address, 1_000_000_000n);
  await houseDeposit(fhevm, env, house.account.address, 500_000n);

  let tableIds = 0n;
  async function newTable(over: Parameters<typeof tableConfig>[0] = {}) {
    await tables.write.createTable([tableConfig(over)], { gas: GAS });
    return ++tableIds;
  }

  async function balanceOf(who: Address): Promise<bigint> {
    const h = await cusdt.read.confidentialBalanceOf([who]);
    return userDecrypt({ fhevm, networkHelpers }, "Uint64", h, cusdt.address, who);
  }

  void it("a buy-in that does not match frees the seat and the token refunds it", async function () {
    const id = await newTable();
    const before = await balanceOf(bob.account.address);
    // Bob claims 5,000 chips but sends 4,000.
    const enc = await fhevm.helpers.encryptUint64({ value: 4_000n * CHIP_UNIT, contractAddress: cusdt.address, userAddress: bob.account.address });
    await cusdt.write.confidentialTransferAndCall(
      [tables.address, enc.externalEuint64, enc.inputProof, buyInData(id, 0, 5_000, bob.account.address)],
      { account: bob.account, gas: GAS },
    );
    const seats = await tables.read.getSeats([id]);
    const p = await proveHandles(fhevm, [seats[0].pendingOk]);
    await tables.write.confirmSeat([id, 0, p.cleartexts, p.proof], { gas: GAS });
    const after = await tables.read.getSeats([id]);
    assert.equal(after[0].status, 0);
    assert.equal(after[0].stack, 0);
    assert.equal(await balanceOf(bob.account.address), before);
  });

  void it("an invite-only table turns away a wrong code and seats the right one", async function () {
    const code: Hex = `0x${"ab".repeat(32)}`;
    const id = await newTable({ inviteHash: inviteHash(code) });
    await assert.rejects(
      sendChips(fhevm, env, carol.account.address, 5_000n, buyInData(id, 0, 5_000, carol.account.address, `0x${"cd".repeat(32)}`)),
    );
    await sit(fhevm, env, carol.account.address, id, 0, 5_000, code);
    const seats = await tables.read.getSeats([id]);
    assert.equal(seats[0].status, SEAT_ACTIVE);
  });

  void it("only the house can open a table with bots; anyone can open one without", async function () {
    await assert.rejects(tables.write.createTable([tableConfig({ maxSeats: 3, botSeats: 1 })], { account: dave.account, gas: GAS }));
    await tables.write.createTable([tableConfig({ maxSeats: 3, botSeats: 0 })], { account: dave.account, gas: GAS });
    tableIds++;
  });

  void it("only seated players can start a hand", async function () {
    const id = await newTable();
    await sit(fhevm, env, bob.account.address, id, 0, 5_000);
    await assert.rejects(tables.write.startHand([id], { account: carol.account, gas: GAS }));
    await tables.write.startHand([id], { account: bob.account, gas: GAS });
    await crank(fhevm, env, id);
  });

  void it("a new occupant cannot show the previous player's cards", async function () {
    const id = await newTable();
    await sit(fhevm, env, carol.account.address, id, 0, 2_000);
    await tables.write.startHand([id], { account: carol.account, gas: GAS });
    // Carol folds when she can; the hand ends and she leaves.
    for (let i = 0; i < 40 && (await stageOf(env, id)) !== Stage.Idle; i++) {
      const st = await crank(fhevm, env, id);
      if (st === Stage.Betting) await tables.write.act([id, 0, Act.Fold, 0, NO_PROOF], { account: carol.account, gas: GAS });
    }
    await tables.write.leave([id, 0], { account: carol.account, gas: GAS });
    // Dave takes the empty seat with a bogus buy-in and tries to open Carol's cards.
    const enc = await fhevm.helpers.encryptUint64({ value: 1n, contractAddress: cusdt.address, userAddress: dave.account.address });
    await cusdt.write.confidentialTransferAndCall(
      [tables.address, enc.externalEuint64, enc.inputProof, buyInData(id, 0, 5_000, dave.account.address)],
      { account: dave.account, gas: GAS },
    );
    await assert.rejects(tables.write.show([id, 0, 3], { account: dave.account, gas: GAS }));
  });

  void it("a seat left idle can be cashed out by anyone, to its owner", async function () {
    const id = await newTable();
    await sit(fhevm, env, carol.account.address, id, 0, 3_000);
    const before = await balanceOf(carol.account.address);
    // Too soon: the seat is not anyone else's to clear yet.
    await assert.rejects(tables.write.leave([id, 0], { account: dave.account, gas: GAS }));
    await networkHelpers.time.increase(301);
    await tables.write.leave([id, 0], { account: dave.account, gas: GAS });
    const seats = await tables.read.getSeats([id]);
    assert.equal(seats[0].status, 0);
    assert.equal((await balanceOf(carol.account.address)) - before, 3_000n * CHIP_UNIT);
  });

  void it("a player who times out sits out until they come back", async function () {
    const id = await newTable({ actionTimeout: 30 });
    await sit(fhevm, env, bob.account.address, id, 0, 5_000);
    await tables.write.startHand([id], { account: bob.account, gas: GAS });
    let st = await crank(fhevm, env, id);
    while (st === Stage.Betting) {
      await networkHelpers.time.increase(31);
      await tables.write.timeout([id], { account: carol.account, gas: GAS });
      st = await crank(fhevm, env, id);
    }
    const seats = await tables.read.getSeats([id]);
    assert.equal(seats[0].sittingOut, true);
    await assert.rejects(tables.write.startHand([id], { account: bob.account, gas: GAS }));
    await tables.write.sitIn([id, 0], { account: bob.account, gas: GAS });
    await tables.write.startHand([id], { account: bob.account, gas: GAS });
    await crank(fhevm, env, id);
  });

  void it("a player who walked away mid-hand can be cashed out by anyone as soon as the hand ends", async function () {
    const id = await newTable({ actionTimeout: 30 });
    await sit(fhevm, env, carol.account.address, id, 0, 4_000);
    await tables.write.startHand([id], { account: carol.account, gas: GAS });
    // Carol closes her tab. Dave, who wants the seat, runs her clock out until the hand is over.
    // Only her first clock has to run: once she is sitting out she gets none, and is folded.
    let st = await crank(fhevm, env, id);
    let timeouts = 0;
    while (st === Stage.Betting) {
      if (timeouts === 0) await networkHelpers.time.increase(31);
      await tables.write.timeout([id], { account: dave.account, gas: GAS });
      timeouts++;
      st = await crank(fhevm, env, id);
    }
    assert.ok(timeouts <= 2, `took ${timeouts} timeouts`);
    const stack = BigInt((await tables.read.getSeats([id]))[0].stack);
    const before = await balanceOf(carol.account.address);
    // No five-minute wait: she is sitting out, so the seat is free to clear right away.
    await tables.write.leave([id, 0], { account: dave.account, gas: GAS });
    assert.equal((await tables.read.getSeats([id]))[0].status, 0);
    assert.equal((await balanceOf(carol.account.address)) - before, stack * CHIP_UNIT);
    // Dave takes the seat fresh: nothing of Carol's state comes with it.
    await sit(fhevm, env, dave.account.address, id, 0, 3_000);
    const mine = (await tables.read.getSeats([id]))[0];
    assert.equal(mine.sittingOut, false);
    await tables.write.startHand([id], { account: dave.account, gas: GAS });
    await crank(fhevm, env, id);
  });

  void it("leaving between hands pays out the exact stack", async function () {
    const id = await newTable();
    await sit(fhevm, env, dave.account.address, id, 0, 6_000);
    const before = await balanceOf(dave.account.address);
    await tables.write.leave([id, 0], { account: dave.account, gas: GAS });
    assert.equal(await balanceOf(dave.account.address), before + 6_000n * CHIP_UNIT);
    const seats = await tables.read.getSeats([id]);
    assert.equal(seats[0].status, 0);
  });

  void it("leaving during a hand pays out once the hand is over", async function () {
    const id = await newTable();
    await sit(fhevm, env, dave.account.address, id, 0, 6_000);
    const before = await balanceOf(dave.account.address);
    await tables.write.startHand([id], { account: dave.account, gas: GAS });
    await crank(fhevm, env, id);
    await tables.write.leave([id, 0], { account: dave.account, gas: GAS });
    assert.equal(await balanceOf(dave.account.address), before, "not paid mid-hand");
    for (let i = 0; i < 40 && (await stageOf(env, id)) !== Stage.Idle; i++) {
      const st = await crank(fhevm, env, id);
      if (st !== Stage.Betting) continue;
      await tables.write.act([id, 0, Act.Fold, 0, NO_PROOF], { account: dave.account, gas: GAS });
    }
    const seats = await tables.read.getSeats([id]);
    assert.equal(seats[0].status, 0);
    const settled = await tables.getEvents.CashedOut({ tableId: id }, { fromBlock: 0n });
    const paid = BigInt(settled[settled.length - 1].args.chipsAmount!);
    assert.equal(await balanceOf(dave.account.address), before + paid * CHIP_UNIT);
  });

  void it("chips are conserved over random hands with raises, all-ins and busts", async function () {
    const id = await newTable({ maxSeats: 4, botSeats: 2, minBuyIn: 1_000, maxBuyIn: 4_000 });
    const humans: Record<number, (typeof bob)> = { 0: bob, 1: carol };
    for (const s of [0, 1]) await sit(fhevm, env, humans[s].account.address, id, s, 2_000);
    let deposited = 4_000n;
    const start = (await totalChips(env, id)) + (await tables.read.houseChips());
    const rand = rng(77);
    let cashedOut = 0n;
    const HANDS = Number(process.env.RANDOM_HANDS ?? 20);
    for (let n = 0; n < HANDS; n++) {
      const seats = await tables.read.getSeats([id]);
      for (const s of [0, 1]) {
        if (seats[s].status !== SEAT_ACTIVE) {
          await sit(fhevm, env, humans[s].account.address, id, s, 1_500);
          deposited += 1_500n;
        }
      }
      await tables.write.startHand([id], { account: bob.account, gas: GAS });
      for (let i = 0; i < 80; i++) {
        const st = await crank(fhevm, env, id);
        if (st === Stage.Idle) break;
        const h = await tables.read.getHand([id]);
        const seat = Number(h.toAct);
        const me = h.seats[seat];
        const owe = h.curBet - me.committedStreet;
        const r = rand();
        const tries: Array<[Act, number]> = [];
        if (r < 0.1) tries.push([Act.Fold, 0]);
        else if (r < 0.25) tries.push([Act.Raise, me.committedStreet + me.stack]);
        else if (r < 0.45) tries.push([Act.Raise, h.curBet + h.minRaise]);
        tries.push(owe > 0 ? [Act.Call, 0] : [Act.Check, 0]);
        for (const [a, amt] of tries) {
          try {
            await tables.write.act([id, seat, a, amt, NO_PROOF], { account: humans[seat].account, gas: GAS });
            break;
          } catch {
            /* not legal now; fall back to the passive move */
          }
        }
      }
      const outs = await tables.getEvents.CashedOut({ tableId: id }, { fromBlock: 0n });
      cashedOut = outs.reduce((s, e) => s + BigInt(e.args.chipsAmount!), 0n);
    }
    const end = (await totalChips(env, id)) + (await tables.read.houseChips());
    assert.equal(end + cashedOut, start + (deposited - 4_000n), "every chip is accounted for");
  });
});
