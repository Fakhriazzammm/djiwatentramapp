import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Btn, Header, Ic, Seg, Sky, spring } from "../shell/dpx-ui";
import type { FinCtx } from "./fin-pages";
import { catOf } from "./fin-sheets";
import { rupiah } from "../../lib/djiwa-pay-format";
import type { Entry } from "../../lib/finance/types";
import "./fin-map.css";

type Cluster = { key: string; lat: number; lng: number; total: number; items: Entry[] };
const W = 340, H = 300, PAD = 34;

/** Peta pengeluaran: titik lokasi dari catatan yang diberi lokasi, dikelompokkan per sel ~500 m. Tanpa peta jalan, hanya posisi relatif. */
export function MapPage({ ctx, onBack }: { ctx: FinCtx; onBack: () => void }) {
  const { fin } = ctx;
  const [range, setRange] = useState<"month" | "all">("month");
  const [sel, setSel] = useState<string | null>(null);
  const now = new Date();
  const items = useMemo(() => fin.entries.filter((e) => e.kind === "out" && e.place && (range === "all" || (new Date(e.at).getMonth() === now.getMonth() && new Date(e.at).getFullYear() === now.getFullYear()))), [fin.entries, range]);   // eslint-disable-line react-hooks/exhaustive-deps
  const clusters = useMemo(() => {
    const m = new Map<string, Cluster>();
    for (const e of items) { const p = e.place!, key = `${Math.round(p.lat / 0.005)}:${Math.round(p.lng / 0.005)}`; const c = m.get(key) ?? { key, lat: 0, lng: 0, total: 0, items: [] }; c.items.push(e); c.total += e.amount; c.lat += p.lat; c.lng += p.lng; m.set(key, c); }
    return [...m.values()].map((c) => ({ ...c, lat: c.lat / c.items.length, lng: c.lng / c.items.length })).sort((a, b) => b.total - a.total);
  }, [items]);
  const box = useMemo(() => {
    if (!clusters.length) return null;
    const la = clusters.map((c) => c.lat), ln = clusters.map((c) => c.lng);
    const minLa = Math.min(...la), maxLa = Math.max(...la), minLn = Math.min(...ln), maxLn = Math.max(...ln);
    const span = Math.max(maxLa - minLa, maxLn - minLn, 0.004);
    return { cLa: (minLa + maxLa) / 2, cLn: (minLn + maxLn) / 2, span };
  }, [clusters]);
  const pos = (c: Cluster) => box ? { x: W / 2 + ((c.lng - box.cLn) / box.span) * (W - PAD * 2), y: H / 2 - ((c.lat - box.cLa) / box.span) * (H - PAD * 2) } : { x: W / 2, y: H / 2 };
  const max = Math.max(1, ...clusters.map((c) => c.total));
  const total = clusters.reduce((s, c) => s + c.total, 0);
  const picked = clusters.find((c) => c.key === sel) ?? clusters[0];
  const mask = (v: string) => (ctx.visible ? v : "•••••");
  return <div className="dpx-page"><Sky><div className="dpx-pad dpx-nobar">
    <Header title="Peta pengeluaran" onBack={onBack} />
    <Seg id="map-range" label="Periode" value={range} onChange={setRange} options={[["month", "Bulan ini"], ["all", "Semua"]] as const} />
    {!clusters.length ? <div className="dpx-map-empty"><Ic n="target" /><b>Belum ada catatan berlokasi</b><span className="dpx-sub">Saat mencatat pengeluaran, ketuk “Tambah lokasi”. Titiknya muncul di sini.</span></div> : <>
      <div className="dpx-map" role="img" aria-label={`${clusters.length} titik lokasi pengeluaran`}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
          {[1, 2, 3].map((i) => <line key={`h${i}`} x1="0" x2={W} y1={(H / 4) * i} y2={(H / 4) * i} className="dpx-map-g" />)}
          {[1, 2, 3].map((i) => <line key={`v${i}`} y1="0" y2={H} x1={(W / 4) * i} x2={(W / 4) * i} className="dpx-map-g" />)}
          {clusters.map((c, i) => { const { x, y } = pos(c), r = 10 + (c.total / max) * 14, on = c.key === picked?.key; return <motion.g key={c.key} initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...spring, delay: Math.min(i, 8) * 0.05 }} style={{ transformOrigin: `${x}px ${y}px`, cursor: "pointer" }} onClick={() => setSel(c.key)}>
            {on ? <circle cx={x} cy={y} r={r + 7} className="dpx-map-halo" /> : null}
            <circle cx={x} cy={y} r={r} className={on ? "dpx-map-pin on" : "dpx-map-pin"} />
            <text x={x} y={y + 4} textAnchor="middle" className="dpx-map-n">{c.items.length}</text>
          </motion.g>; })}
        </svg>
      </div>
      <div className="dpx-map-sum"><div><small>Titik</small><b>{clusters.length}</b></div><div><small>Transaksi</small><b>{items.length}</b></div><div><small>Total</small><b>{mask(rupiah(total))}</b></div></div>
      {picked ? <><div className="dpx-sec"><h2>{picked.items.length} transaksi di titik ini</h2><span className="dpx-sub">{mask(rupiah(picked.total))}</span></div>
        {picked.items.slice(0, 8).map((e) => { const c = catOf(fin.state, e.categoryId); return <div key={e.id} className="dpx-row" style={{ cursor: "default" }}><span className={`dpx-cat dpx-c-${c.tone}`}><Ic n="target" /></span><span className="dpx-main"><b>{e.note || c.name}</b><span>{new Date(e.at).toLocaleDateString("id-ID", { day: "numeric", month: "short" })} · {c.name}</span></span><span className="dpx-trail"><b>{mask(rupiah(e.amount))}</b></span></div>; })}</> : null}
    </>}
    <Btn type="button" className="dpx-btn dpx-soft" style={{ marginTop: 14 }} onClick={onBack}>Kembali</Btn>
  </div></Sky></div>;
}
