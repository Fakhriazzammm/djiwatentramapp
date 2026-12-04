import type { StockItem } from "../../lib/api";

export const UNITS = ["pcs", "pack", "botol", "kotak", "dus", "karton", "kg", "gram", "liter", "ml", "kaleng", "pouch", "sachet", "ikat", "buah", "butir", "galon", "karung", "tray", "box"];
export const PACK_UNITS = ["dus", "karton", "pack", "box", "karung", "tray", "ikat"];
export const ARCHIVE_REASONS = ["Sudah tidak dipakai", "Data ganda", "Menu dihentikan", "Salah input"];
export const AREAS = [
  { key: "kitchen", label: "Dapur" }, { key: "bar", label: "Bar" }, { key: "packaging", label: "Kemasan" },
  { key: "cleaning", label: "Bersih" }, { key: "other", label: "Lainnya" },
] as const;
export const FILTERS = [
  { key: "all", label: "Semua" }, { key: "out", label: "Habis" }, { key: "low", label: "Sisa ≤ 1" }, { key: "unknown", label: "Belum dicek" },
] as const;
export type FilterKey = (typeof FILTERS)[number]["key"];

export const areaOf = (i: StockItem) => AREAS.some((a) => a.key === i.category) ? i.category! : i.category ? "other" : "kitchen";
export const isCount = (i: StockItem) => i.mode === "count";
/** true = ada, false = habis, null = belum dicek. */
export const isOn = (i: StockItem): boolean | null => i.status === "available" ? true : i.status === "out" ? false : null;
export const qtyOf = (i: StockItem): number | null => isCount(i) ? Number(i.quantity ?? 0) : null;

export type StockState = { mode: "count" | "availability"; status: "available" | "out" | "unknown"; quantity: number | null };
export const stateOf = (i: StockItem): StockState => ({ mode: isCount(i) ? "count" : "availability", status: (i.status as StockState["status"]) ?? "unknown", quantity: qtyOf(i) });
export const withQty = (n: number): StockState => { const q = Math.max(0, Math.min(999999999, Math.round(n))); return { mode: "count", status: q > 0 ? "available" : "out", quantity: q }; };
/** Saklar: ada → habis; habis / belum dicek → ada. `lastQty` = sisa sebelum dimatikan. */
export function toggled(i: StockItem, lastQty?: number): StockState {
  const on = isOn(i) === true;
  if (isCount(i)) return withQty(on ? 0 : lastQty && lastQty > 0 ? lastQty : 1);
  return { mode: "availability", status: on ? "out" : "available", quantity: null };
}

/** Konversi jumlah saat satuan diganti memakai isi kemasan. null = tidak bisa dihitung otomatis. */
export function convertQty(qty: number, from: string, to: string, packUnit: string, packSize: number): number | null {
  if (from === to) return qty;
  if (!packUnit || !(packSize > 1)) return null;
  if (from === packUnit) return qty * packSize;
  if (to === packUnit) return qty % packSize === 0 ? qty / packSize : null;
  return null;
}

export function filterItems(items: StockItem[], q: string, area: string, filter: FilterKey) {
  const s = q.trim().toLowerCase();
  return items.filter((i) =>
    (!s || [i.ingredient_name, i.brand, i.sku].some((v) => (v ?? "").toLowerCase().includes(s))) &&
    (!area || areaOf(i) === area) &&
    (filter === "all" || (filter === "out" && isOn(i) === false) || (filter === "low" && isCount(i) && isOn(i) === true && Number(i.quantity) <= 1) || (filter === "unknown" && isOn(i) === null)));
}

export function groupByCat(rows: StockItem[]): [string, StockItem[]][] {
  const m = new Map<string, StockItem[]>();
  for (const i of rows) { const k = i.category_name || "Lainnya"; const l = m.get(k); if (l) l.push(i); else m.set(k, [i]); }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, l]) => [k, l.sort((a, b) => a.ingredient_name.localeCompare(b.ingredient_name) || (a.brand ?? "").localeCompare(b.brand ?? ""))]);
}
