// Explicit EIP-1559 fees: Sepolia blocks are mostly empty, so a tiny tip is enough, and default
// fee estimation sometimes asks for a 1 gwei tip, which multiplies the cost of large deploys.
export const TIP = 2_000_000n; // 0.002 gwei

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fees(pc: any) {
  const block = await pc.getBlock();
  const base: bigint = block.baseFeePerGas ?? 1_000_000n;
  return { maxFeePerGas: base * 3n + TIP, maxPriorityFeePerGas: TIP };
}
