"use client";
import { generatePrivateKey, nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import type { Hex } from "viem";

/**
 * The session key plays at the table: it signs moves and decryption permits so the game never
 * opens a wallet popup. It holds only a little test ETH for gas. Chips belong to the seat owner,
 * which is this key for guests or the connected wallet otherwise.
 */
const STORAGE_KEY = "stoneface.session.v1";

export function loadSessionKey(): Hex {
  const existing = window.localStorage.getItem(STORAGE_KEY);
  if (existing && /^0x[0-9a-fA-F]{64}$/.test(existing)) return existing as Hex;
  const fresh = generatePrivateKey();
  window.localStorage.setItem(STORAGE_KEY, fresh);
  return fresh;
}

export function sessionAccount(): PrivateKeyAccount {
  // The nonce manager remembers the last nonce used, so a load-balanced RPC node that trails by a
  // block cannot hand back a nonce we already spent.
  return privateKeyToAccount(loadSessionKey(), { nonceManager });
}

export function forgetSession() {
  window.localStorage.removeItem(STORAGE_KEY);
}
