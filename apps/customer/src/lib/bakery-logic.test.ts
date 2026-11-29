import {
  buildMonthGrid, cartItems, cartQuantity, cartSubtotal, dayState, formatDateLong, formatRupiah, monthsCovered, nearestAvailable, orderSignature,
  orderTotal, remaining, stepIndexOf, validDeliveryContact, type BakeryDay, type BakeryProduct,
} from "./bakery-logic";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void | Promise<void>) => void;
declare const expect: (value: unknown) => any;

const day = (date: string, used: number, over: Partial<BakeryDay> = {}): BakeryDay => ({ date, quota: 10, used, closed: false, reason: null, ...over });
const product = (id: string, price: number): BakeryProduct => ({ productId: id, category: "Brownies", name: id, sizeLabel: "10×20×4 cm", pieces: 8, price });

describe("kuota tanggal", () => {
  it("sisa tidak pernah negatif", () => { expect(remaining({ quota: 10, used: 12 })).toBe(0); });
  it("status tanggal mengikuti kuota dan libur", () => {
    expect(dayState(undefined)).toBe("off");
    expect(dayState(day("2026-12-02", 0))).toBe("ok");
    expect(dayState(day("2026-12-02", 8))).toBe("low");
    expect(dayState(day("2026-12-02", 10))).toBe("full");
    expect(dayState(day("2026-12-25", 0, { closed: true }))).toBe("closed");
  });
  it("tanggal terdekat melewati yang penuh dan libur", () => {
    const days = [day("2026-12-02", 10), day("2026-12-03", 0, { closed: true }), day("2026-12-04", 9), day("2026-12-05", 0)];
    expect(nearestAvailable(days, "2026-12-02", 2).map((d) => d.date)).toEqual(["2026-12-04", "2026-12-05"]);
  });
});

describe("kalender", () => {
  it("Desember 2026 mulai hari Selasa dengan 1 sel kosong", () => {
    const cells = buildMonthGrid(2026, 11);
    expect(cells.filter((c) => c.date === null).length).toBe(1);
    expect(cells[1].date).toBe("2026-12-01");
    expect(cells.length).toBe(32);
  });
  it("bulan yang tercakup berurutan tanpa duplikat", () => {
    expect(monthsCovered([day("2026-11-30", 0), day("2026-12-01", 0), day("2026-12-02", 0)])).toEqual([[2026, 10], [2026, 11]]);
  });
  it("format tanggal", () => { expect(formatDateLong("2026-12-02")).toBe("Rabu, 2 Des 2026"); });
});

describe("keranjang dan total", () => {
  const products = [product("a", 125000), product("b", 125000)];
  it("menjumlah loyang dan subtotal, mengabaikan nol", () => {
    const cart = { a: 2, b: 0, zzz: 1 };
    expect(cartQuantity(cart)).toBe(3);
    expect(cartSubtotal(cart, products)).toBe(250000);
    expect(cartItems(cart)).toEqual([{ productId: "a", qty: 2 }, { productId: "zzz", qty: 1 }]);
  });
  it("ongkir hanya untuk pengantaran", () => {
    expect(orderTotal(250000, "pickup", 12000)).toBe(250000);
    expect(orderTotal(250000, "delivery", 12000)).toBe(262000);
    expect(formatRupiah(262000)).toBe("Rp262.000");
  });
  it("kunci idempotensi sama untuk isi yang sama dan berbeda bila isi berubah", () => {
    const base = { date: "2026-12-02", cart: { a: 1, b: 2 }, fulfillment: "pickup" as const, slot: "09.00–11.00", method: "mayar", name: "A", phone: "", address: "" };
    expect(orderSignature(base)).toBe(orderSignature({ ...base, cart: { b: 2, a: 1 } }));
    expect(orderSignature(base)).not.toBe(orderSignature({ ...base, cart: { a: 2, b: 2 } }));
  });
});

describe("pengantaran dan status", () => {
  it("kontak pengantaran wajib lengkap", () => {
    expect(validDeliveryContact("Rina", "0812-3456-7890", "Jl. Melati 1")).toBe(true);
    expect(validDeliveryContact("", "081234567890", "x")).toBe(false);
    expect(validDeliveryContact("Rina", "0812", "x")).toBe(false);
  });
  it("indeks langkah status", () => {
    expect(stepIndexOf("paid")).toBe(0);
    expect(stepIndexOf("ready")).toBe(2);
    expect(stepIndexOf("pending")).toBe(-1);
  });
});
