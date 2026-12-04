import type { StockItem } from "../../lib/api";

/** Satu bahan disimpan sebagai angka (jumlah) atau level ketersediaan (Ada/Dikit/Habis). */
export type CountEntry = { kind: "count"; packs: string; loose: string };
export type LevelEntry = { kind: "level"; level: "full" | "low" | "out" };
export type Entry = CountEntry | LevelEntry;
export type Draft = Record<string, Entry>;
export type AreaKey = "kitchen" | "bar" | "packaging" | "cleaning" | "other";
export type UseMap = Record<string, number>;

export const AREAS: { key: AreaKey; label: string }[] = [
  { key: "kitchen", label: "Dapur" },
  { key: "bar", label: "Bar" },
  { key: "packaging", label: "Kemasan" },
  { key: "cleaning", label: "Bersih" },
  { key: "other", label: "Lainnya" },
];
export const LEVELS: { key: LevelEntry["level"]; label: string }[] = [
  { key: "full", label: "Ada" },
  { key: "low", label: "Dikit" },
  { key: "out", label: "Habis" },
];
export const PACKS = ["karton","dus","pack","tray","karung","box","ikat","botol","bottle"];
export const ARCHIVE_REASONS = ["Sudah tidak dipakai", "Data ganda", "Menu dihentikan", "Salah input"];

export const num = (v: string) => { const n = Number(String(v).replace(",", ".").trim()); return Number.isFinite(n) && n > 0 ? n : 0; };
export const factorOf = (i: StockItem) => { const f = Number(i.content_to_base_factor || 0); const p = Number(i.pack_net_quantity || 1); return f > 0 ? f * (p > 0 ? p : 1) : 0; };
export const baseUnit = (i: StockItem) => i.base_unit || i.unit || "pcs";
/** Bisa dihitung pecahan kemasan hanya bila faktornya bilangan bulat (kolom stok di server integer). */
export const splitOk = (i: StockItem): boolean => { const f = factorOf(i); return f > 0 && Number.isInteger(f); };
export const needFill = (i: StockItem): boolean => Boolean(i.preferred_purchase_unit) && factorOf(i) <= 0;
export const areaOf = (i: StockItem): AreaKey => { const c = (i.category || "kitchen") as AreaKey; return AREAS.some((a) => a.key === c) ? c : "other"; };
export const isLow = (i: StockItem) => i.mode === "count" ? Number(i.quantity ?? 0) <= Number(i.low_stock_threshold || 0) && Number(i.low_stock_threshold || 0) > 0 : i.status === "out";

export const totalOf = (i: StockItem, e: Entry): number => e.kind !== "count" ? 0 : num(e.packs) * Math.max(factorOf(i), 1) + num(e.loose);
export const entryDone = (e: Entry | undefined): boolean => e !== undefined;

/** Entry awal dari data server: jumlah tersimpan, atau level dari status. */
export function entryFromItem(i: StockItem): Entry | undefined {
  if (!i.mode) return undefined;
  if (i.mode === "count") {
    const f = Math.max(factorOf(i), 1);
    const q = Number(i.quantity ?? 0);
    return splitOk(i) ? { kind: "count", packs: q >= f ? String(Math.floor(q / f)) : "", loose: q % f === 0 ? "" : String(q % f) } : { kind: "count", packs: "", loose: String(q) };
  }
  if (i.status === "unknown" || !i.status) return undefined;
  const lvl: LevelEntry["level"] = (i.level as LevelEntry["level"]) ?? (i.status === "out" ? "out" : "full");
  return { kind: "level", level: lvl === "low" || lvl === "out" ? lvl : "full" };
}

/** Payload simpan: jumlah (integer) atau status+level. */
export function entryToSave(i: StockItem, e: Entry): { inventoryId: string; mode: "count" | "availability"; quantity?: number; status?: string; level?: string; unit: string } {
  const unit = i.unit || "pcs";
  if (e.kind === "count") return { inventoryId: i.source_id, mode: "count", quantity: Math.round(totalOf(i, e)), unit };
  return { inventoryId: i.source_id, mode: "availability", status: e.level === "out" ? "out" : "available", level: e.level, unit };
}

/** Selisih hitungan vs stok sistem (persen). Bila sistem 0 dan ada hitungan, dianggap 100%. */
export function variancePercent(i: StockItem, e: Entry): number {
  const t = totalOf(i, e); const s = Number(i.quantity ?? 0);
  if (s <= 0) return t > 0 ? 100 : 0;
  return Math.abs(t - s) / s * 100;
}
export const toleranceOf = (pol: { tolDefault: number; tolImportant: number }, important: boolean) => important ? pol.tolImportant : pol.tolDefault;

/** Daftar bahan yang perlu ditinjau sebelum kirim: selisih melebihi toleransi dan belum beralasan. */
export function reviewRows(items: StockItem[], draft: Draft, pol: { tolDefault: number; tolImportant: number }, important: string[], notes: Record<string, string>) {
  return items
    .map((i) => ({ i, e: draft[i.source_id] }))
    .filter((r): r is { i: StockItem; e: CountEntry } => r.e !== undefined && r.e.kind === "count")
    .map((r) => ({ i: r.i, total: Math.round(totalOf(r.i, r.e)), system: Number(r.i.quantity ?? 0), pct: variancePercent(r.i, r.e) }))
    .filter((r) => r.pct > toleranceOf(pol, important.includes(r.i.source_id)) && !(notes[r.i.source_id] ?? "").trim());
}

export const progressOf = (items: StockItem[], draft: Draft) => ({ done: items.filter((i) => entryDone(draft[i.source_id])).length, total: items.length });

/** Cari bahan: nama, SKU, atau supplier. */
export function filterList(items: StockItem[], q: string, area: AreaKey | "", categoryCode: string, onlyLeft: boolean, draft: Draft, codeById: Record<string, string>) {
  const s = q.trim().toLowerCase();
  return items.filter((i) =>
    (!s || i.ingredient_name.toLowerCase().includes(s) || (i.sku ?? "").toLowerCase().includes(s)) &&
    (!area || areaOf(i) === area) &&
    (!categoryCode || codeById[i.source_id] === categoryCode) &&
    (!onlyLeft || !entryDone(draft[i.source_id])));
}

// ---- draf lokal (tidak hilang saat halaman tertutup) ----
const KEY = "opname_draft_v1";
export function loadDraft(): Draft { try { const raw = localStorage.getItem(KEY); const v = raw ? JSON.parse(raw) : null; return v && typeof v === "object" ? v as Draft : {}; } catch { return {}; } }
export function saveDraft(d: Draft) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* penuh / mode privat */ } }
