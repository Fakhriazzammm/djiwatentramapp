import { describe, expect, test } from "bun:test";
import { resetFinance } from "./reset";
import { applySync } from "./sync";

const fake = (epoch = 0) => {
  const log: { t: string; p?: unknown[] }[] = [];
  const q = async (t: string, p?: unknown[]) => {
    log.push({ t, p });
    if (t.includes("image_path")) return { rows: [{ p: "u1/r1.jpg" }, { p: "../etc/passwd" }] };
    if (t.includes("returning reset_epoch")) return { rows: [{ reset_epoch: 4 }] };
    if (t.includes("select reset_epoch")) return { rows: [{ reset_epoch: epoch }] };
    if (t.includes("returning version")) return { rows: [{ version: 9 }] };
    if (t.startsWith("delete from finance.entries")) return { rows: [{}, {}] };
    return { rows: [] };
  };
  return { log, db: { query: q, tx: async (fn: (x: unknown) => unknown) => fn({ query: q }) } as any };
};

describe("finance reset", () => {
  test("wipes only this person's finance data and keeps account, Google and push", async () => {
    const { db, log } = fake();
    const r = await resetFinance(db, "u1");
    expect(r.epoch).toBe(4);
    expect(r.removed.entries).toBe(2);
    expect(r.files).toEqual(["u1/r1.jpg"]);
    const deletes = log.filter((l) => l.t.startsWith("delete"));
    for (const d of deletes) expect(d.p).toEqual(["u1"]);
    const wiped = deletes.map((d) => d.t);
    for (const t of ["entries", "receipts", "inbound_messages", "gmail_import", "gmail_seen", "merchant_rules", "loans", "google_sheet_exports"]) expect(wiped.some((x) => x.includes(`finance.${t} `))).toBe(true);
    for (const t of ["google_connections", "inbound_sources", "inbound_hooks", "push_subscriptions", "profiles", "scan_usage", "ai_usage"]) expect(wiped.some((x) => x.includes(`finance.${t} `))).toBe(false);
    expect(log.some((l) => l.t.includes("onboarded=false") && l.t.includes("reset_epoch=finance.profiles.reset_epoch+1"))).toBe(true);
  });
  test("a device from before the reset cannot upload its old data", async () => {
    await expect(applySync(fake(2).db, "u1", { upserts: { entries: [] } })).rejects.toThrow("DATA_RESET");
    await expect(applySync(fake(2).db, "u1", { epoch: 1, upserts: {} })).rejects.toThrow("DATA_RESET");
    expect((await applySync(fake(2).db, "u1", { epoch: 2, upserts: {} })).version).toBe(9);
    expect((await applySync(fake(0).db, "u1", { upserts: {} })).version).toBe(9);   // never reset: old clients keep working
  });
});
