import { useMemo, useState } from "react";
import { Btn, Ic, Sky } from "../shell/dpx-ui";
import type { FinCtx } from "./fin-pages";
import { CatIcon, accName, catOf } from "./fin-sheets";
import { billsFor } from "../../lib/finance/kelola";
import { rupiah } from "../../lib/djiwa-pay-format";
import "./fin-day.css";

const short = (n: number) => (Math.abs(n) >= 1_000_000 ? `Rp${(n / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })}jt` : Math.abs(n) >= 1000 ? `Rp${Math.round(n / 1000)}rb` : rupiah(n));
const DAYS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"], FULL = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const d0 = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const same = (a: Date, b: Date) => +d0(a) === +d0(b);
const hm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}.${String(d.getMinutes()).padStart(2, "0")}`;
const chevron = (flip: boolean) => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={flip ? "m9 6 6 6-6 6" : "M15 6l-6 6 6 6"} /></svg>;

/** Kalender, as the prototype draws it: a week strip on top and, in a glass sheet, that day's records and bills. */
export function DayPage({ ctx }: { ctx: FinCtx }) {
  const { fin, nav, visible } = ctx, { state } = fin, today = d0(new Date());
  const [sel, setSel] = useState(today), [cat, setCat] = useState<string | null>(null);
  const mon = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate() - ((sel.getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i));
  const bills = useMemo(() => billsFor(state.bills, sel).filter((v) => v.status !== "paid"), [state.bills, sel]);
  const dayBills = (d: Date) => bills.filter((v) => v.due.getDate() === d.getDate() && v.due.getMonth() === d.getMonth());
  const dayEntries = (d: Date) => fin.rolled.filter((e) => same(new Date(e.at), d));
  const entries = dayEntries(sel).sort((a, b) => +new Date(b.at) - +new Date(a.at));
  const counts = useMemo(() => { const m = new Map<string, number>(); for (const e of entries) m.set(e.categoryId, (m.get(e.categoryId) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3); }, [entries]);   // eslint-disable-line react-hooks/exhaustive-deps
  const shown = cat ? entries.filter((e) => e.categoryId === cat) : entries, bl = cat ? [] : dayBills(sel);
  const monthBills = billsFor(state.bills, sel).filter((v) => v.status !== "paid");
  const m = (s: string) => (visible ? s : "•••••");
  const move = (n: number) => { setSel(new Date(sel.getFullYear(), sel.getMonth(), sel.getDate() + n)); setCat(null); };
  const when = (d: Date) => same(d, today) ? "Hari ini" : same(d, new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)) ? "Besok" : same(d, new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)) ? "Kemarin" : `${d.getDate()} ${BULAN[d.getMonth()].slice(0, 3)}`;
  return <div className="dpx-page dpx-dy"><Sky><div className="dpx-dy-top">
    <div className="dpx-dy-hd"><Btn type="button" className="dpx-rb" onClick={() => nav.go("/")} aria-label="Kembali"><Ic n="back" size="sm" /></Btn><div><b>Semua dompet</b><small>{BULAN[sel.getMonth()]} {sel.getFullYear()} · {monthBills.length} tagihan</small></div><Btn type="button" className="dpx-rb" onClick={() => nav.go("/peta")} aria-label="Lihat di peta"><Ic n="grid" size="sm" /></Btn><Btn type="button" className="dpx-rb" onClick={() => nav.go("/ringkasan")} aria-label="Lihat laporan"><Ic n="chart" size="sm" /></Btn></div>
    <div className="dpx-dy-wk">{week.map((d) => { const has = dayBills(d).length + dayEntries(d).length > 0; return <Btn key={+d} type="button" onClick={() => { setSel(d); setCat(null); }} className={same(d, sel) ? "on" : ""}><small>{DAYS[d.getDay()]}</small><b>{d.getDate()}</b><i style={{ opacity: has ? 1 : 0 }} /></Btn>; })}</div>
  </div>
  <div className="dpx-dy-sheet"><span className="gr" />
    <div className="nv"><Btn type="button" onClick={() => move(-1)} aria-label="Hari sebelumnya">{chevron(false)}</Btn><b>{FULL[sel.getDay()]}, {sel.getDate()} {BULAN[sel.getMonth()]}</b><Btn type="button" onClick={() => move(1)} aria-label="Hari berikutnya">{chevron(true)}</Btn></div>
    {counts.length ? <div className="ch">{counts.map(([id, n]) => <Btn key={id} type="button" className={cat === id ? "on" : ""} onClick={() => setCat(cat === id ? null : id)}>{catOf(state, id).name} <small>({n})</small></Btn>)}</div> : null}
    <div className="ls">
      {shown.map((e) => { const c = catOf(state, e.categoryId), d = new Date(e.at); return <Btn key={e.id} type="button" className="rw" onClick={() => ctx.open({ k: "entry", id: e.id })}><CatIcon cat={c} size={64} /><span className="t"><b>{e.note || c.name}</b><small>{when(d)}, {hm(d)} · <strong className={e.kind === "in" ? "in" : ""}>{m(`${e.kind === "in" ? "+" : e.kind === "out" ? "−" : ""}${short(e.amount)}`)}</strong></small><small>{c.name} · {accName(state, e.accountId)}</small></span></Btn>; })}
      {bl.map((v) => <Btn key={v.bill.id} type="button" className="rw dash" onClick={() => ctx.open({ k: "bill", id: v.bill.id })}><span className="dpx-cat dpx-c-amber" style={{ width: 64, height: 64 }}><Ic n="receipt" /></span><span className="t"><b>{v.bill.name}</b><small>{when(v.due)}, {v.due.getDate()} {BULAN[v.due.getMonth()].slice(0, 3)} · <strong>{m(short(v.bill.amount))}</strong></small><small>Jatuh tempo</small></span></Btn>)}
      {!shown.length && !bl.length ? <p className="em">Belum ada catatan atau tagihan di hari ini.</p> : null}
    </div>
  </div></Sky></div>;
}
