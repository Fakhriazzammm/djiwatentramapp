import { createLazyFileRoute } from "@tanstack/react-router";
import { CakeSlice, ChevronLeft, ChevronRight, Loader2, Minus, Plus, RefreshCw, Send } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { invokeDirectFetch } from "@/lib/api-helper";
import { requestAdminConfirm } from "@/lib/admin-dialogs";

export const Route = createLazyFileRoute("/admin/djuni-bakery")({ component: AdminDjuniBakery });

type Row = Record<string, any>;
type Tab = "kalender" | "pesanan" | "produk";
const TABS: Array<{ id: Tab; label: string }> = [{ id: "kalender", label: "Kalender dan kuota" }, { id: "pesanan", label: "Pesanan" }, { id: "produk", label: "Produk dan aturan" }];
const SUPABASE_URL = String(import.meta.env.VITE_SUPABASE_URL ?? "").replace(/\/$/, "");
const ADMIN_SECRET = String(import.meta.env.VITE_ADMIN_SECRET ?? "").trim();
const ANON_KEY = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();
const rupiah = (n: unknown) => `Rp${Math.round(Number(n) || 0).toLocaleString("id-ID")}`;
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const STATUS_LABEL: Record<string, string> = { paid: "Dibayar", preparing: "Diproduksi", ready: "Siap", completed: "Selesai", cancelled: "Dibatalkan" };
const NEXT: Record<string, { to: string; label: string }> = { paid: { to: "preparing", label: "Mulai produksi" }, preparing: { to: "ready", label: "Tandai siap" }, ready: { to: "completed", label: "Selesai" } };

async function call<T = Row>(action: string, payload: Row = {}): Promise<T> {
  if (!ADMIN_SECRET) throw new Error("VITE_ADMIN_SECRET belum dikonfigurasi");
  const body = await invokeDirectFetch<{ result?: T }>(`${SUPABASE_URL}/functions/v1/bakery-preorder`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-admin-secret": ADMIN_SECRET, ...(ANON_KEY ? { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` } : {}) },
    body: JSON.stringify({ action, ...payload }),
  });
  return (body.result ?? ({} as T)) as T;
}

const todayJakarta = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jakarta" }).format(new Date());
const dayLong = (value: string) => new Date(`${value}T00:00:00+07:00`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const itemsText = (o: Row) => (o.items ?? []).map((i: Row) => `${i.name} ×${i.qty}`).join(", ");

function statusBadge(status: string) {
  const variant = status === "completed" ? "success" : status === "cancelled" ? "destructive" : status === "paid" ? "info" : "warning";
  return <Badge variant={variant as any}>{STATUS_LABEL[status] ?? status}</Badge>;
}

function AdminDjuniBakery() {
  const [tab, setTab] = useState<Tab>("kalender");
  const [month, setMonth] = useState(() => todayJakarta().slice(0, 7));
  const [summary, setSummary] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setSummary(await call("admin-summary", { month })); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Gagal memuat"); } finally { setLoading(false); }
  }, [month]);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2"><CakeSlice className="h-6 w-6 text-amber-700" /><h1 className="text-xl font-black">Djuni Bakery</h1>{summary ? <Badge variant={summary.settings?.enabled ? "success" : "secondary"}>{summary.settings?.enabled ? "Menerima pesanan" : "Ditutup"}</Badge> : null}</div>
        <Button variant="outline" size="sm" onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Muat ulang</Button>
      </header>
      {error ? <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive">{error}</p> : null}
      <nav className="flex flex-wrap gap-1.5" role="tablist" aria-label="Bagian Djuni Bakery">
        {TABS.map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} className={`min-h-10 rounded-full px-4 text-sm font-bold ${tab === item.id ? "bg-primary text-primary-foreground" : "bg-muted"}`}>{item.label}</button>)}
      </nav>
      {loading && !summary ? <Skeleton className="h-40 w-full" /> : null}
      {summary && tab === "kalender" ? <CalendarTab summary={summary} month={month} onMonth={setMonth} onChanged={load} /> : null}
      {summary && tab === "pesanan" ? <OrdersTab summary={summary} onChanged={load} /> : null}
      {summary && tab === "produk" ? <ProductsTab summary={summary} onChanged={load} /> : null}
    </div>
  );
}

function useRun(onChanged: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast.success(ok); await onChanged(); } catch (e) { toast.error(e instanceof Error ? e.message : "Gagal"); } finally { setBusy(false); }
  };
  return { busy, run };
}

function OrderTable({ orders, onAdvance, busy }: { orders: Row[]; onAdvance: (order: Row, to: string) => void; busy: boolean }) {
  if (orders.length === 0) return <p className="text-sm text-muted-foreground">Belum ada pesanan.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Tanggal</th><th className="pr-3">No.</th><th className="pr-3">Pelanggan</th><th className="pr-3">Pesanan</th><th className="pr-3">Jenis</th><th className="pr-3">Status</th><th className="pr-3 text-right">Total</th><th /></tr></thead>
        <tbody>
          {orders.map((o) => {
            const next = NEXT[String(o.status)];
            return (
              <tr key={o.orderId} className="border-b align-top">
                <td className="whitespace-nowrap py-2 pr-3">{String(o.serviceDate)}</td>
                <td className="pr-3">{o.orderNo}</td>
                <td className="pr-3">{o.customerName}{o.fulfillment === "delivery" ? <div className="text-xs text-muted-foreground">{o.recipientName} · {o.recipientPhone}<br />{o.address}</div> : null}</td>
                <td className="pr-3">{itemsText(o)}{o.note ? <div className="text-xs text-muted-foreground">Catatan: {o.note}</div> : null}</td>
                <td className="whitespace-nowrap pr-3">{o.fulfillment === "pickup" ? "Ambil" : "Antar"} · {o.slot}</td>
                <td className="pr-3">{statusBadge(String(o.status))}</td>
                <td className="whitespace-nowrap pr-3 text-right">{rupiah(o.total)}</td>
                <td className="whitespace-nowrap py-1">
                  {next ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onAdvance(o, next.to)}>{next.label}</Button> : null}
                  {["paid", "preparing", "ready"].includes(String(o.status)) ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAdvance(o, "cancelled")}>Batalkan</Button> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CalendarTab({ summary, month, onMonth, onChanged }: { summary: Row; month: string; onMonth: (m: string) => void; onChanged: () => Promise<void> }) {
  const { busy, run } = useRun(onChanged);
  const [selected, setSelected] = useState(() => todayJakarta());
  const rules = useMemo(() => new Map<string, Row>((summary.rules ?? []).map((r: Row) => [String(r.service_date), r])), [summary.rules]);
  const usage = (summary.usage ?? {}) as Record<string, { used: number; orders: number }>;
  const defaultQuota = Number(summary.settings?.default_quota ?? 10);
  const [year, mon] = month.split("-").map(Number);
  const lead = (new Date(Date.UTC(year, mon - 1, 1)).getUTCDay() + 6) % 7;
  const total = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const quotaOf = (date: string) => Number(rules.get(date)?.quota_override ?? defaultQuota);
  const rule = rules.get(selected);
  const closed = Boolean(rule?.is_closed);
  const dayOrders = ((summary.orders ?? []) as Row[]).filter((o) => String(o.serviceDate) === selected);
  const shift = (delta: number) => { const d = new Date(Date.UTC(year, mon - 1 + delta, 1)); onMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`); };
  const saveRule = (patch: Row, ok: string) => run(() => call("admin-date-rule", { date: selected, quota: rule?.quota_override ?? null, closed, reason: rule?.reason ?? "", ...patch }), ok);
  const advance = async (order: Row, to: string) => {
    if (to === "cancelled" && !(await requestAdminConfirm({ title: "Batalkan pesanan?", message: `${order.orderNo} akan dibatalkan dan kuota dilepas. Pengembalian dana dilakukan manual.` }))) return;
    await run(() => call("ops-advance", { orderId: order.orderId, to }), "Status diperbarui");
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section className="rounded-2xl border bg-card p-4">
        <div className="mb-3 flex items-center">
          <Button size="icon" variant="ghost" aria-label="Bulan sebelumnya" onClick={() => shift(-1)}><ChevronLeft className="h-4 w-4" /></Button>
          <b className="flex-1 text-center">{MONTHS[mon - 1]} {year}</b>
          <Button size="icon" variant="ghost" aria-label="Bulan berikutnya" onClick={() => shift(1)}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs">
          {["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"].map((d) => <div key={d} className="py-1 font-bold text-muted-foreground">{d}</div>)}
          {Array.from({ length: lead }, (_, i) => <div key={`e${i}`} />)}
          {Array.from({ length: total }, (_, i) => {
            const date = `${month}-${String(i + 1).padStart(2, "0")}`;
            const used = usage[date]?.used ?? 0;
            const q = quotaOf(date);
            const isClosed = Boolean(rules.get(date)?.is_closed);
            return (
              <button key={date} type="button" aria-pressed={selected === date} onClick={() => setSelected(date)} className={`rounded-lg px-1 py-1.5 ${selected === date ? "bg-primary text-primary-foreground" : isClosed ? "bg-amber-100 text-amber-900" : "hover:bg-muted"}`}>
                <div className="font-bold">{i + 1}</div>
                <div className="mx-auto mt-0.5 h-1 w-4/5 overflow-hidden rounded bg-black/10"><div className="h-full bg-current" style={{ width: `${Math.min(100, (used / Math.max(1, q)) * 100)}%` }} /></div>
                <div className="mt-0.5 text-[10px]">{isClosed ? "Libur" : `${used}/${q}`}</div>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Angka = loyang terpakai / kuota. Kuota standar {defaultQuota} per hari.</p>
      </section>
      <div className="space-y-4">
        <section className="rounded-2xl border bg-card p-4">
          <h2 className="font-bold">{dayLong(selected)}</h2>
          <div className="mt-3 flex items-center gap-3">
            <div className="flex-1"><p className="text-xs text-muted-foreground">Kuota loyang</p><p className="font-bold">{usage[selected]?.used ?? 0} terpakai dari {quotaOf(selected)}</p></div>
            <div className="flex items-center gap-1 rounded-full bg-muted p-1">
              <Button size="icon" variant="ghost" aria-label="Kurangi kuota" disabled={busy || quotaOf(selected) <= 0} onClick={() => void saveRule({ quota: quotaOf(selected) - 1 }, "Kuota diperbarui")}><Minus className="h-4 w-4" /></Button>
              <b className="min-w-6 text-center tabular-nums">{quotaOf(selected)}</b>
              <Button size="icon" variant="ghost" aria-label="Tambah kuota" disabled={busy} onClick={() => void saveRule({ quota: quotaOf(selected) + 1 }, "Kuota diperbarui")}><Plus className="h-4 w-4" /></Button>
            </div>
          </div>
          <div className="mt-3 flex items-center gap-3 border-t pt-3">
            <div className="flex-1"><p className="font-bold">Tanggal dibuka</p><p className="text-xs text-muted-foreground">{closed ? "Pelanggan melihat tanggal ini sebagai libur" : "Pelanggan bisa memesan"}</p></div>
            <Button size="sm" variant={closed ? "default" : "outline"} disabled={busy} onClick={() => void saveRule({ closed: !closed }, closed ? "Tanggal dibuka" : "Tanggal ditutup")}>{closed ? "Buka tanggal" : "Tutup tanggal"}</Button>
          </div>
          {closed ? <Input className="mt-3" aria-label="Alasan libur" placeholder="Alasan libur (opsional)" defaultValue={rule?.reason ?? ""} onBlur={(e) => { if (e.target.value !== (rule?.reason ?? "")) void saveRule({ reason: e.target.value }, "Alasan disimpan"); }} /> : null}
        </section>
        <section className="rounded-2xl border bg-card p-4">
          <h2 className="mb-2 font-bold">Pesanan tanggal ini</h2>
          <OrderTable orders={dayOrders} onAdvance={(o, to) => void advance(o, to)} busy={busy} />
        </section>
      </div>
    </div>
  );
}

function OrdersTab({ summary, onChanged }: { summary: Row; onChanged: () => Promise<void> }) {
  const { busy, run } = useRun(onChanged);
  const advance = async (order: Row, to: string) => {
    if (to === "cancelled" && !(await requestAdminConfirm({ title: "Batalkan pesanan?", message: `${order.orderNo} akan dibatalkan dan kuota dilepas. Pengembalian dana dilakukan manual.` }))) return;
    await run(() => call("ops-advance", { orderId: order.orderId, to }), "Status diperbarui");
  };
  const orders = (summary.orders ?? []) as Row[];
  return (
    <section className="rounded-2xl border bg-card p-4">
      <h2 className="mb-2 font-bold">Pesanan bulan ini ({orders.length})</h2>
      <OrderTable orders={orders} onAdvance={(o, to) => void advance(o, to)} busy={busy} />
    </section>
  );
}

function ProductsTab({ summary, onChanged }: { summary: Row; onChanged: () => Promise<void> }) {
  const { busy, run } = useRun(onChanged);
  const s = summary.settings ?? {};
  const [stockChat, setStockChat] = useState(String(s.telegram_stock_chat_id ?? ""));
  const [txChat, setTxChat] = useState(String(s.telegram_transaction_chat_id ?? ""));
  const [fee, setFee] = useState(String(s.courier_fee ?? 12000));
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section className="rounded-2xl border bg-card p-4">
        <h2 className="mb-2 font-bold">Produk pastry</h2>
        {((summary.products ?? []) as Row[]).map((p) => (
          <div key={p.product_id} className="flex items-center gap-3 border-b py-2 last:border-0">
            <div className="min-w-0 flex-1"><p className="font-bold">{p.name}</p><p className="text-xs text-muted-foreground">{p.category} · {p.pieces} potong · {p.size_label}</p></div>
            <Input className="w-28" type="number" inputMode="numeric" aria-label={`Harga ${p.name}`} defaultValue={p.price} onBlur={(e) => { const v = Number(e.target.value); if (v && v !== Number(p.price)) void run(() => call("admin-product-update", { productId: p.product_id, price: v }), "Harga disimpan"); }} />
            <Button size="sm" variant={p.is_available ? "outline" : "default"} disabled={busy} onClick={() => void run(() => call("admin-product-update", { productId: p.product_id, isAvailable: !p.is_available }), p.is_available ? "Produk disembunyikan" : "Produk ditampilkan")}>{p.is_available ? "Sembunyikan" : "Tampilkan"}</Button>
          </div>
        ))}
      </section>
      <section className="space-y-3 rounded-2xl border bg-card p-4">
        <h2 className="font-bold">Aturan pre-order</h2>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-xl bg-muted p-3"><p className="text-xs text-muted-foreground">Pesan paling cepat</p><b>H-{s.min_lead_days}</b></div>
          <div className="rounded-xl bg-muted p-3"><p className="text-xs text-muted-foreground">Paling jauh</p><b>{s.max_ahead_days} hari</b></div>
          <div className="rounded-xl bg-muted p-3"><p className="text-xs text-muted-foreground">Jam</p><b>{((s.slots ?? []) as string[])[0]?.slice(0, 5)} – {((s.slots ?? []) as string[]).slice(-1)[0]?.slice(-5)}</b></div>
          <div className="rounded-xl bg-muted p-3"><p className="text-xs text-muted-foreground">Pembayaran</p><b>Lunas di muka</b></div>
        </div>
        <div className="flex items-center gap-2"><span className="flex-1 text-sm">Kuota standar per hari</span>
          <Button size="icon" variant="outline" aria-label="Kurangi" disabled={busy || Number(s.default_quota) <= 1} onClick={() => void run(() => call("admin-settings", { defaultQuota: Number(s.default_quota) - 1 }), "Kuota standar disimpan")}><Minus className="h-4 w-4" /></Button>
          <b className="min-w-8 text-center tabular-nums">{s.default_quota}</b>
          <Button size="icon" variant="outline" aria-label="Tambah" disabled={busy} onClick={() => void run(() => call("admin-settings", { defaultQuota: Number(s.default_quota) + 1 }), "Kuota standar disimpan")}><Plus className="h-4 w-4" /></Button>
        </div>
        <div className="flex items-center gap-2"><label htmlFor="bk-fee" className="flex-1 text-sm">Ongkir kurir (flat)</label><Input id="bk-fee" className="w-28" type="number" inputMode="numeric" value={fee} onChange={(e) => setFee(e.target.value)} onBlur={() => { const v = Number(fee); if (Number.isInteger(v) && v !== Number(s.courier_fee)) void run(() => call("admin-settings", { courierFee: v }), "Ongkir disimpan"); }} /></div>
        <div className="flex items-center gap-2 border-t pt-3"><span className="flex-1 text-sm font-bold">Menerima pesanan</span><Button size="sm" variant={s.enabled ? "outline" : "default"} disabled={busy} onClick={() => void run(() => call("admin-settings", { enabled: !s.enabled }), s.enabled ? "Pre-order ditutup" : "Pre-order dibuka")}>{s.enabled ? "Tutup sementara" : "Buka"}</Button></div>
        <div className="space-y-2 border-t pt-3">
          <p className="font-bold">Notifikasi Telegram</p>
          <p className="text-xs text-muted-foreground">Menunggu kirim: {summary.outbox?.waiting ?? 0} · gagal: {summary.outbox?.failed ?? 0}. Dikirim lewat bot Kaelis (supervisor). Grup Transaksi menerima setiap pesanan lunas; grup Stock Pastry menerima apa yang harus dibuat dan daftar produksi harian.</p>
          <label className="block text-xs font-semibold">ID grup Transaksi<Input className="mt-1" value={txChat} onChange={(e) => setTxChat(e.target.value)} placeholder="-100…" /></label>
          <label className="block text-xs font-semibold">ID grup Stock Pastry<Input className="mt-1" value={stockChat} onChange={(e) => setStockChat(e.target.value)} placeholder="-100…" /></label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void run(() => call("admin-settings", { telegramTransactionChatId: txChat, telegramStockChatId: stockChat }), "ID grup disimpan")}>Simpan ID grup</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => call("admin-test-telegram"), "Pesan tes terkirim ke kedua grup")}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Kirim tes</Button>
            <Button size="sm" variant="outline" disabled={busy || !(summary.outbox?.failed > 0)} onClick={() => void run(() => call("admin-retry-outbox"), "Kirim ulang diproses")}>Kirim ulang yang gagal</Button>
          </div>
        </div>
      </section>
    </div>
  );
}
