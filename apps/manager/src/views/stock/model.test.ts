import { describe, expect, test } from "bun:test";
import type { StockItem } from "../../lib/api";
import { convertQty, filterItems, isOn, toggled, withQty } from "./model";

const item = (over: Partial<StockItem>) => ({ source_id: "a", ingredient_name: "Susu", category: "bar", mode: "availability", status: "unknown", quantity: "0", ...over }) as StockItem;

describe("saklar & sisa", () => {
  test("sisa 0 berarti habis", () => expect(withQty(0)).toEqual({ mode: "count", status: "out", quantity: 0 }));
  test("belum dicek → ada", () => expect(toggled(item({})).status).toBe("available"));
  test("ada → habis pada bahan hitung", () => expect(toggled(item({ mode: "count", status: "available", quantity: "5" }))).toEqual({ mode: "count", status: "out", quantity: 0 }));
  test("dinyalakan lagi memakai sisa terakhir", () => expect(toggled(item({ mode: "count", status: "out" }), 5).quantity).toBe(5));
  test("status unknown bukan habis", () => expect(isOn(item({}))).toBeNull());
});
describe("konversi satuan", () => {
  test("1 dus → 12 pcs", () => expect(convertQty(1, "dus", "pcs", "dus", 12)).toBe(12));
  test("24 pcs → 2 dus", () => expect(convertQty(24, "pcs", "dus", "dus", 12)).toBe(2));
  test("sisa tidak bulat tidak dikonversi", () => expect(convertQty(25, "pcs", "dus", "dus", 12)).toBeNull());
  test("tanpa isi kemasan tidak dikonversi", () => expect(convertQty(2, "dus", "pcs", "", 0)).toBeNull());
});
describe("filter", () => {
  test("cari lewat brand", () => expect(filterItems([item({ brand: "Cimory" })], "cimo", "", "all")).toHaveLength(1));
  test("sisa ≤ 1", () => expect(filterItems([item({ mode: "count", status: "available", quantity: "1" }), item({})], "", "", "low")).toHaveLength(1));
});
