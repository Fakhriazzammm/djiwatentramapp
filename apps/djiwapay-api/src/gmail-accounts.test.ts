import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { EXTRA_STATE, finishExtra, isAccountId, seenKey, startExtra } from "./gmail-accounts";
import { SCOPES } from "./google";

const cfg = { clientId: "cid", clientSecret: "sec", redirectUri: "https://x/cb", key: randomBytes(32) };
const fakeDb = (rows: (t: string) => any[] = () => []) => { const log: { t: string; p?: unknown[] }[] = []; return { log, db: { query: async (t: string, p?: unknown[]) => { log.push({ t, p }); return { rows: rows(t) }; } } }; };
const google = (email: string, scope = `${SCOPES.email} ${SCOPES.gmail}`) => (async (url: string) => String(url).includes("token")
  ? new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", expires_in: 3600, scope }))
  : new Response(JSON.stringify({ email }))) as unknown as typeof fetch;

describe("extra Gmail inboxes", () => {
  test("the consent asks only for read-only Gmail, lets the person pick another account, and is marked as an extra inbox", async () => {
    const { db } = fakeDb((t) => (t.includes("count(*)") ? [{ n: 0 }] : []));
    const url = new URL(await startExtra(db, cfg, "u1"));
    expect(url.searchParams.get("scope")).toBe(`${SCOPES.email} ${SCOPES.gmail}`);
    expect(url.searchParams.get("prompt")).toContain("select_account");
    expect(url.searchParams.get("state")!.endsWith(EXTRA_STATE)).toBe(true);
  });
  test("at most five inboxes", async () => {
    const { db } = fakeDb((t) => (t.includes("count(*)") ? [{ n: 5 }] : []));
    await expect(startExtra(db, cfg, "u1")).rejects.toThrow("TOO_MANY");
  });
  test("the main Google address cannot be added again; the pending row is dropped", async () => {
    const { db, log } = fakeDb((t) => (t.includes("state_hash=$1") ? [{ id: "a1", user_id: "u1" }] : t.includes("google_connections") ? [{ email: "Main@gmail.com" }] : []));
    await expect(finishExtra(db, cfg, "code", `s${EXTRA_STATE}`, google("main@gmail.com"))).rejects.toThrow("ALREADY_CONNECTED");
    expect(log.some((l) => l.t.startsWith("delete from finance.gmail_accounts"))).toBe(true);
  });
  test("a grant without Gmail is refused; a good one is stored encrypted", async () => {
    const pending = (t: string) => (t.includes("state_hash=$1") ? [{ id: "a1", user_id: "u1" }] : []);
    await expect(finishExtra(fakeDb(pending).db, cfg, "c", "s", google("b@gmail.com", SCOPES.email))).rejects.toThrow("NO_FEATURE_GRANTED");
    const { db, log } = fakeDb(pending);
    expect(await finishExtra(db, cfg, "c", "s", google("b@gmail.com"))).toEqual({ userId: "u1", accountId: "a1", email: "b@gmail.com" });
    const save = log.find((l) => l.t.startsWith("update finance.gmail_accounts set email"))!;
    expect(save.p![1]).toBe("b@gmail.com"); expect(String(save.p![3])).not.toContain("rt");
  });
  test("message ids of different inboxes never collide", () => {
    expect(seenKey(null, "m1")).toBe("m1");
    expect(seenKey("0b4a3c1e-1111-4222-8333-944455556666", "m1")).toBe("0b4a3c1e-1111-4222-8333-944455556666:m1");
    expect(isAccountId("0b4a3c1e-1111-4222-8333-944455556666")).toBe(true);
    expect(isAccountId("x'; drop")).toBe(false);
  });
});
