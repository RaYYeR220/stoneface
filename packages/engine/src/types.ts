/** Shared poker types. Mirrors the Solidity structs in contracts/libs/PokerRules.sol. */

export const MAX_SEATS = 6;
export const NO_SEAT = 255;

export enum Street {
  Preflop = 0,
  Flop = 1,
  Turn = 2,
  River = 3,
}

/** Raise covers both an opening bet and a raise; its amount is the new total street commitment ("raise to"). */
export enum Action {
  None = 0,
  Fold = 1,
  Check = 2,
  Call = 3,
  Raise = 4,
}

export interface SeatState {
  occupied: boolean;
  isBot: boolean;
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  /** Has acted since the last full raise on this street. */
  acted: boolean;
  stack: number;
  committedStreet: number;
  committedTotal: number;
}

export interface HandState {
  street: Street;
  button: number;
  smallBlind: number;
  bigBlind: number;
  /** Seat whose turn it is, or NO_SEAT. */
  toAct: number;
  /** Highest street commitment. */
  curBet: number;
  /** Size of the last full raise on this street (at least the big blind). */
  minRaise: number;
  lastAggressor: number;
  /** Full raises made on this street. */
  raises: number;
  seats: SeatState[];
}

export interface Pot {
  amount: number;
  eligible: boolean[];
}
