import type { StockistItem } from '../../lib/stockist';

export type StockistFilter = { query: string; categoryCode: string; onlyOrder: boolean; onlyCheck: boolean };

export function filterStockist(items: StockistItem[], f: StockistFilter): StockistItem[] {
	const q = f.query.trim().toLocaleLowerCase();
	return items.filter(i =>
		(!q || i.name.toLocaleLowerCase().includes(q) || i.sku.toLocaleLowerCase().includes(q) || (i.brand ?? '').toLocaleLowerCase().includes(q) || (i.supplier ?? '').toLocaleLowerCase().includes(q)) &&
		(!f.categoryCode || i.categoryCode === f.categoryCode) &&
		(!f.onlyOrder || i.needsOrder) &&
		(!f.onlyCheck || i.verification !== 'OK'));
}

export function statusLabel(i: Pick<StockistItem, 'mode' | 'status' | 'quantity' | 'unit' | 'needsOrder'>): string {
	if (i.needsOrder) return 'ORDER';
	if (i.mode === 'count' && i.quantity != null) return 'OK';
	if (i.status === 'available') return 'OK';
	if (i.status === 'out') return 'ORDER';
	return 'Belum dicek';
}

const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** CSV (BOM + koma) yang langsung terbuka rapi di Excel. */
export function stockistCsv(items: StockistItem[], categories: { code: string; name: string }[]): string {
	const name = new Map(categories.map(c => [c.code, c.name]));
	const head = ['SKU', 'Nama Item', 'Kategori', 'Area', 'Satuan Stok', 'Satuan Beli', 'Isi / Sat. Beli', 'Harga Beli Terakhir', 'Harga / Sat. Stok', 'Supplier', 'Rata-rata / Minggu', 'Stok Min', 'Stok Saat Ini', 'Status', 'Verifikasi', 'Catatan'];
	const rows = items.map(i => [i.sku, i.name, name.get(i.categoryCode) ?? i.categoryCode, i.area, i.stockUnit, i.purchaseUnit, i.packSize, i.lastBuyPrice, i.pricePerStockUnit, i.supplier, i.avgWeekly, i.minStock, i.mode === 'count' ? i.quantity : '', statusLabel(i), i.verification, i.note]);
	return `\uFEFF${[head, ...rows].map(r => r.map(esc).join(',')).join('\r\n')}`;
}

export function summarizeStockist(items: StockistItem[]) {
	return { total: items.length, order: items.filter(i => i.needsOrder).length, check: items.filter(i => i.verification !== 'OK').length };
}

/** Validasi input Stok Min: kosong = hapus, selain itu bilangan bulat 0..999999. */
export function parseMinStock(raw: string): { ok: true; value: number | null } | { ok: false } {
	const s = raw.trim();
	if (s === '') return { ok: true, value: null };
	if (!/^\d{1,6}$/.test(s)) return { ok: false };
	return { ok: true, value: Number(s) };
}

/** Kelompokkan per kategori mengikuti urutan kategori; kategori kosong dibuang. */
export function groupByCategory(items: StockistItem[], categories: { code: string; name: string }[]) {
	const by = new Map<string, StockistItem[]>();
	for (const i of items) { const l = by.get(i.categoryCode); if (l) l.push(i); else by.set(i.categoryCode, [i]); }
	return categories.filter(c => by.has(c.code)).map(c => ({ code: c.code, name: c.name, items: by.get(c.code)! }));
}

/** Teks daftar belanja (item berstatus ORDER) per supplier, siap ditempel ke WhatsApp. */
export function shoppingListText(items: StockistItem[], date = new Date()): string {
	const need = items.filter(i => i.needsOrder);
	if (!need.length) return '';
	const by = new Map<string, StockistItem[]>();
	for (const i of need) { const k = i.supplier && i.supplier !== '-' ? i.supplier : 'Supplier belum diisi'; const l = by.get(k); if (l) l.push(i); else by.set(k, [i]); }
	const lines = [`Daftar belanja ${date.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`];
	for (const [sup, list] of by) {
		lines.push('', sup);
		for (const i of list) lines.push(`- ${i.name}${i.purchaseUnit ? ` (${i.purchaseUnit})` : ''}`);
	}
	return lines.join('\n');
}
