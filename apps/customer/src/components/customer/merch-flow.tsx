import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Check, History, Info, Loader2, Minus, Plus, ShoppingBag, Store, Truck, Wallet } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CustomerHeader } from "@/components/customer/customer-shell";
import { CustomerErrorState, CustomerSectionSkeleton } from "@/components/customer/customer-states";
import { useCustomerAuth } from "@/hooks/use-customer-auth";
import {
  createMerchOrder, fetchMerch, fetchMerchOrder, merchDate, merchRupiah, validMerchContact,
  type MerchFulfillment, type MerchOrder, type MerchOverview, type MerchProduct,
} from "@/lib/merch-api";
import { cn } from "@/lib/utils";

export type MerchStep = "produk" | "kirim" | "review" | "bayar" | "selesai" | "riwayat";
export const MERCH_STEPS = ["produk", "kirim", "review", "bayar", "selesai", "riwayat"] as const;
export type MerchSearch = { step?: MerchStep; o?: string };
export const validateMerchSearch = (search: Record<string, unknown>): MerchSearch => ({
  step: MERCH_STEPS.find((step) => step === search.step),
  o: typeof search.o === "string" && /^[A-Za-z0-9_]{6,80}$/.test(search.o) ? search.o : undefined,
});

type Enabled = Extract<MerchOverview, { enabled: true }>;
type PayMethod = "mayar" | "wallet";
type Cart = Record<string, number>;

const CARD = "rounded-[22px] bg-card p-4 shadow-[0_1px_2px_rgba(20,32,63,0.06),0_8px_24px_rgba(20,32,63,0.05)]";
const FIELD = "mt-1 min-h-12 w-full rounded-2xl border border-border bg-background px-4 py-3 text-base font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";
const STEP_NUMBER: Partial<Record<MerchStep, number>> = { produk: 1, kirim: 2, review: 3, bayar: 4 };
const DRAFT_KEY = "djiwa.merch.draft.v1";
// Data pemesan dipakai bersama dengan Djuni Bakery supaya cukup diisi sekali.
const CONTACT_KEY = "djiwa.bakery.contact.v1";
const GUEST_ORDERS_KEY = "djiwa.merch.guest-orders.v1";
const REFRESH_MS = 60_000;

type Contact = { name: string; email: string; phone: string; address: string };
type Draft = Contact & { cart: Cart; fulfillment: MerchFulfillment; note: string; method: PayMethod; key: string; keySig: string; guestToken: string };
const EMPTY: Draft = { cart: {}, fulfillment: "pickup", name: "", email: "", phone: "", address: "", note: "", method: "mayar", key: "", keySig: "", guestToken: "" };

const readJson = <T,>(storage: Storage, key: string, fallback: T): T => { try { const raw = storage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; } };
const readContact = () => readJson<Partial<Contact>>(window.localStorage, CONTACT_KEY, {});
const saveContact = (c: Contact) => { try { window.localStorage.setItem(CONTACT_KEY, JSON.stringify(c)); } catch { /* mode privat */ } };
const guestOrders = () => readJson<Record<string, string>>(window.localStorage, GUEST_ORDERS_KEY, {});
const rememberGuestOrder = (orderId: string, token: string) => { try { window.localStorage.setItem(GUEST_ORDERS_KEY, JSON.stringify({ ...guestOrders(), [orderId]: token })); } catch { /* mode privat */ } };
export const merchGuestTokenFor = (orderId: string) => guestOrders()[orderId] ?? "";
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
const cartQty = (cart: Cart) => Object.values(cart).reduce((s, q) => s + (q > 0 ? q : 0), 0);
const cartSubtotal = (cart: Cart, products: MerchProduct[]) => products.reduce((s, p) => s + p.price * (cart[p.productId] ?? 0), 0);
const cartItems = (cart: Cart) => Object.entries(cart).filter(([, q]) => q > 0).map(([productId, qty]) => ({ productId, qty }));

function useDraft() {
  const [draft, setDraft] = useState<Draft>(() => {
    const c = readContact();
    return { ...EMPTY, name: c.name ?? "", email: c.email ?? "", phone: c.phone ?? "", address: c.address ?? "", ...readJson<Partial<Draft>>(window.sessionStorage, DRAFT_KEY, {}) };
  });
  const update = useCallback((patch: Partial<Draft> | ((prev: Draft) => Partial<Draft>)) => {
    setDraft((prev) => {
      const next = { ...prev, ...(typeof patch === "function" ? patch(prev) : patch) };
      try { window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(next)); } catch { /* mode privat */ }
      return next;
    });
  }, []);
  const clear = useCallback(() => {
    setDraft((prev) => ({ ...EMPTY, name: prev.name, email: prev.email, phone: prev.phone, address: prev.address }));
    try { window.sessionStorage.removeItem(DRAFT_KEY); } catch { /* mode privat */ }
  }, []);
  return { draft, update, clear };
}

function useMerch() {
  const { customer, isLoading } = useCustomerAuth();
  const sourceId = customer?.sourceId ?? null;
  const email = customer?.email ?? null;
  const [overview, setOverview] = useState<MerchOverview | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const reload = useCallback(async () => {
    try { setOverview(await fetchMerch({ sourceId, email })); setState("ready"); }
    catch { setState((prev) => (prev === "ready" ? prev : "error")); }
  }, [sourceId, email]);
  useEffect(() => {
    if (isLoading) return;
    void reload();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void reload(); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isLoading, reload]);
  return { overview, state, reload };
}

// ───────────────────────── kerangka ─────────────────────────
function Shell({ title, step, onBack, right, children }: { title: string; step?: MerchStep; onBack: () => void; right?: ReactNode; children: ReactNode }) {
  const number = step ? STEP_NUMBER[step] : undefined;
  return (
    <main className="app-page min-h-app bg-background pb-[calc(11rem+max(1rem,var(--safe-area-bottom,0px)))]">
      <CustomerHeader title={title} subtitle={number ? `Merchandise · langkah ${number} dari 4` : "Merchandise Djiwa Tentram"} onBack={onBack} leading={<ArrowLeft className="h-4 w-4" />} right={right} />
      {number ? (
        <div className="mx-3 mt-2 h-1 overflow-hidden rounded-full bg-border" role="progressbar" aria-valuemin={1} aria-valuemax={4} aria-valuenow={number} aria-label={`Langkah ${number} dari 4`}>
          <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${number * 25}%` }} />
        </div>
      ) : null}
      <div className="space-y-3 px-3 pt-4">{children}</div>
    </main>
  );
}
function Primary({ children, onClick, disabled, busy }: { children: ReactNode; onClick: () => void; disabled?: boolean; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled || busy} className="flex min-h-14 w-full items-center justify-center gap-2 rounded-[18px] bg-primary px-5 text-base font-bold text-primary-foreground shadow-lg transition active:scale-[.98] disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none">
      {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : null}{children}
    </button>
  );
}
function Ghost({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="flex min-h-12 w-full items-center justify-center rounded-[16px] border border-border bg-card px-4 text-sm font-bold">{children}</button>;
}
function Notice({ tone = "info", children }: { tone?: "info" | "bad"; children: ReactNode }) {
  return <div role={tone === "bad" ? "alert" : undefined} className={cn("flex gap-2 rounded-2xl px-3 py-2.5 text-[13px] leading-snug", tone === "bad" ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-900")}><Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{children}</span></div>;
}
function Dock({ children }: { children: ReactNode }) {
  return <div className="fixed inset-x-0 bottom-[calc(62px+max(1rem,var(--safe-area-bottom,0px)))] z-40 mx-auto w-full max-w-md space-y-2 bg-gradient-to-t from-background via-background/95 to-transparent px-3 pb-5 pt-6">{children}</div>;
}

// ───────────────────────── 1. produk ─────────────────────────
function ProductStep({ overview, draft, onQty, onNext }: { overview: Enabled; draft: Draft; onQty: (id: string, delta: number) => void; onNext: () => void }) {
  const qty = cartQty(draft.cart);
  const subtotal = cartSubtotal(draft.cart, overview.products);
  if (overview.products.length === 0) return <Notice>Belum ada merchandise yang dijual. Pantau terus ya.</Notice>;
  return (
    <>
      <Notice>Pre-order: barang siap <b>{overview.leadDays} hari</b> setelah pembayaran, sekitar {merchDate(overview.readyDate)}.</Notice>
      {overview.products.map((p) => {
        const n = draft.cart[p.productId] ?? 0;
        return (
          <div key={p.productId} className={cn(CARD, "overflow-hidden p-0")}>
            {p.imageUrl ? <img src={p.imageUrl} alt={p.name} className="aspect-square w-full object-cover" loading="lazy" /> : null}
            <div className="flex items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="font-display text-lg font-extrabold leading-tight">{p.name}</p>
                {p.description ? <p className="mt-0.5 text-xs text-muted-foreground">{p.description}</p> : null}
                <p className="mt-1 font-bold tabular-nums text-primary">{merchRupiah(p.price)}</p>
              </div>
              {n === 0 ? (
                <button type="button" onClick={() => onQty(p.productId, 1)} className="min-h-11 rounded-full bg-primary px-5 text-sm font-bold text-primary-foreground">Tambah</button>
              ) : (
                <div className="flex items-center gap-1 rounded-full bg-muted/70 p-1">
                  <button type="button" aria-label={`Kurangi ${p.name}`} onClick={() => onQty(p.productId, -1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-card"><Minus className="h-4 w-4" /></button>
                  <span className="w-7 text-center font-bold tabular-nums" aria-live="polite">{n}</span>
                  <button type="button" aria-label={`Tambah ${p.name}`} disabled={n >= p.maxPerOrder} onClick={() => onQty(p.productId, 1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"><Plus className="h-4 w-4" /></button>
                </div>
              )}
            </div>
          </div>
        );
      })}
      <Dock><Primary onClick={onNext} disabled={qty === 0}>{qty === 0 ? "Pilih produk dulu" : `Lanjut · ${qty} item · ${merchRupiah(subtotal)}`}</Primary></Dock>
    </>
  );
}

// ───────────────────────── 2. pengiriman + data pemesan ─────────────────────────
function ShipStep({ overview, draft, update, onNext }: { overview: Enabled; draft: Draft; update: (p: Partial<Draft>) => void; onNext: () => void }) {
  const delivery = draft.fulfillment === "delivery";
  const ready = validMerchContact(draft);
  const next = () => { saveContact({ name: draft.name.trim(), email: draft.email.trim(), phone: draft.phone.trim(), address: draft.address.trim() || readContact().address || "" }); onNext(); };
  return (
    <>
      <div role="group" aria-label="Cara menerima" className="grid grid-cols-2 gap-1 rounded-2xl bg-muted/70 p-1">
        {([["pickup", "Ambil di toko", Store], ["delivery", "Antar", Truck]] as const).map(([value, label, Icon]) => (
          <button key={value} type="button" aria-pressed={draft.fulfillment === value} onClick={() => update({ fulfillment: value })} className={cn("flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold", draft.fulfillment === value ? "bg-card shadow-sm" : "text-muted-foreground")}>
            <Icon className="h-4 w-4" aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      <Notice>{delivery ? `Diantar kurir Djiwa Tentram, ongkir ${merchRupiah(overview.courierFee)} flat, mulai ${merchDate(overview.readyDate)}.` : `Ambil di outlet Djiwa Tentram mulai ${merchDate(overview.readyDate)}. Tunjukkan nomor pesanan di kasir.`}</Notice>
      <div className={cn(CARD, "space-y-3")}>
        <p className="text-sm text-muted-foreground">Data pemesan untuk konfirmasi dan bukti bayar. Semua wajib diisi.</p>
        <label className="block text-sm font-bold">Nama {delivery ? "penerima" : "pemesan"}<input className={FIELD} autoComplete="name" value={draft.name} onChange={(e) => update({ name: e.target.value })} /></label>
        <label className="block text-sm font-bold">Email<input className={FIELD} type="email" inputMode="email" autoComplete="email" value={draft.email} onChange={(e) => update({ email: e.target.value })} /></label>
        <label className="block text-sm font-bold">Nomor WhatsApp<input className={FIELD} type="tel" inputMode="tel" autoComplete="tel" placeholder="08xxxxxxxxxx" value={draft.phone} onChange={(e) => update({ phone: e.target.value })} /></label>
        {delivery ? <label className="block text-sm font-bold">Alamat pengiriman lengkap<textarea className={FIELD} rows={3} autoComplete="street-address" placeholder="Jalan, nomor rumah, RT/RW, patokan" value={draft.address} onChange={(e) => update({ address: e.target.value })} /></label> : null}
      </div>
      <Dock><Primary onClick={next} disabled={!ready}>Lanjut ke review</Primary></Dock>
    </>
  );
}

// ───────────────────────── 3. review ─────────────────────────
function ReviewStep({ overview, draft, update, onNext }: { overview: Enabled; draft: Draft; update: (p: Partial<Draft>) => void; onNext: () => void }) {
  const subtotal = cartSubtotal(draft.cart, overview.products);
  const delivery = draft.fulfillment === "delivery";
  const fee = delivery ? overview.courierFee : 0;
  return (
    <>
      <div className={CARD}>
        <p className="text-xs text-muted-foreground">{delivery ? "Diantar" : "Ambil di toko"} · siap mulai</p>
        <p className="font-bold">{merchDate(overview.readyDate)}</p>
        <p className="mt-2 border-t border-border pt-2 text-sm text-muted-foreground">{draft.name} · {draft.phone}<br />{draft.email}{delivery ? <><br />{draft.address}</> : null}</p>
      </div>
      <div className={CARD}>
        {overview.products.filter((p) => (draft.cart[p.productId] ?? 0) > 0).map((p) => (
          <div key={p.productId} className="flex items-center gap-3 py-1.5">
            {p.imageUrl ? <img src={p.imageUrl} alt="" className="h-12 w-12 rounded-2xl object-cover" /> : null}
            <div className="min-w-0 flex-1"><p className="truncate font-bold">{p.name}</p><p className="text-xs text-muted-foreground">{draft.cart[p.productId]} × {merchRupiah(p.price)}</p></div>
            <b className="tabular-nums">{merchRupiah(p.price * (draft.cart[p.productId] ?? 0))}</b>
          </div>
        ))}
      </div>
      <label className={cn(CARD, "block text-sm font-bold")}>Catatan (opsional)
        <textarea className={FIELD} rows={2} maxLength={300} placeholder="Contoh: dibungkus kado" value={draft.note} onChange={(e) => update({ note: e.target.value })} />
      </label>
      <div className={CARD}>
        <div className="flex justify-between py-0.5"><span className="text-muted-foreground">Subtotal</span><b className="tabular-nums">{merchRupiah(subtotal)}</b></div>
        {fee ? <div className="flex justify-between py-0.5"><span className="text-muted-foreground">Ongkir</span><b className="tabular-nums">{merchRupiah(fee)}</b></div> : null}
        <div className="mt-2 flex justify-between border-t border-border pt-2 text-lg font-extrabold"><span>Total</span><span className="tabular-nums">{merchRupiah(subtotal + fee)}</span></div>
      </div>
      <Dock><Primary onClick={onNext}>Lanjut ke pembayaran</Primary></Dock>
    </>
  );
}

// ───────────────────────── 4. bayar ─────────────────────────
function PayStep({ overview, draft, update, username, basePath, onPaid, onLogin }: { overview: Enabled; draft: Draft; update: (p: Partial<Draft>) => void; username?: string; basePath: string; onPaid: (orderId: string) => void; onLogin: () => void }) {
  const { customer, isAuthenticated, isLoading } = useCustomerAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const guest = !isAuthenticated || !customer;
  const method: PayMethod = guest ? "mayar" : draft.method;
  const subtotal = cartSubtotal(draft.cart, overview.products);
  const total = subtotal + (draft.fulfillment === "delivery" ? overview.courierFee : 0);
  const balance = customer?.walletBalance ?? 0;
  const short = method === "wallet" && balance < total;

  const submit = async () => {
    if (busy) return;
    if (!validMerchContact(draft)) { setError("Lengkapi nama, email, nomor WhatsApp, dan alamat (bila diantar)."); return; }
    setBusy(true);
    setError("");
    const delivery = draft.fulfillment === "delivery";
    const contactEmail = draft.email.trim().toLowerCase();
    const signature = JSON.stringify([cartItems(draft.cart), draft.fulfillment, method, draft.name.trim(), contactEmail, draft.phone.trim(), delivery ? draft.address.trim() : "", guest]);
    let key = draft.key;
    let guestToken = draft.guestToken;
    if (guest && !guestToken) { guestToken = newToken(); update({ guestToken }); }
    if (draft.keySig !== signature || !key) { key = crypto.randomUUID(); update({ key, keySig: signature }); }
    try {
      const order = await createMerchOrder({
        sourceId: guest ? "" : customer?.sourceId ?? "", email: guest ? "" : customer?.email ?? "", items: cartItems(draft.cart), fulfillment: draft.fulfillment,
        recipientName: draft.name.trim(), recipientPhone: draft.phone.trim(), contactEmail, address: delivery ? draft.address.trim() : "", note: draft.note,
        paymentMethod: method, idempotencyKey: key, guestToken: guest ? guestToken : undefined, returnUrl: `${window.location.origin}${basePath}?step=selesai`,
      });
      if (guest) rememberGuestOrder(order.orderId, guestToken);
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
    : ([["mayar", "QRIS (Mayar)", "Semua e-wallet dan m-banking", ShoppingBag], ["wallet", "Djiwa Pay", `Saldo ${merchRupiah(balance)}`, Wallet]] as const);
  return (
    <>
      <div className={cn(CARD, "text-center")}><p className="text-xs text-muted-foreground">Total bayar</p><p className="mt-1 font-display text-4xl font-black tabular-nums">{merchRupiah(total)}</p></div>
      <div className={cn(CARD, "text-sm")}><p className="text-xs text-muted-foreground">Pemesan{guest ? " (tamu)" : ""}</p><p className="font-bold">{draft.name}</p><p className="text-muted-foreground">{draft.email} · {draft.phone}</p></div>
      {methods.map(([value, label, hint, Icon]) => (
        <button key={value} type="button" aria-pressed={method === value} onClick={() => update({ method: value })} className={cn("flex w-full items-center gap-3 rounded-[20px] border-2 p-3 text-left", method === value ? "border-primary bg-primary/5" : "border-border bg-card")}>
          <span className={cn("h-5 w-5 shrink-0 rounded-full border-2", method === value ? "border-primary bg-primary shadow-[inset_0_0_0_3px_white]" : "border-muted-foreground/50")} />
          <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
          <span className="flex-1"><b>{label}</b><br /><span className="text-xs text-muted-foreground">{hint}</span></span>
          {value === "wallet" && balance < total ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">Saldo kurang</span> : null}
        </button>
      ))}
      {short ? <Notice tone="bad">Saldo kurang {merchRupiah(total - balance)}. Top up Djiwa Pay atau bayar dengan QRIS.</Notice> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <p className="px-1 text-xs text-muted-foreground">Pre-order dibayar lunas di muka. Barang siap {overview.leadDays} hari setelah pembayaran.</p>
      {guest ? <button type="button" onClick={onLogin} className="px-1 text-left text-xs font-bold text-primary underline">Punya akun? Masuk untuk bayar pakai Djiwa Pay dan simpan riwayat</button> : null}
      <Dock>
        {short ? (
          <>
            <Ghost onClick={() => (username ? navigate({ to: "/$username/saldo", params: { username } }) : onLogin())}>Top up Djiwa Pay</Ghost>
            <Primary onClick={() => update({ method: "mayar" })}>Ganti ke QRIS</Primary>
          </>
        ) : <Primary onClick={() => void submit()} busy={busy}>{busy ? "Menyiapkan pembayaran…" : method === "mayar" ? "Bayar dengan QRIS" : `Bayar ${merchRupiah(total)} dengan Djiwa Pay`}</Primary>}
      </Dock>
    </>
  );
}

// ───────────────────────── selesai ─────────────────────────
function DoneStep({ orderId, onHistory, onHome, onRetry, onSettled }: { orderId: string; onHistory: () => void; onHome: () => void; onRetry: () => void; onSettled: () => void }) {
  const { customer, isLoading } = useCustomerAuth();
  const [order, setOrder] = useState<Partial<MerchOrder> | null>(null);
  const [failed, setFailed] = useState(false);
  const guestToken = merchGuestTokenFor(orderId);
  const sourceId = guestToken ? "" : customer?.sourceId ?? "";
  const email = guestToken ? "" : customer?.email ?? "";

  useEffect(() => {
    if (isLoading || (!sourceId && !guestToken)) return;
    let cancelled = false;
    let timer: number | undefined;
    const started = Date.now();
    const tick = async () => {
      try {
        const next = await fetchMerchOrder(guestToken ? { guestToken, orderId } : { sourceId, email, orderId });
        if (cancelled) return;
        setOrder(next);
        setFailed(false);
        if (next.status && !["pending", "expired", "cancelled"].includes(next.status)) { onSettled(); return; }
        if (next.status && next.status !== "pending") return;
      } catch { if (!cancelled) setFailed(true); }
      if (Date.now() - started > 180_000) return;
      timer = window.setTimeout(() => { if (!cancelled) void tick(); }, 3000);
    };
    void tick();
    return () => { cancelled = true; if (timer) window.clearTimeout(timer); };
  }, [orderId, email, sourceId, guestToken, isLoading, onSettled]);

  if (isLoading || (!order && !failed)) return <CustomerSectionSkeleton label="Memeriksa pembayaran" />;
  if (!sourceId && !guestToken) return <CustomerErrorState message="Buka dari perangkat yang dipakai saat memesan, atau masuk dengan akun yang sama." onRetry={onHome} />;
  if (!order?.orderId) return <CustomerErrorState message="Pesanan tidak ditemukan." onRetry={onHome} />;

  if (order.status && !["pending", "expired", "cancelled"].includes(order.status)) {
    return (
      <>
        <div className="py-2 text-center">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white"><Check className="h-8 w-8" strokeWidth={3} aria-hidden="true" /></span>
          <h2 className="mt-3 font-display text-2xl font-extrabold">Pre-order diterima</h2>
          <p className="text-sm text-muted-foreground">{order.orderNo}</p>
        </div>
        <div className={CARD}>
          <p className="text-xs text-muted-foreground">{order.fulfillment === "pickup" ? "Ambil di toko mulai" : "Diantar mulai"}</p>
          <p className="text-lg font-extrabold">{order.readyDate ? merchDate(order.readyDate) : ""}</p>
          <div className="mt-3 space-y-1 border-t border-border pt-3 text-sm">
            {(order.items ?? []).map((i) => <div key={i.productId} className="flex justify-between"><span>{i.name} × {i.qty}</span><b className="tabular-nums">{merchRupiah(i.unitPrice * i.qty)}</b></div>)}
            {(order.deliveryFee ?? 0) > 0 ? <div className="flex justify-between text-muted-foreground"><span>Ongkir kurir</span><span className="tabular-nums">{merchRupiah(order.deliveryFee ?? 0)}</span></div> : null}
          </div>
          <div className="mt-2 flex justify-between border-t border-border pt-2 text-lg font-extrabold"><span>Total lunas</span><span className="tabular-nums">{merchRupiah(order.total ?? 0)}</span></div>
        </div>
        {order.isGuest ? <Notice>Simpan nomor pesanan {order.orderNo}. Kami hubungi lewat WhatsApp {order.recipientPhone} saat barang siap.</Notice> : null}
        <Dock>{order.isGuest ? null : <Primary onClick={onHistory}>Lihat riwayat</Primary>}<Ghost onClick={onHome}>Kembali ke beranda</Ghost></Dock>
      </>
    );
  }
  if (order.status === "expired" || order.status === "cancelled") {
    return <div className={cn(CARD, "space-y-3 text-center")}><p className="font-display text-lg font-black">Pembayaran tidak selesai</p><p className="text-sm text-muted-foreground">Pesanan ini dibatalkan. Buat pesanan baru bila masih ingin memesan.</p><Primary onClick={onRetry}>Pesan lagi</Primary></div>;
  }
  return (
    <div className={cn(CARD, "space-y-3 text-center")} aria-live="polite">
      <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" aria-hidden="true" />
      <p className="font-display text-lg font-black">Menunggu konfirmasi pembayaran</p>
      <p className="text-sm text-muted-foreground">{failed ? "Konfirmasi belum masuk. Bila sudah membayar, status diperbarui otomatis." : "Halaman ini berpindah sendiri begitu pembayaranmu terkonfirmasi."}</p>
      {order.invoiceUrl ? <Ghost onClick={() => window.location.assign(order.invoiceUrl as string)}>Lanjutkan pembayaran</Ghost> : null}
    </div>
  );
}

function HistoryStep({ overview, onOpen }: { overview: Enabled; onOpen: (orderId: string) => void }) {
  if (overview.mine.length === 0) return <Notice>Belum ada pre-order merchandise. Pesanan yang sudah dibayar muncul di sini.</Notice>;
  const label: Record<string, string> = { paid: "Dibayar", ready: "Siap", completed: "Selesai", cancelled: "Dibatalkan" };
  return (
    <>
      {overview.mine.map((o) => (
        <button key={o.orderId} type="button" onClick={() => onOpen(o.orderId)} className={cn(CARD, "flex w-full items-center gap-3 text-left")}>
          <div className="min-w-0 flex-1">
            <b>Merchandise</b>
            <p className="text-xs text-muted-foreground">{o.qty} item · siap {merchDate(o.readyDate)} · {o.orderNo}</p>
            <p className="text-sm font-bold tabular-nums">{merchRupiah(o.total)}</p>
          </div>
          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800">{label[o.status] ?? o.status}</span>
        </button>
      ))}
    </>
  );
}

// ───────────────────────── alur ─────────────────────────
export function MerchFlow({ username, step, orderId }: { username?: string; step?: MerchStep; orderId?: string }) {
  const navigate = useNavigate();
  const { overview, state, reload } = useMerch();
  const { draft, update, clear } = useDraft();
  const { customer, isAuthenticated } = useCustomerAuth();
  const current: MerchStep = step ?? "produk";
  const leaving = useRef(false);
  const basePath = username ? `/${encodeURIComponent(username)}/merchandise` : "/merchandise";
  const open = useCallback((search: MerchSearch, replace = false) => navigate({ to: basePath as never, search: search as never, replace }), [navigate, basePath]);
  const go = useCallback((next: MerchStep, replace = false) => open({ step: next }, replace), [open]);
  const goHome = useCallback(() => navigate({ to: (username ? `/${encodeURIComponent(username)}` : "/") as never }), [navigate, username]);

  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !customer) return;
    prefilled.current = true;
    update((prev) => ({ name: prev.name || customer.name || "", email: prev.email || customer.email || "", phone: prev.phone || customer.phone || "", address: prev.address || customer.address || "" }));
  }, [customer, update]);

  const enabled = overview?.enabled ? overview : null;
  useEffect(() => {
    if (!enabled || leaving.current) return;
    if (["kirim", "review", "bayar"].includes(current) && cartQty(draft.cart) === 0) go("produk", true);
    else if (["review", "bayar"].includes(current) && !validMerchContact(draft)) go("kirim", true);
  }, [enabled, current, draft, go]);

  const onQty = (productId: string, delta: number) => {
    const product = enabled?.products.find((p) => p.productId === productId);
    update((prev) => ({ cart: { ...prev.cart, [productId]: Math.min(product?.maxPerOrder ?? 10, Math.max(0, (prev.cart[productId] ?? 0) + delta)) } }));
  };
  const login = () => {
    try { window.sessionStorage.setItem("djiwa.merch.intent", "1"); } catch { /* mode privat */ }
    navigate({ to: "/masuk", search: { next: "merchandise" } as never });
  };

  const right = isAuthenticated && username ? (
    <button type="button" onClick={() => go("riwayat")} aria-label="Pesanan saya" className="flex h-11 w-11 items-center justify-center rounded-full bg-muted/70"><History className="h-5 w-5" /></button>
  ) : undefined;

  if (state === "loading" && !overview) return <Shell title="Merchandise" onBack={goHome}><CustomerSectionSkeleton label="Memuat merchandise" /></Shell>;
  if (!overview || state === "error") return <Shell title="Merchandise" onBack={goHome}><CustomerErrorState message="Merchandise belum dapat dimuat. Periksa koneksi lalu coba lagi." onRetry={() => void reload()} /></Shell>;
  if (!overview.enabled) return <Shell title="Merchandise" onBack={goHome}><Notice>Pre-order merchandise sedang ditutup.</Notice></Shell>;

  const ov = overview;
  const titles: Record<MerchStep, string> = { produk: "Merchandise", kirim: draft.fulfillment === "delivery" ? "Data & alamat" : "Data pemesan", review: "Review pesanan", bayar: "Pembayaran", selesai: "Status pesanan", riwayat: "Pesanan saya" };
  const back: Record<MerchStep, () => void> = { produk: goHome, kirim: () => go("produk"), review: () => go("kirim"), bayar: () => go("review"), selesai: goHome, riwayat: () => go("produk") };

  let content: ReactNode;
  switch (current) {
    case "produk": content = <ProductStep overview={ov} draft={draft} onQty={onQty} onNext={() => go("kirim")} />; break;
    case "kirim": content = <ShipStep overview={ov} draft={draft} update={update} onNext={() => go("review")} />; break;
    case "review": content = <ReviewStep overview={ov} draft={draft} update={update} onNext={() => go("bayar")} />; break;
    case "bayar": content = <PayStep overview={ov} draft={draft} update={update} username={username} basePath={basePath} onLogin={login} onPaid={(id) => { leaving.current = true; clear(); void reload(); open({ step: "selesai", o: id }, true); }} />; break;
    case "selesai": content = orderId
      ? <DoneStep orderId={orderId} onHistory={() => go("riwayat")} onHome={goHome} onRetry={() => { clear(); go("produk"); }} onSettled={clear} />
      : <CustomerErrorState message="Pesanan tidak ditemukan." onRetry={goHome} />; break;
    case "riwayat": content = <HistoryStep overview={ov} onOpen={(id) => open({ step: "selesai", o: id })} />; break;
  }
  return <Shell title={titles[current]} step={current} onBack={back[current]} right={right}>{content}</Shell>;
}
