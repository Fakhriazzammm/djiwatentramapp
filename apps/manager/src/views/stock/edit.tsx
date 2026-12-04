import { useState } from "react";
import { toast } from "sonner";
import type { StockItem } from "../../lib/api";
import { ARCHIVE_REASONS, PACK_UNITS, UNITS, convertQty, isCount } from "./model";
import { archiveItems, updateItem, type ItemPatch } from "./api";

export function EditSheet({ i, brands, onClose, onSaved }: { i: StockItem; brands: string[]; onClose: () => void; onSaved: () => void }) {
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
        <label className="op-fl">Brand<input className="f" maxLength={60} list="op-brands" placeholder="Contoh: Greenfield" value={brand} onChange={(e) => setBrand(e.target.value)} /><datalist id="op-brands">{brands.map((b) => <option key={b} value={b} />)}</datalist></label>
        <div className="op-fl">Isi kemasan
          <div className="op-line"><span>1</span><select className="f" aria-label="Kemasan" value={packUnit} onChange={(e) => setPackUnit(e.target.value)}><option value="">tanpa kemasan</option>{PACK_UNITS.map((u) => <option key={u}>{u}</option>)}</select><span>=</span><input className="f" aria-label="Isi per kemasan" inputMode="numeric" placeholder="12" value={packSize} onChange={(e) => setPackSize(e.target.value.replace(/\D/g, "").slice(0, 6))} /></div></div>
        <div className="op-fl">Dihitung dalam satuan
          <div className="op-line"><input className="f" aria-label="Sisa" inputMode="numeric" placeholder="sisa" value={qty} onChange={(e) => setTyped(e.target.value.replace(/\D/g, "").slice(0, 7))} /><select className="f" aria-label="Satuan" value={unit} onChange={(e) => { setUnit(e.target.value); setTyped(null); }}>{[...new Set([unit0, ...UNITS])].map((u) => <option key={u}>{u}</option>)}</select></div></div>
        {unit !== unit0 && qty0 !== null && <div className={`op-note ${needQty ? "warn" : ""}`}>{needQty ? `Isi jumlah dalam ${unit}, atau lengkapi isi kemasan agar dihitung otomatis.` : `${qty0} ${unit0} menjadi ${qty} ${unit}.`}</div>}
        <button className="btn p" disabled={busy || needQty || name.trim().length < 2} onClick={save}>Simpan</button>
        {!removing ? <button className="btn r" disabled={busy} onClick={() => setRemoving(true)}>Hapus bahan ini</button>
          : <div className="op-fl">Pilih alasan. Bahan pindah ke arsip dan bisa dipulihkan.<div className="op-tools" style={{ flexWrap: "wrap" }}>{ARCHIVE_REASONS.map((r) => <button key={r} className="chipb" disabled={busy} onClick={() => archive(r)}>{r}</button>)}</div></div>}
      </div>
    </div>
  );
}
