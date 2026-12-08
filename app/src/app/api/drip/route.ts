import { NextResponse } from "next/server";
import { createPublicClient, createWalletClient, http, isAddress, parseEther, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat, sepolia } from "viem/chains";

export const runtime = "nodejs";

// Gas for session keys. Table moves are sent with a 16M gas limit, and a key must hold that limit
// times the max fee before each one. A drip covers six of those at the current base fee; the app
// asks again when a key runs low, so the faucet never hands out more than a few hands' worth at once.
const MIN_DRIP = parseEther(process.env.DRIP_ETH ?? "0.001");
const TX_GAS = 16_000_000n;
const TXS = 6n;
const DAY = 86_400_000;
const PER_IP_PER_DAY = 20;
const PER_ADDRESS_PER_DAY = 12;
// Hard ceiling on what one server instance hands out per day, whatever the callers look like.
const DAILY_CAP = parseEther(process.env.DRIP_DAILY_CAP_ETH ?? "0.25");
const ipLog = new Map<string, number[]>();
const addressLog = new Map<string, number[]>();
let spent: { day: number; wei: bigint } = { day: 0, wei: 0n };

function limited(log: Map<string, number[]>, key: string, max: number) {
  const now = Date.now();
  const recent = (log.get(key) ?? []).filter((t) => now - t < DAY);
  if (recent.length >= max) return true;
  recent.push(now);
  log.set(key, recent);
  return false;
}

/** The client IP as seen by the hosting platform. Vercel sets x-real-ip itself; a client cannot forge it. */
function clientIp(req: Request) {
  return req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() ?? "unknown";
}

export async function POST(req: Request) {
  const { address } = (await req.json().catch(() => ({}))) as { address?: string };
  if (!address || !isAddress(address)) return NextResponse.json({ error: "bad address" }, { status: 400 });
  // Local development runs against `hardhat node`, whose prefunded accounts are public test keys.
  const local = process.env.NEXT_PUBLIC_STONEFACE_NETWORK === "localhost";
  const key = local ? process.env.LOCAL_FAUCET_PRIVATE_KEY : process.env.FAUCET_PRIVATE_KEY;
  if (!key) return NextResponse.json({ error: "faucet not configured" }, { status: 503 });
  if (!local && (limited(ipLog, clientIp(req), PER_IP_PER_DAY) || limited(addressLog, address.toLowerCase(), PER_ADDRESS_PER_DAY))) {
    return NextResponse.json({ error: "too many requests, try later" }, { status: 429 });
  }

  const chain = local ? hardhat : sepolia;
  const rpc = local ? "http://127.0.0.1:8545" : (process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com");
  const pc = createPublicClient({ chain, transport: http(rpc) });
  const [balance, block] = await Promise.all([pc.getBalance({ address: address as Address }), pc.getBlock()]);
  // The app sends with maxFeePerGas = 3 x base fee + a 0.002 gwei tip; size the drip for that.
  const gasPrice = (block.baseFeePerGas ?? 1_000_000n) * 3n + 2_000_000n;
  const need = TX_GAS * gasPrice * TXS;
  const drip = need > MIN_DRIP ? need : MIN_DRIP;
  if (balance >= drip / 3n) return NextResponse.json({ ok: true, skipped: true });
  const today = Math.floor(Date.now() / DAY);
  if (spent.day !== today) spent = { day: today, wei: 0n };
  if (!local && spent.wei + drip > DAILY_CAP) return NextResponse.json({ error: "faucet is dry for today" }, { status: 429 });
  spent.wei += drip;
  const wallet = createWalletClient({ account: privateKeyToAccount(key as `0x${string}`), chain, transport: http(rpc) });
  const hash = await wallet.sendTransaction({
    to: address as Address,
    value: drip,
    maxFeePerGas: gasPrice,
    maxPriorityFeePerGas: 2_000_000n,
  });
  return NextResponse.json({ ok: true, hash });
}
