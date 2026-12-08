"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { readTable, type TableView } from "./table";

/** Polls a table. Cheap reads; the chain is the only source of truth. */
export function useTable(id: bigint | null, intervalMs = 2000) {
  const [view, setView] = useState<TableView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    if (id === null) return null;
    try {
      const v = await readTable(id);
      if (alive.current) {
        setView(v);
        setError(null);
      }
      return v;
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [id]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const t = setInterval(() => void refresh(), intervalMs);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [refresh, intervalMs]);

  return { view, error, refresh };
}
