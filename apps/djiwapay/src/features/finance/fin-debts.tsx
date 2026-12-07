import { useMemo, useState } from "react";
import { Btn, Ic, Sky } from "../shell/dpx-ui";
import type { FinCtx } from "./fin-pages";
import { daysUntil, debtRemaining } from "../../lib/finance/calc";
import { billsFor, type BillView } from "../../lib/finance/kelola";
import { rupiah } from "../../lib/djiwa-pay-format";
import "./fin-goals.css";
import "./fin-debts.css";

const short = (n: number) => (Math.abs(n) >= 1_000_000 ? `Rp${(n / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })}jt` : Math.abs(n) >= 1000 ? `Rp${Math.round(n / 1000)}rb` : rupiah(n));
const MON = ["JAN", "FEB", "MAR", "APR", "MEI", "JUN", "JUL", "AGU", "SEP", "OKT", "NOV", "DES"];
type Chip = "bill" | "owe" | "recv" | "done";
const plus = <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;

/** Hutang & tagihan: the prototype's page — filter chips, two dark summaries, then late and upcoming items with a date badge. */
export function DebtsPage({ ctx }: { ctx: FinCtx }) {
  const { fin, nav, visible } = ctx, { state } = fin, now = new Date();
  const [chip, setChip] = useState<Chip>("bill");
  const views = useMemo(() => billsFor(state.bills, now), [state.bills]);   // eslint-disable-line react-hooks/exhaustive-deps
  const open = views.filter((v) => v.status !== "paid"), late = open.filter((v) => v.status === "late"), next = open.filter((v) => v.status !== "late");
  const week = open.filter((v) => v.daysLeft <= 7 && v.daysLeft >= 0);
  const owe = state.debts.filter((d) => !d.settled && d.direction === "i_owe"), recv = state.debts.filter((d) => !d.settled && d.direction === "owed_to_me"), done = state.debts.filter((d) => d.settled);
  const sum = (a: BillView[]) => a.reduce((s, v) => s + v.bill.amount, 0);
  const m = (s: string) => (visible ? s : "•••••");
  const chips: [Chip, string][] = [["bill", `Tagihan ${open.length}`], ["owe", `Hutang ${owe.length}`], ["recv", `Piutang ${recv.length}`], ["done", "Lunas"]];
  const billRow = (v: BillView, i: number) => <div key={v.bill.id} className="dpx-dt-row"><button type="button" className="o" onClick={() => ctx.open({ k: "bill", id: v.bill.id })}><span className={`dt ${v.status === "late" ? "late" : ""}`}><small>{MON[v.due.getMonth()]}</small>{v.due.getDate()}</span><span className="m"><b>{v.bill.name}</b><small className={v.status === "late" ? "bad" : ""}>{v.status === "late" ? `Terlambat ${-v.daysLeft} hari` : v.daysLeft === 0 ? "Hari ini" : v.daysLeft === 1 ? "Besok" : `${v.daysLeft} hari lagi`}</small></span></button><span className="r"><b>{m(rupiah(v.bill.amount))}</b><Btn type="button" className="pay" onClick={() => ctx.open({ k: "bill-pay", id: v.bill.id })}>Bayar</Btn></span></div>;
  const debtRow = (d: typeof owe[number]) => { const n = daysUntil(d.due), due = d.due ? new Date(d.due) : null; return <div key={d.id} className="dpx-dt-row"><button type="button" className="o" onClick={() => ctx.open({ k: "debt", id: d.id })}><span className="dt">{due ? <><small>{MON[due.getMonth()]}</small>{due.getDate()}</> : "—"}</span><span className="m"><b>{d.person}</b><small className={n !== null && n < 0 ? "bad" : ""}>{d.direction === "i_owe" ? "Kamu berutang" : "Berutang padamu"}{d.note ? ` · ${d.note}` : ""}{n !== null ? n < 0 ? ` · lewat ${-n} hari` : ` · ${n} hari lagi` : ""}</small></span></button><span className="r"><b>{m(rupiah(d.settled ? d.amount : debtRemaining(d)))}</b></span></div>; };
  return <div className="dpx-page"><Sky><div className="dpx-pad dpx-gl-pg">
    <div className="dpx-gl-hd"><Btn type="button" className="dpx-rb" onClick={() => nav.go("/")} aria-label="Kembali"><Ic n="back" size="sm" /></Btn><h1>Hutang &amp; tagihan</h1><Btn type="button" className="dpx-rb" onClick={() => ctx.open({ k: chip === "bill" ? "bill" : "debt" })} aria-label="Tambah">{plus}</Btn></div>
    <div className="dpx-dt-chips" role="tablist">{chips.map(([k, l]) => <Btn key={k} type="button" role="tab" aria-selected={chip === k} className={chip === k ? "on" : ""} onClick={() => setChip(k)}>{l}</Btn>)}</div>
    <div className="dpx-dt-sum"><div className="a"><small>7 HARI KE DEPAN</small><b>{m(short(sum(week)))}</b><span>{week.length} tagihan</span></div><div className="b"><small>BULAN INI</small><b>{m(short(sum(open)))}</b><span>{open.length} tagihan</span></div></div>
    {chip === "bill" ? <>
      {late.length ? <><div className="dpx-dt-lab bad">TERLAMBAT</div><div className="dpx-gl-card dpx-dt-list">{late.map(billRow)}</div></> : null}
      <div className="dpx-dt-lab">MENDATANG</div>
      {next.length ? <div className="dpx-gl-card dpx-dt-list">{next.map(billRow)}</div> : <div className="dpx-gl-card dpx-gl-empty"><b>Tidak ada tagihan mendatang</b><span>Tambahkan tagihan rutin dengan tombol + di atas.</span></div>}
    </> : null}
    {chip === "owe" ? <><div className="dpx-dt-lab">HUTANGKU</div>{owe.length ? <div className="dpx-gl-card dpx-dt-list">{owe.map(debtRow)}</div> : <div className="dpx-gl-card dpx-gl-empty"><b>Tidak ada hutang aktif</b></div>}</> : null}
    {chip === "recv" ? <><div className="dpx-dt-lab">PIUTANG</div>{recv.length ? <div className="dpx-gl-card dpx-dt-list">{recv.map(debtRow)}</div> : <div className="dpx-gl-card dpx-gl-empty"><b>Tidak ada piutang aktif</b></div>}</> : null}
    {chip === "done" ? <><div className="dpx-dt-lab">LUNAS</div>{done.length ? <div className="dpx-gl-card dpx-dt-list">{done.map(debtRow)}</div> : <div className="dpx-gl-card dpx-gl-empty"><b>Belum ada yang lunas</b></div>}</> : null}
    <Btn type="button" className="dpx-gl-card dpx-dt-more" onClick={() => nav.go("/kekayaan?bagian=kewajiban")}><b>Pinjaman, cicilan &amp; rencana pelunasan</b><small>{state.loans.length} pinjaman</small></Btn>
  </div></Sky></div>;
}
