import { useEffect, useState } from 'react';
import { createClient } from './client';
import { protectedStock } from './manual-stock';

export type StockistCategory = { code: string; name: string };
export type StockistItem = {
	inventoryId: string; name: string; brand?: string | null; sku: string; categoryCode: string; area: string | null;
	stockUnit: string | null; purchaseUnit: string | null; packSize: number | null;
	lastBuyPrice: number | null; pricePerStockUnit: number | null; supplier: string | null;
	avgWeekly: number | null; minStock: number | null; verification: 'OK' | 'CEK' | 'BELUM'; note: string | null;
	mode: 'availability' | 'count'; status: 'available' | 'out' | 'unknown'; quantity: number | null; unit: string;
	updatedAt: number | null; needsOrder: boolean;
};
export type StockistOverview = { categories: StockistCategory[]; items: StockistItem[] };

export async function fetchStockistOverview(): Promise<StockistOverview> {
	const { data, error } = await createClient().rpc('stockist_overview');
	if (error || !data || !Array.isArray(data.items) || !Array.isArray(data.categories)) throw new Error('Data stok master gagal dimuat');
	return data as StockistOverview;
}
export async function updateStockistMeta(input: { inventoryId: string; minStock?: number | null; categoryCode?: string; verification?: 'OK' | 'CEK' | 'BELUM'; note?: string | null }) {
	return protectedStock('stockist_update_meta', { input }) as Promise<{ inventoryId: string; sku: string; categoryCode: string; minStock: number | null }>;
}

export type StockistMeta = { sku: string; categoryCode: string; categoryName: string; verification: StockistItem['verification']; needsOrder: boolean; minStock: number | null };
export type StockistMetaMap = ReadonlyMap<string, StockistMeta>;
const EMPTY: StockistMetaMap = new Map();
let metaCache: { at: number; map: StockistMetaMap } | null = null;
let metaPending: Promise<StockistMetaMap> | null = null;

/** Metadata SKU/kategori per inventoryId. Gagal-aman: bila RPC belum ada / error, kembalikan peta kosong (UI lama tetap jalan). */
export async function fetchStockistMeta(force = false): Promise<StockistMetaMap> {
	if (!force && metaCache && Date.now() - metaCache.at < 60_000) return metaCache.map;
	if (metaPending) return metaPending;
	metaPending = (async () => {
		try {
			const o = await fetchStockistOverview();
			const names = new Map(o.categories.map(c => [c.code, c.name]));
			const map = new Map<string, StockistMeta>(o.items.map(i => [i.inventoryId, { sku: i.sku, categoryCode: i.categoryCode, categoryName: names.get(i.categoryCode) ?? i.categoryCode, verification: i.verification, needsOrder: i.needsOrder, minStock: i.minStock }]));
			metaCache = { at: Date.now(), map };
			return map;
		} catch { return metaCache?.map ?? EMPTY; }
	})().finally(() => { metaPending = null; });
	return metaPending;
}
export function useStockistMeta(): StockistMetaMap {
	const [map, setMap] = useState<StockistMetaMap>(metaCache?.map ?? EMPTY);
	useEffect(() => { let active = true; void fetchStockistMeta().then(m => { if (active) setMap(m); }); return () => { active = false; }; }, []);
	return map;
}
