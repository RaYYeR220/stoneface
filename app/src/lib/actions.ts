"use client";
import { encodeAbiParameters, parseAbi, type Address, type Hex } from "viem";
import type { ZamaSDK } from "@zama-fhe/sdk";
import { stonefaceTablesAbi, cashierAbi } from "@/generated/abis";
import { fees, publicClient, type SessionWallet } from "./clients";
import { CASHIER, CHIP_UNIT, CUSDT, TABLES } from "./network";

export enum ActionKind {
  None,
  Fold,
  Check,
  Call,
  Raise,
}

export enum ProofKind {
  None,
  Board,
  Bots,
}

export interface PendingProof {
  kind: ProofKind;
  cleartexts: Hex;
  proof: Hex;
}

export const NO_PROOF: PendingProof = { kind: ProofKind.None, cleartexts: "0x", proof: "0x" };

const GAS = 16_000_000n;
const cusdtAbi = parseAbi([
  "function confidentialTransferAndCall(address to, bytes32 encryptedAmount, bytes inputProof, bytes data) returns (bytes32)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
]);

async function send(wallet: SessionWallet, functionName: string, args: readonly unknown[], gas = GAS) {
  const hash = await wallet.writeContract({
    address: TABLES,
    abi: stonefaceTablesAbi,
    functionName,
    args,
    gas,
    ...(await fees()),
    chain: wallet.chain,
    account: wallet.account!,
  } as never);
  const rc = await publicClient.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`${functionName} failed (${hash})`);
  return hash;
}

export const tableActions = {
  startHand: (w: SessionWallet, id: bigint) => send(w, "startHand", [id]),
  advance: (w: SessionWallet, id: bigint) => send(w, "advance", [id]),
  applyBots: (w: SessionWallet, id: bigint, c: Hex, p: Hex) => send(w, "applyBots", [id, c, p]),
  revealBoard: (w: SessionWallet, id: bigint, c: Hex, p: Hex) => send(w, "revealBoard", [id, c, p]),
  settleShowdown: (w: SessionWallet, id: bigint, c: Hex, p: Hex) => send(w, "settleShowdown", [id, c, p]),
  confirmSeat: (w: SessionWallet, id: bigint, seat: number, c: Hex, p: Hex) => send(w, "confirmSeat", [id, seat, c, p], 2_000_000n),
  act: (w: SessionWallet, id: bigint, seat: number, a: ActionKind, raiseTo: number, proof: PendingProof = NO_PROOF) =>
    send(w, "act", [id, seat, a, raiseTo, proof]),
  timeout: (w: SessionWallet, id: bigint) => send(w, "timeout", [id]),
  show: (w: SessionWallet, id: bigint, seat: number, mask: number) => send(w, "show", [id, seat, mask], 1_000_000n),
  // Leaving between hands pays out with a confidential transfer, which costs well over 1M gas.
  leave: (w: SessionWallet, id: bigint, seat: number) => send(w, "leave", [id, seat], 5_000_000n),
  sitIn: (w: SessionWallet, id: bigint, seat: number) => send(w, "sitIn", [id, seat], 500_000n),
  createTable: (w: SessionWallet, cfg: unknown) => send(w, "createTable", [cfg], 3_000_000n),
};

export async function faucet(wallet: SessionWallet, to: Address) {
  const hash = await wallet.writeContract({
    address: CASHIER,
    abi: cashierAbi,
    functionName: "faucet",
    args: [to],
    gas: 2_000_000n,
    ...(await fees()),
    chain: wallet.chain,
    account: wallet.account!,
  } as never);
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export function buyInData(tableId: bigint, seat: number, chips: number, actor: Address, invite: Hex = `0x${"00".repeat(32)}`): Hex {
  return encodeAbiParameters(
    [{ type: "uint8" }, { type: "uint256" }, { type: "uint8" }, { type: "uint32" }, { type: "address" }, { type: "bytes32" }],
    [1, tableId, seat, chips, actor, invite],
  );
}

/**
 * Sends an encrypted buy-in from `ownerWallet`. The table cannot see the amount; it only learns,
 * through the network, whether it matched the seat's buy-in.
 */
export async function buyIn(
  sdk: ZamaSDK,
  ownerWallet: SessionWallet,
  tableId: bigint,
  seat: number,
  chips: number,
  actor: Address,
  invite?: Hex,
) {
  const owner = ownerWallet.account!.address;
  const enc = await sdk.encrypt({
    values: [{ type: "euint64", value: BigInt(chips) * CHIP_UNIT }],
    contractAddress: CUSDT,
    userAddress: owner,
  } as never);
  const hash = await ownerWallet.writeContract({
    address: CUSDT,
    abi: cusdtAbi,
    functionName: "confidentialTransferAndCall",
    args: [TABLES, enc.encryptedValues[0] as Hex, enc.inputProof as Hex, buyInData(tableId, seat, chips, actor, invite)],
    // The token's transfer-and-call (transfer, callback, conditional refund) needs more than 3M on Sepolia.
    gas: 8_000_000n,
    ...(await fees()),
    chain: ownerWallet.chain,
    account: ownerWallet.account!,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function confidentialBalanceHandle(who: Address): Promise<Hex> {
  return publicClient.readContract({ address: CUSDT, abi: cusdtAbi, functionName: "confidentialBalanceOf", args: [who] });
}
