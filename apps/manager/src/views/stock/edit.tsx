import { useState } from "react";
import { toast } from "sonner";
import type { StockItem } from "../../lib/api";
import { ARCHIVE_REASONS, PACK_UNITS, convertQty, isCount } from "./model";
import { Combo, useStockOptions } from "./combo";
import { archiveItems, updateItem, type ItemPatch } from "./api";

export function EditSheet({ i, onClose, onSaved, onRenamed }: { i: StockItem; onClose: () => void; onSaved: () => void; onRenamed: () => void }) {
  const { options, save: saveOpt } = useStockOptions(onRenamed);
  const unit0 = i.unit || "pcs";
  const qty0 = isCount(i) ? Number(i.quantity ?? 0) : null;
  const [name, setName] = useState(i.ingredient_name);
  const [brand, setBrand] = useState(i.brand ?? "");
  const [unit, setUnit] = useState(unit0);
  const [packUnit, setPackUnit] = useState(i.packUnit ?? (PACK_UNITS.includes(unit0) ? unit0 : ""));
  const [packSize, setPackSize] = useState(i.packSize ? String(i.packSize) : "");
  const [typed, setTyped] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const size = Number(packSize);
  const auto = qty0 === null ? null : convertQty(qty0, unit0, unit, packUnit, size);
  const qty = typed ?? (auto === null ? "" : String(auto));
  const needQty = unit !== unit0 && qty0 !== null && qty === "";

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast.success(ok); onSaved(); }
    catch (e) { toast.error((e as Error).message || "Belum tersimpan"); }
    finally { setBusy(false); }
  };
  const save = () => {
    const patch: ItemPatch = { inventoryId: i.source_id };
    if (name.trim() !== i.ingredient_name) patch.name = name.trim();
    if (brand.trim() !== (i.brand ?? "")) patch.brand = brand.trim();
    if (unit !== unit0) patch.unit = unit;
    const pu = packUnit && size > 1 && packUnit !== unit ? packUnit : "";
    if (pu !== (i.packUnit ?? "") || (pu && size !== i.packSize)) { patch.packUnit = pu; patch.packSize = pu ? size : null; }
    if (qty !== "" && (unit !== unit0 || Number(qty) !== qty0)) patch.quantity = Number(qty);
    if (Object.keys(patch).length === 1) { onClose(); return; }
    void run(() => updateItem(patch), "Data bahan diperbarui di semua aplikasi");
  };
  const archive = (reason: string) => void run(async () => {
    const r = await archiveItems([i.source_id], reason);
    if (r.locked) throw new Error("Masih dipakai resep. Ganti dulu di resep.");
  }, `${name} diarsipkan. Pulihkan dari tab Hapus.`);

  return (
    <div className="op-ov" onClick={onClose}>
      <div className="op-sheet" role="dialog" aria-modal="true" aria-label={`Ubah ${i.ingredient_name}`} onClick={(e) => e.stopPropagation()}>
        <div className="op-sheet-h"><h3>Ubah bahan</h3><button className="op-x" aria-label="Tutup" onClick={onClose}>✕</button></div>
        <label className="op-fl">Nama<input className="f" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="op-fl">Brand<Combo label="Brand" emptyLabel="tanpa brand" value={brand} options={options.brands} onChange={setBrand} onSave={saveOpt("brand")} /></div>
        <div className="op-fl">Isi kemasan
          <div className="op-line top"><span>1</span><Combo label="Kemasan" lower emptyLabel="tanpa kemasan" value={packUnit} options={options.units} onChange={setPackUnit} onSave={saveOpt("unit")} /><span>=</span><input className="f op-size" aria-label="Isi per kemasan" inputMode="numeric" placeholder="12" value={packSize} onChange={(e) => setPackSize(e.target.value.replace(/\D/g, "").slice(0, 6))} /></div></div>
        <div className="op-fl">Dihitung dalam satuan
          <div className="op-line top"><input className="f" aria-label="Sisa" inputMode="numeric" placeholder="sisa" value={qty} onChange={(e) => setTyped(e.target.value.replace(/\D/g, "").slice(0, 7))} /><Combo label="Satuan" lower value={unit} options={options.units} onChange={(v) => { if (v) { setUnit(v); setTyped(null); } }} onSave={saveOpt("unit")} /></div></div>
        {unit !== unit0 && qty0 !== null && <div className={`op-note ${needQty ? "warn" : ""}`}>{needQty ? `Isi jumlah dalam ${unit}, atau lengkapi isi kemasan agar dihitung otomatis.` : `${qty0} ${unit0} menjadi ${qty} ${unit}.`}</div>}
        <button className="btn p" disabled={busy || needQty || name.trim().length < 2} onClick={save}>Simpan</button>
        {!removing ? <button className="btn r" disabled={busy} onClick={() => setRemoving(true)}>Hapus bahan ini</button>
          : <div className="op-fl">Pilih alasan. Bahan pindah ke arsip dan bisa dipulihkan.<div className="op-tools" style={{ flexWrap: "wrap" }}>{ARCHIVE_REASONS.map((r) => <button key={r} className="chipb" disabled={busy} onClick={() => archive(r)}>{r}</button>)}</div></div>}
      </div>
    </div>
  );
}
