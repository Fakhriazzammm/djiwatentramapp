import { describe, expect, test } from "bun:test";
import type { StockistItem } from "../../lib/stockist";
import { filterStockist, groupByCategory, parseMinStock, shoppingListText, stockistCsv, summarizeStockist, statusLabel } from "./stockist-model";
const it = (o: Partial<StockistItem> = {}): StockistItem => ({ inventoryId: 'a', name: 'Telur Ayam', sku: 'TLR-001', categoryCode: 'TLR', area: 'kitchen', stockUnit: 'butir', purchaseUnit: 'butir', packSize: 1, lastBuyPrice: 1900, pricePerStockUnit: 1900, supplier: 'Toko', avgWeekly: 7, minStock: 10, verification: 'OK', note: null, mode: 'count', status: 'available', quantity: 30, unit: 'pcs', updatedAt: null, needsOrder: false, ...o });
describe('stockist model', () => {
	test('filter by query/sku/category/order/check', () => {
		const a = it(), b = it({ inventoryId: 'b', name: 'Gula', sku: 'POK-001', categoryCode: 'POK', needsOrder: true, verification: 'CEK' });
		expect(filterStockist([a, b], { query: 'tlr-0', categoryCode: '', onlyOrder: false, onlyCheck: false })).toEqual([a]);
		expect(filterStockist([a, b], { query: '', categoryCode: 'POK', onlyOrder: false, onlyCheck: false })).toEqual([b]);
		expect(filterStockist([a, b], { query: '', categoryCode: '', onlyOrder: true, onlyCheck: false })).toEqual([b]);
		expect(filterStockist([a, b], { query: '', categoryCode: '', onlyOrder: false, onlyCheck: true })).toEqual([b]);
	});
	test('status label', () => {
		expect(statusLabel(it({ needsOrder: true }))).toBe('ORDER');
		expect(statusLabel(it({ mode: 'availability', status: 'unknown', quantity: null }))).toBe('Belum dicek');
		expect(statusLabel(it({ mode: 'availability', status: 'out', quantity: null }))).toBe('ORDER');
	});
	test('csv escapes and has BOM', () => {
		const csv = stockistCsv([it({ name: 'Kecap "A", manis', note: 'baris\nbaru' })], [{ code: 'TLR', name: 'Telur & Olahan Nabati' }]);
		expect(csv.startsWith('\uFEFF')).toBe(true);
		expect(csv).toContain('"Kecap ""A"", manis"');
		expect(csv).toContain('Telur & Olahan Nabati');
	});
	test('summary & min stock parsing', () => {
		expect(summarizeStockist([it(), it({ needsOrder: true, verification: 'CEK' })])).toEqual({ total: 2, order: 1, check: 1 });
		expect(parseMinStock('')).toEqual({ ok: true, value: null });
		expect(parseMinStock(' 12 ')).toEqual({ ok: true, value: 12 });
		expect(parseMinStock('-1')).toEqual({ ok: false });
		expect(parseMinStock('1.5')).toEqual({ ok: false });
	});
	test('group by category keeps category order and drops empty', () => {
		const a = it({ categoryCode: 'POK' }), b = it({ inventoryId: 'b', categoryCode: 'TLR' });
		const g = groupByCategory([a, b], [{ code: 'TLR', name: 'Telur' }, { code: 'SYR', name: 'Sayur' }, { code: 'POK', name: 'Pokok' }]);
		expect(g.map(x => x.code)).toEqual(['TLR', 'POK']);
	});
	test('shopping list groups ORDER items by supplier', () => {
		const t = shoppingListText([it({ needsOrder: true, supplier: 'Toko A', name: 'Gula', purchaseUnit: 'kg' }), it({ inventoryId: 'c', needsOrder: true, supplier: '-', name: 'Garam', purchaseUnit: null }), it({ inventoryId: 'd', name: 'Tidak perlu' })], new Date('2026-12-04'));
		expect(t).toContain('Toko A\n- Gula (kg)');
		expect(t).toContain('Supplier belum diisi\n- Garam');
		expect(t).not.toContain('Tidak perlu');
		expect(shoppingListText([it()])).toBe('');
	});
});
