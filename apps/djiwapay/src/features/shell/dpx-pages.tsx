import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Avatar, payAsset, AnimatedNumber, Bar, Btn, Chev, Header, I3, IconSwap, Ic, Reveal, Row, Seg, Sheet, Sky, SuccessMark, Wiggle, ease, serviceIcon, serviceTone, spring, type IconName } from "./dpx-ui";
import { dayLabel, firstName, formatDateTime, formatTime, greeting, rupiah, signedRupiah, transactionTitle, transactionVisual } from "../../lib/djiwa-pay-format";
import { heatLevel, monthLabel, summarizeMonth, summaryCategory } from "../../lib/djiwa-pay-summary";
import { paymentMethodLabel, transactionMethodLine, type WalletNotification, type WalletTransaction } from "../../lib/wallet-adapter";
import { walletQuickActionState } from "../../lib/djiwa-pay-availability";
import { logout, type CustomerProfile } from "../../lib/identity-adapter";
import { ResetSheet } from "./reset-sheet";

export const SERVICE_LIST = [
  ["pulsa", "Pulsa", "Semua operator"], ["data", "Paket Data", "Internet & kuota"], ["pln-token", "Token PLN", "Listrik prabayar"],
  ["pln-bill", "Tagihan PLN", "Listrik bulanan"], ["pdam", "PDAM", "Tagihan air"], ["bpjs", "BPJS", "Kesehatan"],
  ["tv", "TV & Streaming", "Langganan"], ["game", "Voucher Game", "Top up game"], ["multifinance", "Cicilan", "Pembiayaan"], ["etoll", "E-Wallet & e-Toll", "DANA, OVO, GoPay"],
] as const;
const COMING_SOON = new Set(["bpjs", "tv", "multifinance"]);
const toneForVisual = (tone: string) => tone;

export type Nav = { go: (path: string) => void; openService: (key: string, label: string) => void; openSheet: (name: "pay" | "all" | "card" | "soon") => void };

/* ---------- small pieces ---------- */
function SkeletonBlock({ h, w }: { h: number; w?: number | string }) { return <div className="dpx-skel" style={{ height: h, width: w }} />; }

export function TxRow({ entry, onOpen, i = 0 }: { entry: WalletTransaction; onOpen: (id: string) => void; i?: number }) {
  const v = transactionVisual(entry);
  const pending = entry.status !== "success" && entry.status !== "completed";
  return <Btn type="button" className="dpx-row" onClick={() => onOpen(String(entry.id))} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: Math.min(i, 10) * 0.045 }} whileTap={{ scale: 0.985, backgroundColor: "rgba(45,36,29,.04)" }}>
    <span className={`dpx-cat dpx-c-${toneForVisual(v.tone)}`}><Ic n={v.icon as IconName} /></span>
    <span className="dpx-main"><b>{transactionTitle(entry)}</b><span>{transactionMethodLine(entry)}</span></span>
    <span className="dpx-trail"><b className={entry.direction === "credit" ? "dpx-in" : ""}>{entry.direct ? rupiah(entry.amount) : signedRupiah(entry.amount, entry.direction)}</b>{pending ? <span className="dpx-tag dpx-warn">Diproses</span> : formatTime(entry.created_at)}</span>
  </Btn>;
}

const TAB_PATH: Record<string, string> = { home: "M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10M10 19.5v-5h4v5", report: "M4 20V10M10 20V4M16 20v-7M3 20h18", budget: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z", wallet: "M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M3 7.5h18v12H3zM16.5 13.5h2" };
export function TabBar({ active, go, openPay }: { active: "home" | "report" | "budget" | "history" | "wallet" | null; go: (path: string) => void; openPay: () => void }) {
  const items = [["home", "Beranda", "/", "navigation-home"], ["report", "Laporan", "/ringkasan", "sales-report"], ["budget", "Rencana", "/rencana", "plan-target"], ["wallet", "Kekayaan", "/kekayaan", "navigation-wallet"]] as const;
  return <motion.nav className="dpx-tabbar" aria-label="Navigasi utama" initial={{ y: 90, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...spring, delay: 0.05 }}>
    {items.map(([key, label, path, icon]) => <Btn key={key} type="button" className={`dpx-tb ${active === key ? "dpx-on" : ""}`} aria-current={active === key ? "page" : undefined} onClick={() => go(path)}>{active === key ? <motion.span layoutId="dpx-tabpill" className="dpx-tabpill" transition={spring} /> : null}<motion.span style={{ display: "grid" }} animate={{ scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 500, damping: 18 }}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={TAB_PATH[key] ?? ""} /></svg></motion.span><span>{label}</span></Btn>)}
    <Btn type="button" className="dpx-fab" onClick={openPay} aria-label="Catat transaksi" initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 300, damping: 16, delay: 0.1 }} whileHover={{ scale: 1.06 }} whileTap={{ scale: 0.88, rotate: -6 }}><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg><span>Catat</span></Btn>
  </motion.nav>;
}

export function ComingSoonSheet({ title = "Segera hadir", message, onClose }: { title?: string; message: string; onClose: () => void }) {
  return <Sheet title={title} onClose={onClose}>
    <div className="dpx-center" style={{ padding: "6px 0 4px" }}><I3 name="customer-benefit-wallet" px={110} style={{ margin: "0 auto" }} /><p className="dpx-sub" style={{ maxWidth: 280, margin: "10px auto 0", fontSize: 14.5 }}>{message}</p></div>
    <Btn type="button" className="dpx-btn" onClick={onClose}>Mengerti</Btn>
  </Sheet>;
}

export function CardSheet({ onClose }: { onClose: () => void }) {
  return <Sheet title="Kartu Djiwa" onClose={onClose}>
    <div className="dpx-center" style={{ padding: "6px 0 4px" }}><img src={payAsset("card")} width={132} height={132} alt="" style={{ margin: "0 auto" }} /><b style={{ fontSize: 20, display: "block", marginTop: 8 }}>Segera hadir</b><p className="dpx-sub" style={{ maxWidth: 270, margin: "6px auto 0" }}>Kartu virtual untuk belanja online dan langganan, terhubung ke saldo Djiwa Pay.</p></div>
    <Btn type="button" className="dpx-btn" onClick={onClose}>Mengerti</Btn>
  </Sheet>;
}

export function PaySheet({ nav, onClose, withdrawSupported }: { nav: Nav; onClose: () => void; withdrawSupported: boolean }) {
  const go = (path: string) => { onClose(); nav.go(path); };
  const actions: [string, string, string, string, boolean][] = [["send", "Kirim", "/wallet/transfer", "send.webp", true], ["receive", "Terima", "/wallet/receive", "receive.webp", true], ["topup", "Isi saldo", "/wallet/topup", "topup.webp", true], ["withdraw", "Tarik", "", "withdraw.webp", withdrawSupported]];
  return <Sheet title="Mau bayar apa?" onClose={onClose}>
    <Btn type="button" className="dpx-btn" style={{ marginTop: 4, minHeight: 68, justifyContent: "flex-start", gap: 14, paddingLeft: 12 }} onClick={() => go("/wallet/transfer?mode=scan")}>
      <span className="dpx-av" style={{ width: 46, height: 46, background: "rgba(255,255,255,.16)", color: "#fff", boxShadow: "none" }}><Ic n="scan" /></span>
      <span style={{ textAlign: "left" }}><b style={{ display: "block" }}>Scan QR</b><span style={{ fontWeight: 400, fontSize: 13, opacity: 0.75 }}>QR Djiwa Pay</span></span>
    </Btn>
    <div className="dpx-tile3" style={{ gridTemplateColumns: "repeat(4,1fr)", gap: 6, marginTop: 16 }}>
      {actions.map(([key, label, path, asset, ok]) => <Btn key={key} type="button" className="dpx-q" disabled={!ok} style={ok ? undefined : { opacity: 0.55 }} onClick={() => ok && go(path)} aria-label={ok ? label : `${label}, segera hadir`}>
        <span className="dpx-qi" style={{ background: "var(--group)", width: 64, height: 64, borderRadius: 22, display: "grid", placeItems: "center" }}><img src={payAsset(asset)} width={40} height={40} alt="" /></span>{label}{ok ? null : <span className="dpx-tag" style={{ marginTop: -4 }}>Segera</span>}
      </Btn>)}
    </div>
    <div className="dpx-group dpx-flush" style={{ marginTop: 14 }}>
      <Row icon="receipt" tone="blue" title="Bayar tagihan & isi pulsa" sub="PLN, PDAM, pulsa, data, game" onClick={() => go("/layanan")} />
      <Row i3="order-receipt" title="Lihat riwayat" sub="Semua transaksi saldo" onClick={() => go("/riwayat")} />
    </div>
  </Sheet>;
}

export function AllServicesSheet({ nav, onClose }: { nav: Nav; onClose: () => void }) {
  return <Sheet title="Semua layanan" onClose={onClose}>
    <p className="dpx-sub" style={{ margin: "-6px 4px 12px" }}>Pilih layanan yang ingin dibayar dengan saldo Djiwa Pay.</p>
    <div className="dpx-tile3" style={{ gap: 8 }}>
      {SERVICE_LIST.map(([key, label]) => <Btn key={key} type="button" className="dpx-q" style={{ padding: "10px 0", background: "var(--group)", borderRadius: 22 }} onClick={() => { onClose(); nav.openService(key, label); }}>
        <span className={`dpx-qi dpx-c-${serviceTone[key]}`} style={{ width: 52, height: 52, borderRadius: 18, display: "grid", placeItems: "center" }}><Ic n={serviceIcon[key]} size="lg" /></span>
        <b style={{ fontSize: 13 }}>{label}</b>{COMING_SOON.has(key) ? <span className="dpx-tag" style={{ marginTop: -4 }}>Segera</span> : null}
      </Btn>)}
    </div>
  </Sheet>;
}

/* ---------- Bayar: hero saldo, hero aksi, aksi cepat, layanan ---------- */
type HubProps = {
  nav: Nav; focusSearch: boolean; recentNumbers: string[];
  /** Djiwa Pay wallet, shown the way the saldo page shows it. */
  balance?: number; incoming?: number; outgoing?: number; blocked?: boolean;
  visible?: boolean; onToggleVisible?: () => void;
  /** Opens the top up sheet, optionally with a preset amount already chosen. */
  onTopup?: (amount?: number) => void;
  transactions?: WalletTransaction[]; onOpenTx?: (id: string) => void;
  unread?: number; onOpenNotifications?: () => void;
};

export function ServicesTab({ nav, focusSearch, recentNumbers, balance = 0, incoming = 0, outgoing = 0, blocked = false, visible = true, onToggleVisible, onTopup, transactions = [], onOpenTx, unread = 0, onOpenNotifications }: HubProps) {
  const [q, setQ] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusSearch) ref.current?.focus(); }, [focusSearch]);
  const term = q.trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  const list = SERVICE_LIST.filter(([, label, desc]) => !term || `${label} ${desc}`.toLowerCase().includes(term));
  const servicesRef = useRef<HTMLDivElement>(null);
  const toServices = () => servicesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  const openTopup = (value?: number) => (onTopup ? onTopup(value) : nav.go("/wallet/topup"));
  const quick: { icon: string; label: string; run: () => void }[] = [
    { icon: "send", label: "Kirim saldo", run: () => nav.go("/wallet/transfer") },
    { icon: "receive", label: "Terima", run: () => nav.go("/wallet/receive") },
    { icon: "scan-qr", label: "Scan QR", run: () => nav.go("/wallet/transfer?mode=scan") },
    { icon: "bills", label: "Bayar & beli", run: toServices },
  ];
  const recent = transactions.slice(0, 3);
  /** Nama pendek supaya label tetap satu baris di kisi 4 kolom. */
  const shortLabel: Record<string, string> = { tv: "TV", etoll: "E-Wallet", game: "Voucher" };
  return <div className="dpx-page"><Sky><div className="dpx-pad">
    <div className="dpx-hdr" style={{ paddingTop: 0 }}><h1 className="dpx-page-title" style={{ flex: 1 }}>Bayar</h1>
      {onOpenNotifications ? <Btn type="button" className="dpx-rb" onClick={onOpenNotifications} aria-label={`Notifikasi${unread ? `, ${unread} belum dibaca` : ""}`}><Ic n="bell" />{unread ? <span className="dpx-bd">{unread > 9 ? "9+" : unread}</span> : null}</Btn> : null}
    </div>
    <motion.section className="dpx-bay-hero" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring} aria-label="Saldo Djiwa Pay">
      <div className="dpx-bay-ctx"><span>Saldo Djiwa Pay</span><span className={`dpx-tag ${blocked ? "dpx-warn" : "dpx-ok"}`}>{blocked ? "Diblokir" : "Aktif"}</span></div>
      <div className="dpx-bay-amt">
        <span className="dpx-display"><small>Rp</small>{visible ? <AnimatedNumber value={balance} /> : "•••••••"}</span>
        <Btn type="button" className="dpx-bay-eye" onClick={onToggleVisible} aria-label={visible ? "Sembunyikan saldo" : "Tampilkan saldo"} aria-pressed={!visible}><Ic n={visible ? "eye" : "eyeoff"} size="sm" /></Btn>
      </div>
      <div className="dpx-bay-meta">
        <span>Masuk <b className="dpx-up">{visible ? rupiah(incoming) : "•••••"}</b></span><i />
        <span>Keluar <b>{visible ? rupiah(outgoing) : "•••••"}</b></span>
      </div>
    </motion.section>

    <motion.section className="dpx-bay-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.05 }} aria-label="Isi saldo">
      <img className="dpx-bay-art" src={payAsset("topup")} alt="" width={74} height={74} />
      <div className="dpx-bay-copy"><small>Isi saldo</small><h3>Pilih nominal, lalu bayar QRIS</h3><p>Saldo masuk otomatis setelah pembayaran terkonfirmasi.</p></div>
      <div className="dpx-bay-chips">{[25000, 50000, 100000].map((value) => <Btn key={value} type="button" className="dpx-bay-chip" whileTap={{ scale: 0.94 }} onClick={() => openTopup(value)}>{rupiah(value)}</Btn>)}</div>
      <Btn type="button" className="dpx-btn" onClick={() => openTopup()}>Isi saldo</Btn>
    </motion.section>

    <div className="dpx-glabel">Aksi cepat</div>
    <div className="dpx-bay-quick">{quick.map((a, i) => <Btn key={a.label} type="button" className="dpx-q" initial={{ opacity: 0, scale: 0.88 }} animate={{ opacity: 1, scale: 1 }} transition={{ ...spring, delay: 0.03 * i }} whileTap={{ scale: 0.93 }} onClick={a.run}><span className="dpx-bay-qi"><img src={payAsset(a.icon)} alt="" width={30} height={30} /></span><span>{a.label}</span></Btn>)}</div>

    <div ref={servicesRef} style={{ scrollMarginTop: 10 }} />
    <div className="dpx-glabel">Layanan &amp; tagihan</div>
    <label className="dpx-search"><Ic n="search" size="sm" /><input ref={ref} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari layanan atau nomor" aria-label="Cari layanan atau nomor" inputMode="search" /></label>
    {digits.length >= 8 ? <div className="dpx-group dpx-flush" style={{ marginTop: 12 }}><Row icon="phone" tone="blue" title={`Isi pulsa ke ${q.trim()}`} sub="Pilih operator dan nominal" onClick={() => nav.openService("pulsa", "Pulsa")} /><Row icon="wifi" tone="violet" title={`Beli paket data ke ${q.trim()}`} sub="Internet & kuota" onClick={() => nav.openService("data", "Paket Data")} /></div> : null}
    {list.length === 0 ? <div className="dpx-empty"><I3 name="restaurant-cafe" px={112} /><b>Tidak ada hasil</b><p>Coba kata kunci lain, misalnya “pdam” atau “e-toll”.</p></div> :
      <div className="dpx-bay-quick">{list.map(([key, label], idx) => <Btn key={key} type="button" className="dpx-q" initial={{ opacity: 0, scale: 0.88 }} animate={{ opacity: 1, scale: 1 }} transition={{ ...spring, delay: idx * 0.03 }} whileTap={{ scale: 0.93 }} onClick={() => nav.openService(key, label)}><span className="dpx-bay-qi"><img src={payAsset(serviceIcon[key])} alt="" width={30} height={30} /></span><span>{shortLabel[key] ?? label}</span>{COMING_SOON.has(key) ? <span className="dpx-tag" style={{ marginTop: -4 }}>Segera</span> : null}</Btn>)}</div>}
    {recentNumbers.length ? <><div className="dpx-glabel">Nomor terakhir dipakai</div><div className="dpx-group dpx-flush">{recentNumbers.slice(0, 5).map((n) => <Row key={n} icon="phone" tone="blue" title={n} sub="Pulsa & data" trail="Beli lagi" chev={false} onClick={() => nav.openService("pulsa", "Pulsa")} />)}</div></> : null}

    {recent.length ? <><div className="dpx-glabel">Transaksi terakhir<Btn type="button" onClick={() => nav.go("/riwayat")}>Lihat semua</Btn></div>
      <div className="dpx-group dpx-white dpx-flush">{recent.map((entry, i) => <TxRow key={entry.id} entry={entry} i={i} onOpen={(id) => (onOpenTx ? onOpenTx(id) : nav.go("/riwayat"))} />)}</div></> : null}

    <div className="dpx-group dpx-bay-promo"><img src={payAsset("gift")} alt="" width={44} height={44} /><div><b>Saldo +Rp1.000 tiap transaksi</b><span>Bayar PPOB dengan Djiwa Pay, reward masuk setelah transaksi berhasil.</span></div></div>
  </div></Sky></div>;
}

/* ---------- Riwayat ---------- */
type Seg = "all" | "credit" | "debit" | "transfer";
const PERIODS = ["Hari ini", "7 hari terakhir", "Bulan ini", "Bulan lalu", "3 bulan terakhir", "Semua waktu"] as const;
type Period = typeof PERIODS[number];
function inPeriod(value: string, period: Period, now = new Date()) {
  if (period === "Semua waktu") return true;
  const d = new Date(value); if (Number.isNaN(d.getTime())) return false;
  const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (period === "Hari ini") return d.getTime() >= sod;
  if (period === "7 hari terakhir") return d.getTime() >= sod - 6 * 86400000;
  if (period === "Bulan ini") return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  if (period === "Bulan lalu") { const p = new Date(now.getFullYear(), now.getMonth() - 1, 1); return d.getFullYear() === p.getFullYear() && d.getMonth() === p.getMonth(); }
  return d.getTime() >= new Date(now.getFullYear(), now.getMonth() - 2, 1).getTime();
}
export function TxnSheet({ entry, onClose, onHelp }: { entry: WalletTransaction; onClose: () => void; onHelp: () => void }) {
  const [copied, setCopied] = useState(false);
  const v = transactionVisual(entry);
  const id = String(entry.transfer_id ?? entry.id);
  const done = entry.status === "success" || entry.status === "completed";
  const rows: [string, string][] = [["Waktu", formatDateTime(entry.created_at)], ["Metode pembayaran", paymentMethodLabel(entry)]];
  if (entry.direct && entry.app) rows.push(["Aplikasi", entry.app]);
  if (entry.counterparty_name) rows.push([entry.direction === "credit" ? "Dari" : "Kepada", entry.counterparty_name]);
  if (entry.counterparty_phone) rows.push(["Nomor HP", entry.counterparty_phone]);
  if (entry.note) rows.push(["Catatan", entry.note]);
  rows.push(["ID transaksi", id]);
  return <Sheet title="Detail transaksi" onClose={onClose}>
    <div className="dpx-center" style={{ margin: "-4px 0 10px" }}><span className={`dpx-cat dpx-c-${v.tone}`} style={{ width: 64, height: 64, margin: "0 auto 8px" }}><Ic n={v.icon as IconName} size="lg" /></span><div className="dpx-money" style={entry.direction === "credit" ? { color: "var(--ok)" } : undefined}>{entry.direct ? rupiah(entry.amount) : signedRupiah(entry.amount, entry.direction)}</div><div className="dpx-sub">{transactionTitle(entry)}</div><div className="dpx-mt8"><span className={`dpx-tag ${done ? "dpx-ok" : "dpx-warn"}`}>{done ? "Selesai" : entry.status}</span></div></div>
    <div className="dpx-group">{rows.map(([k, val]) => <div className="dpx-kv" key={k}><span>{k}</span><b style={k === "ID transaksi" ? { fontFamily: "ui-monospace,monospace", fontSize: 13, wordBreak: "break-all" } : undefined}>{val}</b></div>)}</div>
    <div className="dpx-flex dpx-mt"><Btn type="button" className="dpx-btn dpx-ghost" style={{ margin: 0 }} onClick={() => { void navigator.clipboard?.writeText(id).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1800); }); }}><Ic n={copied ? "check" : "copy"} size="sm" /> {copied ? "ID tersalin" : "Salin ID"}</Btn><Btn type="button" className="dpx-btn dpx-soft" style={{ margin: 0 }} onClick={onHelp}><Ic n="help" size="sm" /> Bantuan</Btn></div>
  </Sheet>;
}

/* ---------- Ringkasan ---------- */
/* ---------- Dompet ---------- */
/* ---------- Akun, notifikasi, bantuan ---------- */
export function AccountPage({ profile, unread, customerHome, onBack, nav, onOpenNotifications, embedded, activeSince, onOpenProfile, onOpenSecurity, onOpenApp }: { profile: CustomerProfile; unread: number; customerHome: string; onBack: () => void; nav: Nav; onOpenNotifications: () => void; embedded: boolean; activeSince?: number; onOpenProfile?: () => void; onOpenSecurity?: () => void; onOpenApp?: () => void }) {
  const [leaving, setLeaving] = useState(false), [resetOpen, setResetOpen] = useState(false);
  const since = activeSince ? new Date(activeSince) : null;
  const days = activeSince ? Math.max(0, Math.floor((Date.now() - activeSince) / 864e5)) : 0;
  return <div className="dpx-page"><Sky><div className="dpx-pad">
    <Header title="Akun" onBack={onBack} />
    <div className="dpx-center" style={{ marginTop: 4 }}><div className="dpx-av" style={{ width: 84, height: 84, fontSize: 32, margin: "0 auto 10px" }}><Avatar url={profile.photo_url} initial={firstName(profile.name, profile.email)[0]?.toUpperCase() ?? ""} /></div><b style={{ fontSize: 22 }}>{profile.name || profile.email || "Pengguna Djiwa Pay"}</b><div className="dpx-sub">{[profile.phone, profile.email].filter(Boolean).join(" · ") || "Akun Djiwa Tentram"}</div><div className="dpx-flex" style={{ justifyContent: "center", marginTop: 8 }}><span className={`dpx-tag ${profile.wallet_status === "blocked" ? "dpx-danger" : "dpx-ok"}`}>{profile.wallet_status === "blocked" ? "Diblokir" : "Aktif"}</span></div>{since ? <div className="dpx-sub" style={{ marginTop: 6 }}>Aktif sejak {since.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })} · {days} hari menggunakan Djiwa Pay</div> : null}</div>
    <div className="dpx-glabel">Akun</div>
    <div className="dpx-group dpx-flush dpx-white"><Row icon="user" tone="blue" title="Data diri" sub="Nama, nomor WhatsApp, email, alamat" onClick={onOpenProfile} /><Row icon="shield" tone="emerald" title="Keamanan & PIN" sub="PIN pembayaran, kata sandi, cara masuk" onClick={onOpenSecurity} /><Row icon="phone" tone="amber" title="Aplikasi & notifikasi" sub="Pasang di layar utama, notifikasi push" onClick={onOpenApp} /><Row icon="link" tone="orange" title="Integrasi Google" sub="Gmail, Calendar, Drive, Sheets, email pembayaran" onClick={() => nav.go("/integrasi")} /></div>
    <div className="dpx-glabel">Preferensi</div>
    <div className="dpx-group dpx-flush dpx-white"><Row icon="bell" tone="amber" title="Notifikasi" sub="Aktivitas saldo & transfer" trail={unread ? <span className="dpx-tag dpx-info">{unread} baru</span> : undefined} onClick={onOpenNotifications} /><Row icon="tag" tone="violet" title="Pengaturan keuangan" sub="Kategori, ekspor, cadangan" onClick={() => nav.go("/pengaturan")} /><Row icon="help" tone="cyan" title="Bantuan" sub="FAQ & keamanan" onClick={() => nav.go("/wallet/help")} /></div>
    {embedded ? null : <><div className="dpx-glabel">Lainnya</div><div className="dpx-group dpx-flush dpx-white"><a className="dpx-row" href={customerHome}><span className="dpx-ico dpx-c-orange" style={{ boxShadow: "none" }}><Ic n="link" /></span><span className="dpx-main"><b>Kembali ke Djiwa Tentram</b><span>Pesan makanan & komunitas</span></span><Chev /></a><a className="dpx-row" href="https://djiwatravel.com"><span className="dpx-ico dpx-c-blue" style={{ boxShadow: "none" }}><Ic n="link" /></span><span className="dpx-main"><b>Kembali ke Djiwa Travel</b><span>Pesan perjalanan & tiket</span></span><Chev /></a></div></>}
    <div className="dpx-glabel">Zona hati-hati</div>
    <div className="dpx-group dpx-flush dpx-white"><Row icon="trash" tone="rose" title="Reset data keuangan" sub="Hapus semua catatan lalu mulai lagi, termasuk impor email" onClick={() => setResetOpen(true)} /></div>
    {embedded ? null : <Btn type="button" className="dpx-btn dpx-ghost" style={{ width: "100%", marginTop: 16, color: "var(--danger, #c0391b)" }} disabled={leaving} onClick={() => { if (window.confirm("Keluar dari Djiwa Pay di perangkat ini?")) { setLeaving(true); void logout(); } }}>{leaving ? "Keluar…" : "Keluar"}</Btn>}
    <p className="dpx-sub dpx-center" style={{ marginTop: 16 }}>Djiwa Pay · Keuangan tertata, tagihan beres</p>
    <AnimatePresence>{resetOpen ? <ResetSheet key="reset" profileId={profile.source_id} onClose={() => setResetOpen(false)} /> : null}</AnimatePresence>
  </div></Sky></div>;
}

const NOTE_LOOK: Record<string, { icon: IconName; tone: string }> = {
  "fin-email": { icon: "receipt", tone: "orange" }, "fin-bill": { icon: "cal", tone: "amber" }, "fin-budget": { icon: "warn", tone: "rose" },
  "fin-debt": { icon: "users", tone: "violet" }, "fin-goal": { icon: "target", tone: "emerald" }, "fin-loan": { icon: "cal", tone: "amber" },
  "fin-find": { icon: "spark", tone: "violet" }, promo: { icon: "book", tone: "violet" },
  topup_completed: { icon: "plus", tone: "emerald" }, manual_credit: { icon: "plus", tone: "emerald" }, order_debit: { icon: "receipt", tone: "orange" },
  wallet_hold: { icon: "clock", tone: "amber" }, wallet_release: { icon: "undo", tone: "emerald" }, wallet_transfer_sent: { icon: "send", tone: "blue" },
  wallet_transfer_received: { icon: "down", tone: "emerald" }, refund: { icon: "undo", tone: "emerald" }, adjustment: { icon: "refresh", tone: "slate" },
};
const noteDay = (iso: string) => { const d = new Date(iso); if (Number.isNaN(d.getTime())) return "Lainnya"; const key = (x: Date) => x.toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" }); const today = new Date(); const yest = new Date(today.getTime() - 864e5); return key(d) === key(today) ? "Hari ini" : key(d) === key(yest) ? "Kemarin" : d.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: key(d).slice(0, 4) === key(today).slice(0, 4) ? undefined : "numeric", timeZone: "Asia/Jakarta" }); };
const cleanTitle = (t: string) => t.replace(/\s*[·•]\s*PAN\b.*$/i, "").replace(/\s+/g, " ").trim();
const REMINDER_TYPES = new Set(["fin-bill", "fin-budget", "fin-debt", "fin-goal", "fin-loan"]);
type NtTab = "notif" | "reminder" | "news";
const NT_EMPTY: Record<NtTab, { icon: IconName; title: string; text: string }> = {
  notif: { icon: "bell", title: "Belum ada notifikasi", text: "Aktivitas saldo, transfer, dan catatan dari email akan muncul di sini." },
  reminder: { icon: "clock", title: "Tidak ada pengingat", text: "Tagihan, anggaran, dan hutang yang mendekati jatuh tempo akan muncul di sini." },
  news: { icon: "book", title: "Belum ada berita", text: "Kabar dan cerita baru akan muncul di sini." },
};
const ntGroups = (list: WalletNotification[]) => { const m = new Map<string, WalletNotification[]>(); for (const n of list) { const k = noteDay(n.created_at); m.set(k, [...(m.get(k) ?? []), n]); } return [...m.entries()]; };
const NT_KIND: Record<string, string> = {
  "fin-find": "Temuan", "fin-bill": "Tagihan", "fin-budget": "Terlampaui", "fin-debt": "Sisa", "fin-goal": "Target", "fin-loan": "Cicilan", promo: "Berita",
  topup_completed: "Pemasukan", manual_credit: "Pemasukan", wallet_transfer_received: "Pemasukan", order_debit: "Pengeluaran",
  wallet_hold: "Ditahan", wallet_release: "Dikembalikan", wallet_transfer_sent: "Pindah dana", refund: "Refund", adjustment: "Penyesuaian",
};
const NT_AMOUNT = /([−+⇄-]?)\s*(Rp\s?[\d][\d.]*(?:,\d+)?)/;
type NoteView = { label?: string; amount?: string; tone?: "in" | "out" | "tf"; detail: string };
/** Amount and kind for the right column. Email activity is "Tercatat dari email · −Rp 1.200"; reminders carry their amount in the sentence. */
const noteView = (n: WalletNotification): NoteView => {
  const msg = n.message.trim();
  const act = /^(.*?)\s*·\s*([−+⇄-])\s*(Rp\s?[\d][\d.]*(?:,\d+)?)\s*$/.exec(msg);
  if (act) {
    const sign = act[2];
    return { label: sign === "⇄" ? "Pindah dana" : sign === "+" ? "Pemasukan" : "Pengeluaran", amount: `${sign}${act[3]}`, tone: sign === "⇄" ? "tf" : sign === "+" ? "in" : "out", detail: act[1].trim() };
  }
  const m = NT_AMOUNT.exec(msg);
  if (!m) { const l = NT_KIND[n.notification_type]; return { label: l, tone: l === "Pemasukan" ? "in" : l === "Pengeluaran" ? "out" : l === "Pindah dana" ? "tf" : undefined, detail: msg }; }
  const sign = m[1];
  const base = n.notification_type === "fin-budget" && !/terlampaui/i.test(n.title) ? "Sisa" : NT_KIND[n.notification_type];
  const label = sign === "⇄" ? "Pindah dana" : sign === "+" ? "Pemasukan" : sign === "−" || sign === "-" ? "Pengeluaran" : base;
  const tone = sign === "⇄" ? "tf" : sign === "+" ? "in" : sign === "−" || sign === "-" ? "out" : label === "Pemasukan" ? "in" : label === "Pengeluaran" ? "out" : label === "Pindah dana" ? "tf" : undefined;
  const detail = msg.replace(m[0], "").replace(/^(Lewat|Sisa|Tagihan)\s+/i, "").replace(/[,\s]*sisa\s*[.,]?\s*$/i, "").replace(/^[.,;:]\s*/, "").trim();
  return { label, amount: `${sign}${m[2]}`, tone, detail };
};

function NtxRow({ n, hint, index, onOpen, onMarkRead, onDismiss }: { n: WalletNotification; hint: boolean; index: number; onOpen: (n: WalletNotification) => void; onMarkRead: (n: WalletNotification) => void; onDismiss: (n: WalletNotification) => void }) {
  const meta = noteView(n), reminder = REMINDER_TYPES.has(n.notification_type), time = formatTime(n.created_at);
  const label = meta.label, tone = meta.tone;
  // A description always sits under the title.
  const subtitle = meta.amount ? (meta.detail || "") : n.message;
  const look = NOTE_LOOK[n.notification_type] ?? { icon: "bell" as IconName, tone: "blue" };
  const moved = useRef(false);
  return <motion.div className="dpx-ntx-swipe" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -140, transition: { duration: 0.22 } }} transition={{ ...spring, delay: Math.min(index, 6) * 0.03 }}>
    <div className="dpx-ntx-behind dpx-ntx-behind-read" aria-hidden="true"><Ic n="check" size="sm" /><span>Dibaca</span></div>
    <div className="dpx-ntx-behind dpx-ntx-behind-del" aria-hidden="true"><span>Hapus</span><Ic n="trash" size="sm" /></div>
    <motion.div className="dpx-ntx-rowdrag" drag="x" dragConstraints={{ left: -110, right: 110 }} dragElastic={0.14} dragMomentum={false} dragSnapToOrigin
      onDragStart={() => { moved.current = true; }}
      onDragEnd={(_, info) => {
        if (info.offset.x < -56 || info.velocity.x < -550) onDismiss(n);
        else if (info.offset.x > 56 || info.velocity.x > 550) onMarkRead(n);
        window.setTimeout(() => { moved.current = false; }, 80);
      }}>
      {/* The hint lives on its own layer so it never fights the drag transform. */}
      <motion.div className="dpx-ntx-rowhint" animate={hint ? { x: [0, 34, -52, 0] } : { x: 0 }} transition={hint ? { duration: 0.95, ease: "easeInOut", delay: 0.18 } : { duration: 0.2 }}>
        <Btn type="button" className={`dpx-ntx-row ${n.unread ? "is-unread" : ""}`} onClick={() => { if (!moved.current) onOpen(n); }} whileTap={{ scale: 0.995 }}>
          <span className={`dpx-ntx-ic dpx-c-${look.tone}`}><Ic n={look.icon} /></span>
          <span className="dpx-ntx-main"><b className="dpx-ntx-title">{cleanTitle(n.title)}</b>{subtitle ? <span className="dpx-ntx-msg">{subtitle}</span> : null}</span>
          <span className="dpx-ntx-trail">
            <span className="dpx-ntx-kindrow">
              {label ? <span className={`dpx-ntx-kind ${tone ? `dpx-ntx-k-${tone}` : ""}`}>{label}</span> : null}
              {!reminder ? <small className="dpx-ntx-time">{time}</small> : null}
              {n.unread ? <span className="dpx-ntx-dot" aria-label="Belum dibaca" /> : null}
            </span>
            {meta.amount ? <b className={`dpx-ntx-amt ${tone ?? ""}`}>{meta.amount}</b> : null}
          </span>
        </Btn>
      </motion.div>
    </motion.div>
  </motion.div>;
}

/** Notifikasi, pengingat and berita in one iOS-style sheet; each tab carries its own mark-as-read and swipe actions. */
export function NotificationsSheet({ items, loading, busy, onClose, onOpen, onMarkRead, onDismiss, onReadAll, onAddReminder, feed }: {
  items: WalletNotification[]; loading: boolean; busy: boolean; onClose: () => void;
  onOpen: (n: WalletNotification) => void; onMarkRead: (n: WalletNotification) => void; onDismiss: (n: WalletNotification) => void;
  onReadAll: (items: WalletNotification[]) => void; onAddReminder?: () => void; feed?: ReactNode;
}) {
  const [tab, setTab] = useState<NtTab>("notif");
  const [hintTab, setHintTab] = useState<NtTab | null>("notif");
  // Every open and every tab change nudges the first row, so the swipe gesture is visible without a tutorial.
  useEffect(() => { setHintTab(tab); const t = window.setTimeout(() => setHintTab(null), 1150); return () => window.clearTimeout(t); }, [tab]);
  const { activity, reminders, news } = useMemo(() => {
    const activity: WalletNotification[] = [], reminders: WalletNotification[] = [], news: WalletNotification[] = [];
    for (const n of items) (REMINDER_TYPES.has(n.notification_type) ? reminders : n.notification_type === "promo" ? news : activity).push(n);
    return { activity, reminders, news };
  }, [items]);
  const list = tab === "notif" ? activity : tab === "reminder" ? reminders : news;
  const unread = list.filter((n) => n.unread).length;
  const groups = useMemo(() => tab === "reminder" ? [] : ntGroups(list), [tab, list]);
  const markAll = () => { if (!busy && unread) onReadAll(list); };
  const tabLabel = (icon: IconName, text: string, dot: boolean) => <span className="dpx-ntx-tab"><Ic n={icon} size="sm" /><span>{text}</span>{dot ? <i className="dpx-ntx-tabdot" aria-hidden="true" /> : null}</span>;
  const state = loading && items.length === 0 ? "Memuat…" : list.length === 0 ? (tab === "notif" ? "Tidak ada notifikasi" : tab === "reminder" ? "Tidak ada pengingat" : "Tidak ada berita baru") : unread ? (tab === "news" ? `${unread} berita baru` : `${unread} belum dibaca`) : tab === "news" ? "Semua berita sudah dibaca" : "Semua sudah dibaca";
  const empty = (kind: NtTab) => { const e = NT_EMPTY[kind]; return <div className="dpx-ntx-empty"><span className="dpx-ntx-empty-ic"><Ic n={e.icon} size="lg" /></span><b>{e.title}</b><p>{e.text}</p></div>; };
  const row = (n: WalletNotification, i: number) => <NtxRow key={n.id} n={n} index={i} hint={hintTab === tab && n.id === list[0]?.id} onOpen={onOpen} onMarkRead={onMarkRead} onDismiss={onDismiss} />;
  return <Sheet label="Notifikasi" onClose={onClose}>
    <div className="dpx-ntx">
      <div className="dpx-ntx-top">
        <div className="dpx-ntx-bar"><Btn type="button" className="dpx-ntx-x" aria-label="Tutup notifikasi" onClick={onClose}><span aria-hidden="true">×</span></Btn></div>
        <Seg id="ntx" label="Bagian notifikasi" value={tab} onChange={setTab} options={[["notif", tabLabel("bell", "Notifikasi", activity.some((n) => n.unread))], ["reminder", tabLabel("clock", "Pengingat", reminders.some((n) => n.unread))], ["news", tabLabel("book", "Berita", news.some((n) => n.unread))]] as const} />
        <div className="dpx-ntx-tools"><span className="dpx-ntx-state" aria-live="polite">{state}</span><Btn type="button" className="dpx-ntx-readall" disabled={busy || unread === 0} onClick={markAll}>{busy ? "Memproses…" : "Tandai dibaca"}</Btn></div>
        {list.length ? <div className="dpx-ntx-gesture" aria-hidden="true"><span><i>←</i> Geser kiri · hapus</span><span>Geser kanan · tandai dibaca <i>→</i></span></div> : null}
      </div>
      <div className="dpx-ntx-body">
        {loading && items.length === 0 ? <div className="dpx-ntx-skel"><SkeletonBlock h={74} /><SkeletonBlock h={190} /></div>
          : tab === "notif" ? (activity.length === 0 ? empty("notif") : groups.map(([day, group]) => <section key={day} className="dpx-ntx-day"><div className="dpx-ntx-dayh">{day}</div><div className="dpx-ntx-card"><AnimatePresence initial={false}>{group.map((n, i) => row(n, i))}</AnimatePresence></div></section>))
          : tab === "reminder" ? (reminders.length === 0 ? empty("reminder") : <div className="dpx-ntx-card"><AnimatePresence initial={false}>{reminders.map((n, i) => row(n, i))}</AnimatePresence></div>)
          : <>
            {news.length ? <><div className="dpx-ntx-dayh">Dari Djiwa</div><div className="dpx-ntx-card"><AnimatePresence initial={false}>{news.map((n, i) => row(n, i))}</AnimatePresence></div></> : null}
            {feed ? <><div className="dpx-ntx-dayh">Cerita &amp; berita</div><div className="dpx-ntx-news">{feed}</div></> : news.length ? null : empty("news")}
          </>}
      </div>
      {tab === "reminder" && onAddReminder ? <div className="dpx-ntx-ctawrap"><Btn type="button" className="dpx-ntx-cta" onClick={onAddReminder} whileTap={{ scale: 0.98 }}><Ic n="plus" size="sm" /> Tambah pengingat</Btn></div> : null}
    </div>
  </Sheet>;
}

export function HelpPage({ onBack, nav }: { onBack: () => void; nav: Nav }) {
  const faq: [string, string][] = [["Bagaimana cara mengisi saldo?", "Buka Isi saldo, pilih atau masukkan nominal, lalu selesaikan pembayaran QRIS. Saldo masuk setelah pembayaran dikonfirmasi."], ["Mengapa saldo belum bertambah?", "Buka kembali halaman Isi saldo untuk memeriksa status invoice. Jangan membuat pembayaran berulang selama status masih menunggu konfirmasi."], ["Bagaimana mengirim saldo dengan aman?", "Masukkan nomor HP penerima lalu tekan Cek penerima. Pastikan nama yang terverifikasi sudah benar sebelum mengirim."], ["Di mana melihat bukti transaksi?", "Semua aktivitas saldo tersedia di Riwayat. Pilih transaksi untuk melihat waktu, nominal, pihak terkait, dan ID transaksi."]];
  return <div className="dpx-page"><Sky><div className="dpx-pad dpx-nobar">
    <Header title="Bantuan" onBack={onBack} />
    <div className="dpx-group dpx-white dpx-flex" style={{ marginTop: 6 }}><I3 name="customer-benefit-wallet" px={60} /><div><b>Transaksi Anda tetap terkendali</b><div className="dpx-sub">Periksa penerima, nominal, dan status transaksi sebelum melanjutkan pembayaran.</div></div></div>
    <div className="dpx-tile3 dpx-mt"><Btn type="button" className="dpx-tile dpx-t-sky" style={{ minHeight: 90 }} onClick={() => nav.go("/wallet/topup")}><Ic n="plus" size="lg" /><span style={{ fontSize: 13 }}>Isi saldo</span></Btn><Btn type="button" className="dpx-tile dpx-t-mint" style={{ minHeight: 90 }} onClick={() => nav.go("/riwayat")}><Ic n="clock" size="lg" /><span style={{ fontSize: 13 }}>Riwayat</span></Btn><Btn type="button" className="dpx-tile dpx-t-lav" style={{ minHeight: 90 }} onClick={() => nav.go("/ringkasan")}><Ic n="chart" size="lg" /><span style={{ fontSize: 13 }}>Ringkasan</span></Btn></div>
    <div className="dpx-glabel">Pertanyaan umum</div>
    <div className="dpx-group dpx-white dpx-flush">{faq.map(([q, a]) => <details key={q} className="dpx-faq"><summary>{q}<span aria-hidden="true">+</span></summary><p className="dpx-sub">{a}</p></details>)}</div>
    <p className="dpx-sub dpx-center" style={{ marginTop: 14, display: "flex", gap: 6, justifyContent: "center", alignItems: "center" }}><Ic n="clock" size="sm" /> Status provider dapat memerlukan waktu untuk diperbarui.</p>
  </div></Sky></div>;
}
