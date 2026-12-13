import { describe, expect, test } from "bun:test";
import { runInboxHealth } from "./inbox-health";

function db(primary: unknown[], extra: unknown[]) {
  const claimed = new Set<string>();
  return { query: async (sql: string, p: unknown[] = []) => {
    if (/from finance.gmail_sync x/.test(sql)) return { rows: primary };
    if (/from finance.gmail_accounts x/.test(sql)) return { rows: extra };
    if (/^select endpoint/.test(sql)) return { rows: [{ endpoint: "https://push.example/a", p256dh: "p".repeat(20), auth: "a".repeat(12) }] };
    if (/insert into finance.push_dedupe/.test(sql)) { const k = `${p[0]}:${p[1]}`; return { rows: claimed.has(k) ? [] : (claimed.add(k), [{ id: p[1] }]) }; }
    return { rows: [] };
  } };
}
const noon = new Date("2026-12-13T05:00:00Z");   // 12:00 WIB

describe("runInboxHealth", () => {
  test("memberi tahu per inbox yang putus, sekali sehari, dengan nama emailnya", async () => {
    const bodies: string[] = [], send = async (_s: unknown, b: string) => { bodies.push(b); };
    const d = db([{ user_id: "u1", email: "a@gmail.com", dead: true }], [{ id: "x9", user_id: "u1", email: "b@gmail.com", dead: false }]);
    expect(await runInboxHealth({ db: d, now: noon, send })).toBe(2);
    expect(bodies.map((b) => JSON.parse(b).title)).toEqual(["Sambungkan ulang email", "Email gagal disinkronkan"]);
    expect(bodies[0]).toContain("a@gmail.com");
    expect(await runInboxHealth({ db: d, now: noon, send })).toBe(0);   // tick berikutnya di hari yang sama diam
  });
  test("tidak mengirim di malam hari WIB", async () => {
    const d = db([{ user_id: "u1", email: "a@gmail.com", dead: true }], []);
    expect(await runInboxHealth({ db: d, now: new Date("2026-12-13T18:00:00Z"), send: async () => {} })).toBe(0);
  });
});
