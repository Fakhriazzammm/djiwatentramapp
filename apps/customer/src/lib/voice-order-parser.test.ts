declare const describe: (name: string, fn: () => void) => void;
declare const test: (name: string, fn: () => void | Promise<void>) => void;
declare const expect: (value: unknown) => any;
import { mergeItems, parseVoiceOrder, type VoiceProduct } from "./voice-order-parser";

const P: VoiceProduct[] = [
  { id: "matcha", name: "Matcha Premium", price: 30000, variations: [{ name: "Panas/Dingin", options: [{ name: "Panas ", price: 0 }, { name: "Dingin", price: 0 }] }] },
  { id: "nasgor", name: "Nasi Goreng Warman", price: 25000, variations: [{ name: "Normal/Pedas", options: [{ name: "Normal", price: 0 }, { name: "Pedas", price: 0 }] }] },
  { id: "kemangi", name: "Nasi Ayam Kemangi", price: 30000 },
  { id: "mentega", name: "Nasi Ayam Mentega", price: 30000 },
  { id: "americano", name: "Americano Long Black", price: 20000 },
  { id: "lemontea", name: "Lemon Tea", price: 15000 },
  { id: "air", name: "Air Mineral", price: 5000 },
  { id: "classic", name: "Tentrem Koffie Classic", price: 18000 },
  { id: "banana", name: "Banana Bread", price: 15000 },
];
const ids = (text: string) => parseVoiceOrder(text, P).items.map((i) => `${i.productId}x${i.quantity}`);

describe("parseVoiceOrder", () => {
  test("beberapa item dengan jumlah kata dan angka", () => {
    expect(ids("dua nasi ayam kemangi sama satu lemon tea")).toEqual(["kemangix2", "lemonteax1"]);
    expect(ids("saya mau 3 americano dan air mineral 2")).toEqual(["americanox3", "airx2"]);
  });
  test("varian dan catatan", () => {
    const r = parseVoiceOrder("matcha dingin satu, nasi goreng warman pedas tanpa telur", P).items;
    expect(r[0]).toMatchObject({ productId: "matcha", options: { "Panas/Dingin": "Dingin" } });
    expect(r[1]).toMatchObject({ productId: "nasgor", options: { "Normal/Pedas": "Pedas" }, note: "tanpa telur" });
  });
  test("ejaan lisan dan sinonim", () => {
    expect(ids("tentrem kopi klasik satu")).toEqual(["classicx1"]);
    expect(ids("es lemon tea dua")).toEqual(["lemonteax2"]);
  });
  test("tidak dikenal masuk unmatched", () => {
    const r = parseVoiceOrder("pizza margherita", P);
    expect(r.items).toHaveLength(0);
    expect(r.unmatched).toHaveLength(1);
  });
  test("salah dengar dari speech-to-text", () => {
    expect(ids("beli amerika no long black satu")).toEqual(["americanox1"]);
    expect(ids("tentram kofi klasik")).toEqual(["classicx1"]);
  });
  test("ambigu jadi saran, bukan tebakan", () => {
    const r = parseVoiceOrder("nasi ayam dua", P);
    expect(r.items).toHaveLength(0);
    expect(r.suggestions[0].candidates.map((c) => c.productId).sort()).toEqual(["kemangi", "mentega"]);
    expect(r.suggestions[0].quantity).toBe(2);
  });
  test("merge", () => {
    expect(mergeItems(parseVoiceOrder("latte satu, banana bread dua, banana bread satu", P).items).find((i) => i.productId === "banana")?.quantity).toBe(3);
  });
});
