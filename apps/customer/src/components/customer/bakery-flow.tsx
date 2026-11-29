import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, CalendarDays, Check, ChevronLeft, ChevronRight, Clock, History, Info, Loader2, Minus, Plus, ShoppingBag, Store, Truck, Wallet } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { CustomerHeader } from "@/components/customer/customer-shell";
import { CustomerErrorState, CustomerSectionSkeleton } from "@/components/customer/customer-states";
import { useBakery } from "@/hooks/use-bakery";
import { useCustomerAuth } from "@/hooks/use-customer-auth";
import { createBakeryOrder, fetchBakeryOrder } from "@/lib/bakery-api";
import {
  buildMonthGrid, cartItems, cartQuantity, cartSubtotal, dayState, formatDateLong, formatDateShort, formatRupiah, isSelectable, monthLabel, monthsCovered,
  nearestAvailable, orderSignature, orderTotal, ORDER_STEPS, remaining, stepIndexOf, validContact,
  type BakeryDay, type BakeryFulfillment, type BakeryOrder, type BakeryOverview, type BakeryProduct, type Cart,
} from "@/lib/bakery-logic";
import { cn } from "@/lib/utils";
import type { BakerySearch } from "@/routes/$username/djuni-bakery";

type Step = NonNullable<BakerySearch["step"]>;
type Enabled = Extract<BakeryOverview, { enabled: true }>;
type PayMethod = "mayar" | "wallet";

const CARD = "rounded-[22px] bg-card p-4 shadow-[0_1px_2px_rgba(20,32,63,0.06),0_8px_24px_rgba(20,32,63,0.05)]";
const FIELD = "mt-1 min-h-12 w-full rounded-2xl border border-border bg-background px-4 py-3 text-base font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";
const FLOW: Step[] = ["tanggal", "menu", "ambil", "alamat", "review", "bayar"];
const STEP_NUMBER: Partial<Record<Step, number>> = { tanggal: 1, menu: 2, ambil: 3, alamat: 3, review: 4, bayar: 5 };
const DRAFT_KEY = "djiwa.bakery.draft.v1";
const INTENT_KEY = "djiwa.bakery.intent";
const CONTACT_KEY = "djiwa.bakery.contact.v1";
const GUEST_ORDERS_KEY = "djiwa.bakery.guest-orders.v1";

// Data pemesan disimpan di perangkat supaya pesanan berikutnya langsung terisi lengkap.
type Contact = { name: string; email: string; phone: string; address: string };
function readContact(): Partial<Contact> {
  try { return JSON.parse(window.localStorage.getItem(CONTACT_KEY) ?? "{}") as Partial<Contact>; } catch { return {}; }
}
function saveContact(contact: Contact) {
  try { window.localStorage.setItem(CONTACT_KEY, JSON.stringify(contact)); } catch { /* mode privat */ }
}
function newGuestToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
// Token tamu per pesanan, untuk membuka status pesanan tanpa akun.
function guestOrders(): Record<string, string> {
  try { return JSON.parse(window.localStorage.getItem(GUEST_ORDERS_KEY) ?? "{}") as Record<string, string>; } catch { return {}; }
}
function rememberGuestOrder(orderId: string, token: string) {
  try { window.localStorage.setItem(GUEST_ORDERS_KEY, JSON.stringify({ ...guestOrders(), [orderId]: token })); } catch { /* mode privat */ }
}
export function guestTokenFor(orderId: string) { return guestOrders()[orderId] ?? ""; }

// ───────────────────────── draft (bertahan selama sesi, termasuk saat masuk lewat Google) ─────────────────────────
type Draft = {
  date: string | null; cart: Cart; fulfillment: BakeryFulfillment; slot: string | null; name: string; email: string; phone: string; address: string; note: string;
  method: PayMethod; keySig: string; key: string; guestToken: string;
};
const EMPTY: Draft = { date: null, cart: {}, fulfillment: "pickup", slot: null, name: "", email: "", phone: "", address: "", note: "", method: "mayar", keySig: "", key: "", guestToken: "" };

function readDraft(): Draft {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    const contact = readContact();
    const base = { ...EMPTY, name: contact.name ?? "", email: contact.email ?? "", phone: contact.phone ?? "", address: contact.address ?? "" };
    return raw ? { ...base, ...(JSON.parse(raw) as Partial<Draft>) } : base;
  } catch { return EMPTY; }
}

function useDraft() {
  const [draft, setDraft] = useState<Draft>(readDraft);
  const update = useCallback((patch: Partial<Draft> | ((prev: Draft) => Partial<Draft>)) => {
    setDraft((prev) => {
      const next = { ...prev, ...(typeof patch === "function" ? patch(prev) : patch) };
      try { window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(next)); } catch { /* mode privat */ }
      return next;
    });
  }, []);
  const clear = useCallback(() => {
    // Data pemesan tetap dipertahankan; hanya pesanan yang direset.
    setDraft((prev) => ({ ...EMPTY, name: prev.name, email: prev.email, phone: prev.phone, address: prev.address }));
    try { window.sessionStorage.removeItem(DRAFT_KEY); } catch { /* mode privat */ }
  }, []);
  return { draft, update, clear };
}

// ───────────────────────── ilustrasi pastry ─────────────────────────
export function PastryArt({ product, className }: { product: Pick<BakeryProduct, "category" | "name">; className?: string }) {
  const brownies = product.category === "Brownies";
  const extra = /keju|choco/i.test(product.name);
  return (
    <svg viewBox="0 0 96 96" aria-hidden="true" className={className}>
      {brownies ? (
        <>
          <rect x="6" y="14" width="84" height="70" rx="12" fill="#cfd3dc" />
          <rect x="12" y="20" width="72" height="58" rx="8" fill="#4a2a1e" />
          {[1, 2, 3].map((i) => <path key={i} d={`M${12 + i * 18} 20v58M12 ${20 + i * 14.5}h72`} stroke="#6a3f2d" strokeWidth="2" />)}
          <path d="M20 28q14-6 30-3" stroke="#8a5a43" strokeWidth="3" fill="none" strokeLinecap="round" opacity=".6" />
          {extra ? <path d="M16 34q16 8 32 0t32 0M16 52q16 8 32 0t32 0" stroke="#f4e3c4" strokeWidth="4" fill="none" strokeLinecap="round" /> : null}
        </>
      ) : (
        <>
          <path d="M8 40h80l-6 42a6 6 0 0 1-6 5H20a6 6 0 0 1-6-5z" fill="#cfd3dc" />
          <path d="M12 42c0-18 16-26 36-26s36 8 36 26z" fill="#b9732f" />
          <path d="M26 30q22-12 44 0" stroke="#e2a45f" strokeWidth="4" fill="none" strokeLinecap="round" />
          <path d="M34 22l8 14M54 22l8 14" stroke="#8c531e" strokeWidth="3" strokeLinecap="round" />
          {extra ? [[28, 38], [46, 34], [62, 38], [74, 40]].map(([x, y]) => <rect key={x} x={x} y={y} width="7" height="5" rx="1.5" fill="#3a2118" />) : null}
        </>
      )}
    </svg>
  );
}

// ───────────────────────── kerangka ─────────────────────────
function Shell({ title, subtitle, step, onBack, right, children, withDock }: { title: string; subtitle?: string; step?: Step; onBack: () => void; right?: ReactNode; children: ReactNode; withDock?: boolean }) {
  const number = step ? STEP_NUMBER[step] : undefined;
  return (
    <main className={cn("app-page min-h-app bg-background", withDock ? "pb-[calc(11rem+max(1rem,var(--safe-area-bottom,0px)))]" : "pb-[calc(6rem+max(1rem,var(--safe-area-bottom,0px)))]")}>
      <CustomerHeader title={title} subtitle={subtitle ?? (number ? `Djuni Bakery · langkah ${number} dari 5` : "Djuni Bakery")} onBack={onBack} leading={<ArrowLeft className="h-4 w-4" />} right={right} />
      {number ? (
        <div className="mx-3 mt-2 h-1 overflow-hidden rounded-full bg-border" role="progressbar" aria-valuemin={1} aria-valuemax={5} aria-valuenow={number} aria-label={`Langkah ${number} dari 5`}>
          <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${number * 20}%` }} />
        </div>
      ) : null}
      <div className="space-y-3 px-3 pt-4">{children}</div>
    </main>
  );
}

function Primary({ children, onClick, disabled, busy }: { children: ReactNode; onClick: () => void; disabled?: boolean; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled || busy} className="flex min-h-14 w-full items-center justify-center gap-2 rounded-[18px] bg-primary px-5 text-base font-bold text-primary-foreground shadow-lg transition active:scale-[.98] disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
      {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : null}{children}
    </button>
  );
}

function Ghost({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="flex min-h-12 w-full items-center justify-center rounded-[16px] border border-border bg-card px-4 text-sm font-bold">{children}</button>;
}

function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "bad"; children: ReactNode }) {
  const tones = { info: "bg-blue-50 text-blue-900", warn: "bg-amber-50 text-amber-800", bad: "bg-red-50 text-red-700" } as const;
  return <div role={tone === "bad" ? "alert" : undefined} className={cn("flex gap-2 rounded-2xl px-3 py-2.5 text-[13px] leading-snug", tones[tone])}><Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{children}</span></div>;
}

// ───────────────────────── 1. tanggal ─────────────────────────
function DateStep({ overview, draft, onPick, onNext }: { overview: Enabled; draft: Draft; onPick: (date: string) => void; onNext: () => void }) {
  const byDate = useMemo(() => new Map(overview.days.map((d) => [d.date, d])), [overview.days]);
  const months = useMemo(() => monthsCovered(overview.days), [overview.days]);
  const [monthIndex, setMonthIndex] = useState(() => {
    if (!draft.date) return 0;
    const [y, m] = draft.date.split("-").map(Number);
    return Math.max(0, months.findIndex(([my, mm]) => my === y && mm === m - 1));
  });
  const [fullSheet, setFullSheet] = useState<string | null>(null);
  const [year, month] = months[monthIndex] ?? months[0] ?? [new Date().getFullYear(), new Date().getMonth()];
  const cells = buildMonthGrid(year, month);
  const selected = draft.date ? byDate.get(draft.date) : undefined;

  return (
    <>
      <section className={CARD} aria-label="Pilih tanggal">
        <div className="mb-2 flex items-center">
          <button type="button" aria-label="Bulan sebelumnya" disabled={monthIndex <= 0} onClick={() => setMonthIndex((i) => i - 1)} className="flex h-10 w-10 items-center justify-center rounded-full bg-muted/60 disabled:opacity-30"><ChevronLeft className="h-5 w-5" /></button>
          <h2 className="flex-1 text-center font-display text-base font-extrabold">{monthLabel(year, month)}</h2>
          <button type="button" aria-label="Bulan berikutnya" disabled={monthIndex >= months.length - 1} onClick={() => setMonthIndex((i) => i + 1)} className="flex h-10 w-10 items-center justify-center rounded-full bg-muted/60 disabled:opacity-30"><ChevronRight className="h-5 w-5" /></button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center">
          {["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"].map((d) => <div key={d} className="py-1 text-[11px] font-bold text-muted-foreground">{d}</div>)}
          {cells.map((cell, index) => {
            if (!cell.date) return <div key={`e${index}`} />;
            const day = byDate.get(cell.date);
            const state = dayState(day);
            const isSelected = draft.date === cell.date;
            const caption = state === "ok" || state === "low" ? `sisa ${remaining(day as BakeryDay)}` : state === "full" ? "Penuh" : state === "closed" ? "Libur" : "";
            return (
              <button
                key={cell.date}
                type="button"
                disabled={state === "off"}
                aria-pressed={isSelected}
                aria-label={`${formatDateLong(cell.date)} ${caption}`.trim()}
                onClick={() => (state === "full" ? setFullSheet(cell.date) : isSelectable(state) ? onPick(cell.date as string) : undefined)}
                className={cn(
                  "flex aspect-[1/1.12] flex-col items-center justify-center rounded-xl text-sm font-bold tabular-nums transition",
                  state === "off" && "text-muted-foreground/40",
                  state === "full" && "bg-muted text-muted-foreground",
                  state === "closed" && "bg-amber-50 text-muted-foreground",
                  isSelectable(state) && !isSelected && "hover:bg-primary/10",
                  isSelected && "bg-primary text-primary-foreground",
                )}
              >
                {cell.day}
                <span className={cn("text-[9.5px] font-semibold leading-none", isSelected ? "text-primary-foreground/85" : state === "low" ? "text-amber-600" : state === "full" ? "text-red-600" : state === "closed" ? "text-amber-700" : "text-emerald-600")}>{caption}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-muted-foreground">
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-[3px] bg-primary align-[-1px]" />Dipilih</span>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-[3px] bg-muted align-[-1px]" />Penuh</span>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-[3px] bg-amber-100 align-[-1px]" />Libur</span>
        </div>
      </section>
      {selected ? (
        <div className={cn(CARD, "flex items-center gap-3")}><CalendarDays className="h-5 w-5 text-primary" aria-hidden="true" /><div><p className="font-bold">{formatDateLong(selected.date)}</p><p className="text-xs text-muted-foreground">Sisa {remaining(selected)} dari {selected.quota} loyang</p></div></div>
      ) : <Notice>Pilih tanggal ambil atau kirim. Pesan paling cepat besok, paling jauh {overview.maxAheadDays} hari lagi.</Notice>}
      <FixedDock><Primary onClick={onNext} disabled={!selected}>Lanjut pilih pastry</Primary></FixedDock>
      {fullSheet ? (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" role="dialog" aria-modal="true" aria-label="Tanggal penuh" onClick={() => setFullSheet(null)}>
          <div className="mx-auto w-full max-w-md space-y-3 rounded-t-[28px] bg-background p-4 pb-[calc(1rem+var(--safe-area-bottom,0px))]" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center gap-2"><span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">Penuh</span><b>{formatDateLong(fullSheet)}</b></div>
            <p className="text-sm text-muted-foreground">Kuota tanggal ini sudah terpakai. Coba tanggal terdekat yang masih tersedia.</p>
            {nearestAvailable(overview.days, fullSheet).map((day) => (
              <button key={day.date} type="button" onClick={() => { onPick(day.date); setFullSheet(null); }} className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-border bg-card px-3 text-left">
                <CalendarDays className="h-5 w-5 text-primary" aria-hidden="true" /><span className="flex-1"><b>{formatDateLong(day.date)}</b><br /><span className="text-xs text-muted-foreground">sisa {remaining(day)} loyang</span></span>
              </button>
            ))}
            <Ghost onClick={() => setFullSheet(null)}>Tutup</Ghost>
          </div>
        </div>
      ) : null}
    </>
  );
}

function FixedDock({ children }: { children: ReactNode }) {
  return <div className="fixed inset-x-0 bottom-[calc(62px+max(1rem,var(--safe-area-bottom,0px)))] z-40 mx-auto w-full max-w-md space-y-2 bg-gradient-to-t from-background via-background/95 to-transparent px-3 pb-5 pt-6">{children}</div>;
}

// ───────────────────────── 2. menu ─────────────────────────
function MenuStep({ overview, draft, onQty, onNext }: { overview: Enabled; draft: Draft; onQty: (productId: string, delta: number) => void; onNext: () => void }) {
  const [category, setCategory] = useState<"Semua" | "Brownies" | "Banana Bread">("Semua");
  const day = overview.days.find((d) => d.date === draft.date);
  const left = day ? remaining(day) : 0;
  const quantity = cartQuantity(draft.cart);
  const low = left - quantity <= 2;
  const products = overview.products.filter((p) => category === "Semua" || p.category === category);
  return (
    <>
      <div className={cn("flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-semibold", low ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800")}>
        <CalendarDays className="h-5 w-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">{draft.date ? formatDateLong(draft.date) : ""}<br /><span className="text-xs font-medium">Sisa {Math.max(0, left - quantity)} dari {left} loyang tersedia</span></div>
        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-black/10"><div className="h-full rounded-full bg-current" style={{ width: `${Math.min(100, (quantity / Math.max(1, left)) * 100)}%` }} /></div>
      </div>
      {quantity >= left && left > 0 ? <Notice tone="warn">Kuota tanggal ini habis untuk pesananmu. Pilih tanggal lain untuk menambah.</Notice> : null}
      <div className="no-scrollbar flex gap-2 overflow-x-auto">
        {(["Semua", "Brownies", "Banana Bread"] as const).map((c) => (
          <button key={c} type="button" onClick={() => setCategory(c)} aria-pressed={category === c} className={cn("min-h-10 shrink-0 rounded-full border px-4 text-sm font-bold", category === c ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card")}>{c}</button>
        ))}
      </div>
      {products.map((product) => {
        const qty = draft.cart[product.productId] ?? 0;
        return (
          <div key={product.productId} className={cn(CARD, "flex items-center gap-3")}>
            <div className="flex h-[76px] w-[76px] shrink-0 items-center justify-center rounded-[18px] bg-[#f4ede5]"><PastryArt product={product} className="h-16 w-16" /></div>
            <div className="min-w-0 flex-1">
              <p className="font-bold leading-tight">{product.name}</p>
              <p className="text-xs text-muted-foreground">1 loyang · {product.pieces} potong · {product.sizeLabel}</p>
              <div className="mt-2 flex items-center">
                <b className="flex-1 tabular-nums">{formatRupiah(product.price)}</b>
                <div className="flex items-center gap-1 rounded-full bg-muted/70 p-1">
                  <button type="button" aria-label={`Kurangi ${product.name}`} disabled={qty === 0} onClick={() => onQty(product.productId, -1)} className="flex h-8 w-8 items-center justify-center rounded-full bg-card shadow-sm disabled:opacity-35"><Minus className="h-4 w-4" /></button>
                  <span className="min-w-6 text-center font-bold tabular-nums" aria-live="polite">{qty}</span>
                  <button type="button" aria-label={`Tambah ${product.name}`} disabled={quantity >= left} onClick={() => onQty(product.productId, 1)} className="flex h-8 w-8 items-center justify-center rounded-full bg-card shadow-sm disabled:opacity-35"><Plus className="h-4 w-4" /></button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
      <p className="text-center text-xs text-muted-foreground">1 jumlah = 1 loyang</p>
      <FixedDock>
        <Primary onClick={onNext} disabled={quantity === 0}>
          <ShoppingBag className="h-5 w-5" aria-hidden="true" />{quantity > 0 ? `${quantity} loyang · ${formatRupiah(cartSubtotal(draft.cart, overview.products))} · Lanjut` : "Pilih minimal 1 loyang"}
        </Primary>
      </FixedDock>
    </>
  );
}

// ───────────────────────── 3. ambil atau antar ─────────────────────────
function FulfilStep({ overview, draft, update, onChangeDate, onNext }: { overview: Enabled; draft: Draft; update: (p: Partial<Draft>) => void; onChangeDate: () => void; onNext: () => void }) {
  const delivery = draft.fulfillment === "delivery";
  return (
    <>
      <div role="group" aria-label="Cara menerima" className="grid grid-cols-2 gap-1 rounded-2xl bg-muted/70 p-1">
        {([["pickup", "Ambil di toko", Store], ["delivery", "Antar", Truck]] as const).map(([value, label, Icon]) => (
          <button key={value} type="button" aria-pressed={draft.fulfillment === value} onClick={() => update({ fulfillment: value })} className={cn("flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold", draft.fulfillment === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}>
            <Icon className="h-4 w-4" aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      <div className={cn(CARD, "flex items-center gap-3")}>
        <CalendarDays className="h-5 w-5 text-primary" aria-hidden="true" />
        <div className="flex-1"><p className="text-xs text-muted-foreground">{delivery ? "Tanggal kirim" : "Tanggal ambil"}</p><p className="font-bold">{draft.date ? formatDateLong(draft.date) : "-"}</p></div>
        <button type="button" onClick={onChangeDate} className="min-h-9 rounded-xl border border-border px-3 text-sm font-bold">Ubah</button>
      </div>
      {delivery ? <Notice>Diantar kurir Djiwa Tentram dengan ongkir {formatRupiah(overview.courierFee)} flat. Data pemesan dan alamat diisi di langkah berikutnya.</Notice> : (
        <div className={CARD}><p className="font-bold">Ambil di outlet Djiwa Tentram</p><p className="mt-1 flex gap-2 text-sm text-muted-foreground"><Store className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />Tunjukkan nomor pesananmu di kasir saat mengambil.</p></div>
      )}
      <section className={CARD} aria-label={delivery ? "Jam tiba" : "Jam ambil"}>
        <p className="mb-2 flex items-center gap-2 font-bold"><Clock className="h-4 w-4" aria-hidden="true" />{delivery ? "Jam tiba yang diinginkan" : "Jam ambil"}</p>
        <div className="flex flex-wrap gap-2">
          {overview.slots.map((slot) => (
            <button key={slot} type="button" aria-pressed={draft.slot === slot} onClick={() => update({ slot })} className={cn("min-h-10 rounded-full border px-4 text-sm font-bold", draft.slot === slot ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card")}>{slot}</button>
          ))}
        </div>
      </section>
      <FixedDock><Primary onClick={onNext} disabled={!draft.slot}>{delivery ? "Lanjut ke data & alamat" : "Lanjut ke data pemesan"}</Primary></FixedDock>
    </>
  );
}

// ───────────────────────── 3b. alamat ─────────────────────────
function AddressStep({ overview, draft, update, onNext }: { overview: Enabled; draft: Draft; update: (p: Partial<Draft>) => void; onNext: () => void }) {
  const delivery = draft.fulfillment === "delivery";
  const ready = validContact(draft);
  const next = () => {
    saveContact({ name: draft.name.trim(), email: draft.email.trim(), phone: draft.phone.trim(), address: draft.address.trim() || readContact().address || "" });
    onNext();
  };
  return (
    <>
      <div className={cn(CARD, "space-y-3")}>
        <p className="text-sm text-muted-foreground">Dipakai untuk konfirmasi pesanan dan bukti bayar. Semua wajib diisi.</p>
        <label className="block text-sm font-bold">Nama {delivery ? "penerima" : "pemesan"}<input id="bk-name" className={FIELD} autoComplete={delivery ? "shipping name" : "name"} value={draft.name} onChange={(e) => update({ name: e.target.value })} /></label>
        <label className="block text-sm font-bold">Email<input id="bk-email" className={FIELD} type="email" inputMode="email" autoComplete="email" value={draft.email} onChange={(e) => update({ email: e.target.value })} /></label>
        <label className="block text-sm font-bold">Nomor WhatsApp<input id="bk-phone" className={FIELD} type="tel" inputMode="tel" autoComplete={delivery ? "shipping tel" : "tel"} placeholder="08xxxxxxxxxx" value={draft.phone} onChange={(e) => update({ phone: e.target.value })} /></label>
        {delivery ? <label className="block text-sm font-bold">Alamat pengiriman lengkap<textarea id="bk-address" className={FIELD} rows={3} autoComplete="shipping street-address" placeholder="Jalan, nomor rumah, RT/RW, patokan" value={draft.address} onChange={(e) => update({ address: e.target.value })} /></label> : null}
      </div>
      {delivery ? (
        <div className={cn(CARD, "flex items-center gap-3")}>
          <Truck className="h-5 w-5 text-primary" aria-hidden="true" />
          <div className="flex-1"><p className="font-bold">Kurir Djiwa Tentram</p><p className="text-xs text-muted-foreground">Tiba di jam {draft.slot ?? "pilihanmu"}</p></div>
          <b className="tabular-nums">{formatRupiah(overview.courierFee)}</b>
        </div>
      ) : null}
      <FixedDock><Primary onClick={next} disabled={!ready}>Lanjut ke review</Primary></FixedDock>
    </>
  );
}

// ───────────────────────── 4. review ─────────────────────────
function ItemRows({ overview, cart }: { overview: Enabled; cart: Cart }) {
  return (
    <>
      {overview.products.filter((p) => (cart[p.productId] ?? 0) > 0).map((p) => (
        <div key={p.productId} className="flex items-center gap-3 py-1.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#f4ede5]"><PastryArt product={p} className="h-9 w-9" /></div>
          <div className="min-w-0 flex-1"><p className="truncate font-bold">{p.name}</p><p className="text-xs text-muted-foreground">{cart[p.productId]} loyang × {formatRupiah(p.price)}</p></div>
          <b className="tabular-nums">{formatRupiah(p.price * (cart[p.productId] ?? 0))}</b>
        </div>
      ))}
    </>
  );
}

function ReviewStep({ overview, draft, update, onNext }: { overview: Enabled; draft: Draft; update: (p: Partial<Draft>) => void; onNext: () => void }) {
  const subtotal = cartSubtotal(draft.cart, overview.products);
  const delivery = draft.fulfillment === "delivery";
  return (
    <>
      <div className={CARD}>
        <p className="text-xs text-muted-foreground">{delivery ? "Diantar" : "Ambil di toko"}</p>
        <p className="font-bold">{draft.date ? formatDateLong(draft.date) : ""} · {draft.slot}</p>
        <p className="mt-2 border-t border-border pt-2 text-sm text-muted-foreground">{draft.name} · {draft.phone}<br />{draft.email}{delivery ? <><br />{draft.address}</> : null}</p>
      </div>
      <div className={CARD}><ItemRows overview={overview} cart={draft.cart} /></div>
      <label className={cn(CARD, "block text-sm font-bold")}>Catatan untuk pastry chef (opsional)
        <textarea id="bk-note" className={FIELD} rows={2} maxLength={300} placeholder="Contoh: potong 16, tanpa kacang" value={draft.note} onChange={(e) => update({ note: e.target.value })} />
      </label>
      <div className={CARD}>
        <div className="flex justify-between py-0.5"><span className="text-muted-foreground">Subtotal</span><b className="tabular-nums">{formatRupiah(subtotal)}</b></div>
        {delivery ? <div className="flex justify-between py-0.5"><span className="text-muted-foreground">Ongkir</span><b className="tabular-nums">{formatRupiah(overview.courierFee)}</b></div> : null}
        <div className="mt-2 flex justify-between border-t border-border pt-2 text-lg font-extrabold"><span>Total</span><span className="tabular-nums">{formatRupiah(orderTotal(subtotal, draft.fulfillment, overview.courierFee))}</span></div>
      </div>
      <Notice>Kuota tanggal ini ditahan sampai pembayaran selesai, maksimal {Math.round(overview.holdMinutes / 60)} jam. Pembayaran lunas di muka.</Notice>
      <FixedDock><Primary onClick={onNext}>Lanjut ke pembayaran</Primary></FixedDock>
    </>
  );
}

// ───────────────────────── 5. bayar ─────────────────────────
function PayStep({ overview, draft, update, username, basePath, onPaid, onLogin }: { overview: Enabled; draft: Draft; update: (p: Partial<Draft>) => void; username?: string; basePath: string; onPaid: (orderId: string) => void; onLogin: () => void }) {
  const { customer, isAuthenticated, isLoading } = useCustomerAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const subtotal = cartSubtotal(draft.cart, overview.products);
  const total = orderTotal(subtotal, draft.fulfillment, overview.courierFee);
  const balance = customer?.walletBalance ?? 0;
  const guest = !isAuthenticated || !customer;
  const method: PayMethod = guest ? "mayar" : draft.method;
  const short = method === "wallet" && balance < total;
  const navigate = useNavigate();

  const submit = async () => {
    if (busy || !draft.date || !draft.slot) return;
    if (!validContact(draft)) { setError("Lengkapi nama, email, nomor WhatsApp, dan alamat (bila diantar)."); return; }
    setBusy(true);
    setError("");
    const delivery = draft.fulfillment === "delivery";
    const recipientName = draft.name.trim();
    const recipientPhone = draft.phone.trim();
    const contactEmail = draft.email.trim().toLowerCase();
    const signature = orderSignature({ date: draft.date, cart: draft.cart, fulfillment: draft.fulfillment, slot: draft.slot, method, name: `${recipientName}|${contactEmail}|${guest ? "g" : "m"}`, phone: recipientPhone, address: delivery ? draft.address : "" });
    let key = draft.key;
    let guestToken = draft.guestToken;
    if (guest && !guestToken) { guestToken = newGuestToken(); update({ guestToken }); }
    if (draft.keySig !== signature || !key) { key = crypto.randomUUID(); update({ key, keySig: signature }); }
    try {
      const order = await createBakeryOrder({
        sourceId: guest ? "" : customer?.sourceId ?? "", email: guest ? "" : customer?.email ?? "", serviceDate: draft.date, items: cartItems(draft.cart), fulfillment: draft.fulfillment, slot: draft.slot,
        recipientName, recipientPhone, contactEmail, address: delivery ? draft.address.trim() : "", note: draft.note, paymentMethod: method, idempotencyKey: key,
        guestToken: guest ? guestToken : undefined,
        returnUrl: `${window.location.origin}${basePath}?step=selesai`,
      });
      if (guest) rememberGuestOrder(order.orderId, guestToken);
      saveContact({ name: recipientName, email: contactEmail, phone: recipientPhone, address: draft.address.trim() || readContact().address || "" });
      if (order.paymentMethod === "mayar" && order.invoiceUrl && order.status === "pending") { window.location.assign(order.invoiceUrl); return; }
      onPaid(order.orderId);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Gagal menyiapkan pembayaran.");
      setBusy(false);
    }
  };

  if (isLoading) return <CustomerSectionSkeleton label="Menyiapkan pembayaran" />;
  const methods = guest
    ? ([["mayar", "QRIS (Mayar)", "Semua e-wallet dan m-banking", ShoppingBag]] as const)
    : ([["mayar", "QRIS (Mayar)", "Semua e-wallet dan m-banking", ShoppingBag], ["wallet", "Djiwa Pay", `Saldo ${formatRupiah(balance)}`, Wallet]] as const);
  return (
    <>
      <div className={cn(CARD, "text-center")}><p className="text-xs text-muted-foreground">Total bayar</p><p className="mt-1 font-display text-4xl font-black tabular-nums">{formatRupiah(total)}</p></div>
      <div className={cn(CARD, "text-sm")}>
        <p className="text-xs text-muted-foreground">Pemesan{guest ? " (tamu)" : ""}</p>
        <p className="font-bold">{draft.name}</p>
        <p className="text-muted-foreground">{draft.email} · {draft.phone}</p>
      </div>
      {methods.map(([value, label, hint, Icon]) => (
        <button key={value} type="button" aria-pressed={method === value} onClick={() => update({ method: value })} className={cn("flex w-full items-center gap-3 rounded-[20px] border-2 p-3 text-left", method === value ? "border-primary bg-primary/5" : "border-border bg-card")}>
          <span className={cn("h-5 w-5 shrink-0 rounded-full border-2", method === value ? "border-primary bg-primary shadow-[inset_0_0_0_3px_white]" : "border-muted-foreground/50")} />
          <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
          <span className="flex-1"><b>{label}</b><br /><span className="text-xs text-muted-foreground">{hint}</span></span>
          {value === "wallet" && balance < total ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">Saldo kurang</span> : null}
        </button>
      ))}
      {short ? <Notice tone="bad">Saldo kurang {formatRupiah(total - balance)}. Top up Djiwa Pay atau bayar dengan QRIS.</Notice> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <p className="px-1 text-xs text-muted-foreground">Pre-order hanya bisa dibayar online. Bayar tunai di kasir tidak tersedia.</p>
      {guest ? <button type="button" onClick={onLogin} className="px-1 text-left text-xs font-bold text-primary underline">Punya akun? Masuk untuk bayar pakai Djiwa Pay dan simpan riwayat</button> : null}
      <FixedDock>
        {short ? (
          <>
            <Ghost onClick={() => username ? navigate({ to: "/$username/saldo", params: { username } }) : onLogin()}>Top up Djiwa Pay</Ghost>
            <Primary onClick={() => update({ method: "mayar" })}>Ganti ke QRIS</Primary>
          </>
        ) : <Primary onClick={() => void submit()} busy={busy}>{busy ? "Menyiapkan pembayaran…" : method === "mayar" ? "Bayar dengan QRIS" : `Bayar ${formatRupiah(total)} dengan Djiwa Pay`}</Primary>}
      </FixedDock>
    </>
  );
}

// ───────────────────────── 6. selesai ─────────────────────────
function Tracker({ order }: { order: Partial<BakeryOrder> }) {
  const current = stepIndexOf(order.status ?? "paid");
  const fulfillment = order.fulfillment ?? "pickup";
  return (
    <ol className="space-y-0">
      {ORDER_STEPS.map((step, index) => {
        const done = index < current || order.status === "completed";
        const active = index === current && order.status !== "completed";
        return (
          <li key={step.status} className="relative flex gap-3 pb-4 last:pb-0">
            {index < ORDER_STEPS.length - 1 ? <span aria-hidden="true" className={cn("absolute left-[9px] top-5 bottom-0 w-0.5", done ? "bg-emerald-500" : "bg-border")} /> : null}
            <span className={cn("z-10 mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white", done ? "bg-emerald-500" : active ? "bg-primary ring-4 ring-primary/20" : "bg-border")}>{done ? <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" /> : null}</span>
            <div><p className="font-bold leading-tight">{step.title(fulfillment)}</p><p className="text-xs text-muted-foreground">{step.hint(fulfillment)}</p></div>
          </li>
        );
      })}
    </ol>
  );
}

function DoneStep({ orderId, onHistory, onHome, onRetry, onSettled }: { orderId: string; onHistory: () => void; onHome: () => void; onRetry: () => void; onSettled: () => void }) {
  const { customer, isLoading } = useCustomerAuth();
  const [order, setOrder] = useState<Partial<BakeryOrder> | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [failed, setFailed] = useState(false);
  const guestToken = guestTokenFor(orderId);
  const sourceId = guestToken ? "" : customer?.sourceId ?? "";
  const email = guestToken ? "" : customer?.email ?? "";

  useEffect(() => {
    if (isLoading || (!sourceId && !guestToken)) return;
    let cancelled = false;
    let timer: number | undefined;
    const startedAt = Date.now();
    const tick = async () => {
      try {
        const next = await fetchBakeryOrder(guestToken ? { guestToken, orderId } : { sourceId, email, orderId });
        if (cancelled) return;
        setOrder(next);
        setFailed(false);
        // Pesanan yang sudah lunas tetap dipantau pelan supaya pelacak status ikut berubah.
        if (next.status && !["pending", "expired", "cancelled"].includes(next.status)) onSettled();
        if (next.status && next.status !== "pending") { timer = window.setTimeout(() => void tick(), 20_000); return; }
      } catch { if (!cancelled) setFailed(true); }
      if (Date.now() - startedAt > 120_000) { if (!cancelled) setTimedOut(true); return; }
      timer = window.setTimeout(() => { if (!cancelled) void tick(); }, 3000);
    };
    void tick();
    return () => { cancelled = true; if (timer) window.clearTimeout(timer); };
  }, [orderId, email, isLoading, sourceId, guestToken, onSettled]);

  if (isLoading || (!order && !failed)) return <CustomerSectionSkeleton label="Memeriksa pembayaran" />;
  if (!sourceId && !guestToken) return <CustomerErrorState message="Buka dari perangkat yang dipakai saat memesan, atau masuk dengan akun yang sama." onRetry={onHome} />;
  if (!order?.orderId) return <CustomerErrorState message="Pesanan tidak ditemukan. Periksa riwayat pesananmu." onRetry={onHistory} />;

  const paid = order.status && !["pending", "expired", "cancelled"].includes(order.status);
  if (paid) {
    return (
      <>
        <div className="py-2 text-center">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white"><Check className="h-8 w-8" strokeWidth={3} aria-hidden="true" /></span>
          <h2 className="mt-3 font-display text-2xl font-extrabold">Pesanan diterima</h2>
          <p className="text-sm text-muted-foreground">{order.orderNo}</p>
        </div>
        <div className={CARD}>
          <p className="text-xs text-muted-foreground">{order.fulfillment === "pickup" ? "Ambil di toko" : "Diantar"}</p>
          <p className="text-lg font-extrabold">{order.serviceDate ? formatDateLong(order.serviceDate) : ""}</p>
          <p className="text-sm text-muted-foreground">{order.slot}</p>
          <div className="mt-3 space-y-1 border-t border-border pt-3 text-sm">
            {(order.items ?? []).map((item) => <div key={item.productId} className="flex justify-between"><span>{item.name} × {item.qty}</span><b className="tabular-nums">{formatRupiah(item.unitPrice * item.qty)}</b></div>)}
            {(order.deliveryFee ?? 0) > 0 ? <div className="flex justify-between text-muted-foreground"><span>Ongkir kurir</span><span className="tabular-nums">{formatRupiah(order.deliveryFee ?? 0)}</span></div> : null}
          </div>
          <div className="mt-2 flex justify-between border-t border-border pt-2 text-lg font-extrabold"><span>Total lunas</span><span className="tabular-nums">{formatRupiah(order.total ?? 0)}</span></div>
        </div>
        <div className={CARD}><p className="mb-3 font-bold">Status pesanan</p><Tracker order={order} /></div>
        {order.isGuest ? <Notice>Bukti bayar dikirim ke {order.customerEmail}. Simpan nomor pesanan {order.orderNo}.</Notice> : null}
        <FixedDock>{order.isGuest ? null : <Primary onClick={onHistory}>Lihat riwayat</Primary>}<Ghost onClick={onHome}>Kembali ke beranda</Ghost></FixedDock>
      </>
    );
  }
  if (order.status === "expired" || order.status === "cancelled") {
    return <div className={cn(CARD, "space-y-3 text-center")}><p className="font-display text-lg font-black">Pembayaran tidak selesai</p><p className="text-sm text-muted-foreground">Pesanan ini sudah dibatalkan dan kuotanya dilepas. Buat pesanan baru bila masih ingin memesan.</p><Primary onClick={onRetry}>Pesan lagi</Primary></div>;
  }
  return (
    <div className={cn(CARD, "space-y-3 text-center")} aria-live="polite">
      <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" aria-hidden="true" />
      <p className="font-display text-lg font-black">Menunggu konfirmasi pembayaran</p>
      <p className="text-sm text-muted-foreground">{timedOut || failed ? "Konfirmasi belum masuk. Bila kamu sudah membayar, status akan diperbarui otomatis; cek lagi sebentar." : "Halaman ini berpindah sendiri begitu pembayaranmu terkonfirmasi."}</p>
      {order.invoiceUrl ? <Ghost onClick={() => window.location.assign(order.invoiceUrl as string)}>Lanjutkan pembayaran</Ghost> : null}
    </div>
  );
}

// ───────────────────────── riwayat ─────────────────────────
function HistoryStep({ overview, onOpen }: { overview: Enabled; onOpen: (orderId: string) => void }) {
  if (overview.mine.length === 0) return <Notice>Belum ada pre-order. Pesanan yang sudah dibayar muncul di sini.</Notice>;
  const label: Record<string, string> = { paid: "Dibayar", preparing: "Diproduksi", ready: "Siap", completed: "Selesai", cancelled: "Dibatalkan" };
  return (
    <>
      {overview.mine.map((order) => (
        <button key={order.orderId} type="button" onClick={() => onOpen(order.orderId)} className={cn(CARD, "flex w-full items-center gap-3 text-left")}>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><b>Djuni Bakery</b><span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">Pre-order</span></div>
            <p className="text-xs text-muted-foreground">{order.fulfillment === "pickup" ? "Ambil" : "Kirim"} {formatDateShort(order.serviceDate)} · {order.loyang} loyang · {order.orderNo}</p>
            <p className="text-sm font-bold tabular-nums">{formatRupiah(order.total)}</p>
          </div>
          <span className={cn("rounded-full px-2.5 py-1 text-[11px] font-bold", order.status === "completed" ? "bg-emerald-100 text-emerald-700" : order.status === "cancelled" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800")}>{label[order.status] ?? order.status}</span>
        </button>
      ))}
    </>
  );
}

// ───────────────────────── alur ─────────────────────────
export function BakeryFlow({ username, step, orderId }: { username?: string; step?: Step; orderId?: string }) {
  const navigate = useNavigate();
  const { overview, state, reload } = useBakery();
  const { draft, update, clear } = useDraft();
  const { customer, isAuthenticated } = useCustomerAuth();
  const current: Step = step ?? "tanggal";
  const leaving = useRef(false);

  // Tanpa username (tautan publik /djuni-bakery) pelanggan tetap bisa memesan sebagai tamu.
  const basePath = username ? `/${encodeURIComponent(username)}/djuni-bakery` : "/djuni-bakery";
  const open = useCallback((search: BakerySearch, replace = false) => navigate({ to: basePath as never, search: search as never, replace }), [navigate, basePath]);
  const go = useCallback((next: Step, replace = false) => open({ step: next }, replace), [open]);
  const goHome = useCallback(() => navigate({ to: (username ? `/${encodeURIComponent(username)}` : "/") as never }), [navigate, username]);

  // Prefill kontak penerima dari profil, sekali.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !customer) return;
    prefilled.current = true;
    update((prev) => ({ name: prev.name || customer.name || "", email: prev.email || customer.email || "", phone: prev.phone || customer.phone || "", address: prev.address || customer.address || "" }));
  }, [customer, update]);

  // Langkah yang butuh data sebelumnya: kembali ke langkah yang tepat.
  const enabled = overview?.enabled ? overview : null;
  const dayOk = Boolean(enabled && draft.date && isSelectable(dayState(enabled.days.find((d) => d.date === draft.date))));
  useEffect(() => {
    if (!enabled || !FLOW.includes(current) || leaving.current) return;
    if (current !== "tanggal" && !dayOk) { clear(); go("tanggal", true); return; }
    if (["ambil", "alamat", "review", "bayar"].includes(current) && cartQuantity(draft.cart) === 0) go("menu", true);
    else if (["alamat", "review", "bayar"].includes(current) && !draft.slot) go("ambil", true);
    else if (["review", "bayar"].includes(current) && !validContact(draft)) go("alamat", true);
  }, [enabled, current, dayOk, draft, clear, go]);

  // Kuota bisa berubah saat pelanggan memilih: jumlah di keranjang tidak boleh melebihi sisa terbaru.
  useEffect(() => {
    if (!enabled || !draft.date) return;
    const day = enabled.days.find((d) => d.date === draft.date);
    if (!day || cartQuantity(draft.cart) <= remaining(day)) return;
    update({ cart: {} });
    toast.message("Kuota tanggal ini berubah. Pilih ulang pastrymu.");
  }, [enabled, draft.date, draft.cart, update]);

  const onQty = (productId: string, delta: number) => {
    if (!enabled || !draft.date) return;
    const day = enabled.days.find((d) => d.date === draft.date);
    update((prev) => {
      const next = Math.max(0, (prev.cart[productId] ?? 0) + delta);
      const cart = { ...prev.cart, [productId]: next };
      if (delta > 0 && day && cartQuantity(cart) > remaining(day)) return {};
      return { cart };
    });
  };

  const login = () => {
    try { window.sessionStorage.setItem(INTENT_KEY, "1"); } catch { /* mode privat */ }
    navigate({ to: "/masuk", search: { next: "djuni-bakery" } as never });
  };

  const historyRight = isAuthenticated && username ? (
    <button type="button" onClick={() => go("riwayat")} aria-label="Pesanan saya" className="flex h-11 w-11 items-center justify-center rounded-full bg-muted/70"><History className="h-5 w-5" /></button>
  ) : undefined;

  if (state === "loading" && !overview) return <Shell title="Djuni Bakery" subtitle="Pre-order pastry" onBack={goHome}><CustomerSectionSkeleton label="Memuat Djuni Bakery" /></Shell>;
  if (!overview || state === "error") return <Shell title="Djuni Bakery" onBack={goHome}><CustomerErrorState message="Djuni Bakery belum dapat dimuat. Periksa koneksi lalu coba lagi." onRetry={() => void reload()} /></Shell>;
  if (!overview.enabled) return <Shell title="Djuni Bakery" onBack={goHome}><div className={cn(CARD, "p-6 text-center")}><p className="font-display text-lg font-black">Segera hadir</p><p className="mt-1 text-sm text-muted-foreground">Pre-order Djuni Bakery belum dibuka. Pantau terus ya.</p></div></Shell>;

  const ov = overview;
  const titles: Record<Step, string> = { tanggal: "Pilih tanggal", menu: "Pilih pastry", ambil: "Ambil atau antar", alamat: draft.fulfillment === "delivery" ? "Data & alamat" : "Data pemesan", review: "Review pesanan", bayar: "Pembayaran", selesai: "Status pesanan", riwayat: "Pesanan saya" };
  const back: Record<Step, () => void> = {
    tanggal: goHome, menu: () => go("tanggal"), ambil: () => go("menu"), alamat: () => go("ambil"),
    review: () => go("alamat"), bayar: () => go("review"), selesai: goHome, riwayat: () => go("tanggal"),
  };

  let content: ReactNode;
  switch (current) {
    case "tanggal":
      content = <DateStep overview={ov} draft={draft} onPick={(date) => update((prev) => ({ date, cart: prev.date === date ? prev.cart : {} }))} onNext={() => go("menu")} />;
      break;
    case "menu":
      content = <MenuStep overview={ov} draft={draft} onQty={onQty} onNext={() => go("ambil")} />;
      break;
    case "ambil":
      content = <FulfilStep overview={ov} draft={{ ...draft, slot: draft.slot }} update={update} onChangeDate={() => go("tanggal")} onNext={() => go("alamat")} />;
      break;
    case "alamat":
      content = <AddressStep overview={ov} draft={draft} update={update} onNext={() => go("review")} />;
      break;
    case "review":
      content = <ReviewStep overview={ov} draft={draft} update={update} onNext={() => go("bayar")} />;
      break;
    case "bayar":
      content = <PayStep overview={ov} draft={draft} update={update} username={username} basePath={basePath} onLogin={login} onPaid={(id) => { leaving.current = true; clear(); void reload(); open({ step: "selesai", o: id }, true); }} />;
      break;
    case "selesai":
      content = orderId
        ? <DoneStep orderId={orderId} onHistory={() => go("riwayat")} onHome={goHome} onRetry={() => { clear(); go("tanggal"); }} onSettled={clear} />
        : <CustomerErrorState message="Pesanan tidak ditemukan." onRetry={() => go("riwayat")} />;
      break;
    case "riwayat":
      content = <HistoryStep overview={ov} onOpen={(id) => open({ step: "selesai", o: id })} />;
      break;
  }

  return <Shell title={titles[current]} step={current} onBack={back[current]} right={historyRight} withDock={current !== "riwayat"}>{content}</Shell>;
}
