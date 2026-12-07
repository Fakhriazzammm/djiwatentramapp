import type { FinCtx } from "./fin-pages";
import { Btn, Ic, Sky } from "../shell/dpx-ui";
import { useKelola } from "../kelola/kelola-pages";
import "./fin-goals.css";
import "./fin-health.css";

const TONE = { ok: ["#2E6B3F", "#DDEBDD", "#1F5130"], warn: ["#E8B64A", "#F7EBCB", "#6B4C08"], bad: ["#B8441F", "#F6E4DA", "#8A3519"] } as const;
const GO: Record<string, string> = { habit: "/catat", emergency: "/tujuan", debt: "/hutang", budget: "/rencana?bagian=anggaran", savings: "/rencana" };

/** Kesehatan, as the prototype draws it: a half-circle gauge, four-up metric cards, and numbered next steps. */
export function HealthHome({ ctx }: { ctx: FinCtx }) {
  const k = useKelola(ctx), h = k.health, [stroke, soft, ink] = TONE[h.tone as keyof typeof TONE] ?? TONE.warn;
  const L = Math.PI * 80, worst = [...h.pillars].sort((a, b) => a.score - b.score).slice(0, 3);
  const weak = worst[0];
  return <div className="dpx-page"><Sky><div className="dpx-pad dpx-gl-pg">
    <div className="dpx-gl-hd"><Btn type="button" className="dpx-rb" onClick={() => ctx.nav.go("/")} aria-label="Kembali"><Ic n="back" size="sm" /></Btn><h1>Kesehatan</h1><span style={{ width: 44 }} /></div>
    <div className="dpx-gl-card dpx-hl-g">
      <svg viewBox="0 0 200 120" width="260" height="156" role="img" aria-label={`Skor kesehatan keuangan ${h.score} dari 100, ${h.label}`}><path d="M20 110a80 80 0 0 1 160 0" fill="none" stroke="#EFEBE2" strokeWidth="16" strokeLinecap="round" /><path d="M20 110a80 80 0 0 1 160 0" fill="none" stroke={stroke} strokeWidth="16" strokeLinecap="round" strokeDasharray={`${(L * h.score) / 100} ${L + 1}`} /><text x="100" y="96" textAnchor="middle" fontSize="46" fontWeight="800" fill="#1B1A17">{h.score}</text><text x="100" y="114" textAnchor="middle" fontSize="12" fontWeight="700" fill="#6A665E">dari 100</text></svg>
      <span className="pill" style={{ background: soft, color: ink }}>{h.label}</span>
      <p>{weak ? `Rata-rata ${h.pillars.length} pilar. Yang paling menekan skor: ${weak.name.toLowerCase()}.` : "Catat transaksi agar skor bisa dihitung."}</p>
    </div>
    <div className="dpx-hl-grid">{h.pillars.map((p) => { const t = p.score >= 75 ? "ok" : p.score >= 55 ? "warn" : "bad"; return <div key={p.id} className="dpx-gl-card dpx-hl-m"><small>{p.name}</small><b>{Math.round(p.score)}</b><div className="bar"><i style={{ width: `${Math.max(2, p.score)}%`, background: TONE[t][0] }} /></div><em>{p.note}</em></div>; })}</div>
    <div className="dpx-gl-sec"><h2>Langkah berikutnya</h2></div>
    <div className="dpx-gl-card dpx-hl-st">{worst.map((p, i) => <button key={p.id} type="button" onClick={() => ctx.nav.go(GO[p.id] ?? "/rencana")}><span className="n">{i + 1}</span><span><b>{p.action}</b><small>Memperbaiki: {p.name}</small></span></button>)}</div>
    <p className="dpx-hl-dc">Perkiraan berdasarkan catatanmu, bukan nasihat keuangan.</p>
  </div></Sky></div>;
}
