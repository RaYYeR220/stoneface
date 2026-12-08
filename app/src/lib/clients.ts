import { createPublicClient, createWalletClient, http, type Account } from "viem";
import { RPC_URL, chain } from "./network";

export const publicClient = createPublicClient({ chain, transport: http(RPC_URL, { batch: true, retryCount: 3 }) });

export function sessionWallet(account: Account) {
  return createWalletClient({ account, chain, transport: http(RPC_URL, { retryCount: 3 }) });
}

export type SessionWallet = ReturnType<typeof sessionWallet>;
