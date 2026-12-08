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
      <Btn type="button" className="dpx-dk dpx-gh-ib dpx-gh-fire" onClick={() => ctx.open({ k: "streak" })} aria-label={`Streak ${streak} hari`}><Ic n="flame" />{streak}</Btn>
      <Btn type="button" className="dpx-dk dpx-gh-ib" onClick={ctx.onOpenNotifications} aria-label={`Notifikasi${ctx.unread ? `, ${ctx.unread} belum dibaca` : ""}`}><Wiggle active={ctx.unread > 0}><Ic n="bell" /></Wiggle>{ctx.unread ? <span className="dpx-gh-bd">{ctx.unread > 9 ? "9+" : ctx.unread}</span> : null}</Btn>
    </div>
    {children}
    <div className="dpx-gl dpx-gh-card">
      <div className="dpx-gh-hi">{greeting(now)}, {(profile.name || profile.email || "").split(/[ @]/)[0]}.</div>
      <div className="dpx-gh-lb">{fin.scope === "business" ? "Saldo bisnis" : fin.scope === "personal" ? "Kekayaan pribadi" : "Total kekayaan"}
        <Btn type="button" className="dpx-gh-eye" onClick={ctx.onToggleVisible} aria-label={v ? "Sembunyikan angka" : "Tampilkan angka"} aria-pressed={!v}><Ic n={v ? "eye" : "eyeoff"} size="sm" /></Btn></div>
      <div className="dpx-gh-big"><small>Rp</small>{v ? <>{wealth.total < 0 ? "−" : ""}<AnimatedNumber value={Math.abs(wealth.total)} /></> : "•••••••"}</div>
      {v && since !== null ? <div className="dpx-gh-s"><b>{since >= 0 ? "▲ +" : "▼ −"}{rupiah(Math.abs(since))}</b> sejak akhir bulan lalu</div> : null}
      <Btn type="button" className="dpx-gh-strip" onClick={() => nav.go("/ringkasan")} aria-label="Ringkasan bulan ini, buka laporan">
        <div><small>Masuk</small><b className="in">{m(short(tin))}</b></div>
        <div><small>Keluar</small><b className="out">{m(short(tout))}</b></div>
        <div><small>Sisa bulan ini</small><b>{m(`${rest < 0 ? "−" : ""}${short(rest)}`)}</b></div>
      </Btn>
    </div>
  </div>;
}

export function GlassHomeBody({ ctx, now, review, recent, budget, onNews, onAll }: { onNews: () => void; onAll: () => void; ctx: FinCtx; now: Date; review: number; recent: Entry[]; budget: { name: string; percent: number; left: number } | null }) {
  const { fin, nav } = ctx; const v = ctx.visible; const m = (s: string) => (v ? s : "•••••");
  const bills = useMemo(() => billsFor(fin.state.bills, now).filter((b) => b.status !== "paid").slice(0, 2), [fin.state.bills]);   // eslint-disable-line react-hooks/exhaustive-deps
  const mapCount = useMemo(() => fin.entries.filter((e) => e.place).length, [fin.entries]);
  const attn = [
    ...(review ? [{ k: "rv", icon: "receipt" as IconName, tone: "#E3E7F1", t: `${review} perlu ditinjau`, s: "Dari email · cek sebelum masuk catatan", v: "", go: "/tinjau" }] : []),
    ...bills.map((b) => ({ k: b.bill.id, icon: "flash" as IconName, tone: "#F7E2D6", t: b.bill.name, s: `${b.due.toLocaleDateString("id-ID", { day: "numeric", month: "short" })} · ${b.status === "late" ? "terlambat" : b.daysLeft === 0 ? "hari ini" : `${b.daysLeft} hari lagi`}`, v: rupiah(b.bill.amount), go: "/kalender" })),
  ];
  const ring = budget ? Math.min(100, Math.round(budget.percent)) : 0, C = 2 * Math.PI * 29;
  return <>
    <div className="dpx-gh-grid">{GRID.map((g) => <Btn key={g.label} type="button" className="dpx-gl dpx-tg" onClick={() => (g.path === "#berita" ? onNews() : nav.go(g.path))}><img src={payAsset(g.icon)} alt="" />{g.label}</Btn>)}</div>
    <Btn type="button" className="dpx-gl dpx-gh-all" onClick={onAll}>Semua menu<Ic n="chev" size="sm" /></Btn>
    {attn.length ? <><div className="dpx-gh-sec"><h2>Perlu perhatian</h2><Btn type="button" className="dpx-gl dpx-gh-ar" aria-label="Lihat semua" onClick={() => nav.go("/kalender")}><Ic n="chev" size="sm" /></Btn></div>
      <div className="dpx-gl dpx-gh-list">{attn.map((a) => <Btn key={a.k} type="button" className="dpx-gh-rw" onClick={() => nav.go(a.go)}><span className="t" style={{ background: a.tone }}><Ic n={a.icon} /></span><span className="m"><b>{a.t}</b><small>{a.s}</small></span>{a.v ? <span className="v">{m(a.v)}</span> : null}</Btn>)}</div></> : null}
    <div className="dpx-gh-pair">
      <Btn type="button" className="dpx-gl dpx-gh-tile" onClick={() => nav.go("/peta")} aria-label="Buka peta pengeluaran"><svg aria-hidden="true" viewBox="0 0 170 124" preserveAspectRatio="xMidYMid slice"><rect width="170" height="124" fill="#F0E9DB" /><path d="M122 0h48v124h-32z" fill="#B7D8E0" /><path d="M0 40L170 22M0 92L170 74M44 0L64 124M96 0L88 124" stroke="#fff" strokeWidth="7" fill="none" /><rect x="8" y="96" width="30" height="20" rx="6" fill="#D6E4C8" /></svg><span className="p" style={{ left: 24, top: 22 }}><Ic n="cup" /></span><span className="p" style={{ left: 84, top: 50, animationDelay: ".65s" }}><Ic n="bag" /></span><span className="dpx-gl cap">{mapCount ? `Peta · ${mapCount} tempat` : "Peta pengeluaran"}</span></Btn>
      <Btn type="button" className="dpx-gl dpx-gh-tile ring" onClick={() => nav.go("/rencana")} aria-label="Anggaran">
        <svg viewBox="0 0 72 72" width="66" height="66" role="img" aria-label={`${ring} persen terpakai`}><circle cx="36" cy="36" r="29" fill="none" stroke="rgba(27,26,23,.09)" strokeWidth="7" /><motion.circle cx="36" cy="36" r="29" fill="none" stroke="#B8441F" strokeWidth="7" strokeLinecap="round" strokeDasharray={C} initial={{ strokeDashoffset: C }} animate={{ strokeDashoffset: C * (1 - ring / 100) }} transition={{ duration: 1.1, delay: 0.3 }} transform="rotate(-90 36 36)" /><text x="36" y="41" textAnchor="middle" fontSize="15" fontWeight="800" fill="#1B1A17">{budget ? `${ring}%` : "—"}</text></svg>
        <b>{budget?.name ?? "Atur anggaran"}</b><small>{budget ? `Sisa ${m(short(budget.left))}` : "Belum ada"}</small></Btn>
    </div>
    <div className="dpx-gh-sec"><h2>Terbaru</h2><Btn type="button" className="dpx-gl dpx-gh-ar" aria-label="Lihat semua transaksi" onClick={() => nav.go("/riwayat")}><Ic n="chev" size="sm" /></Btn></div>
    <div className="dpx-gl dpx-gh-list">{recent.length ? recent.slice(0, 4).map((e) => { const c = catOf(fin.state, e.categoryId); return <Btn key={e.id} type="button" className="dpx-gh-rw" onClick={() => ctx.open({ k: "entry", id: e.id })}><span className={`t dpx-c-${c.tone}`}><Ic n={c.icon as IconName} /></span><span className="m"><b>{e.note || c.name}</b><small>{c.name} · {new Date(e.at).toLocaleDateString("id-ID", { day: "numeric", month: "short" })}</small></span><span className={`v ${e.kind === "in" ? "in" : ""}`}>{m(`${e.kind === "in" ? "+" : e.kind === "out" ? "−" : ""}${rupiah(e.amount)}`)}</span></Btn>; }) : <div className="dpx-gh-empty">Belum ada catatan. Ketuk + untuk mulai.</div>}</div>
  </>;
}
