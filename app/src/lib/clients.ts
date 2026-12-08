import { createPublicClient, createWalletClient, fallback, http, type Account } from "viem";
import { NETWORK, RPC_URL, chain } from "./network";

// Public Sepolia endpoints to fall back on if the first one rate-limits or stalls.
const BACKUPS = NETWORK === "sepolia" ? ["https://sepolia.drpc.org", "https://1rpc.io/sepolia"] : [];

const transport = (batch: boolean) =>
  fallback([RPC_URL, ...BACKUPS].map((url) => http(url, { batch, retryCount: 2, timeout: 15_000 })));

export const publicClient = createPublicClient({ chain, transport: transport(true) });

export function sessionWallet(account: Account) {
  return createWalletClient({ account, chain, transport: transport(false) });
}

export type SessionWallet = ReturnType<typeof sessionWallet>;
