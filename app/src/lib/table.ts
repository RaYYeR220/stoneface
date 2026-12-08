import type { Address, Hex } from "viem";
import type { HandState } from "@stoneface/engine";
import { blockFloor, publicClient } from "./clients";
import { stonefaceTablesAbi } from "@/generated/abis";
import { TABLES } from "./network";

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

export const STAGE_LABEL: Record<Stage, string> = {
  [Stage.Idle]: "Between hands",
  [Stage.Dealing]: "Dealing under encryption",
  [Stage.BotStrength]: "Bots reading their sealed cards",
  [Stage.Betting]: "Waiting for a player",
  [Stage.BotChain]: "Bots deciding blind",
  [Stage.AwaitBots]: "Network decrypting the bots' actions",
  [Stage.DealingBoard]: "Dealing the board under encryption",
  [Stage.AwaitBoard]: "Network decrypting the board",
  [Stage.Showdown]: "Judging hands under encryption",
  [Stage.AwaitShowdown]: "Network decrypting who won",
};

export enum SeatStatus {
  Empty,
  Pending,
  Active,
}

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

export interface SeatView {
  status: SeatStatus;
  isBot: boolean;
  leaving: boolean;
  sittingOut: boolean;
  owner: Address;
  actor: Address;
  stack: number;
  pendingBuyIn: number;
  pendingOk: Hex;
}

export interface BoardView {
  dealt: number;
  revealed: number;
  cards: number[];
  handles: Hex[];
  runout: boolean;
}

export interface TableView {
  id: bigint;
  cfg: TableConfig;
  creator: Address;
  button: number;
  handNo: number;
  stage: Stage;
  deadline: number;
  idleSince: number;
  seats: SeatView[];
  hand: HandState;
  board: BoardView;
  pending: Hex[];
  chain: { seats: number[]; cursor: number };
  shown: boolean[];
  block: bigint;
}

const read = <T>(functionName: string, args: readonly unknown[], blockNumber?: bigint) =>
  publicClient.readContract({ address: TABLES, abi: stonefaceTablesAbi, functionName, args, blockNumber } as never) as Promise<T>;

/** Seconds a table must sit quiet before anyone may cash out a seat whose player walked away. */
export const IDLE_RELEASE = 300;

/**
 * The seat a newcomer can take: an empty one, or else one whose player left the table idle past
 * the release window (the contract then lets anyone cash them out, to their own wallet).
 */
export function openSeat(view: TableView, nowSec = Date.now() / 1000): { seat: number; release: boolean } | null {
  const seats = view.seats.slice(0, view.cfg.maxSeats);
  const empty = seats.findIndex((s) => s.status === SeatStatus.Empty);
  if (empty >= 0) return { seat: empty, release: false };
  if (view.stage !== Stage.Idle) return null;
  // A player sitting out (their clock ran out) can be cashed out at once.
  const out = seats.findIndex((s) => s.status === SeatStatus.Active && !s.isBot && s.sittingOut);
  if (out >= 0) return { seat: out, release: true };
  // A small margin keeps us clear of the chain clock running a little behind ours.
  if (nowSec < view.idleSince + IDLE_RELEASE + 20) return null;
  const idle = seats.findIndex((s) => s.status === SeatStatus.Active && !s.isBot);
  return idle >= 0 ? { seat: idle, release: true } : null;
}

export async function tableCount(): Promise<number> {
  return Number(await read<bigint>("tableCount", []));
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function toHand(h: any): HandState {
  return {
    street: Number(h.street),
    button: Number(h.button),
    smallBlind: Number(h.smallBlind),
    bigBlind: Number(h.bigBlind),
    toAct: Number(h.toAct),
    curBet: Number(h.curBet),
    minRaise: Number(h.minRaise),
    lastAggressor: Number(h.lastAggressor),
    raises: Number(h.raises),
    seats: (h.seats as any[]).map((s) => ({
      occupied: s.occupied,
      isBot: s.isBot,
      inHand: s.inHand,
      folded: s.folded,
      allIn: s.allIn,
      acted: s.acted,
      stack: Number(s.stack),
      committedStreet: Number(s.committedStreet),
      committedTotal: Number(s.committedTotal),
    })),
  };
}

export async function readTable(id: bigint): Promise<TableView> {
  // One consistent snapshot, never older than our own last transaction (see blockFloor).
  const head = await publicClient.getBlockNumber({ cacheTime: 0 });
  const block = head > blockFloor() ? head : blockFloor();
  const [t, seats, hand, board, progress] = await Promise.all([
    read<any>("getTable", [id], block),
    read<any[]>("getSeats", [id], block),
    read<any>("getHand", [id], block),
    read<any>("getBoard", [id], block),
    read<any>("getProgress", [id], block),
  ]);
  const pending = progress[0] as Hex[];
  const chain = [progress[1], progress[2]];
  const shown = progress[3] as boolean[];
  const cfg = t[0];
  return {
    id,
    cfg: {
      smallBlind: Number(cfg.smallBlind),
      bigBlind: Number(cfg.bigBlind),
      minBuyIn: Number(cfg.minBuyIn),
      maxBuyIn: Number(cfg.maxBuyIn),
      maxSeats: Number(cfg.maxSeats),
      botSeats: Number(cfg.botSeats),
      actionTimeout: Number(cfg.actionTimeout),
      inviteHash: cfg.inviteHash,
    },
    creator: t[1],
    button: Number(t[2]),
    handNo: Number(t[3]),
    stage: Number(t[4]) as Stage,
    deadline: Number(t[5]),
    idleSince: Number(t[6]),
    seats: seats.map((s) => ({
      status: Number(s.status) as SeatStatus,
      isBot: s.isBot,
      leaving: s.leaving,
      sittingOut: s.sittingOut,
      owner: s.owner,
      actor: s.actor,
      stack: Number(s.stack),
      pendingBuyIn: Number(s.pendingBuyIn),
      pendingOk: s.pendingOk,
    })),
    hand: toHand(hand),
    board: {
      dealt: Number(board[0]),
      revealed: Number(board[1]),
      cards: (board[2] as number[]).map(Number),
      handles: board[3] as Hex[],
      runout: board[4],
    },
    pending,
    chain: { seats: (chain[0] as number[]).map(Number), cursor: Number(chain[1]) },
    shown,
    block,
  };
}

export async function holeHandles(id: bigint, seat: number): Promise<[Hex, Hex]> {
  return read<[Hex, Hex]>("holeCards", [id, seat]);
}
