import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Empty, Panel } from "../../ui";
import { Combo, useStockOptions } from "./combo";
import { fetchReceipts, receiptAction, searchMaterials, type ReceiptItem, type ReceiptMaterial } from "./api";

const label = (m: ReceiptMaterial) => (m.brand && !m.name.toLowerCase().includes(m.brand.toLowerCase()) ? `${m.name} (${m.brand})` : m.name);
const stock = (m: ReceiptMaterial) => (m.quantity !== null ? `${m.quantity} ${m.unit}` : m.status === "out" ? "habis" : m.status === "available" ? "ada" : "belum diketahui");
const digits = (v: string) => v.replace(/\D/g, "").slice(0, 6);

/** Item struk dari Telegram yang belum dikonfirmasi. Aturannya sama dengan di bot. */
export function ReceiptsTab({ onChanged }: { onChanged: () => void }) {
  const [items, setItems] = useState<ReceiptItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [done, setDone] = useState<ReceiptItem | null>(null);
  const load = useCallback(async () => {
    try { const d = await fetchReceipts(); setItems(d.items); setTotal(d.pending); } catch { toast.error("Antrean struk belum bisa dimuat"); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const act = async (item: ReceiptItem, action: string, input: Record<string, unknown> = {}) => {
    try {
      const r = await receiptAction(item.linkId, action, input);
      if (action === "confirm" || action === "ignore") setDone(r.item);
      if (action === "undo") setDone(null);
      await load(); onChanged();
    } catch (e) { toast.error((e as Error).message || "Belum tersimpan"); await load(); }
  };
  if (!items) return <div className="empty">Memuat antrean struk…</div>;
  return <Panel title="Item struk menunggu" meta={`${total} item`}>
    {done && <div className="op-note">{done.rawName}: {done.status === "ignored" ? "ditandai bukan stok" : "stok diperbarui"}. <button className="chipb" onClick={() => void act(done, "undo")}>Urungkan</button></div>}
    {!items.length && <Empty>Tidak ada item struk yang menunggu</Empty>}
    {items.map((i) => <Card key={i.linkId} i={i} act={act} />)}
  </Panel>;
}

function Card({ i, act }: { i: ReceiptItem; act: (i: ReceiptItem, action: string, input?: Record<string, unknown>) => Promise<void> }) {
  const [changing, setChanging] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<ReceiptMaterial[] | null>(null);
  const [num, setNum] = useState("");
  const [fresh, setFresh] = useState<null | { name: string; brand: string; unit: string }>(null);
  const m = i.material;
  const options = found ?? i.options;
  const search = async () => { try { setFound((await searchMaterials(q)).options); } catch { toast.error("Pencarian gagal"); } };
  const pick = (id: string) => { setChanging(false); setFound(null); void act(i, "pick", { inventoryId: id }); };
  return <div className="op-rc">
    <div className="op-name"><b>{i.rawName}</b><span>{i.quantity ?? "?"} {i.unit ?? "(satuan tidak terbaca)"} · {i.merchant || "toko belum terbaca"}</span></div>
    {m && !changing ? <>
      <div className="meta">→ <b>{label(m)}</b> ({i.picked ? "dipilih manual" : "nama cocok persis"}) · sisa {stock(m)}</div>
      {i.add === null && <div className="op-note warn">Jumlah masuk belum jelas. Isi dalam {m.unit}.</div>}
      {i.add !== null && i.base === null && <div className="op-note warn">Sisa lama belum diketahui. Isi sisa total sekarang.</div>}
      <div className="op-tools" style={{ flexWrap: "wrap" }}>
        {i.add !== null && i.base !== null && <button className="btn s p" onClick={() => void act(i, "confirm")}>Tambah +{i.add} → {i.base + i.add} {m.unit}</button>}
        {m.quantity === null && <button className="btn s" onClick={() => void act(i, "confirm", { markOnly: true })}>Tandai ada</button>}
        <input className="f op-num" aria-label={`Angka untuk ${i.rawName}`} inputMode="numeric" placeholder={m.unit} value={num} onChange={(e) => setNum(digits(e.target.value))} />
        <button className="btn s" disabled={!num} onClick={() => { void act(i, "qty", { add: Number(num) }); setNum(""); }}>Jumlah masuk</button>
        <button className="btn s" disabled={!num} onClick={() => { void act(i, "confirm", { total: Number(num) }); setNum(""); }}>Sisa total</button>
        <button className="btn s" onClick={() => setChanging(true)}>Ganti bahan</button>
      </div>
    </> : <>
      <div className="meta">{m ? "Pilih bahan yang benar:" : "Bahan belum jelas, pilih:"}</div>
      <div className="op-tools" style={{ flexWrap: "wrap" }}>{options.map((o) => <button key={o.inventoryId} className="chipb" onClick={() => pick(o.inventoryId)}>{label(o)} · {stock(o)}</button>)}{!options.length && <span className="meta">Tidak ada yang mirip.</span>}</div>
      <div className="op-tools"><input className="f op-search" placeholder="Cari nama atau brand" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void search()} /><button className="btn s" disabled={q.trim().length < 2} onClick={() => void search()}>Cari</button>{changing && <button className="btn s" onClick={() => setChanging(false)}>Batal</button>}</div>
    </>}
    {fresh ? <NewMaterialOptions>{(opts, saveOpt) => <div className="op-tools" style={{ flexWrap: "wrap" }}>
      <input className="f" aria-label="Nama bahan baru" placeholder="Nama" value={fresh.name} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} />
      <Combo label="Brand" emptyLabel="tanpa brand" value={fresh.brand} options={opts.brands} onChange={(brand) => setFresh({ ...fresh, brand })} onSave={saveOpt("brand")} />
      <Combo label="Satuan" lower value={fresh.unit} options={opts.units} onChange={(unit) => unit && setFresh({ ...fresh, unit })} onSave={saveOpt("unit")} />
      <button className="btn s p" disabled={fresh.name.trim().length < 2} onClick={() => { void act(i, "new_material", fresh); setFresh(null); setChanging(false); }}>Buat</button>
      <button className="btn s" onClick={() => setFresh(null)}>Batal</button>
    </div>}</NewMaterialOptions> : <div className="op-tools"><button className="chipb" onClick={() => setFresh({ name: i.rawName, brand: "", unit: "pcs" })}>Bahan baru</button><button className="chipb" onClick={() => void act(i, "ignore")}>Bukan stok</button></div>}
  </div>;
}

function NewMaterialOptions({ children }: { children: (options: ReturnType<typeof useStockOptions>["options"], save: ReturnType<typeof useStockOptions>["save"]) => React.ReactNode }) {
  const { options, save } = useStockOptions();
  return <>{children(options, save)}</>;
}
