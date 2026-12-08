import { useMemo } from "react";
import { Btn, Ic, Sky } from "../shell/dpx-ui";
import type { FinCtx } from "./fin-pages";
import { goalPlan } from "../../lib/finance/calc";
import { rupiah } from "../../lib/djiwa-pay-format";
import "./fin-goals.css";

const short = (n: number) => (Math.abs(n) >= 1_000_000 ? `Rp${(n / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })}jt` : Math.abs(n) >= 1000 ? `Rp${Math.round(n / 1000)}rb` : rupiah(n));
const monthYear = (iso: string) => new Date(iso).toLocaleDateString("id-ID", { month: "long", year: "numeric" });
const TONES = [["#E3E7F1", "#1F2B49"], ["#F7EBCB", "#8A6410"], ["#F6E4DA", "#B8441F"], ["#DDEBDD", "#28553A"]] as const;

/** Tujuan: the prototype's page — a green priority card with a ring, then every goal with its bar. */
export function GoalsPage({ ctx }: { ctx: FinCtx }) {
  const { fin, nav, visible } = ctx;
  const goals = useMemo(() => fin.state.goals.map((g) => ({ g, p: goalPlan(g) })), [fin.state.goals]);
  const active = goals.filter((x) => !x.p.done);
  const top = active[0] ?? goals[0];
  const m = (s: string) => (visible ? s : "•••••");
  const R = 48, C = 2 * Math.PI * R;
  return <div className="dpx-page"><Sky><div className="dpx-pad dpx-gl-pg">
    <div className="dpx-gl-hd"><Btn type="button" className="dpx-rb" onClick={() => nav.go("/")} aria-label="Kembali"><Ic n="back" size="sm" /></Btn><h1>Tujuan</h1><Btn type="button" className="dpx-rb" onClick={() => ctx.open({ k: "goal" })} aria-label="Tambah tujuan"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></Btn></div>
    {top ? <div className="dpx-gl-hero">
      <svg viewBox="0 0 120 120" width="112" height="112" role="img" aria-label={`${top.g.name} ${Math.round(top.p.pct)} persen`}><circle cx="60" cy="60" r={R} fill="none" stroke="rgba(255,255,255,.2)" strokeWidth="13" /><circle cx="60" cy="60" r={R} fill="none" stroke="#fff" strokeWidth="13" strokeLinecap="round" strokeDasharray={`${(C * top.p.pct) / 100} ${C}`} transform="rotate(-90 60 60)" /><text x="60" y="66" textAnchor="middle" fontSize="24" fontWeight="600" fill="#fff">{Math.round(top.p.pct)}%</text></svg>
      <div><small>PRIORITAS</small><b>{top.g.name}</b><span>{m(`${short(top.p.saved)} dari ${short(top.g.target)}.`)}{top.p.done ? " Tercapai." : top.p.eta ? ` Selesai ${monthYear(top.p.eta.toISOString())}${top.p.perMonth ? ` jika ${short(top.p.perMonth)} per bulan` : ""}.` : ""}</span></div>
    </div> : null}
    <div className="dpx-gl-sec"><h2>Semua tujuan</h2><span>{active.length} aktif</span></div>
    {goals.length === 0 ? <div className="dpx-gl-card dpx-gl-empty"><b>Belum ada tujuan</b><span>Menabung untuk dana darurat, liburan, atau gadget baru.</span></div> : <div className="dpx-gl-list">{goals.map(({ g, p }, i) => { const [bg, fg] = TONES[i % TONES.length]; return <Btn key={g.id} type="button" className="dpx-gl-card" onClick={() => ctx.open({ k: "goal-detail", id: g.id })}>
      <div className="r"><span className="bub" style={{ background: bg, color: fg }}><Ic n="target" /></span><div className="t"><b>{g.name}</b><small>Target {m(short(g.target))}{g.due ? ` · ${monthYear(g.due)}` : ""}</small></div><b className="pc">{Math.round(p.pct)}%</b></div>
      <div className="bar"><i style={{ width: `${Math.max(2, p.pct)}%`, background: fg }} /></div>
      <div className="f"><span>{m(short(p.saved))} terkumpul</span><span>{p.perMonthNeeded ? m(`${short(p.perMonthNeeded)} per bulan`) : p.done ? "Tercapai" : ""}</span></div>
    </Btn>; })}</div>}
    <Btn type="button" className="dpx-gl-cta" onClick={() => (top ? ctx.open({ k: "goal-detail", id: top.g.id }) : ctx.open({ k: "goal" }))}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>{top ? "Setor ke tujuan" : "Tujuan baru"}</Btn>
  </div></Sky></div>;
}
