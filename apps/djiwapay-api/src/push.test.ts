import { describe, expect, test } from "bun:test";
import { notifyUser, registerPushRoutes } from "./push";
import { pushFor } from "./mail/pipeline";
import { Hono } from "hono";

function fakeDb(muted: string[] = []) {
  const mutedList = muted;
  const subs = [{ endpoint: "https://push.example/a", p256dh: "p".repeat(20), auth: "a".repeat(12) }, { endpoint: "https://push.example/dead", p256dh: "p".repeat(20), auth: "a".repeat(12) }];
  const claimed = new Set<string>();
  return { subs, claimed, muted: mutedList, query: async (sql: string, p: unknown[] = []) => {
    if (/^select endpoint/.test(sql)) return { rows: [...subs] };
    if (/insert into finance.push_dedupe/.test(sql)) { const k = `${p[0]}:${p[1]}`; return { rows: claimed.has(k) ? [] : (claimed.add(k), [{ id: p[1] }]) }; }
    if (/select muted from finance.push_prefs/.test(sql)) return { rows: [{ muted: mutedList }] };
    if (/^delete/.test(sql)) { const i = subs.findIndex((s) => s.endpoint === p[1]); if (i >= 0) subs.splice(i, 1); return { rows: [] }; }
    return { rows: [] };
  } };
}
describe("notifyUser", () => {
  test("sends to every device and drops a dead one", async () => {
    const db = fakeDb(), sent: string[] = [];
    const n = await notifyUser(db, "u1", { id: "x1", tone: "out", label: "Dari email", title: "Pengeluaran", message: "Kopi", at: "2026-11-18T00:00:00Z" }, async (sub) => { if (sub.endpoint.endsWith("dead")) throw Object.assign(new Error("gone"), { statusCode: 410 }); sent.push(sub.endpoint); });
    expect(n).toBe(1); expect(sent).toEqual(["https://push.example/a"]); expect(db.subs.map((s) => s.endpoint)).toEqual(["https://push.example/a"]);
  });
  test("the same news twice is one notification, and a muted category is silent", async () => {
    const db = fakeDb(["tagihan"]), sent: string[] = [];
    const send = async (sub: { endpoint: string }) => { sent.push(sub.endpoint); };
    const news = { id: "m9", tone: "out" as const, label: "Dari email", title: "Pengeluaran", message: "Kopi", at: "2026-11-18T00:00:00Z" };
    expect(await notifyUser(db, "u1", news, send)).toBe(2);
    expect(await notifyUser(db, "u1", news, send)).toBe(0);                       // tick berikutnya: sudah pernah dikirim
    expect(await notifyUser(db, "u2", news, send)).toBe(2);                       // orang lain tetap dapat kabar yang sama
    expect(await notifyUser(db, "u1", { ...news, id: "m10", topic: "tagihan" }, send)).toBe(0);   // kategorinya dibisukan
    expect(await notifyUser(db, "u1", { ...news, id: "m11", topic: "transaksi" }, send)).toBe(2);
  });
  test("never throws, even when the database does", async () => { expect(await notifyUser({ query: async () => { throw new Error("db down"); } }, "u1", { id: "x", tone: "in", label: "", title: "", message: "", at: "" }, async () => {})).toBe(0); });
});
describe("pushFor", () => {
  test("words an automatic record and a review the way the app does", () => {
    const a = pushFor("auto", { kind: "out", amount: 58000, merchant: "ICEPEDIA BOYOLALI", issuer: "Mandiri", accountHint: "4399" }, "m1", null);
    expect(a).toMatchObject({ tone: "out", title: "Pengeluaran", sign: "−", amount: 58000, route: "/riwayat?baru=1" }); expect(a.message).toContain("Mandiri ••4399");
    const t = pushFor("auto", { kind: "tf", transfer: { amount: 50000 }, merchant: "ShopeePay" }, "m2", null);
    expect(t).toMatchObject({ tone: "move", title: "Pindah dana", sign: "⇄", amount: 50000 });
    expect(pushFor("review", { direction: "out", amount: 9000, subject: "Pembayaran Berhasil!" }, "m3", null)).toMatchObject({ tone: "mail", route: "/tinjau" });
  });
});
describe("push routes", () => {
  const app = () => { const a = new Hono(), db = fakeDb(); registerPushRoutes(a, { db }, () => "u1", (c, b, s = 200) => c.json(b, s as never), async () => {}); return { a, db }; };
  test("rejects a malformed subscription and accepts a proper one", async () => {
    const { a } = app();
    expect((await a.request("/api/finance/push/subscribe", { method: "POST", body: JSON.stringify({ endpoint: "http://x", keys: {} }) })).status).toBe(400);
    expect((await a.request("/api/finance/push/subscribe", { method: "POST", body: JSON.stringify({ endpoint: "https://push.example/ok-endpoint", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } }) })).status).toBe(200);
  });
  test("a browser that logs into another account moves the device, it does not keep feeding the old one", async () => {
    const sql: { sql: string; params: unknown[] }[] = [];
    const a = new Hono();
    registerPushRoutes(a, { db: { query: async (q: string, p: unknown[] = []) => { sql.push({ sql: q, params: p }); return { rows: [] }; } } }, () => "u2", (c, b, s = 200) => c.json(b, s as never), async () => {});
    await a.request("/api/finance/push/subscribe", { method: "POST", body: JSON.stringify({ endpoint: "https://push.example/one-device", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } }) });
    const moved = sql.find((s) => /^delete from finance.push_subscriptions/.test(s.sql) && /user_id <>/.test(s.sql));
    expect(moved?.params).toEqual(["https://push.example/one-device", "u2"]);
  });
});
