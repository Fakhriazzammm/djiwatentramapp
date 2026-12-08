import { type ReactNode, useMemo, useState } from "react";
import { Btn, Ic, Sky } from "../shell/dpx-ui";
import { FinRecords, type FinCtx } from "./fin-pages";
import { ReportBody, type ReportTab } from "./fin-report";
import { ScopeSwitch } from "./scope-switch";
import { MonthStrip, monthKey, monthRange } from "./day-strip";
import { toCsv } from "../../lib/finance/calc";
import "./fin-ledger.css";

/** Laporan: satu halaman, dua bagian. `analisis` (grafik dan angka) dan `catatan` (daftar transaksi)
 *  dulu dua halaman terpisah di /ringkasan dan /riwayat; sekarang berbagi judul, pemilih sumber,
 *  pemilih bulan, dan ekspor yang sama. URL tetap menentukan bagian yang terbuka:
 *  /ringkasan = analisis, /riwayat = catatan, dan ?bulan=YYYY-MM membawa bulan yang sedang dilihat. */
export type LedgerSeg = "analisis" | "catatan";
const SEGS: [LedgerSeg, string][] = [["analisis", "Ringkasan"], ["catatan", "Catatan"]];
const LEDGER_PATH: Record<LedgerSeg, string> = { analisis: "/ringkasan", catatan: "/riwayat" };
/** Tautan lama seperti /ringkasan?bagian=lengkap tetap mendarat di bagian yang benar. */
const TAB_OF_BAGIAN: Record<string, ReportTab> = { lengkap: "sum", ringkasan: "sum", sum: "sum", kategori: "cat", cat: "cat", tren: "trend", trend: "trend", arus: "flow", "arus-uang": "flow", flow: "flow" };

const monthOf = (today: Date) => ({ y: today.getFullYear(), m: today.getMonth() });
const readBulan = (today: Date) => {   // ?bulan=2026-10 opens that month (dipakai tautan "Lihat di Catatan" dan tombol bagian)
  const m = /^(\d{4})-(\d{2})$/.exec(new URLSearchParams(window.location.search).get("bulan") ?? "");
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? { y: Number(m[1]), m: Number(m[2]) - 1 } : monthOf(today);
};

export function FinLedger({ ctx, seg, selected }: { ctx: FinCtx; seg: LedgerSeg; selected?: ReactNode }) {
  const { fin, nav, notify } = ctx; const { entries, accounts, categories } = fin.state; const today = new Date();
  const [cursor, setCursor] = useState(() => readBulan(today));
  const counts = useMemo(() => { const m = new Map<string, number>(); for (const e of entries) { const k = monthKey(new Date(e.at)); m.set(k, (m.get(k) ?? 0) + 1); } return m; }, [entries]);
  const curKey = `${cursor.y}-${String(cursor.m + 1).padStart(2, "0")}`;
  // Strip bulan berhenti di bulan ini: bulan kosong di depan tidak ada gunanya, kecuali tautan meminta bulan depan.
  const ahead = useMemo(() => { const [y, m] = curKey.split("-").map(Number); return Math.max(0, (y - today.getFullYear()) * 12 + (m - 1 - today.getMonth())); }, [curKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  const months = useMemo(() => monthRange(counts, today, curKey, ahead), [counts, curKey, ahead]);   // eslint-disable-line react-hooks/exhaustive-deps
  const monthCount = counts.get(curKey) ?? 0;
  const bag = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("bagian");
  /** Ganti bagian sambil membawa bulan yang sedang dilihat (dan sisa parameter), jadi tidak melompat balik ke bulan ini. */
  const to = (next: LedgerSeg) => { const q = new URLSearchParams(window.location.search); q.set("bulan", curKey); q.delete("bagian"); nav.go(`${LEDGER_PATH[next]}?${q}`); };
  const exportCsv = () => { const blob = new Blob(["﻿" + toCsv(entries, categories, accounts)], { type: "text/csv;charset=utf-8" }); const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = "djiwa-pay-laporan.csv"; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); notify("CSV diunduh"); };
  return <div className="dpx-page"><Sky><div className="dpx-pad dpx-nobar">
    <div className="dpx-hdr" style={{ paddingTop: 0 }}>
      <h1 className="dpx-page-title" style={{ flex: 1 }}>Laporan</h1>
      <Btn type="button" className="dpx-rb" onClick={() => nav.go("/kalender")} aria-label="Buka kalender"><Ic n="cal" /></Btn>
      <Btn type="button" className="dpx-rb" onClick={exportCsv} aria-label="Unduh laporan sebagai CSV"><Ic n="dl" /></Btn>
    </div>
    <ScopeSwitch fin={fin} id="ledger" />
    <div className="dpx-lg-seg" role="tablist" aria-label="Bagian laporan">{SEGS.map(([k, l]) => <Btn key={k} type="button" role="tab" aria-selected={seg === k} className={seg === k ? "on" : ""} onClick={() => { if (seg !== k) to(k); }}>{l}{k === "catatan" && monthCount ? <span className="dpx-lg-n" aria-hidden="true">{monthCount > 999 ? "999+" : monthCount}</span> : null}</Btn>)}</div>
    <MonthStrip months={months} today={today} counts={counts} value={curKey} onPick={(k) => { const [y, m] = k.split("-").map(Number); setCursor({ y, m: m - 1 }); }} />
    {seg === "analisis"
      ? <ReportBody ctx={ctx} cursor={cursor} initialTab={bag ? TAB_OF_BAGIAN[bag] : undefined} />
      : <FinRecords ctx={ctx} variant="section" cursor={cursor} onCursor={setCursor} selected={selected} />}
  </div></Sky></div>;
}
