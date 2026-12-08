import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import type { Address, Hex } from "viem";
import {
  ACL_ABI,
  Act,
  GAS,
  NO_PROOF,
  Stage,
  crank,
  deployStoneface,
  fund,
  houseDeposit,
  proveHandles,
  sit,
  stageOf,
  tableConfig,
  totalChips,
  userDecrypt,
} from "./helpers/stoneface.ts";

void describe("Stoneface hands", { concurrency: 1 }, async function () {
  const { fhevm, viem, networkHelpers } = await network.create();
  const [house, bob, carol] = await viem.getWalletClients();
  const pc = await viem.getPublicClient();
  const env = await deployStoneface(viem, house.account.address);
  const { tables } = env;

  await fund(env, house.account.address, 10_000_000_000n);
  await fund(env, bob.account.address, 1_000_000_000n);
  await fund(env, carol.account.address, 1_000_000_000n);
  await houseDeposit(fhevm, env, house.account.address, 500_000n);
  const { ACLAddress } = (await fhevm.getCoprocessorConfig(tables.address)) as { ACLAddress: Address };

  const publiclyOpen = (h: Hex) =>
    pc.readContract({ address: ACLAddress, abi: ACL_ABI, functionName: "isAllowedForDecryption", args: [h] });

  let tableIds = 0n;
  async function newTable(over: Parameters<typeof tableConfig>[0] = {}) {
    await tables.write.createTable([tableConfig(over)], { gas: GAS });
    tableIds++;
    return tableIds;
  }

  /** Plays a passive human (check, else call) until the hand ends. */
  async function playOut(tableId: bigint, seats: Record<number, Address>, choose?: (h: any, seat: number) => [Act, number]) {
    for (let i = 0; i < 60; i++) {
      const st = await crank(fhevm, env, tableId);
      if (st === Stage.Idle) return;
      assert.equal(st, Stage.Betting);
      const h = await tables.read.getHand([tableId]);
      const seat = Number(h.toAct);
      const who = seats[seat];
      assert.ok(who, `seat ${seat} should be human`);
      const [a, raiseTo] = choose
        ? choose(h, seat)
        : h.curBet > h.seats[seat].committedStreet
          ? [Act.Call, 0]
          : [Act.Check, 0];
      await tables.write.act([tableId, seat, a, raiseTo, NO_PROOF], { account: who, gas: GAS });
    }
    throw new Error("hand did not finish");
  }

  async function lastSettled(tableId: bigint) {
    const logs = await tables.getEvents.HandSettled({ tableId }, { fromBlock: 0n });
    return logs[logs.length - 1].args;
  }

  void it("plays a heads-up hand against a bot from deal to settlement", async function () {
    const id = await newTable();
    await sit(fhevm, env, bob.account.address, id, 0, 5_000);
    const before = (await totalChips(env, id)) + (await tables.read.houseChips());
    await tables.write.startHand([id], { account: bob.account, gas: GAS });
    await playOut(id, { 0: bob.account.address });
    assert.equal(await stageOf(env, id), Stage.Idle);
    const after = (await totalChips(env, id)) + (await tables.read.houseChips());
    assert.equal(after, before, "chips are conserved");
    const settled = await lastSettled(id);
    assert.equal(settled.handNo, 1);
  });

  void it("a preflop fold hands the pot over and opens no card at all", async function () {
    const id = await newTable();
    await sit(fhevm, env, bob.account.address, id, 0, 5_000);
    await tables.write.startHand([id], { account: bob.account, gas: GAS });
    const st = await crank(fhevm, env, id);
    if (st === Stage.Betting) {
      const h = await tables.read.getHand([id]);
      if (Number(h.toAct) === 0) await tables.write.act([id, 0, Act.Fold, 0, NO_PROOF], { account: bob.account, gas: GAS });
    }
    await crank(fhevm, env, id);
    for (const seat of [0, 1]) {
      const [a, b] = await tables.read.holeCards([id, seat]);
      assert.equal(await publiclyOpen(a), false);
      assert.equal(await publiclyOpen(b), false);
    }
    const board = await tables.read.getBoard([id]);
    assert.equal(board[0], 0, "no board was dealt");
  });

  void it("bot cards cannot be decrypted by the player or the house", async function () {
    const id = await newTable();
    await sit(fhevm, env, bob.account.address, id, 0, 5_000);
    await tables.write.startHand([id], { account: bob.account, gas: GAS });
    await crank(fhevm, env, id);
    const [botCard] = await tables.read.holeCards([id, 1]);
    for (const who of [bob, house]) {
      // The refusal must come from the access list, not from anything incidental.
      await assert.rejects(
        userDecrypt({ fhevm, networkHelpers }, "Uint8", botCard, tables.address, who.account.address),
        /is not authorized to decrypt handle/,
      );
    }
    const [mine] = await tables.read.holeCards([id, 0]);
    const v = await userDecrypt({ fhevm, networkHelpers }, "Uint8", mine, tables.address, bob.account.address);
    assert.ok(Number(v) < 52);
    await playOut(id, { 0: bob.account.address });
  });

  void it("a showdown opens only the winning hand", async function () {
    const id = await newTable();
    await sit(fhevm, env, bob.account.address, id, 0, 10_000);
    for (let n = 0; n < 8; n++) {
      if (n > 0) await tables.write.startHand([id], { account: bob.account, gas: GAS });
      else await tables.write.startHand([id], { account: bob.account, gas: GAS });
      await playOut(id, { 0: bob.account.address });
      const s = await lastSettled(id);
      if (!s.showdown) continue;
      const shown = s.shown as readonly boolean[];
      for (const seat of [0, 1]) {
        const [a, b] = await tables.read.holeCards([id, seat]);
        assert.equal(await publiclyOpen(a), shown[seat], `seat ${seat} first card`);
        assert.equal(await publiclyOpen(b), shown[seat], `seat ${seat} second card`);
      }
      const won = (s.payout as readonly number[]).map((p) => p > 0);
      assert.ok(shown[0] || shown[1], "the winner shows");
      if (won[0] !== won[1]) assert.ok(!(shown[0] && shown[1]), "the loser stays hidden");
      return;
    }
    assert.fail("no showdown in eight hands");
  });

  void it("four seats, two humans and two bots, play a full hand", async function () {
    const id = await newTable({ maxSeats: 4, botSeats: 2 });
    await sit(fhevm, env, bob.account.address, id, 0, 5_000);
    await sit(fhevm, env, carol.account.address, id, 1, 5_000);
    const before = (await totalChips(env, id)) + (await tables.read.houseChips());
    await tables.write.startHand([id], { account: bob.account, gas: GAS });
    await playOut(id, { 0: bob.account.address, 1: carol.account.address });
    const after = (await totalChips(env, id)) + (await tables.read.houseChips());
    assert.equal(after, before);
  });

  void it("an all-in deals the rest of the board in one reveal", async function () {
    const id = await newTable();
    await sit(fhevm, env, bob.account.address, id, 0, 2_000);
    for (let n = 0; n < 6; n++) {
      await tables.write.startHand([id], { account: bob.account, gas: GAS });
      await playOut(id, { 0: bob.account.address }, (h, seat) => {
        const s = h.seats[seat];
        return [Act.Raise, s.committedStreet + s.stack];
      });
      const board = await tables.read.getBoard([id]);
      if (board[4]) {
        assert.equal(board[1], 5);
        return;
      }
      const seats = await tables.read.getSeats([id]);
      if (seats[0].status !== 2) await sit(fhevm, env, bob.account.address, id, 0, 2_000);
    }
    assert.fail("the bot never called an all-in");
  });

  void it("the action clock lets anyone move an absent player on", async function () {
    const id = await newTable();
    await sit(fhevm, env, bob.account.address, id, 0, 5_000);
    await tables.write.startHand([id], { account: bob.account, gas: GAS });
    const st = await crank(fhevm, env, id);
    if (st !== Stage.Betting) return;
    await assert.rejects(tables.write.timeout([id], { account: carol.account, gas: GAS }));
    await networkHelpers.time.increase(61);
    await tables.write.timeout([id], { account: carol.account, gas: GAS });
    await playOut(id, { 0: bob.account.address });
  });

  void it("rejects a proof once it has been used", async function () {
    const id = await newTable();
    await sit(fhevm, env, bob.account.address, id, 0, 5_000);
    await tables.write.startHand([id], { account: bob.account, gas: GAS });
    for (let i = 0; i < 30; i++) {
      const st = await stageOf(env, id);
      if (st === Stage.AwaitBots || st === Stage.AwaitBoard) {
        const p = await proveHandles(fhevm, await tables.read.getProgress([id]).then((p: any) => p[0]));
        const fn = st === Stage.AwaitBots ? tables.write.applyBots : tables.write.revealBoard;
        await fn([id, p.cleartexts, p.proof], { gas: GAS });
        await assert.rejects(fn([id, p.cleartexts, p.proof], { gas: GAS }));
        await playOut(id, { 0: bob.account.address });
        return;
      }
      if (st === Stage.Betting) {
        const h = await tables.read.getHand([id]);
        const a = h.curBet > h.seats[0].committedStreet ? Act.Call : Act.Check;
        await tables.write.act([id, 0, a, 0, NO_PROOF], { account: bob.account, gas: GAS });
      } else if (st === Stage.Idle) {
        await tables.write.startHand([id], { account: bob.account, gas: GAS });
      } else {
        await tables.write.advance([id], { gas: GAS });
      }
    }
    assert.fail("never reached a decryption step");
  });

  void it("a human move can carry the pending bot proof and save a transaction", async function () {
    const id = await newTable();
    await sit(fhevm, env, bob.account.address, id, 0, 10_000);
    for (let n = 0; n < 10; n++) {
      await tables.write.startHand([id], { account: bob.account, gas: GAS });
      for (let i = 0; i < 60; i++) {
        const st = await stageOf(env, id);
        if (st === Stage.Idle) break;
        if (st === Stage.AwaitBots) {
          const p = await proveHandles(fhevm, await tables.read.getProgress([id]).then((p: any) => p[0]));
          const code = Number(BigInt(p.cleartexts.slice(0, 66)));
          if (code === 4) {
            // The bot raised, so Bob is next: his call settles the raise in the same transaction.
            await tables.write.act([id, 0, Act.Call, 0, { kind: 2, cleartexts: p.cleartexts, proof: p.proof }], {
              account: bob.account,
              gas: GAS,
            });
            await playOut(id, { 0: bob.account.address });
            return;
          }
          await tables.write.applyBots([id, p.cleartexts, p.proof], { gas: GAS });
        } else if (st === Stage.Betting) {
          const h = await tables.read.getHand([id]);
          const a = h.curBet > h.seats[0].committedStreet ? Act.Call : Act.Check;
          await tables.write.act([id, 0, a, 0, NO_PROOF], { account: bob.account, gas: GAS });
        } else if (st === Stage.AwaitBoard || st === Stage.AwaitShowdown) {
          const p = await proveHandles(fhevm, await tables.read.getProgress([id]).then((p: any) => p[0]));
          const fn = st === Stage.AwaitBoard ? tables.write.revealBoard : tables.write.settleShowdown;
          await fn([id, p.cleartexts, p.proof], { gas: GAS });
        } else {
          await tables.write.advance([id], { gas: GAS });
        }
      }
    }
    assert.fail("the bot never raised into a human");
  });
});
