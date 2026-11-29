import { createFileRoute } from "@tanstack/react-router";

export type BakerySearch = { step?: "tanggal" | "menu" | "ambil" | "alamat" | "review" | "bayar" | "selesai" | "riwayat"; o?: string };
const STEPS = ["tanggal", "menu", "ambil", "alamat", "review", "bayar", "selesai", "riwayat"] as const;

export const Route = createFileRoute("/$username/djuni-bakery")({
  validateSearch: (search: Record<string, unknown>): BakerySearch => ({
    step: STEPS.find((step) => step === search.step),
    o: typeof search.o === "string" && /^[A-Za-z0-9_]{6,80}$/.test(search.o) ? search.o : undefined,
  }),
});
