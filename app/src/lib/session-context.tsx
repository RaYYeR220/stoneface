"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { PrivateKeyAccount } from "viem/accounts";
import { formatEther } from "viem";
import type { ZamaSDK } from "@zama-fhe/sdk";
import { publicClient, sessionWallet, type SessionWallet } from "./clients";
import { sessionAccount } from "./session";
import { createZamaSdk } from "./zama";

interface SessionState {
  ready: boolean;
  account: PrivateKeyAccount | null;
  wallet: SessionWallet | null;
  sdk: ZamaSDK | null;
  gas: bigint;
  gasLabel: string;
  refreshGas: () => Promise<bigint>;
  topUp: () => Promise<void>;
}

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<PrivateKeyAccount | null>(null);
  const [gas, setGas] = useState(0n);

  useEffect(() => {
    setAccount(sessionAccount());
  }, []);

  const wallet = useMemo(() => (account ? sessionWallet(account) : null), [account]);
  const sdk = useMemo(() => (wallet ? createZamaSdk(wallet) : null), [wallet]);
  useEffect(() => () => sdk?.dispose(), [sdk]);
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" && sdk) (window as unknown as Record<string, unknown>).__stoneface = { sdk, account };
  }, [sdk, account]);

  const refreshGas = useCallback(async () => {
    if (!account) return 0n;
    const b = await publicClient.getBalance({ address: account.address });
    setGas(b);
    return b;
  }, [account]);

  useEffect(() => {
    void refreshGas();
    const t = setInterval(() => void refreshGas(), 15_000);
    return () => clearInterval(t);
  }, [refreshGas]);

  const topUp = useCallback(async () => {
    if (!account) return;
    const res = await fetch("/api/drip", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: account.address }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string; hash?: `0x${string}` };
    if (!res.ok) throw new Error(body.error ?? "drip failed");
    if (body.hash) await publicClient.waitForTransactionReceipt({ hash: body.hash });
    await refreshGas();
  }, [account, refreshGas]);

  const value: SessionState = {
    ready: !!sdk,
    account,
    wallet,
    sdk,
    gas,
    gasLabel: `${Number(formatEther(gas)).toFixed(4)} ETH`,
    refreshGas,
    topUp,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}
