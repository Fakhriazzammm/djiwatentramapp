import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchStockistOverview, updateStockistMeta, type StockistItem, type StockistOverview } from "../../lib/stockist";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ArchivedMaterials, MaterialEditButton } from "./material-edit";
import { filterStockist, groupByCategory, parseMinStock, shoppingListText, statusLabel, stockistCsv, summarizeStockist } from "./stockist-model";

const idr = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
const message = (e: unknown) => (e instanceof Error ? e.message : "Permintaan gagal. Silakan coba lagi.");
const selectClass = "h-11 min-w-0 rounded-none border border-[#e4e4e8] bg-white px-2 text-xs";

const stockText = (i: StockistItem) => i.mode === "count" && i.quantity != null ? `${i.quantity} ${i.unit}` : i.status === "available" ? "Tersedia" : i.status === "out" ? "Habis" : "Belum dicek";
function Badge({ st }: { st: string }) {
	return <span className={`inline-block shrink-0 px-2 py-0.5 font-mono text-[10px] font-semibold ${st === "ORDER" ? "bg-[#fee4e2] text-[#b42318]" : st === "OK" ? "bg-[#dcfae6] text-[#067647]" : "bg-[#f2f4f7] text-[#475467]"}`}>{st}</span>;
}
function MinInput({ i, draft, saving, onDraft, onCommit }: { i: StockistItem; draft: string | undefined; saving: boolean; onDraft: (v: string) => void; onCommit: () => void }) {
	return <input aria-label={`Stok minimum ${i.name}`} inputMode="numeric" placeholder="—" className="h-10 w-20 border border-[#e4e4e8] px-2 text-xs md:h-9" value={draft ?? (i.minStock ?? "")} disabled={saving} onChange={e => onDraft(e.target.value)} onBlur={onCommit} onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />;
}

/** Stok Master (format stockist): SKU, kategori, satuan stok/beli, harga, Stok Min, status ORDER. Read-only kecuali Stok Min & kategori. */
export function StockistPage() {
	const [data, setData] = useState<StockistOverview | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [categoryCode, setCategoryCode] = useState("");
	const [onlyOrder, setOnlyOrder] = useState(false);
	const [onlyCheck, setOnlyCheck] = useState(false);
	const [minDraft, setMinDraft] = useState<Record<string, string>>({});
	const [saving, setSaving] = useState<string | null>(null);
	const [rowError, setRowError] = useState<Record<string, string>>({});
	const [notice, setNotice] = useState<string | null>(null);
	const mounted = useRef(true);

	const refresh = useCallback(async () => {
		try { const r = await fetchStockistOverview(); if (mounted.current) { setData(r); setError(null); } }
		catch (e) { if (mounted.current) setError(message(e)); }
	}, []);
	useEffect(() => {
		mounted.current = true; void refresh();
		const t = setInterval(() => { if (document.visibilityState !== "hidden") void refresh(); }, 60000);
		return () => { mounted.current = false; clearInterval(t); };
	}, [refresh]);

	const items = data?.items ?? [];
	const categories = data?.categories ?? [];
	const catName = useMemo(() => new Map(categories.map(c => [c.code, c.name])), [categories]);
	const visible = useMemo(() => filterStockist(items, { query, categoryCode, onlyOrder, onlyCheck }), [items, query, categoryCode, onlyOrder, onlyCheck]);
	const sum = summarizeStockist(items);
	const groups = useMemo(() => groupByCategory(visible, categories), [visible, categories]);
	const copyList = async () => {
		const text = shoppingListText(items);
		if (!text) { setNotice("Tidak ada bahan yang perlu di-ORDER."); return; }
		try { await navigator.clipboard.writeText(text); setNotice("Daftar belanja disalin. Tempel ke WhatsApp."); }
		catch { setNotice("Gagal menyalin. Izinkan akses clipboard di browser."); }
	};

	const save = async (item: StockistItem, patch: { minStock?: number | null; categoryCode?: string }) => {
		setSaving(item.inventoryId);
		setRowError(p => { const n = { ...p }; delete n[item.inventoryId]; return n; });
		try {
			await updateStockistMeta({ inventoryId: item.inventoryId, ...patch });
			setMinDraft(p => { const n = { ...p }; delete n[item.inventoryId]; return n; });
			await refresh();
		} catch (e) { setRowError(p => ({ ...p, [item.inventoryId]: message(e) })); }
		finally { setSaving(null); }
	};
	const commitMin = (item: StockistItem) => {
		const raw = minDraft[item.inventoryId];
		if (raw === undefined) return;
		const parsed = parseMinStock(raw);
		if (!parsed.ok) { setRowError(p => ({ ...p, [item.inventoryId]: "Stok minimum harus bilangan bulat ≥ 0" })); return; }
		if (parsed.value === item.minStock) { setMinDraft(p => { const n = { ...p }; delete n[item.inventoryId]; return n; }); return; }
		void save(item, { minStock: parsed.value });
	};
	const download = () => {
		const blob = new Blob([stockistCsv(visible, categories)], { type: "text/csv;charset=utf-8" });
		const url = URL.createObjectURL(blob); const a = document.createElement("a");
		a.href = url; a.download = `stok-master-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(url);
	};

	return <main className="min-h-full space-y-4 bg-[#f2f2f5] p-4 md:p-6">
		<div className="flex flex-wrap items-center gap-2">
			<label className="min-w-48 flex-1"><span className="sr-only">Cari nama, SKU, atau supplier</span><Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Cari nama / SKU / supplier…" className="h-11 rounded-none bg-white" /></label>
			<select aria-label="Kategori" className={selectClass} value={categoryCode} onChange={e => setCategoryCode(e.target.value)}><option value="">Semua kategori</option>{categories.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}</select>
			<Button type="button" variant="outline" className="h-11 rounded-none" onClick={() => void copyList()}>Salin daftar belanja</Button><Button type="button" variant="outline" className="h-11 rounded-none" onClick={download} disabled={!visible.length}>Unduh CSV ({visible.length})</Button>
		</div>
		{notice && <p role="status" className="text-sm">{notice}</p>}
		{error && <div role="alert" className="border border-destructive bg-white p-3"><p>{error}</p><Button variant="outline" onClick={() => void refresh()}>Coba lagi</Button></div>}
		<div className="grid grid-cols-3 gap-px border border-[#e4e4e8] bg-[#e4e4e8]">
			{[["Item", sum.total], ["Perlu ORDER", sum.order], ["Perlu dicek", sum.check]].map(([l, n]) => <div key={l as string} className="bg-white p-3"><div className="font-mono text-[10px] uppercase tracking-wider text-[#666]">{l}</div><div className="text-xl font-semibold">{n}</div></div>)}
		</div>
		<div className="flex flex-wrap gap-2 text-xs">
			<button type="button" aria-pressed={onlyOrder} onClick={() => setOnlyOrder(v => !v)} className={`min-h-10 border border-[#e4e4e8] px-3 ${onlyOrder ? "bg-[#d92d20] text-white" : "bg-white"}`}>Hanya ORDER</button>
			<button type="button" aria-pressed={onlyCheck} onClick={() => setOnlyCheck(v => !v)} className={`min-h-10 border border-[#e4e4e8] px-3 ${onlyCheck ? "bg-[#d92d20] text-white" : "bg-white"}`}>Perlu dicek</button>
		</div>
		{!data && !error ? <p role="status">Memuat stok master…</p> : <>
			<div className="hidden overflow-x-auto border border-[#e4e4e8] bg-white md:block">
				<table className="w-full min-w-[1000px] text-left text-sm">
					<thead className="sticky top-0 z-10 bg-[#fafafa] font-mono text-[10px] uppercase tracking-wider text-[#666]"><tr>
						{["SKU", "Item", "Kategori", "Sat. stok / beli", "Harga beli", "Supplier", "Rata² /mgg", "Stok", "Stok Min", "Status"].map(h => <th key={h} className="px-3 py-2">{h}</th>)}
					</tr></thead>
					<tbody>{groups.map(g => <Fragment key={g.code}>
						<tr className="bg-[#f2f2f5]"><td colSpan={10} className="px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#444]">{g.name} · {g.items.length}</td></tr>
						{g.items.map(i => { const st = statusLabel(i); return <tr key={i.inventoryId} className="border-t align-top">
							<td className="px-3 py-2 font-mono text-xs">{i.sku}</td>
							<td className="px-3 py-2"><div className="font-medium">{i.name}</div><div className="flex items-center gap-2">{i.brand && <span className="bg-[#111114] px-1.5 py-0.5 text-[11px] font-semibold text-white">{i.brand}</span>}<MaterialEditButton inventoryId={i.inventoryId} name={i.name} onChanged={() => void refresh()} /></div>{(i.verification !== "OK" || i.note) && <div className="mt-0.5 text-[11px] text-muted-foreground">{i.verification !== "OK" && <span className="mr-1 font-semibold text-[#b54708]">{i.verification}</span>}{i.note}</div>}{rowError[i.inventoryId] && <div role="alert" className="text-[11px] text-destructive">{rowError[i.inventoryId]}</div>}</td>
							<td className="px-3 py-2"><select aria-label={`Kategori ${i.name}`} className="h-9 border border-[#e4e4e8] bg-white px-1 text-xs" value={i.categoryCode} disabled={saving === i.inventoryId} onChange={e => void save(i, { categoryCode: e.target.value })}>{categories.map(c => <option key={c.code} value={c.code}>{catName.get(c.code)}</option>)}</select></td>
							<td className="px-3 py-2 text-xs">{i.stockUnit ?? "—"}<div className="text-muted-foreground">{i.purchaseUnit ?? "—"}{i.packSize && i.packSize !== 1 ? ` (isi ${idr.format(i.packSize)})` : ""}</div></td>
							<td className="px-3 py-2 text-xs">{i.lastBuyPrice != null ? `Rp${idr.format(i.lastBuyPrice)}` : "—"}{i.pricePerStockUnit != null && i.stockUnit && <div className="text-muted-foreground">Rp{idr.format(i.pricePerStockUnit)}/{i.stockUnit}</div>}</td>
							<td className="px-3 py-2 text-xs">{i.supplier && i.supplier !== "-" ? i.supplier : "—"}</td>
							<td className="px-3 py-2 text-xs">{i.avgWeekly != null ? idr.format(i.avgWeekly) : "—"}</td>
							<td className="px-3 py-2 text-xs">{stockText(i)}</td>
							<td className="px-3 py-2"><MinInput i={i} draft={minDraft[i.inventoryId]} saving={saving === i.inventoryId} onDraft={v => setMinDraft(p => ({ ...p, [i.inventoryId]: v }))} onCommit={() => commitMin(i)} /></td>
							<td className="px-3 py-2"><Badge st={st} /></td>
						</tr>; })}
					</Fragment>)}{!groups.length && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">Tidak ada item sesuai filter.</td></tr>}</tbody>
				</table>
			</div>
			<div className="space-y-3 md:hidden">
				{groups.map(g => <section key={g.code}>
					<h2 className="sticky top-0 z-10 bg-[#f2f2f5] py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#444]">{g.name} · {g.items.length}</h2>
					<ul className="space-y-2">{g.items.map(i => <li key={i.inventoryId} className="border border-[#e4e4e8] bg-white p-3">
						<div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="font-medium leading-tight">{i.name}</div><div className="flex items-center gap-2">{i.brand && <span className="bg-[#111114] px-1.5 py-0.5 text-[11px] font-semibold text-white">{i.brand}</span>}<MaterialEditButton inventoryId={i.inventoryId} name={i.name} onChanged={() => void refresh()} /></div><div className="mt-0.5 font-mono text-[10px] text-muted-foreground">{i.sku}{i.supplier && i.supplier !== "-" ? ` · ${i.supplier}` : ""}</div></div><Badge st={statusLabel(i)} /></div>
						<dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
							<div><dt className="text-muted-foreground">Stok</dt><dd>{stockText(i)}</dd></div>
							<div><dt className="text-muted-foreground">Stok Min</dt><dd><MinInput i={i} draft={minDraft[i.inventoryId]} saving={saving === i.inventoryId} onDraft={v => setMinDraft(p => ({ ...p, [i.inventoryId]: v }))} onCommit={() => commitMin(i)} /></dd></div>
							<div><dt className="text-muted-foreground">Beli</dt><dd>{i.purchaseUnit ?? "—"}{i.lastBuyPrice != null ? ` · Rp${idr.format(i.lastBuyPrice)}` : ""}</dd></div>
							<div><dt className="text-muted-foreground">Rata² /mgg</dt><dd>{i.avgWeekly != null ? `${idr.format(i.avgWeekly)} ${i.stockUnit ?? ""}` : "—"}</dd></div>
						</dl>
						{(i.verification !== "OK" || i.note) && <p className="mt-2 text-[11px] text-muted-foreground">{i.verification !== "OK" && <span className="mr-1 font-semibold text-[#b54708]">{i.verification}</span>}{i.note}</p>}
						{rowError[i.inventoryId] && <p role="alert" className="mt-1 text-[11px] text-destructive">{rowError[i.inventoryId]}</p>}
					</li>)}</ul>
				</section>)}
				{!groups.length && <p className="p-6 text-center text-muted-foreground">Tidak ada item sesuai filter.</p>}
			</div>
		</>}
		<ArchivedMaterials onChanged={() => void refresh()} />
	</main>;
}
