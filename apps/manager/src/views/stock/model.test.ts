import { describe, expect, test } from "bun:test";
import type { StockItem } from "../../lib/api";
import { areaOf, entryFromItem, entryToSave, filterList, progressOf, reviewRows, splitOk, totalOf, variancePercent } from "./model";
const item = (o: Partial<StockItem> = {}): StockItem => ({
  source_id: "a", ingredient_name: "Ayam Cincang", unit: "gram", display_unit: "kg", base_unit: "gram", operational_unit: null,
  preferred_purchase_unit: "pack 200g", unit_conversions: null, content_to_base_factor: "200", pack_net_quantity: "1", pack_net_unit: "gram",
  last_purchase_price: "14800", category: "kitchen", ingredient_group: null, low_stock_threshold: "0", quantity: "0",
  mode: "availability", status: "unknown", updatedAt: null, sku: "DGN-001", category_name: "Daging & Ayam", min_stock: null, ...o,
} as StockItem);
describe("opname model", () => {
  test("total = kemasan x factor + lepas", () => {
    expect(totalOf(item(), { kind: "count", packs: "2", loose: "50" })).toBe(450);
    expect(totalOf(item({ content_to_base_factor: "1", pack_net_quantity: "1" }), { kind: "count", packs: "3", loose: "2" })).toBe(5);
  });
  test("split hanya bila factor bulat", () => {
    expect(splitOk(item())).toBe(true);
    expect(splitOk(item({ content_to_base_factor: "2.5" }))).toBe(false);
    expect(splitOk(item({ content_to_base_factor: "", preferred_purchase_unit: null }))).toBe(false);
  });
  test("entry dari item: count dibagi ke kemasan + lepas", () => {
    expect(entryFromItem(item({ mode: "count", quantity: "450" }))).toEqual({ kind: "count", packs: "2", loose: "50" });
    expect(entryFromItem(item({ mode: "count", quantity: "5", content_to_base_factor: "1" }))).toEqual({ kind: "count", packs: "5", loose: "" });
    expect(entryFromItem(item({ mode: "availability", status: "available", level: "low" }))).toEqual({ kind: "level", level: "low" });
    expect(entryFromItem(item({ mode: "availability", status: "unknown" }))).toBeUndefined();
  });
  test("payload simpan", () => {
    expect(entryToSave(item(), { kind: "count", packs: "1", loose: "100" })).toEqual({ inventoryId: "a", mode: "count", quantity: 300, unit: "gram" });
    expect(entryToSave(item(), { kind: "level", level: "out" })).toEqual({ inventoryId: "a", mode: "availability", status: "out", level: "out", unit: "gram" });
    expect(entryToSave(item(), { kind: "level", level: "low" })).toEqual({ inventoryId: "a", mode: "availability", status: "available", level: "low", unit: "gram" });
  });
  test("variance & tinjau", () => {
    expect(variancePercent(item({ mode: "count", quantity: "400" }), { kind: "count", packs: "2", loose: "50" })).toBeCloseTo(12.5);
    const pol = { tolDefault: 2, tolImportant: 1 };
    const rows = reviewRows([item({ mode: "count", quantity: "400" })], { a: { kind: "count", packs: "2", loose: "50" } }, pol, [], {});
    expect(rows.length).toBe(1);
    expect(reviewRows([item({ mode: "count", quantity: "400" })], { a: { kind: "count", packs: "2", loose: "50" } }, pol, [], { a: "terpakai katering" }).length).toBe(0);
  });
  test("area & filter", () => {
    expect(areaOf(item({ category: "lain" }))).toBe("other");
    const codeById = { a: "DGN" };
    expect(filterList([item()], "dgn-0", "", "", false, {}, codeById).length).toBe(1);
    expect(filterList([item()], "", "bar", "", false, {}, codeById).length).toBe(0);
    expect(filterList([item()], "", "", "", true, {}, codeById).length).toBe(1);
    expect(filterList([item()], "", "", "", true, { a: { kind: "level", level: "full" } }, codeById).length).toBe(0);
  });
  test("progress", () => {
    expect(progressOf([item(), item({ source_id: "b" })], { a: { kind: "level", level: "full" } })).toEqual({ done: 1, total: 2 });
  });
});
