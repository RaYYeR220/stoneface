import { encodeAbiParameters, keccak256, parseAbi, type Address, type Hex } from "viem";

export const GAS = 16_000_000n;
export const CHIP_UNIT = 10_000n;
export const NO_PROOF = { kind: 0, cleartexts: "0x" as Hex, proof: "0x" as Hex };

export enum Stage {
  Idle,
  Dealing,
  BotStrength,
  Betting,
  BotChain,
  AwaitBots,
  DealingBoard,
  AwaitBoard,
  Showdown,
  AwaitShowdown,
}

export enum Act {
  None,
  Fold,
  Check,
  Call,
  Raise,
}

export const ACL_ABI = parseAbi(["function isAllowedForDecryption(bytes32 handle) view returns (bool)"]);

export interface TableConfig {
  smallBlind: number;
  bigBlind: number;
  minBuyIn: number;
  maxBuyIn: number;
  maxSeats: number;
  botSeats: number;
  actionTimeout: number;
  inviteHash: Hex;
}

export function tableConfig(over: Partial<TableConfig> = {}): TableConfig {
  return {
    smallBlind: 50,
    bigBlind: 100,
    minBuyIn: 2_000,
    maxBuyIn: 10_000,
    maxSeats: 2,
    botSeats: 1,
    actionTimeout: 60,
    inviteHash: `0x${"00".repeat(32)}`,
    ...over,
  };
}

export function inviteHash(code: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }], [code]));
}

export function buyInData(tableId: bigint, seat: number, buyIn: number, actor: Address, invite: Hex = `0x${"00".repeat(32)}`): Hex {
  return encodeAbiParameters(
    [{ type: "uint8" }, { type: "uint256" }, { type: "uint8" }, { type: "uint32" }, { type: "address" }, { type: "bytes32" }],
    [1, tableId, seat, buyIn, actor, invite],
  );
}

export function houseData(chips: bigint): Hex {
  return encodeAbiParameters([{ type: "uint8" }, { type: "uint64" }], [2, chips]);
}

// The network connection objects are loosely typed here on purpose: tests pass in what
// `network.create()` returns, and these helpers only use a few well-known members.
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function deployStoneface(viem: any, house: Address) {
  const usdt = await viem.deployContract("TestUSDT");
  const cusdt = await viem.deployContract("TestConfidentialUSDT", [usdt.address]);
  const deck = await viem.deployContract("DeckLib");
  const evalLib = await viem.deployContract("HandEval");
  const bot = await viem.deployContract("BotBrain", [], { libraries: { HandEval: evalLib.address } });
  const rules = await viem.deployContract("RulesLib");
  const crypto = await viem.deployContract("HandCrypto", [], {
    libraries: { DeckLib: deck.address, HandEval: evalLib.address, BotBrain: bot.address },
  });
  const tables = await viem.deployContract("StonefaceTables", [cusdt.address, house], {
    libraries: { DeckLib: deck.address, RulesLib: rules.address, HandCrypto: crypto.address },
  });
  return { usdt, cusdt, tables };
}

/** Mints test USDT and wraps it into the confidential token for `who`. */
export async function fund(env: any, who: Address, amount: bigint) {
  const { usdt, cusdt } = env;
  await usdt.write.mint([who, amount]);
  await usdt.write.approve([cusdt.address, 0n], { account: who });
  await usdt.write.approve([cusdt.address, amount], { account: who });
  await cusdt.write.wrap([who, amount], { account: who });
}

/** Sends an encrypted cUSDT amount to the tables contract with a callback payload. */
export async function sendChips(fhevm: any, env: any, from: Address, chips: bigint, data: Hex) {
  const { cusdt, tables } = env;
  const enc = await fhevm.helpers.encryptUint64({ value: chips * CHIP_UNIT, contractAddress: cusdt.address, userAddress: from });
  await cusdt.write.confidentialTransferAndCall([tables.address, enc.externalEuint64, enc.inputProof, data], {
    account: from,
    gas: GAS,
  });
}

/**
 * Decrypts a handle for `userAddress` the way a wallet would. A decryption permit starts at the
 * wall-clock second it is signed, and the mock checks it against the latest block, which can be a
 * few seconds behind under load. So a block is mined a little ahead of the wall clock first;
 * otherwise the permit looks as if it came from the future.
 */
export async function userDecrypt(
  conn: any,
  kind: "Bool" | "Uint8" | "Uint32" | "Uint64",
  handle: Hex,
  contractAddress: Address,
  userAddress: Address,
) {
  const { time } = conn.networkHelpers;
  await time.increaseTo(Math.max((await time.latest()) + 1, Math.floor(Date.now() / 1000) + 5));
  const key = kind === "Bool" ? "ebool" : `e${kind.toLowerCase()}`;
  return conn.fhevm.helpers[`decrypt${kind}`]({ [key]: handle, contractAddress, userAddress });
}

export async function proveHandles(fhevm: any, handles: readonly Hex[]) {
  const r = await fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [...handles] });
  return { cleartexts: r.checkSignaturesArgs.abiEncodedCleartexts as Hex, proof: r.checkSignaturesArgs.decryptionProof as Hex };
}

export async function houseDeposit(fhevm: any, env: any, house: Address, chips: bigint) {
  await sendChips(fhevm, env, house, chips, houseData(chips));
  const [, ok] = await env.tables.read.houseDeposit();
  const p = await proveHandles(fhevm, [ok]);
  await env.tables.write.confirmHouseDeposit([p.cleartexts, p.proof], { gas: GAS });
}

export async function sit(fhevm: any, env: any, who: Address, tableId: bigint, seat: number, buyIn: number, invite?: Hex) {
  await sendChips(fhevm, env, who, BigInt(buyIn), buyInData(tableId, seat, buyIn, who, invite));
  const seats = await env.tables.read.getSeats([tableId]);
  const p = await proveHandles(fhevm, [seats[seat].pendingOk]);
  await env.tables.write.confirmSeat([tableId, seat, p.cleartexts, p.proof], { gas: GAS });
}

export async function stageOf(env: any, tableId: bigint): Promise<Stage> {
  const t = await env.tables.read.getTable([tableId]);
  return Number(t[4]) as Stage;
}

/**
 * Pushes the hand forward the way any client would, until a human must act or the hand is over.
 * Returns the stage it stopped at.
 */
export async function crank(fhevm: any, env: any, tableId: bigint, maxSteps = 80): Promise<Stage> {
  const { tables } = env;
  for (let i = 0; i < maxSteps; i++) {
    const st = await stageOf(env, tableId);
    switch (st) {
      case Stage.Dealing:
      case Stage.BotStrength:
      case Stage.BotChain:
      case Stage.DealingBoard:
      case Stage.Showdown:
        await tables.write.advance([tableId], { gas: GAS });
        break;
      case Stage.AwaitBots: {
        const p = await proveHandles(fhevm, await tables.read.getProgress([tableId]).then((p: any) => p[0]));
        await tables.write.applyBots([tableId, p.cleartexts, p.proof], { gas: GAS });
        break;
      }
      case Stage.AwaitBoard: {
        const p = await proveHandles(fhevm, await tables.read.getProgress([tableId]).then((p: any) => p[0]));
        await tables.write.revealBoard([tableId, p.cleartexts, p.proof], { gas: GAS });
        break;
      }
      case Stage.AwaitShowdown: {
        const p = await proveHandles(fhevm, await tables.read.getProgress([tableId]).then((p: any) => p[0]));
        await tables.write.settleShowdown([tableId, p.cleartexts, p.proof], { gas: GAS });
        break;
      }
      default:
        return st;
    }
  }
  throw new Error("crank did not settle");
}

export async function totalChips(env: any, tableId: bigint): Promise<bigint> {
  const seats = await env.tables.read.getSeats([tableId]);
  let sum = 0n;
  for (const s of seats) sum += BigInt(s.stack);
  return sum;
}
