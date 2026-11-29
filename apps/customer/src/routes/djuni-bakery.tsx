import { createFileRoute } from "@tanstack/react-router";
import type { BakerySearch } from "@/routes/$username/djuni-bakery";

const STEPS = ["tanggal", "menu", "ambil", "alamat", "review", "bayar", "selesai", "riwayat"] as const;

// Tautan publik Djuni Bakery tanpa username: tamu bisa memesan dan membayar tanpa akun.
export const Route = createFileRoute("/djuni-bakery")({
  validateSearch: (search: Record<string, unknown>): BakerySearch => ({
    step: STEPS.find((step) => step === search.step),
    o: typeof search.o === "string" && /^[A-Za-z0-9_]{6,80}$/.test(search.o) ? search.o : undefined,
  }),
});
