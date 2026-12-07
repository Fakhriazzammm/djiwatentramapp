import { useMemo, useState } from "react";
import { Btn, Ic, Sky, type IconName } from "../shell/dpx-ui";
import { useBalances, type FinCtx } from "./fin-pages";
import { useCash } from "../kelola/kelola-pages";
import { assetValue, gainOf, useGold } from "../../lib/finance/assets";
import { ASSET_KINDS, netWorth } from "../../lib/finance/kelola";
import { rupiah } from "../../lib/djiwa-pay-format";
import "./fin-goals.css";
import "./fin-wealth-home.css";

const short = (n: number) => (Math.abs(n) >= 1_000_000 ? `Rp${(n / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })}jt` : rupiah(n));
const TYPE_LABEL = { cash: "Dompet fisik", bank: "Bank", ewallet: "E-wallet", card: "Kartu kredit", other: "Lainnya" } as const;
const TYPE_ICON: Record<string, IconName> = { cash: "wallet", bank: "bank", ewallet: "phone", card: "card", other: "wallet" };
const TYPE_TONE = { cash: ["#F7EBCB", "#8A6410"], bank: ["#E3E7F1", "#1F2B49"], ewallet: ["#DDEBDD", "#2E6B3F"], card: ["#E3E7F1", "#1F2B49"], other: ["#F6E4DA", "#B8441F"] } as const;
type Chip = "all" | "bank" | "ewallet" | "card" | "asset";
const plus = <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;

/** Kekayaan, as the prototype draws it: net worth with an assets-vs-liabilities bar, filter chips, wallets and assets. The detailed tabs stay under ?bagian=. */
export function WealthHome({ ctx }: { ctx: FinCtx }) {
  const { fin, nav, visible } = ctx, { state, entries } = fin;
  const gold = useGold(), cash = useCash(ctx), balances = useBalances(state, entries, ctx.payBalance);
  const nw = netWorth(state, cash), assetsAll = nw.assets + Math.max(0, nw.cash), liab = nw.liabilities;
  const [chip, setChip] = useState<Chip>("all");
  const accounts = state.accounts.filter((a) => !a.archived);
  const shown = accounts.filter((a) => chip === "all" || chip === a.type);
  const assets = useMemo(() => state.assets.map((a) => ({ a, v: assetValue(a, gold?.points ?? null), g: gainOf(a) })), [state.assets, gold]);
  const m = (s: string) => (visible ? s : "•••••");
  const total = Math.max(1, assetsAll + liab), aPct = Math.max(2, Math.round((assetsAll / total) * 100));
  const chips: [Chip, string][] = [["all", "Semua"], ["bank", "Bank"], ["ewallet", "E-wallet"], ["card", "Kartu"], ["asset", "Aset"]];
  return <div className="dpx-page"><Sky><div className="dpx-pad dpx-gl-pg">
    <div className="dpx-gl-hd" style={{ justifyContent: "space-between" }}><h1 style={{ textAlign: "left", fontSize: 24 }}>Kekayaan</h1><Btn type="button" className="dpx-rb" onClick={() => ctx.open({ k: "account" })} aria-label="Tambah dompet atau aset">{plus}</Btn></div>
    <div className="dpx-gl-card dpx-wh-net">
      <small>Kekayaan bersih</small>
      <b className={nw.total < 0 ? "neg" : ""}>{m(`${nw.total < 0 ? "−" : ""}${rupiah(Math.abs(nw.total))}`)}</b>
      <div className="split" role="img" aria-label="Aset dibanding kewajiban"><i style={{ width: `${aPct}%` }} /><i className="l" style={{ width: `${100 - aPct}%` }} /></div>
      <div className="leg"><span><u style={{ background: "#2E6B3F" }} />Aset <em>{m(short(assetsAll))}</em></span><span><u style={{ background: "#B8441F" }} />Kewajiban <em>{m(short(liab))}</em></span></div>
    </div>
    <div className="dpx-dt-chips" role="tablist">{chips.map(([k, l]) => <Btn key={k} type="button" role="tab" aria-selected={chip === k} className={chip === k ? "on" : ""} onClick={() => setChip(k)}>{l}</Btn>)}</div>
    {chip !== "asset" ? <>
      <div className="dpx-gl-sec"><h2>Dompet</h2><span>{shown.length} dompet</span></div>
      {shown.length ? <div className="dpx-gl-card dpx-wh-list">{shown.map((a) => { const [bg, fg] = TYPE_TONE[a.type] ?? TYPE_TONE.other, bal = balances[a.id] ?? 0; return <Btn key={a.id} type="button" onClick={() => ctx.open({ k: "wallet-view", id: a.id })}><span className="bub" style={{ background: bg, color: fg }}><Ic n={TYPE_ICON[a.type] ?? "wallet"} /></span><span className="m"><b>{a.name}</b><small>{TYPE_LABEL[a.type] ?? "Lainnya"}</small></span><strong className={bal < 0 ? "neg" : ""}>{m(`${bal < 0 ? "−" : ""}${rupiah(Math.abs(bal))}`)}</strong></Btn>; })}</div> : <div className="dpx-gl-card dpx-gl-empty"><b>Belum ada dompet di kategori ini</b></div>}
      <Btn type="button" className="dpx-wh-add" onClick={() => ctx.open({ k: "account" })}>{plus}Tambah dompet atau rekening</Btn>
    </> : null}
    {chip === "all" || chip === "asset" ? <>
      <div className="dpx-gl-sec"><h2>Aset</h2><span>{m(short(assets.reduce((s, r) => s + r.v, 0)))}</span></div>
      {assets.length ? <div className="dpx-gl-card dpx-wh-list">{assets.map(({ a, v, g }) => { const k = ASSET_KINDS[a.kind]; return <Btn key={a.id} type="button" onClick={() => ctx.open({ k: "asset-view", id: a.id })}><span className="bub" style={{ background: "#F7EBCB", color: "#8A6410" }}><Ic n={(k?.icon ?? "gift") as IconName} /></span><span className="m"><b>{a.name}</b><small>{k?.label ?? "Aset"}</small></span><span className="r"><strong>{m(rupiah(v))}</strong>{g ? <small className={g.pct >= 0 ? "up" : "dn"}>{g.pct >= 0 ? "+" : "−"}{Math.abs(g.pct).toFixed(1).replace(".", ",")}%</small> : null}</span></Btn>; })}</div> : <Btn type="button" className="dpx-gl-card dpx-gl-empty" onClick={() => ctx.open({ k: "asset-new" })}><b>Belum ada aset</b><span>Ketuk untuk menambah emas, saham, atau lainnya.</span></Btn>}
    </> : null}
    <Btn type="button" className="dpx-gl-card dpx-dt-more" onClick={() => nav.go("/kekayaan?bagian=saham")}><b>Saham, kewajiban &amp; detail lain</b><small>Buka tampilan lengkap</small></Btn>
  </div></Sky></div>;
}
