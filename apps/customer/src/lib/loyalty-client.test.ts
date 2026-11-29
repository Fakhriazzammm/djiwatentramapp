// Dijalankan dengan `bun test`.
declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (value: unknown) => { toBe: (expected: unknown) => void };
import { computeLoyaltyDiscount, type LoyaltyReward } from "./loyalty-client";

const base: LoyaltyReward = { id: "r", cardNo: 1, milestone: 5, kind: "percent_discount", label: "Diskon 15%", percent: 15, maxDiscountAmount: 20000, productId: null, productName: null, status: "available", expiresAt: "2099-01-01", revealed: true };
const cart = [{ productId: "p1", price: 30000, quantity: 2 }];

describe("computeLoyaltyDiscount", () => {
	it("memotong persen dari subtotal", () => expect(computeLoyaltyDiscount(base, cart, 60000)).toBe(9000));
	it("tunduk pada batas rupiah hadiah", () => expect(computeLoyaltyDiscount(base, cart, 400000)).toBe(20000));
	it("tidak pernah lebih dari 20%", () => expect(computeLoyaltyDiscount({ ...base, percent: 50, maxDiscountAmount: null }, cart, 100000)).toBe(20000));
	it("produk gratis memotong satu porsi bila ada di keranjang", () => {
		const free = { ...base, kind: "free_product" as const, percent: null, maxDiscountAmount: null, productId: "p1" };
		expect(computeLoyaltyDiscount(free, cart, 60000)).toBe(30000);
		expect(computeLoyaltyDiscount({ ...free, productId: "x" }, cart, 60000)).toBe(0);
	});
	it("hadiah terpakai atau kedaluwarsa tidak bernilai", () => {
		expect(computeLoyaltyDiscount({ ...base, status: "used" }, cart, 60000)).toBe(0);
		expect(computeLoyaltyDiscount({ ...base, status: "expired" }, cart, 60000)).toBe(0);
	});
});
