import { useMemo, useState } from "react";
import { Btn, Ic, Sky } from "../shell/dpx-ui";
import type { FinCtx } from "./fin-pages";
import { catOf } from "./fin-sheets";
import { spendByCategory, toCsv, totals } from "../../lib/finance/calc";
import { rupiah } from "../../lib/djiwa-pay-format";
import "./fin-goals.css";
import "./fin-report-home.css";

const short = (n: number) => (Math.abs(n) >= 1_000_000 ? `Rp${(n / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })}jt` : Math.abs(n) >= 1000 ? `Rp${Math.round(n / 1000)}rb` : rupiah(n));
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const COLORS = ["#B8441F", "#1F2B49", "#E8B64A", "#D9CFC0"];
type Per = "minggu" | "bulan" | "tiga" | "tahun";
const PERS: [Per, string][] = [["minggu", "Minggu"], ["bulan", "Bulan"], ["tiga", "3 bulan"], ["tahun", "Tahun"]];
const day0 = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Laporan, as the prototype draws it: period chips, month stepper, Masuk/Keluar, the summary line, daily bars and categories. The full tabs stay under ?bagian=. */
export function ReportHome({ ctx }: { ctx: FinCtx }) {
  const { fin, nav, visible } = ctx, { state } = fin, now = new Date();
  const [per, setPer] = useState<Per>("bulan"), [cur, setCur] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const range = useMemo(() => {
    if (per === "minggu") { const e = new Date(day0(now).getTime() + 864e5), s = new Date(e.getTime() - 7 * 864e5); return { s, e, label: `${s.getDate()}–${new Date(e.getTime() - 864e5).getDate()} ${BULAN[now.getMonth()].slice(0, 3)} ${now.getFullYear()}` }; }
    if (per === "bulan") return { s: new Date(cur.y, cur.m, 1), e: new Date(cur.y, cur.m + 1, 1), label: `${BULAN[cur.m]} ${cur.y}` };
    if (per === "tiga") { const s = new Date(now.getFullYear(), now.getMonth() - 2, 1); return { s, e: new Date(now.getFullYear(), now.getMonth() + 1, 1), label: `${BULAN[s.getMonth()].slice(0, 3)} – ${BULAN[now.getMonth()].slice(0, 3)} ${now.getFullYear()}` }; }
    return { s: new Date(now.getFullYear(), 0, 1), e: new Date(now.getFullYear() + 1, 0, 1), label: `Tahun ${now.getFullYear()}` };
  }, [per, cur]);   // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => fin.rolled.filter((e) => { const t = +new Date(e.at); return t >= +range.s && t < +range.e; }), [fin.rolled, range]);
  const tot = totals(list), nIn = list.filter((e) => e.kind === "in").length, nOut = list.filter((e) => e.kind === "out").length;
  const m = (s: string) => (visible ? s : "•••••");
  const bars = useMemo(() => {
    const monthly = per === "tiga" || per === "tahun", n = monthly ? (per === "tiga" ? 3 : 12) : Math.round((+range.e - +range.s) / 864e5);
    const a = Array.from({ length: n }, () => 0);
    for (const e of list) if (e.kind === "out") { const d = new Date(e.at); const i = monthly ? (d.getFullYear() - range.s.getFullYear()) * 12 + d.getMonth() - range.s.getMonth() : Math.floor((+day0(d) - +range.s) / 864e5); if (i >= 0 && i < n) a[i] += e.amount; }
    return { a, monthly };
  }, [list, range, per]);
  const max = Math.max(1, ...bars.a), peak = bars.a.indexOf(Math.max(...bars.a)), avg = bars.a.length ? Math.round(tot.out / bars.a.length) : 0;
  const cats = useMemo(() => { const all = [...spendByCategory(list).entries()].sort((x, y) => y[1] - x[1]), top = all.slice(0, 3), rest = all.slice(3).reduce((s, [, v]) => s + v, 0); return [...top.map(([id, v]) => ({ name: catOf(state, id).name, v })), ...(rest > 0 ? [{ name: "Lainnya", v: rest }] : [])]; }, [list, state]);
  const catTotal = cats.reduce((s, c) => s + c.v, 0) || 1;
  const R = 44, C = 2 * Math.PI * R;
  let off = 0;
  const exportCsv = () => { const blob = new Blob(["﻿" + toCsv(list, state.categories, state.accounts)], { type: "text/csv;charset=utf-8" }); const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = "djiwa-pay-laporan.csv"; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); ctx.notify("CSV diunduh"); };
  const step = (d: number) => setCur((c) => { const x = new Date(c.y, c.m + d, 1); return { y: x.getFullYear(), m: x.getMonth() }; });
  const sentence = tot.in === 0 && tot.out === 0 ? "Belum ada catatan pada periode ini." : `${tot.in >= tot.out ? "Pemasukan menutup pengeluaran" : "Pengeluaran lebih besar dari pemasukan"}, ${tot.in >= tot.out ? "sisa" : "selisih"} ${short(Math.abs(tot.in - tot.out))}.${cats[0] ? ` ${cats[0].name} terbesar, ${Math.round((cats[0].v / catTotal) * 100)}% dari pengeluaran.` : ""}`;
  return <div className="dpx-page"><Sky><div className="dpx-pad dpx-gl-pg">
    <div className="dpx-gl-hd" style={{ justifyContent: "space-between" }}><h1 style={{ textAlign: "left", fontSize: 24 }}>Laporan</h1><div style={{ display: "flex", gap: 10 }}><Btn type="button" className="dpx-rb" onClick={() => nav.go("/kalender")} aria-label="Buka kalender"><Ic n="cal" size="sm" /></Btn><Btn type="button" className="dpx-rb" onClick={exportCsv} aria-label="Unduh laporan"><Ic n="dl" size="sm" /></Btn></div></div>
    <div className="dpx-dt-chips" role="tablist">{PERS.map(([k, l]) => <Btn key={k} type="button" role="tab" aria-selected={per === k} className={per === k ? "on" : ""} onClick={() => setPer(k)}>{l}</Btn>)}</div>
    <div className="dpx-rh-step"><Btn type="button" className="dpx-rb" disabled={per !== "bulan"} onClick={() => step(-1)} aria-label="Bulan sebelumnya"><Ic n="back" size="sm" /></Btn><b>{range.label}</b><Btn type="button" className="dpx-rb dpx-rh-next" disabled={per !== "bulan"} onClick={() => step(1)} aria-label="Bulan berikutnya"><Ic n="back" size="sm" /></Btn></div>
    <div className="dpx-rp-duo" style={{ marginTop: 16 }}><div className="dpx-rp-in"><small>MASUK</small><b>{m(short(tot.in))}</b><span>{nIn} pemasukan</span></div><div className="dpx-rp-out"><small>KELUAR</small><b>{m(short(tot.out))}</b><span>{nOut} pengeluaran</span></div></div>
    <div className="dpx-gl-card dpx-rh-ai"><div className="h"><span><Ic n="spark" size="sm" /></span><b>Ringkasan otomatis</b><em>Dihitung dari catatanmu</em></div><p>{sentence}</p></div>
    <div className="dpx-gl-card dpx-rh-bars"><div className="h"><b>Pengeluaran {bars.monthly ? "bulanan" : "harian"}</b><small>rata-rata {m(short(avg))}</small></div>
      <div className="g" role="img" aria-label="Grafik pengeluaran">{bars.a.map((v, i) => <i key={i} className={i === peak && v > 0 ? "pk" : ""} style={{ height: `${Math.max(3, (v / max) * 100)}%` }}>{i === peak && v > 0 ? <u>{m(short(v))}</u> : null}</i>)}</div>
      <div className="x"><span>1</span><span>{Math.ceil(bars.a.length / 2)}</span><span>{bars.a.length}</span></div></div>
    <div className="dpx-gl-sec"><h2>Per kategori</h2><Btn type="button" className="dpx-ph-link" onClick={() => nav.go("/ringkasan?bagian=lengkap")}>Lengkap</Btn></div>
    {cats.length ? <><div className="dpx-gl-card dpx-rh-donut"><svg viewBox="0 0 120 120" width="112" height="112" role="img" aria-label="Diagram kategori">{cats.map((c, i) => { const len = (C * c.v) / catTotal, el = <circle key={c.name} cx="60" cy="60" r={R} fill="none" stroke={COLORS[i % 4]} strokeWidth="18" strokeDasharray={`${len} ${C}`} strokeDashoffset={-off} transform="rotate(-90 60 60)" />; off += len; return el; })}<text x="60" y="58" textAnchor="middle" fontSize="11" fontWeight="600" fill="#6A665E">Total</text><text x="60" y="74" textAnchor="middle" fontSize="15" fontWeight="800" fill="#1B1A17">{m(short(tot.out))}</text></svg>
      <div className="lg">{cats.map((c, i) => <div key={c.name}><u style={{ background: COLORS[i % 4] }} />{c.name}<span>{Math.round((c.v / catTotal) * 100)}%</span></div>)}</div></div>
      <div className="dpx-gl-card dpx-rh-cl">{cats.filter((c) => c.name !== "Lainnya" || cats.length === 1).map((c, i) => <div key={c.name}><div className="t"><span>{c.name}</span><b>{m(short(c.v))}</b></div><div className="bar"><i style={{ width: `${Math.max(2, (c.v / (cats[0]?.v || 1)) * 100)}%`, background: COLORS[i % 4] }} /></div></div>)}</div></> : <div className="dpx-gl-card dpx-gl-empty"><b>Belum ada pengeluaran</b></div>}
    <Btn type="button" className="dpx-gl-card dpx-dt-more" onClick={() => nav.go("/ringkasan?bagian=lengkap")}><b>Kategori, tren &amp; arus uang</b><small>Buka laporan lengkap</small></Btn>
  </div></Sky></div>;
}
