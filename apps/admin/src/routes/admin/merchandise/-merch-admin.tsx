import { Link } from "@tanstack/react-router";
import { Loader2, Package, Plus, RefreshCw, Save, Upload } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { requestAdminConfirm } from "@/lib/admin-dialogs";
import { invokeDirectFetch } from "@/lib/api-helper";

// Admin merchandise: pre-order di app customer (djiwatentram.web.id/merchandise), data di pos.merch_*.
type Row = Record<string, any>;
export type MerchSection = "ringkasan" | "pesanan" | "produk" | "pengaturan";

const SUPABASE_URL = String(import.meta.env.VITE_SUPABASE_URL ?? "").replace(/\/$/, "");
const ADMIN_SECRET = String(import.meta.env.VITE_ADMIN_SECRET ?? "").trim();
const ANON_KEY = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();
const rupiah = (n: unknown) => `Rp${Math.round(Number(n) || 0).toLocaleString("id-ID")}`;
const dateLong = (v?: string | null) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00+07:00`).toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" }) : "-");
const dateTime = (v?: string | null) => (v ? new Date(v).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }) : "-");
const STATUS: Record<string, { label: string; variant: string }> = {
  paid: { label: "Perlu disiapkan", variant: "info" }, ready: { label: "Siap", variant: "warning" },
  completed: { label: "Selesai", variant: "success" }, cancelled: { label: "Dibatalkan", variant: "destructive" },
};
const SECTIONS: Array<{ id: MerchSection; label: string; to: string }> = [
  { id: "ringkasan", label: "Ringkasan", to: "/admin/merchandise/" }, { id: "pesanan", label: "Pesanan", to: "/admin/merchandise/orders" },
  { id: "produk", label: "Produk", to: "/admin/merchandise/products" }, { id: "pengaturan", label: "Pengaturan", to: "/admin/merchandise/settings" },
];

async function call<T = Row>(action: string, payload: Row = {}): Promise<T> {
  if (!ADMIN_SECRET) throw new Error("VITE_ADMIN_SECRET belum dikonfigurasi");
  const body = await invokeDirectFetch<{ result?: T }>(`${SUPABASE_URL}/functions/v1/merch-preorder`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-admin-secret": ADMIN_SECRET, ...(ANON_KEY ? { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` } : {}) },
    body: JSON.stringify({ action, ...payload }),
  });
  return (body.result ?? ({} as T)) as T;
}

function useSummary(status = "all") {
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await call("admin-summary", { status })); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Gagal memuat"); } finally { setLoading(false); }
  }, [status]);
  useEffect(() => { void load(); }, [load]);
  return { data, error, loading, load };
}

export function MerchAdmin({ section }: { section: MerchSection }) {
  const [status, setStatus] = useState(section === "ringkasan" ? "paid" : "all");
  const { data, error, loading, load } = useSummary(status);
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Package className="h-6 w-6 text-primary" /><h1 className="text-xl font-black">Merchandise</h1>
          {data ? <Badge variant={data.settings?.enabled ? "success" : "secondary"}>{data.settings?.enabled ? "Pre-order dibuka" : "Ditutup"}</Badge> : null}
        </div>
        <div className="flex gap-2">
          <a href="https://djiwatentram.web.id/merchandise" target="_blank" rel="noreferrer" className="inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium">Buka halaman pelanggan</a>
          <Button variant="outline" size="sm" onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Muat ulang</Button>
        </div>
      </header>
      <nav className="flex flex-wrap gap-1.5" aria-label="Bagian merchandise">
        {SECTIONS.map((s) => <Link key={s.id} to={s.to as never} className={`min-h-10 rounded-full px-4 py-2 text-sm font-bold ${section === s.id ? "bg-primary text-primary-foreground" : "bg-muted"}`}>{s.label}</Link>)}
      </nav>
      {error ? <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive">{error}</p> : null}
      {loading && !data ? <Skeleton className="h-40 w-full" /> : null}
      {data && section === "ringkasan" ? <Overview data={data} onChanged={load} /> : null}
      {data && section === "pesanan" ? <Orders data={data} status={status} onStatus={setStatus} onChanged={load} /> : null}
      {data && section === "produk" ? <Products data={data} onChanged={load} /> : null}
      {data && section === "pengaturan" ? <Settings data={data} onChanged={load} /> : null}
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

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl border bg-card p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-black tabular-nums">{value}</p></div>;
}

function Overview({ data, onChanged }: { data: Row; onChanged: () => Promise<void> }) {
  const s = data.stats ?? {};
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Pendapatan (lunas)" value={rupiah(s.revenue)} />
        <Stat label="Pesanan lunas" value={String(s.orders ?? 0)} />
        <Stat label="Item terjual" value={String(s.items ?? 0)} />
        <Stat label="Perlu disiapkan" value={String(s.toPrepare ?? 0)} />
        <Stat label="Siap diambil/dikirim" value={String(s.ready ?? 0)} />
      </div>
      <p className="text-sm text-muted-foreground">Pre-order {data.settings?.lead_days ?? 7} hari: barang siap {data.settings?.lead_days ?? 7} hari setelah lunas. Pesanan lunas juga masuk ke grup Telegram [Transaksi].</p>
      <h2 className="pt-2 text-base font-black">Perlu disiapkan</h2>
      <OrderList orders={data.orders ?? []} onChanged={onChanged} empty="Tidak ada pesanan yang perlu disiapkan." />
    </>
  );
}

function Orders({ data, status, onStatus, onChanged }: { data: Row; status: string; onStatus: (s: string) => void; onChanged: () => Promise<void> }) {
  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {[["all", "Semua"], ["paid", "Perlu disiapkan"], ["ready", "Siap"], ["completed", "Selesai"], ["cancelled", "Dibatalkan"]].map(([v, l]) => (
          <button key={v} type="button" onClick={() => onStatus(v)} className={`min-h-9 rounded-full border px-3 text-sm font-semibold ${status === v ? "border-primary bg-primary/10 text-primary" : "bg-card"}`}>{l}</button>
        ))}
      </div>
      <OrderList orders={data.orders ?? []} onChanged={onChanged} empty="Belum ada pesanan." />
    </>
  );
}

function OrderList({ orders, onChanged, empty }: { orders: Row[]; onChanged: () => Promise<void>; empty: string }) {
  const { busy, run } = useRun(onChanged);
  if (orders.length === 0) return <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">{empty}</p>;
  const advance = (o: Row, to: string, ok: string) => run(() => call("admin-order-advance", { orderId: o.order_id, to }), ok);
  const cancel = async (o: Row) => {
    const accepted = await requestAdminConfirm({ title: "Batalkan pesanan?", message: `${o.order_no} akan dibatalkan. Pengembalian dana dilakukan manual.`, confirmText: "Batalkan", variant: "danger" });
    if (accepted) await advance(o, "cancelled", "Pesanan dibatalkan");
  };
  return (
    <div className="space-y-2">
      {orders.map((o) => {
        const st = STATUS[o.status] ?? { label: o.status, variant: "secondary" };
        return (
          <div key={o.order_id} className="rounded-2xl border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-black">{o.order_no} <Badge variant={st.variant as any}>{st.label}</Badge> {o.customer_id ? null : <Badge variant="secondary">Tamu</Badge>}</p>
                <p className="text-sm">{o.recipient_name} · {o.recipient_phone} · {o.customer_email}</p>
                <p className="text-sm text-muted-foreground">{o.fulfillment === "delivery" ? `Antar: ${o.delivery_address ?? "-"}` : "Ambil di toko"} · siap {dateLong(o.ready_date)}</p>
                <p className="text-sm">{(o.merch_order_items ?? []).map((i: Row) => `${i.name} ×${i.qty}`).join(", ")}</p>
                {o.note ? <p className="text-sm text-muted-foreground">Catatan: {o.note}</p> : null}
                <p className="text-xs text-muted-foreground">Lunas {dateTime(o.paid_at)} · {o.payment_method === "wallet" ? "Djiwa Pay" : "QRIS Mayar"}</p>
              </div>
              <p className="text-lg font-black tabular-nums">{rupiah(o.total)}</p>
            </div>
            {["paid", "ready"].includes(o.status) ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {o.status === "paid" ? <Button size="sm" disabled={busy} onClick={() => void advance(o, "ready", "Ditandai siap")}>Tandai siap</Button> : null}
                <Button size="sm" variant={o.status === "ready" ? "default" : "outline"} disabled={busy} onClick={() => void advance(o, "completed", "Pesanan selesai")}>{o.fulfillment === "delivery" ? "Sudah dikirim" : "Sudah diambil"}</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void cancel(o)}>Batalkan</Button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

const EMPTY_PRODUCT = { product_id: "", name: "", description: "", price: "", image_url: "", is_available: true, max_per_order: 10, sort_order: 0 };

function Products({ data, onChanged }: { data: Row; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState<Row | null>(null);
  return (
    <>
      <div className="flex justify-end"><Button size="sm" onClick={() => setEditing({ ...EMPTY_PRODUCT })}><Plus className="h-4 w-4" /> Tambah produk</Button></div>
      {editing ? <ProductForm initial={editing} onDone={async () => { setEditing(null); await onChanged(); }} onCancel={() => setEditing(null)} /> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {(data.products ?? []).map((p: Row) => (
          <div key={p.product_id} className="flex gap-3 rounded-2xl border bg-card p-3">
            {p.image_url ? <img src={imageSrc(p.image_url)} alt="" className="h-20 w-20 rounded-xl object-cover" /> : <div className="h-20 w-20 rounded-xl bg-muted" />}
            <div className="min-w-0 flex-1">
              <p className="font-black">{p.name} {p.is_available ? <Badge variant="success">Dijual</Badge> : <Badge variant="secondary">Disembunyikan</Badge>}</p>
              <p className="font-bold tabular-nums">{rupiah(p.price)}</p>
              <p className="text-xs text-muted-foreground">Maks {p.max_per_order}/pesanan · urutan {p.sort_order}</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={() => setEditing({ ...p })}>Ubah</Button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function ProductForm({ initial, onDone, onCancel }: { initial: Row; onDone: () => Promise<void>; onCancel: () => void }) {
  const [p, setP] = useState<Row>(initial);
  const { busy, run } = useRun(onDone);
  const set = (k: string, v: unknown) => setP((prev) => ({ ...prev, [k]: v }));
  const save = () => run(() => call("admin-product-save", {
    productId: p.product_id || undefined, name: p.name, description: p.description, price: Number(p.price), imageUrl: p.image_url,
    isAvailable: p.is_available, maxPerOrder: Number(p.max_per_order), sortOrder: Number(p.sort_order),
  }), p.product_id ? "Produk disimpan" : "Produk ditambahkan");
  return (
    <div className="space-y-3 rounded-2xl border bg-card p-4">
      <p className="font-black">{p.product_id ? "Ubah produk" : "Produk baru"}</p>
      <label className="block text-sm font-semibold">Nama<Input value={p.name} onChange={(e) => set("name", e.target.value)} /></label>
      <label className="block text-sm font-semibold">Deskripsi<Input value={p.description ?? ""} onChange={(e) => set("description", e.target.value)} /></label>
      <div className="grid grid-cols-3 gap-2">
        <label className="block text-sm font-semibold">Harga (Rp)<Input inputMode="numeric" value={p.price} onChange={(e) => set("price", e.target.value.replace(/\D/g, ""))} /></label>
        <label className="block text-sm font-semibold">Maks/pesanan<Input inputMode="numeric" value={p.max_per_order} onChange={(e) => set("max_per_order", e.target.value.replace(/\D/g, ""))} /></label>
        <label className="block text-sm font-semibold">Urutan<Input inputMode="numeric" value={p.sort_order} onChange={(e) => set("sort_order", e.target.value.replace(/[^\d-]/g, ""))} /></label>
      </div>
      <ImageField value={p.image_url ?? ""} onChange={(url) => set("image_url", url)} />
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={p.is_available} onChange={(e) => set("is_available", e.target.checked)} className="h-5 w-5" /> Dijual (tampil di halaman pelanggan)</label>
      <div className="flex gap-2"><Button disabled={busy} onClick={() => void save()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Simpan</Button><Button variant="ghost" onClick={onCancel}>Batal</Button></div>
    </div>
  );
}

const imageSrc = (url: string) => (url.startsWith("/") ? `https://djiwatentram.web.id${url}` : url);

/** Kecilkan ke WebP maks 1200 px di browser, lalu unggah lewat merch-preorder ke bucket publik app-assets. */
async function toWebp(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Browser tidak mendukung pemrosesan gambar");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const webp = canvas.toDataURL("image/webp", 0.85);
  return webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.85);
}

function ImageField({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const [busy, setBusy] = useState(false);
  const upload = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) { toast.error("Pilih file gambar"); return; }
    setBusy(true);
    try {
      const { path } = await call<{ path: string }>("admin-upload-image", { dataUrl: await toWebp(file) });
      onChange(`${SUPABASE_URL}/storage/v1/object/public/${path}`);
      toast.success("Gambar diunggah. Jangan lupa Simpan.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Gagal mengunggah gambar"); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">Gambar produk</p>
      <div className="flex items-center gap-3">
        {value ? <img src={imageSrc(value)} alt="" className="h-24 w-24 rounded-xl border object-cover" /> : <div className="flex h-24 w-24 items-center justify-center rounded-xl border border-dashed text-xs text-muted-foreground">Belum ada</div>}
        <label className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-4 text-sm font-semibold ${busy ? "pointer-events-none opacity-60" : ""}`}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{busy ? "Mengunggah…" : value ? "Ganti gambar" : "Upload gambar"}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
      </div>
      <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Atau isi URL gambar</summary><Input className="mt-1" value={value} onChange={(e) => onChange(e.target.value)} /></details>
    </div>
  );
}

function Settings({ data, onChanged }: { data: Row; onChanged: () => Promise<void> }) {
  const s = data.settings ?? {};
  const [form, setForm] = useState({ enabled: Boolean(s.enabled), leadDays: String(s.lead_days ?? 7), courierFee: String(s.courier_fee ?? 12000), holdMinutes: String(s.hold_minutes ?? 120) });
  const { busy, run } = useRun(onChanged);
  const save = () => run(() => call("admin-settings", { enabled: form.enabled, leadDays: Number(form.leadDays), courierFee: Number(form.courierFee), holdMinutes: Number(form.holdMinutes) }), "Pengaturan disimpan");
  return (
    <div className="max-w-xl space-y-3 rounded-2xl border bg-card p-4">
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} className="h-5 w-5" /> Pre-order merchandise dibuka</label>
      <label className="block text-sm font-semibold">Lama pre-order (hari setelah lunas)<Input inputMode="numeric" value={form.leadDays} onChange={(e) => setForm({ ...form, leadDays: e.target.value.replace(/\D/g, "") })} /></label>
      <label className="block text-sm font-semibold">Ongkir antar flat (Rp)<Input inputMode="numeric" value={form.courierFee} onChange={(e) => setForm({ ...form, courierFee: e.target.value.replace(/\D/g, "") })} /></label>
      <label className="block text-sm font-semibold">Batas waktu bayar (menit)<Input inputMode="numeric" value={form.holdMinutes} onChange={(e) => setForm({ ...form, holdMinutes: e.target.value.replace(/\D/g, "") })} /></label>
      <p className="text-xs text-muted-foreground">Pesanan lunas dikirim ke grup Telegram [Transaksi]. Pembatalan tidak mengembalikan dana otomatis.</p>
      <Button disabled={busy} onClick={() => void save()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Simpan pengaturan</Button>
    </div>
  );
}
