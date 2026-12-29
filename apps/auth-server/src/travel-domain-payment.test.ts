import { createHmac } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { createTravelDomainPaymentEndpoint } from "./travel-domain-payment.js";

const SECRET = "s".repeat(40);
const NOW = 1_800_000_000_000;

function req(body: string, ts = String(NOW)) {
  const sig = createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
  return new Request("https://x.invalid/api/customer/travel-domain-payment", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: "a=b", "x-travel-timestamp": ts, "x-travel-signature": sig },
    body,
  });
}

function make(over: Partial<Parameters<typeof createTravelDomainPaymentEndpoint>[0]> = {}) {
  const calls: unknown[] = [];
  const ep = createTravelDomainPaymentEndpoint({
    secret: () => SECRET,
    now: () => NOW,
    resolveCustomerId: async () => "user-1",
    isActiveCustomer: async () => true,
    charge: async (i) => (calls.push(["charge", i]), { ok: true, result: "charged", ledgerId: "7", balance: 100 }),
    refund: async (i) => (calls.push(["refund", i]), { ok: true, result: "refunded", ledgerId: "8", balance: 200 }),
    ...over,
  });
  return { ep, calls };
}

describe("Travel domain payment endpoint", () => {
  it("charges the session customer", async () => {
    const { ep, calls } = make();
    const r = await ep(req(JSON.stringify({ action: "charge", domainOrderId: "d-1", amount: 50000 })));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ success: true, status: "charged", transactionId: "7" });
    expect(calls).toEqual([["charge", { customerId: "user-1", domainOrderId: "d-1", amount: 50000 }]]);
  });
  it("refunds without a session", async () => {
    const { ep, calls } = make({ resolveCustomerId: async () => null });
    const r = await ep(req(JSON.stringify({ action: "refund", domainOrderId: "d-1" })));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ success: true, status: "refunded" });
    expect(calls).toEqual([["refund", { domainOrderId: "d-1" }]]);
  });
  it("rejects bad signature, extra fields and missing session on charge", async () => {
    const { ep, calls } = make({ resolveCustomerId: async () => null });
    const bad = req(JSON.stringify({ action: "refund", domainOrderId: "d-1" }), String(NOW));
    const forged = new Request(bad, { headers: { ...Object.fromEntries(bad.headers), "x-travel-signature": "0".repeat(64) } });
    expect((await ep(forged)).status).toBe(401);
    expect((await ep(req(JSON.stringify({ action: "refund", domainOrderId: "d-1", customerId: "x" })))).status).toBe(400);
    expect((await ep(req(JSON.stringify({ action: "charge", domainOrderId: "d-1", amount: 1 })))).status).toBe(401);
    expect(calls).toEqual([]);
  });
  it("maps insufficient balance", async () => {
    const { ep } = make({ charge: async () => ({ ok: false, result: "insufficient_balance", balance: 5 }) });
    const r = await ep(req(JSON.stringify({ action: "charge", domainOrderId: "d-1", amount: 50000 })));
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: "INSUFFICIENT_BALANCE", balance: 5 });
  });
});
