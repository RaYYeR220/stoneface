"use client";
import type { Hex } from "viem";
import type { ZamaSDK } from "@zama-fhe/sdk";
import { Action, applyAction, cloneHand, legalActions, nextToAct, type HandState } from "@stoneface/engine";
import { tableActions, ProofKind, type PendingProof } from "./actions";
import type { SessionWallet } from "./clients";
import { Stage, type TableView } from "./table";

export interface Decrypted {
  values: bigint[];
  cleartexts: Hex;
  proof: Hex;
}

/** Public decryption with the network's signatures, retrying while the relayer catches up with the chain. */
export async function prove(sdk: ZamaSDK, handles: readonly Hex[], attempts = 12): Promise<Decrypted> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await sdk.decryption.decryptPublicValues([...handles] as never);
      const values = handles.map((h) => {
        const v = (r.clearValues as Record<string, unknown>)[h];
        return typeof v === "boolean" ? (v ? 1n : 0n) : BigInt(v as bigint | number | string);
      });
      return { values, cleartexts: r.abiEncodedClearValues as Hex, proof: r.decryptionProof as Hex };
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 1500 + i * 500));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}


/** Replays decrypted bot decisions the way the contract does, to see who acts next. */
export function replayBots(hand: HandState, chainSeats: number[], values: bigint[]): HandState {
  let h = cloneHand(hand);
  for (let k = 0; k < chainSeats.length; k++) {
    const code = Number(values[2 * k]);
    if (code === 0) continue;
    const seat = chainSeats[k];
    if (h.toAct !== seat) break;
    let raiseTo = Number(values[2 * k + 1]);
    const l = legalActions(h, seat);
    let a: Action;
    if (code === 4 && l.canRaise) {
      a = Action.Raise;
      raiseTo = Math.min(Math.max(raiseTo, l.minRaiseTo), l.maxRaiseTo);
    } else if ((code === 4 || code === 3) && l.canCall) a = Action.Call;
    else if (code !== 1 && l.canCheck) a = Action.Check;
    else a = Action.Fold;
    h = applyAction(h, seat, a, a === Action.Raise ? raiseTo : 0);
  }
  return h;
}

export type CrankOutcome =
  | { kind: "idle" }
  | { kind: "waiting"; seat: number }
  | { kind: "progressed"; stage: Stage; tx: Hex }
  | { kind: "yours"; proof: PendingProof; preview: Decrypted; after: HandState | null };

/**
 * One step of pushing a hand forward, the same thing any player's browser does. When the next
 * decryption ends with `mySeat` to act, the proof is handed back instead of sent, so the player's
 * own move can carry it.
 */
export async function crankStep(sdk: ZamaSDK, wallet: SessionWallet, view: TableView, mySeat: number | null): Promise<CrankOutcome> {
  const id = view.id;
  switch (view.stage) {
    case Stage.Idle:
      return { kind: "idle" };
    case Stage.Betting:
      return { kind: "waiting", seat: view.hand.toAct };
    case Stage.Dealing:
    case Stage.BotStrength:
    case Stage.BotChain:
    case Stage.DealingBoard:
    case Stage.Showdown:
      return { kind: "progressed", stage: view.stage, tx: await tableActions.advance(wallet, id) };
    case Stage.AwaitBots: {
      const d = await prove(sdk, view.pending);
      if (mySeat !== null) {
        const after = replayBots(view.hand, view.chain.seats, d.values);
        const n = nextToAct(after);
        if (!n.handOver && !n.streetClosed && n.seat === mySeat) {
          return { kind: "yours", proof: { kind: ProofKind.Bots, cleartexts: d.cleartexts, proof: d.proof }, preview: d, after };
        }
      }
      return { kind: "progressed", stage: view.stage, tx: await tableActions.applyBots(wallet, id, d.cleartexts, d.proof) };
    }
    case Stage.AwaitBoard: {
      const d = await prove(sdk, view.pending);
      if (mySeat !== null && !view.board.runout && view.hand.toAct === mySeat) {
        return { kind: "yours", proof: { kind: ProofKind.Board, cleartexts: d.cleartexts, proof: d.proof }, preview: d, after: null };
      }
      return { kind: "progressed", stage: view.stage, tx: await tableActions.revealBoard(wallet, id, d.cleartexts, d.proof) };
    }
    case Stage.AwaitShowdown: {
      const d = await prove(sdk, view.pending);
      return { kind: "progressed", stage: view.stage, tx: await tableActions.settleShowdown(wallet, id, d.cleartexts, d.proof) };
    }
  }
}

/** A seat whose buy-in check is waiting on the network: anyone may settle it, so the seat is never stuck. */
export async function confirmPendingSeat(sdk: ZamaSDK, wallet: SessionWallet, view: TableView): Promise<Hex | null> {
  const seat = view.seats.findIndex((s) => s.status === 1 && s.pendingOk !== `0x${"00".repeat(32)}`);
  if (seat < 0) return null;
  const d = await prove(sdk, [view.seats[seat].pendingOk], 6);
  return tableActions.confirmSeat(wallet, view.id, seat, d.cleartexts, d.proof);
}
