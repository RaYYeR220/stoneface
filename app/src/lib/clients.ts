import { createPublicClient, createWalletClient, fallback, http, type Account } from "viem";
import { NETWORK, RPC_URL, chain } from "./network";

// Public Sepolia endpoints to fall back on if the first one rate-limits or stalls. Each one answers
// browsers (CORS) and accepts batched requests, which the table reads rely on.
const BACKUPS = NETWORK === "sepolia" ? ["https://sepolia.gateway.tenderly.co", "https://rpc.sepolia.ethpandaops.io"] : [];

const transport = (batch: boolean) =>
  fallback([RPC_URL, ...BACKUPS].map((url) => http(url, { batch, retryCount: 2, timeout: 15_000 })));

export const publicClient = createPublicClient({ chain, transport: transport(true) });

/**
 * Read-your-writes. The public RPC URLs are load-balanced over nodes that can trail each other by a
 * block or two, so a read right after our own transaction can come back from before it. Every
 * receipt we wait for raises this floor, and table reads are pinned to a block at or above it.
 */
let floor = 0n;
export function noteBlock(n: bigint) {
  if (n > floor) floor = n;
}
export function blockFloor() {
  return floor;
}

/** Waits for a transaction and raises the read floor to its block. */
export async function mined(hash: `0x${string}`) {
  const rc = await publicClient.waitForTransactionReceipt({ hash });
  noteBlock(rc.blockNumber);
  return rc;
}

/**
 * Explicit EIP-1559 fees with a tiny tip. Sepolia blocks are mostly empty, and default estimation
 * sometimes asks for a 1 gwei tip, which a session key's small gas balance cannot cover at a 16M
 * gas limit.
 */
let feeCache: { at: number; value: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } } | null = null;
export async function fees() {
  if (feeCache && Date.now() - feeCache.at < 10_000) return feeCache.value;
  const block = await publicClient.getBlock();
  const tip = 2_000_000n;
  const value = { maxFeePerGas: (block.baseFeePerGas ?? 1_000_000n) * 3n + tip, maxPriorityFeePerGas: tip };
  feeCache = { at: Date.now(), value };
  return value;
}

export function sessionWallet(account: Account) {
  return createWalletClient({ account, chain, transport: transport(false) });
}

export type SessionWallet = ReturnType<typeof sessionWallet>;
