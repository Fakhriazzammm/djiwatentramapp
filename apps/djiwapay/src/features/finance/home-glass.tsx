import { useEffect, useMemo, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { AnimatedNumber, Avatar, Btn, Ic, Wiggle, payAsset, spring, type DayPart, type IconName } from "../shell/dpx-ui";
import type { Nav } from "../shell/dpx-pages";
import { greeting, rupiah } from "../../lib/djiwa-pay-format";
import { billsFor } from "../../lib/finance/kelola";
import { catOf } from "./fin-sheets";
import type { FinCtx } from "./fin-pages";
import type { Entry } from "../../lib/finance/types";
import { SCOPES } from "../../lib/finance/scope";
import { getGoogle, importSources } from "../../lib/finance/integrations";
import "./home-glass.css";

export const SCENE_ORDER: DayPart[] = ["pagi", "siang", "sore", "malam"];
const GRID: { label: string; icon: IconName; path: string }[] = [
  { label: "Laporan", icon: "chart", path: "/ringkasan" }, { label: "Peta", icon: "grid", path: "/peta" }, { label: "Kalender", icon: "cal", path: "/kalender" }, { label: "Tujuan", icon: "target", path: "/tujuan" },
  { label: "Kesehatan", icon: "heart", path: "/kesehatan" }, { label: "Tagihan", icon: "receipt", path: "/hutang" }, { label: "Berita", icon: "book", path: "#berita" }, { label: "Integrasi", icon: "link", path: "/integrasi" },
];
const short = (n: number) => (Math.abs(n) >= 1_000_000 ? `${(n / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })}jt` : rupiah(n));

export function GlassHero({ ctx, now, scene, wealth, since, tin, tout, streak, children }: { ctx: FinCtx; now: Date; scene: DayPart; wealth: { total: number; cash: number; assets: number; liabilities: number }; since: number | null; tin: number; tout: number; streak: number; children?: ReactNode }) {
  const { fin, nav, profile } = ctx; const v = ctx.visible; const m = (s: string) => (v ? s : "•••••");
  const scopeName = SCOPES.find((s) => s[0] === fin.scope)?.[1] ?? "Semua";
  const rest = tin - tout;
  const [menu, setMenu] = useState(false);
  const [boxes, setBoxes] = useState<{ id: string; email: string }[]>([]);
  useEffect(() => { if (!menu) return; let live = true; void getGoogle().then((g) => { if (live) setBoxes(importSources(g).map((x) => ({ id: x.id ?? "main", email: x.email }))); }).catch(() => undefined); return () => { live = false; }; }, [menu]);
  const pick = (id: string) => { setMenu(false); fin.setScope(id as typeof fin.scope); };
  const pickBox = (id: string) => { setMenu(false); fin.setMailbox(id); };
  const boxLabel = fin.mailbox === "all" ? null : (boxes.find((b) => b.id === fin.mailbox)?.email ?? (fin.mailbox === "main" ? "Akun utama" : "Email")).split("@")[0];
  return <div className="dpx-gh">
    <div className="dpx-gh-top">
      <div className="dpx-gh-sw">
        <Btn type="button" className="dpx-dk dpx-gh-scope" onClick={() => setMenu((o) => !o)} aria-haspopup="menu" aria-expanded={menu} aria-label="Ganti sumber"><span className="dpx-gh-av"><Avatar url={profile.photo_url} initial={(profile.name || profile.email || "?")[0]?.toUpperCase() ?? ""} /></span>{scopeName}{boxLabel ? <em className="bx">{boxLabel}</em> : null}<Ic n="chev" size="sm" /></Btn>
        {menu ? <><div className="dpx-gh-bk" onClick={() => setMenu(false)} />
          <div className="dpx-gh-menu" role="menu">
            {SCOPES.map((o) => <Btn key={o[0]} type="button" role="menuitemradio" aria-checked={fin.scope === o[0]} className={fin.scope === o[0] ? "on" : ""} onClick={() => pick(o[0])}>{o[1]}{fin.scope === o[0] ? <Ic n="check" size="sm" /> : null}</Btn>)}
            {boxes.length ? <><div className="lbl">Sumber email</div>
              <Btn type="button" role="menuitemradio" aria-checked={fin.mailbox === "all"} className={fin.mailbox === "all" ? "on" : ""} onClick={() => pickBox("all")}>Semua email{fin.mailbox === "all" ? <Ic n="check" size="sm" /> : null}</Btn>
              {boxes.map((b) => <Btn key={b.id} type="button" role="menuitemradio" aria-checked={fin.mailbox === b.id} className={fin.mailbox === b.id ? "on" : ""} onClick={() => pickBox(b.id)}><span className="em">{b.email}</span>{fin.mailbox === b.id ? <Ic n="check" size="sm" /> : null}</Btn>)}</> : null}
            <Btn type="button" role="menuitem" className="alt" onClick={() => { setMenu(false); nav.go("/akun"); }}>Akun saya</Btn>
          </div></> : null}
      </div>
      <div style={{ flex: 1 }} />
      <Btn type="button" className="dpx-dk dpx-gh-ib" onClick={ctx.onOpenNotifications} aria-label={`Notifikasi${ctx.unread ? `, ${ctx.unread} belum dibaca` : ""}`}><Wiggle active={ctx.unread > 0}><Ic n="bell" /></Wiggle>{ctx.unread ? <span className="dpx-gh-bd">{ctx.unread > 9 ? "9+" : ctx.unread}</span> : null}</Btn>
    </div>
    {children}
    <div className="dpx-gl dpx-gh-card">
      <div className="dpx-gh-hi">{greeting(now)}, {(profile.name || profile.email || "").split(/[ @]/)[0]}.
        <Btn type="button" className="dpx-gh-eye" onClick={ctx.onToggleVisible} aria-label={v ? "Sembunyikan angka" : "Tampilkan angka"} aria-pressed={!v}><Ic n={v ? "eye" : "eyeoff"} size="sm" /></Btn></div>
      <div className="dpx-gh-big" aria-label={fin.scope === "business" ? "Saldo bisnis" : fin.scope === "personal" ? "Kekayaan pribadi" : "Total kekayaan"}><small>Rp</small>{v ? <>{wealth.total < 0 ? "−" : ""}<AnimatedNumber value={Math.abs(wealth.total)} /></> : "•••••••"}</div>
      {v && since !== null ? <div className="dpx-gh-s"><b>{since >= 0 ? "▲ " : "▼ −"}{rupiah(Math.abs(since))}</b> sejak bulan lalu</div> : null}
      <Btn type="button" className="dpx-gh-strip" onClick={() => nav.go("/ringkasan")} aria-label="Ringkasan bulan ini, buka laporan">
        <div><small>Masuk</small><b className="in">{m(rupiah(tin))}</b></div>
        <div><small>Keluar</small><b className="out">{m(rupiah(tout))}</b></div>
        <div><small>Sisa</small><b>{m(`${rest < 0 ? "−" : ""}${rupiah(Math.abs(rest))}`)}</b></div>
      </Btn>
    </div>
  </div>;
}

export function GlassHomeBody({ ctx, now, review, recent, onAll }: { onNews: () => void; onAll: () => void; ctx: FinCtx; now: Date; review: number; recent: Entry[]; budget: { name: string; percent: number; left: number } | null }) {
  const { fin, nav } = ctx; const v = ctx.visible; const m = (s: string) => (v ? s : "•••••");
  const bill = useMemo(() => billsFor(fin.state.bills, now).filter((b) => b.status !== "paid")[0], [fin.state.bills]);   // eslint-disable-line react-hooks/exhaustive-deps
  const tiles: { label: string; icon: IconName; run: () => void }[] = [
    { label: "Laporan", icon: "chart", run: () => nav.go("/ringkasan") }, { label: "Peta", icon: "grid", run: () => nav.go("/peta") },
    { label: "Tujuan", icon: "target", run: () => nav.go("/tujuan") }, { label: "Menu", icon: "link", run: onAll },
  ];
  return <>
    <div className="dpx-gh-grid">{tiles.map((g) => <Btn key={g.label} type="button" className="dpx-gl dpx-tg" onClick={g.run}><img src={payAsset(g.icon)} alt="" />{g.label}</Btn>)}</div>
    {review ? <Btn type="button" className="dpx-gl dpx-gh-note" onClick={() => nav.go("/tinjau")}><span className="t" style={{ background: "#E3E7F1" }}><Ic n="receipt" /></span><span className="m"><b>{review} perlu ditinjau</b><small>Dari email · cek sebelum masuk catatan</small></span><span className="go">Tinjau</span></Btn> : null}
    {bill ? <Btn type="button" className="dpx-gl dpx-gh-note" onClick={() => nav.go("/kalender")}><span className="t" style={{ background: "#F7E2D6" }}><Ic n="flash" /></span><span className="m"><b>{bill.bill.name}</b><small>{bill.status === "late" ? "Terlambat" : bill.daysLeft === 0 ? "Jatuh tempo hari ini" : `${bill.daysLeft} hari lagi`} · {m(rupiah(bill.bill.amount))}</small></span><span className="go dk">Bayar</span></Btn> : null}
    <div className="dpx-gh-sec"><h2>Terbaru</h2><Btn type="button" className="dpx-gl dpx-gh-ar" aria-label="Lihat semua transaksi" onClick={() => nav.go("/riwayat")}><Ic n="chev" size="sm" /></Btn></div>
    <div className="dpx-gl dpx-gh-list">{recent.length ? recent.slice(0, 3).map((e) => { const c = catOf(fin.state, e.categoryId); return <Btn key={e.id} type="button" className="dpx-gh-rw" onClick={() => ctx.open({ k: "entry", id: e.id })}><span className={`t dpx-c-${c.tone}`}><Ic n={c.icon as IconName} /></span><span className="m"><b>{e.note || c.name}</b><small>{c.name} · {new Date(e.at).toLocaleDateString("id-ID", { day: "numeric", month: "short" })}</small></span><span className={`v ${e.kind === "in" ? "in" : ""}`}>{m(`${e.kind === "in" ? "+" : e.kind === "out" ? "−" : ""}${rupiah(e.amount)}`)}</span></Btn>; }) : <div className="dpx-gh-empty">Belum ada catatan. Ketuk + untuk mulai.</div>}</div>
  </>;
}
