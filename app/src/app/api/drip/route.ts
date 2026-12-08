import { NextResponse } from "next/server";
import { createPublicClient, createWalletClient, http, isAddress, parseEther, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat, sepolia } from "viem/chains";

export const runtime = "nodejs";

// Gas for session keys. Table moves are sent with a 16M gas limit, so a key needs enough for the
// upfront cost of about thirty of them at the current gas price (a few wei on Sepolia most days).
const MIN_DRIP = parseEther(process.env.DRIP_ETH ?? "0.003");
const TX_GAS = 16_000_000n;
const TXS = 30n;
const PER_IP_PER_DAY = 6;
const ipLog = new Map<string, number[]>();

function limited(ip: string) {
  const now = Date.now();
  const recent = (ipLog.get(ip) ?? []).filter((t) => now - t < 86_400_000);
  if (recent.length >= PER_IP_PER_DAY) return true;
  recent.push(now);
  ipLog.set(ip, recent);
  return false;
}

export async function POST(req: Request) {
  const { address } = (await req.json().catch(() => ({}))) as { address?: string };
  if (!address || !isAddress(address)) return NextResponse.json({ error: "bad address" }, { status: 400 });
  // Local development runs against `hardhat node`, whose prefunded accounts are public test keys.
  const local = process.env.NEXT_PUBLIC_STONEFACE_NETWORK === "localhost";
  const key = local ? process.env.LOCAL_FAUCET_PRIVATE_KEY : process.env.FAUCET_PRIVATE_KEY;
  if (!key) return NextResponse.json({ error: "faucet not configured" }, { status: 503 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!local && limited(ip)) return NextResponse.json({ error: "too many requests, try later" }, { status: 429 });

  const chain = local ? hardhat : sepolia;
  const rpc = local ? "http://127.0.0.1:8545" : (process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com");
  const pc = createPublicClient({ chain, transport: http(rpc) });
  const [balance, gasPrice] = await Promise.all([pc.getBalance({ address: address as Address }), pc.getGasPrice()]);
  const need = TX_GAS * gasPrice * 2n * TXS;
  const drip = need > MIN_DRIP ? need : MIN_DRIP;
  if (balance >= drip / 3n) return NextResponse.json({ ok: true, skipped: true });
  const wallet = createWalletClient({ account: privateKeyToAccount(key as `0x${string}`), chain, transport: http(rpc) });
  const hash = await wallet.sendTransaction({ to: address as Address, value: drip });
  return NextResponse.json({ ok: true, hash });
}
