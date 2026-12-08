"use client";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { useSession } from "./session-context";
import { CUSDT, TABLES } from "./network";
import { confidentialBalanceHandle } from "./actions";

const ZERO = `0x${"00".repeat(32)}`;

/** Decrypts values only this session key may read. The permit is signed locally, with no popup. */
async function decryptMine(sdk: NonNullable<ReturnType<typeof useSession>["sdk"]>, contract: Hex, handles: Hex[]) {
  await sdk.permits.grantPermit([contract]);
  const r = await sdk.decryption.decryptValues(handles.map((h) => ({ encryptedValue: h, contractAddress: contract })) as never);
  return handles.map((h) => (r as Record<string, unknown>)[h]);
}

export function useMyCards(handles: [Hex, Hex] | null, enabled: boolean) {
  const { sdk } = useSession();
  const [cards, setCards] = useState<[number, number] | null>(null);
  const key = handles ? handles.join() : "";
  useEffect(() => {
    setCards(null);
    if (!sdk || !handles || !enabled || handles[0] === ZERO) return;
    let stop = false;
    (async () => {
      for (let i = 0; i < 10 && !stop; i++) {
        try {
          const v = await decryptMine(sdk, TABLES, handles);
          if (!stop) setCards([Number(v[0]), Number(v[1])]);
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sdk, key, enabled]);
  return cards;
}

export function useChipBalance(owner: Hex | null, tick: number) {
  const { sdk } = useSession();
  const [balance, setBalance] = useState<bigint | null>(null);
  useEffect(() => {
    if (!sdk || !owner) return;
    let stop = false;
    (async () => {
      try {
        const h = await confidentialBalanceHandle(owner);
        if (h === ZERO) {
          if (!stop) setBalance(0n);
          return;
        }
        const [v] = await decryptMine(sdk, CUSDT, [h]);
        if (!stop) setBalance(BigInt(v as bigint));
      } catch {
        /* keep the last value */
      }
    })();
    return () => {
      stop = true;
    };
  }, [sdk, owner, tick]);
  return balance;
}
