import { useEffect, useState } from "react";
import { archiveMaterial, deleteMaterial, fetchArchivedMaterials, fetchManualStock, fetchStockRights, fetchStockOptions, saveStockOption, restoreMaterial, updateMaterial, type ArchivedMaterial, type ManualStockItem, type MaterialPatch, type StockOptions, type StockRights } from "../../lib/manual-stock";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { MANUAL_STOCK_UNITS } from "./manual-stock-draft";
import { OptionSelect } from "./option-select";
import { convertQty, PACK_UNITS } from "./material-model";

const REASONS = ["Sudah tidak dipakai", "Data ganda", "Menu dihentikan", "Salah input"];
const message = (e: unknown) => (e instanceof Error ? e.message : "Permintaan gagal. Silakan coba lagi.");
function useStockRights(): StockRights {
	const [rights, setRights] = useState<StockRights>({ edit: false, remove: false });
	useEffect(() => { let on = true; void fetchStockRights().then((r) => { if (on) setRights(r); }); return () => { on = false; }; }, []);
	return rights;
}
const field = "h-11 min-w-0 flex-1 border border-[#e4e4e8] bg-white px-2 text-base text-[#111114]";

export function MaterialEditButton({ inventoryId, name, onChanged }: { inventoryId: string; name: string; onChanged: () => void }) {
	const [item, setItem] = useState<ManualStockItem | null>(null);
	const [error, setError] = useState<string | null>(null);
	const rights = useStockRights();
	const open = async () => {
		setError(null);
		try {
			const found = (await fetchManualStock()).items.find((i) => i.inventoryId === inventoryId);
			if (!found) throw new Error("Bahan tidak ditemukan");
			setItem(found);
		} catch (e) { setError(message(e)); }
	};
	if (!rights.edit) return null;
	return <>
		<button type="button" className="min-h-9 px-1 text-xs font-medium text-[#1a5dc6] underline" aria-label={`Ubah data ${name}`} onClick={() => void open()}>Ubah</button>
		{error && <span role="alert" className="text-xs text-destructive">{error}</span>}
		{item && <Dialog item={item} onClose={() => setItem(null)} onDone={() => { setItem(null); onChanged(); }} onOptions={async () => { onChanged(); const next = (await fetchManualStock()).items.find((i) => i.inventoryId === inventoryId); if (next) setItem(next); }} />}
	</>;
}

function Dialog({ item, onClose, onDone, onOptions }: { item: ManualStockItem; onClose: () => void; onDone: () => void; onOptions: () => Promise<void> }) {
	const [options, setOptions] = useState<StockOptions>({ brands: [], units: MANUAL_STOCK_UNITS.map((value) => ({ value, count: 0, builtin: true })) });
	useEffect(() => { void fetchStockOptions().then(setOptions).catch(() => {}); }, []);
	const saveOption = (kind: "brand" | "unit") => async (from: string | null, to: string) => { setOptions(await saveStockOption(kind, from, to)); if (from) await onOptions(); };
	const qty0 = item.mode === "count" ? item.quantity : null;
	const [name, setName] = useState(item.name);
	const [brand, setBrand] = useState(item.brand ?? "");
	const [unit, setUnit] = useState(item.unit);
	const [packUnit, setPackUnit] = useState(item.packUnit ?? (PACK_UNITS.includes(item.unit) ? item.unit : ""));
	const [packSize, setPackSize] = useState(item.packSize ? String(item.packSize) : "");
	const [typed, setTyped] = useState<string | null>(null);
	const [removing, setRemoving] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const size = Number(packSize);
	const auto = qty0 === null ? null : convertQty(qty0, item.unit, unit, packUnit, size);
	const qty = typed ?? (auto === null ? "" : String(auto));
	const needQty = unit !== item.unit && qty0 !== null && qty === "";
	const run = async (fn: () => Promise<unknown>) => {
		setBusy(true); setError(null);
		try { await fn(); onDone(); } catch (e) { setError(message(e)); setBusy(false); }
	};
	const save = () => {
		const patch: MaterialPatch = { inventoryId: item.inventoryId };
		if (name.trim() !== item.name.trim()) patch.name = name.trim();
		if (brand.trim() !== (item.brand ?? "")) patch.brand = brand.trim();
		if (unit !== item.unit) patch.unit = unit;
		const pu = packUnit && size > 1 && packUnit !== unit ? packUnit : "";
		if (pu !== (item.packUnit ?? "") || (pu && size !== item.packSize)) { patch.packUnit = pu; patch.packSize = pu ? size : null; }
		if (qty !== "" && (unit !== item.unit || Number(qty) !== qty0)) patch.quantity = Number(qty);
		if (Object.keys(patch).length === 1) { onClose(); return; }
		void run(() => updateMaterial(patch));
	};
	const archive = (reason: string) => void run(async () => {
		const r = await archiveMaterial(item.inventoryId, reason);
		if (r.locked) throw new Error("Masih dipakai resep. Ganti dulu di resep.");
	});
	return <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 text-left font-normal md:items-center" onClick={onClose}>
		<div role="dialog" aria-modal="true" aria-label={`Ubah ${item.name}`} className="max-h-full w-full max-w-md space-y-3 overflow-y-auto bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] text-sm text-[#111114]" onClick={(e) => e.stopPropagation()}>
			<div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Ubah bahan</h2><button type="button" aria-label="Tutup" className="h-10 w-10" onClick={onClose}>✕</button></div>
			<label className="block">Nama<Input className="h-11 rounded-none bg-white text-base" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
			<div>Brand<div className="flex"><OptionSelect label="Brand" emptyLabel="tanpa brand" value={brand} options={options.brands} onChange={setBrand} onSave={saveOption("brand")} /></div></div>
			<div>Isi kemasan<div className="flex items-start gap-2"><span className="pt-3">1</span><OptionSelect label="Kemasan" emptyLabel="tanpa kemasan" value={packUnit} options={options.units} onChange={setPackUnit} onSave={saveOption("unit")} /><span className="pt-3">=</span><input aria-label="Isi per kemasan" inputMode="numeric" placeholder="12" className={`${field} max-w-24`} value={packSize} onChange={(e) => setPackSize(e.target.value.replace(/\D/g, "").slice(0, 6))} /></div></div>
			<div>Sisa dan satuan hitung<div className="flex items-start gap-2"><input aria-label="Sisa" inputMode="numeric" placeholder="sisa" className={field} value={qty} onChange={(e) => setTyped(e.target.value.replace(/\D/g, "").slice(0, 7))} /><OptionSelect label="Satuan" value={unit} options={options.units} onChange={(v) => { if (v) { setUnit(v); setTyped(null); } }} onSave={saveOption("unit")} /></div></div>
			{unit !== item.unit && qty0 !== null && <p className="text-xs">{needQty ? `Isi jumlah dalam ${unit}, atau lengkapi isi kemasan.` : `${qty0} ${item.unit} menjadi ${qty} ${unit}.`}</p>}
			{error && <p role="alert" className="text-destructive">{error}</p>}
			<Button type="button" className="h-11 w-full rounded-none" disabled={busy || needQty || name.trim().length < 2} onClick={save}>Simpan</Button>
			{!removing ? <Button type="button" variant="outline" className="h-11 w-full rounded-none text-[#b42318]" disabled={busy} onClick={() => setRemoving(true)}>Hapus bahan ini</Button>
				: <div><p className="mb-1 text-xs">Pilih alasan. Bahan pindah ke arsip dan bisa dipulihkan.</p><div className="flex flex-wrap gap-2">{REASONS.map((r) => <button key={r} type="button" disabled={busy} className="min-h-10 border border-[#e4e4e8] px-3 text-xs" onClick={() => archive(r)}>{r}</button>)}</div></div>}
		</div>
	</div>;
}

/** Arsip bahan: pulihkan, atau hapus permanen dengan konfirmasi kedua. */
export function ArchivedMaterials({ onChanged }: { onChanged: () => void }) {
	const rights = useStockRights();
	const [rows, setRows] = useState<ArchivedMaterial[] | null>(null);
	const [sure, setSure] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const load = async () => { try { setRows(await fetchArchivedMaterials()); } catch (e) { setError(message(e)); } };
	const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); setSure(null); await load(); onChanged(); } catch (e) { setError(message(e)); } };
	if (!rights.edit) return null;
	return <details className="border border-[#e4e4e8] bg-white p-3 text-sm" onToggle={(e) => { if (e.currentTarget.open) void load(); }}>
		<summary className="cursor-pointer font-medium">Arsip bahan yang dihapus</summary>
		{error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
		{rows && !rows.length && <p className="mt-2 text-muted-foreground">Arsip kosong.</p>}
		<ul className="mt-2 divide-y">{rows?.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
			<span className="min-w-0">{r.name}<span className="block text-xs text-muted-foreground">{r.sku} {r.reason ? `· ${r.reason}` : ""}</span></span>
			<span className="flex gap-2"><Button type="button" variant="outline" className="rounded-none" onClick={() => void run(() => restoreMaterial(r.id))}>Pulihkan</Button>
				{rights.remove && <Button type="button" variant="outline" className="rounded-none text-[#b42318]" onClick={() => sure === r.id ? void run(() => deleteMaterial(r.id)) : setSure(r.id)}>{sure === r.id ? "Ya, hapus selamanya" : "Hapus permanen"}</Button>}</span>
		</li>)}</ul>
	</details>;
}
