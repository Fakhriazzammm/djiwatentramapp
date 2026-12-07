import { useMemo } from "react";
import { Btn, Ic, Sky } from "../shell/dpx-ui";
import type { FinCtx } from "./fin-pages";
import { budgetStatuses, goalPlan, inMonth, safeToSpend, totals } from "../../lib/finance/calc";
import { billsFor, payday, pocketUsage, pocketsOf } from "../../lib/finance/kelola";
import { rupiah } from "../../lib/djiwa-pay-format";
import "./fin-goals.css";
import "./fin-plan-home.css";

const short = (n: number) => (Math.abs(n) >= 1_000_000 ? `Rp${(n / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })}jt` : Math.abs(n) >= 1000 ? `Rp${Math.round(n / 1000)}rb` : rupiah(n));
const MON = ["JAN", "FEB", "MAR", "APR", "MEI", "JUN", "JUL", "AGU", "SEP", "OKT", "NOV", "DES"];
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const TONES = [["#F6E4DA", "#B8441F"], ["#E3E7F1", "#1F2B49"], ["#F7EBCB", "#8A6410"], ["#DDEBDD", "#2E6B3F"]] as const;
const plus = <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;

/** Rencana, as the prototype draws it: budget ring, pockets, the priority goal and the next bills. The detailed editors stay under ?bagian=. */
export function PlanHome({ ctx }: { ctx: FinCtx }) {
  const { fin, nav, visible } = ctx, { state, entries } = fin, now = new Date();
  const month = useMemo(() => fin.rolled.filter((e) => inMonth(e, now.getFullYear(), now.getMonth())), [fin.rolled]);   // eslint-disable-line react-hooks/exhaustive-deps
  const safe = safeToSpend(state.budgets, month, now), statuses = budgetStatuses(state.budgets, month);
  const income = Math.max(totals(month).in, payday(entries)?.amount ?? 0), pockets = pocketsOf(state);
  const goal = state.goals.map((g) => ({ g, p: goalPlan(g) })).find((x) => !x.p.done) ?? state.goals.map((g) => ({ g, p: goalPlan(g) }))[0];
  const bills = billsFor(state.bills, now).filter((v) => v.status !== "paid").slice(0, 3);
  const m = (s: string) => (visible ? s : "•••••");
  const pct = Math.min(100, Math.round(safe?.percent ?? 0)), R = 48, C = 2 * Math.PI * R;
  return <div className="dpx-page"><Sky><div className="dpx-pad dpx-gl-pg">
    <div className="dpx-gl-hd" style={{ justifyContent: "space-between" }}><h1 style={{ textAlign: "left", fontSize: 24 }}>Rencana</h1><Btn type="button" className="dpx-rb" onClick={() => nav.go("/rencana?bagian=anggaran")} aria-label="Atur anggaran">{plus}</Btn></div>
    <div className="dpx-dt-chips" role="tablist"><Btn type="button" role="tab" aria-selected className="on">Anggaran</Btn><Btn type="button" role="tab" onClick={() => nav.go("/tujuan")}>Tujuan</Btn><Btn type="button" role="tab" onClick={() => nav.go("/hutang")}>Hutang &amp; tagihan</Btn></div>
    <div className="dpx-ph-ring">
      <svg viewBox="0 0 120 120" width="124" height="124" role="img" aria-label={`Anggaran terpakai ${pct} persen`}><circle cx="60" cy="60" r={R} fill="none" stroke="#EFEBE2" strokeWidth="14" /><circle cx="60" cy="60" r={R} fill="none" stroke="#B8441F" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${(C * pct) / 100} ${C}`} transform="rotate(-90 60 60)" /><text x="60" y="64" textAnchor="middle" fontSize="24" fontWeight="800" fill="#1B1A17">{pct}%</text></svg>
      <div>{safe ? <><small>Sisa anggaran {BULAN[now.getMonth()]}</small><b>{m(rupiah(Math.max(0, safe.left)))}</b><span>{m(`${short(Math.max(0, safe.perDay))} per hari, ${safe.daysLeft} hari lagi`)}</span></> : <><small>Anggaran {BULAN[now.getMonth()]}</small><b>Belum diatur</b><span>Ketuk + untuk membuat anggaran</span></>}</div>
    </div>
    <div className="dpx-gl-sec"><h2>Kantong</h2><Btn type="button" className="dpx-ph-link" onClick={() => nav.go("/rencana?bagian=kantong")}>Atur</Btn></div>
    {pockets.length ? <div className="dpx-ph-hs">{pockets.map((p, i) => { const u = pocketUsage(p, month, income), [bg, fg] = TONES[i % TONES.length], left = Math.max(0, u.left); return <div key={p.id} className="dpx-gl-card dpx-ph-pk"><span className="bub" style={{ background: bg, color: fg }}><Ic n="pie" /></span><b>{p.name}</b><small>Sisa</small><strong>{m(short(left))}</strong><div className="bar"><i style={{ width: `${Math.min(100, Math.max(2, u.percent))}%`, background: fg }} /></div><small className={u.percent >= 85 ? "bad" : ""}>{u.percent >= 85 ? `Hampir habis, ${Math.round(u.percent)}% terpakai` : `${Math.round(u.percent)}% dari ${m(short(u.budget))}`}</small></div>; })}</div> : <div className="dpx-gl-card dpx-gl-empty"><b>Belum ada kantong</b><span>Bagi pemasukan ke kantong lewat Atur.</span></div>}
    <div className="dpx-gl-sec"><h2>Tujuan</h2><Btn type="button" className="dpx-ph-link" onClick={() => nav.go("/tujuan")}>Semua</Btn></div>
    {goal ? <Btn type="button" className="dpx-gl-card" onClick={() => nav.go("/tujuan")}><div className="r"><span className="bub" style={{ background: "#DDEBDD", color: "#2E6B3F" }}><Ic n="target" /></span><div className="t"><b>{goal.g.name}</b><small>Target {m(short(goal.g.target))}</small></div><b className="pc" style={{ color: "#2E6B3F" }}>{Math.round(goal.p.pct)}%</b></div><div className="bar"><i style={{ width: `${Math.max(2, goal.p.pct)}%`, background: "#2E6B3F" }} /></div><div className="f"><span>{m(short(goal.p.saved))} terkumpul</span><span>{goal.p.perMonthNeeded ? m(`${short(goal.p.perMonthNeeded)} per bulan`) : ""}</span></div></Btn> : <Btn type="button" className="dpx-gl-card dpx-gl-empty" onClick={() => nav.go("/tujuan")}><b>Belum ada tujuan</b><span>Ketuk untuk membuat tujuan pertama.</span></Btn>}
    <div className="dpx-gl-sec"><h2>Tagihan berikutnya</h2></div>
    {bills.length ? <div className="dpx-gl-card dpx-ph-bl">{bills.map((v) => <Btn key={v.bill.id} type="button" onClick={() => nav.go("/hutang")}><span className="dt"><small>{MON[v.due.getMonth()]}</small>{v.due.getDate()}</span><span className="m"><b>{v.bill.name}</b><small>{v.daysLeft < 0 ? `Terlambat ${-v.daysLeft} hari` : v.daysLeft === 0 ? "Hari ini" : v.daysLeft === 1 ? "Besok" : `${v.daysLeft} hari lagi`}</small></span><strong>{m(rupiah(v.bill.amount))}</strong></Btn>)}</div> : <div className="dpx-gl-card dpx-gl-empty"><b>Tidak ada tagihan berikutnya</b></div>}
  </div></Sky></div>;
}
