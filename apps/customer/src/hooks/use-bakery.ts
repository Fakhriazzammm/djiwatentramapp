import { useCallback, useEffect, useRef, useState } from "react";
import { useCustomerAuth } from "@/hooks/use-customer-auth";
import { fetchBakery } from "@/lib/bakery-api";
import type { BakeryOverview } from "@/lib/bakery-logic";

const REFRESH_MS = 45_000;

export type BakeryState = "loading" | "ready" | "error";

/** Kalender kuota, produk, dan pesanan pelanggan. Segar tiap 45 detik dan saat tab kembali aktif, karena kuota berubah-ubah. */
export function useBakery() {
  const { customer, isLoading: authLoading } = useCustomerAuth();
  const sourceId = customer?.sourceId ?? null;
  const email = customer?.email ?? null;
  const [overview, setOverview] = useState<BakeryOverview | null>(null);
  const [state, setState] = useState<BakeryState>("loading");
  const requestId = useRef(0);

  const reload = useCallback(async () => {
    const current = ++requestId.current;
    try {
      const next = await fetchBakery({ sourceId, email });
      if (current !== requestId.current) return;
      setOverview(next);
      setState("ready");
    } catch {
      if (current !== requestId.current) return;
      setState((prev) => (prev === "ready" ? prev : "error"));
    }
  }, [sourceId, email]);

  useEffect(() => {
    if (authLoading) return;
    void reload();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void reload(); }, REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void reload(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [authLoading, reload]);

  return { overview, state, reload, customer, authLoading };
}
