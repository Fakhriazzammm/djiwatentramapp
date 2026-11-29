import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { buildTelegramMessage } from "./messages.ts";

const paid = {
  event_type: "order_paid",
  payload: {
    orderNo: "DJB-0212-0001", serviceDate: "2026-12-02", slot: "09.00–11.00", fulfillment: "delivery", customerName: "Azzam",
    recipientName: "Rina", recipientPhone: "0812", address: "Jl. Melati 1", items: [{ name: "Brownies Fudge Klasik", qty: 2 }],
    subtotal: 250000, deliveryFee: 12000, total: 262000, paymentMethod: "wallet", usedAfter: 3, quota: 10, note: "tanpa kacang",
  },
};

Deno.test("order_paid: transaksi memuat uang dan alamat, stok hanya yang dibuat", () => {
  const message = buildTelegramMessage(paid)!;
  const transaction = message.texts.transaction!;
  const stock = message.texts.stock!;
  assertStringIncludes(transaction, "Total Rp262.000 (Djiwa Pay)");
  assertStringIncludes(transaction, "Alamat: Jl. Melati 1");
  assertStringIncludes(stock, "Brownies Fudge Klasik × 2 loyang");
  assertStringIncludes(stock, "sisa 7");
  assertStringIncludes(stock, "Catatan: tanpa kacang");
  assertEquals(stock.includes("Rp"), false);
  assertEquals(stock.includes("Alamat"), false);
});

Deno.test("event tidak dikenal tidak dikirim", () => {
  assertEquals(buildTelegramMessage({ event_type: "unknown", payload: {} }), null);
});

Deno.test("daftar produksi besok hanya ke grup stok", () => {
  const message = buildTelegramMessage({ event_type: "daily_production", payload: { serviceDate: "2026-12-02", loyang: 4, orders: 2, quota: 10, items: [{ name: "Banana Bread Original", qty: 4 }] } })!;
  assertEquals(Object.keys(message.texts), ["stock"]);
  assertStringIncludes(message.texts.stock!, "BESOK");
});
