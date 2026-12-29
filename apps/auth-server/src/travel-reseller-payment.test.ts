import { createHmac } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { createTravelResellerPaymentEndpoint } from "./travel-reseller-payment.js";

const SECRET = "s".repeat(40);
const NOW = 1_800_000_000_000;
function req(body: string, sigOverride?: string) {
  const ts = String(NOW);
  const sig = sigOverride ?? createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
  return new Request("https://x.invalid/p", { method: "POST", headers: { "content-type": "application/json", "x-travel-timestamp": ts, "x-travel-signature": sig }, body });
}
function make(over: Partial<Parameters<typeof createTravelResellerPaymentEndpoint>[0]> = {}) {
  const calls: unknown[] = [];
  const ep = createTravelResellerPaymentEndpoint({
    secret: () => SECRET, now: () => NOW, isActiveCustomer: async () => true,
    charge: async (i) => (calls.push(["charge", i]), { ok: true, result: "charged", ledgerId: "9", balance: 10 }),
    refund: async (i) => (calls.push(["refund", i]), { ok: true, result: "refunded", ledgerId: "10" }),
    ...over,
  });
  return { ep, calls };
}
describe("reseller order payment endpoint", () => {
  it("charges the signed customer and refunds by order id", async () => {
    const { ep, calls } = make();
    expect((await ep(req(JSON.stringify({ action: "charge", orderId: "o1", customerId: "u1", amount: 5000 })))).status).toBe(200);
    expect((await ep(req(JSON.stringify({ action: "refund", orderId: "o1" })))).status).toBe(200);
    expect(calls).toEqual([["charge", { customerId: "u1", orderId: "o1", amount: 5000 }], ["refund", { orderId: "o1" }]]);
  });
  it("rejects forged signatures and extra fields; maps insufficient balance", async () => {
    const { ep, calls } = make({ charge: async () => ({ ok: false, result: "insufficient_balance", balance: 1 }) });
    expect((await ep(req(JSON.stringify({ action: "refund", orderId: "o1" }), "0".repeat(64)))).status).toBe(401);
    expect((await ep(req(JSON.stringify({ action: "refund", orderId: "o1", x: 1 })))).status).toBe(400);
    expect(calls).toEqual([]);
    const r = await ep(req(JSON.stringify({ action: "charge", orderId: "o1", customerId: "u1", amount: 5000 })));
    expect(r.status).toBe(409);
  });
});
