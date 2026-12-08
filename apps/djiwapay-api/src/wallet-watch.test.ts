import { describe, expect, test } from "bun:test";
import { WALLET_MOVES, runWalletWatch } from "./wallet-watch";
import { runBillReminders } from "./bill-reminders";

const ledger = (rows: any[]) => ({ query: async () => ({ rows }) });
const dbWith = (bills: any[] = [], sent: { sql: string; p: unknown[] }[] = []) => ({
  bills, sent,
  query: async (sql: string, p: unknown[] = []) => {
    sent.push({ sql, p });
    if (/select endpoint/.test(sql)) return { rows: [{ endpoint: "https://push.example/a", p256dh: "p".repeat(20), auth: "a".repeat(12), platform: "web" }] };
    if (/from finance.bills/.test(sql)) return { rows: bills };
    if (/insert into finance.push_dedupe/.test(sql)) return { rows: [{ id: p[1] }] };
    if (/select muted from finance.push_prefs/.test(sql)) return { rows: [] };
    return { rows: [] };
  },
});

describe("wallet watch", () => {
  test("reports money that moved and skips internal steps", async () => {
    const moved: any[] = [];
    const sent = await runWalletWatch({
      ledger: ledger([
        { id: 1, customer_id: "u1", amount: 50000, direction: "credit", transaction_type: "topup_completed", note: "Top up saldo melalui QRIS", created_at: "2026-12-06T01:00:00Z" },
        { id: 2, customer_id: "u1", amount: 3000, direction: "debit", transaction_type: "wallet_hold", note: "Saldo ditahan", created_at: "2026-12-06T01:01:00Z" },
        { id: 3, customer_id: "u1", amount: 3000, direction: "debit", transaction_type: "order_debit", note: "Pesanan", created_at: "2026-12-06T01:02:00Z" },
        { id: 4, customer_id: "u1", amount: 1000, direction: "credit", transaction_type: "transaction_reward", note: "Reward", created_at: "2026-12-06T01:03:00Z" },
      ]),
      db: dbWith(),
      send: async (_sub, body) => { moved.push(JSON.parse(body)); },
    });
    expect(sent).toBe(3);
    expect(moved.map((m) => [m.title, m.sign, m.amount, m.topic])).toEqual([
      ["Saldo masuk", "+", 50000, "transaksi"],
      ["Pesanan dibayar", "−", 3000, "transaksi"],
      ["Reward masuk", "+", 1000, "transaksi"],
    ]);
    expect(Object.keys(WALLET_MOVES)).not.toContain("wallet_hold");
  });
});

describe("bill reminders", () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 6, h - 7, 0));   // jam WIB
  test("only in the morning window, once a day, and never for a month already paid", async () => {
    const bills = [
      { user_id: "u1", id: "b1", name: "Listrik", amount: 350000, day: 6, paid: [] },
      { user_id: "u1", id: "b2", name: "Internet", amount: 395000, day: 6, paid: ["2026-12"] },
      { user_id: "u1", id: "b3", name: "Air", amount: 120000, day: 7, paid: [] },
    ];
    const moved: any[] = [];
    const send = async (_sub: unknown, body: string) => { moved.push(JSON.parse(body)); };
    expect(await runBillReminders({ db: dbWith(bills) as never, now: at(3), send })).toBe(0);          // jam 3 pagi: tidak ada
    expect(await runBillReminders({ db: dbWith(bills) as never, now: at(8), send })).toBe(2);          // hari ini + besok
    expect(moved.map((m) => [m.title, m.amount])).toEqual([["Listrik jatuh tempo hari ini", 350000], ["Besok: Air", 120000]]);
    expect(new Set(moved.map((m) => m.id)).size).toBe(2);
  });
});
