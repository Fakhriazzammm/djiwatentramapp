import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentSession } from "@fishaudio/agent-client";
import { parseEntries } from "../../lib/finance/parse";
import { accountBalance, uid } from "../../lib/finance/calc";
import { rupiah } from "../../lib/djiwa-pay-format";
import type { Entry } from "../../lib/finance/types";
import type { Finance } from "../../lib/finance/use-finance";

export type TalkState = "off" | "connecting" | "listening" | "speaking";
type Tools = Record<string, (p: Record<string, unknown>) => Promise<unknown>>;

const DAY = 86_400_000;
const atDaysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); if (n > 0) d.setHours(12, 0, 0, 0); return d.toISOString(); };
const startOf = (period: string) => { const d = new Date(); d.setHours(0, 0, 0, 0); if (period === "week") return +d - 6 * DAY; if (period === "month") { d.setDate(1); return +d; } return +d; };

/** What Mark knows when the call starts: this month's totals and balances. Short on purpose. */
export function marksFacts(fin: Finance) {
  const { state, entries } = fin;
  const since = startOf("month");
  const month = entries.filter((e) => +new Date(e.at) >= since);
  const out = month.filter((e) => e.kind === "out").reduce((s, e) => s + e.amount, 0), inn = month.filter((e) => e.kind === "in").reduce((s, e) => s + e.amount, 0);
  const wallets = state.accounts.filter((a) => !a.archived).slice(0, 8).map((a) => `${a.name} ${rupiah(accountBalance(a, entries))}`).join("; ");
  return `Bulan ini: keluar ${rupiah(out)}, masuk ${rupiah(inn)}.\nDompet: ${wallets || "belum ada"}.`;
}

function makeTools(fin: () => Finance, hangup: () => void): Tools {
  const fail = (error: string) => ({ ok: false, error });
  return {
    add_entries: async (p) => {
      const { state, dispatch } = fin();
      const list = Array.isArray(p.items) ? (p.items as Record<string, unknown>[]).slice(0, 12) : [];
      const accountId = state.accounts.find((a) => !a.archived)?.id ?? "tunai";
      const now = new Date().toISOString(), entries: Entry[] = [];
      for (const i of list) {
        const amount = Math.round(Number(i.amount)), title = String(i.title ?? "").slice(0, 80).trim(), kind = i.kind === "in" ? "in" : "out";
        if (!(amount > 0) || !title) continue;
        const guess = parseEntries(`${title} ${amount}`, state.accounts, state.categories)[0];
        const categoryId = guess && state.categories.find((c) => c.id === guess.categoryId)?.income === (kind === "in") ? guess.categoryId : kind === "in" ? "bonus" : "lainnya";
        entries.push({ id: uid(), kind, amount, categoryId, accountId, at: atDaysAgo(Math.min(30, Math.max(0, Number(i.days_ago) || 0))), note: title, tags: [], source: "voice", createdAt: now });
      }
      if (!entries.length) return fail("Tidak ada nominal yang valid");
      dispatch({ type: "entry/addMany", entries });
      return { ok: true, saved: entries.length, total_keluar: rupiah(entries.filter((e) => e.kind === "out").reduce((s, e) => s + e.amount, 0)), total_masuk: rupiah(entries.filter((e) => e.kind === "in").reduce((s, e) => s + e.amount, 0)) };
    },
    get_summary: async (p) => {
      const { state, entries } = fin();
      const since = startOf(String(p.period));
      const rows = entries.filter((e) => +new Date(e.at) >= since && e.kind !== "tf");
      const by = new Map<string, number>();
      for (const e of rows) if (e.kind === "out") by.set(e.categoryId, (by.get(e.categoryId) ?? 0) + e.amount);
      const top = [...by].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, v]) => `${state.categories.find((c) => c.id === id)?.name ?? id} ${rupiah(v)}`);
      const saldo = state.accounts.filter((a) => !a.archived).reduce((s, a) => s + accountBalance(a, entries), 0);
      return { ok: true, total_keluar: rupiah(rows.filter((e) => e.kind === "out").reduce((s, e) => s + e.amount, 0)), total_masuk: rupiah(rows.filter((e) => e.kind === "in").reduce((s, e) => s + e.amount, 0)), kategori_terbesar: top.join("; ") || "belum ada", total_saldo: rupiah(saldo) };
    },
    list_recent: async (p) => {
      const n = Math.min(10, Math.max(1, Number(p.count) || 5));
      const rows = [...fin().entries].sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, n);
      return { ok: true, catatan: rows.map((e) => `${e.note || e.categoryId} ${e.kind === "in" ? "masuk" : "keluar"} ${rupiah(e.amount)}`) };
    },
    end_call: async () => { setTimeout(hangup, 1800); return { ok: true }; },
  };
}

/** Live voice with Mark (Fish voice agent). `level` is the agent's output volume 0..1 for the orb. */
export function useMarkTalk(fin: Finance, name: string) {
  const [state, setState] = useState<TalkState>("off");
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const sess = useRef<AgentSession | null>(null), raf = useRef(0), finRef = useRef(fin);
  finRef.current = fin;

  const stop = useCallback(() => {
    cancelAnimationFrame(raf.current);
    void sess.current?.end();
    sess.current = null;
    setState("off"); setLevel(0); setText("");
  }, []);
  const stopRef = useRef(stop); stopRef.current = stop;
  useEffect(() => () => stopRef.current(), []);

  const start = useCallback(async () => {
    setError(null); setState("connecting");
    try {
      const r = await fetch("/api/finance/mark/session", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ facts: marksFacts(finRef.current), name }) });
      const j = (await r.json().catch(() => ({}))) as { session?: unknown; error?: string };
      if (r.status === 429) throw new Error("limit");
      if (!r.ok || !j.session) throw new Error(j.error ?? "failed");
      const { AgentSession } = await import("@fishaudio/agent-client");
      const s = await AgentSession.start({ sessionToken: j.session as never, clientTools: makeTools(() => finRef.current, () => stopRef.current()) });
      sess.current = s;
      s.on("agentResponseDelta", ({ text: t }: { text: string }) => setText(t.slice(-160)));
      s.on("disconnect", () => { cancelAnimationFrame(raf.current); sess.current = null; setState("off"); setLevel(0); });
      s.on("error", () => setError("Suara Mark terputus"));
      setState("listening");
      const tick = () => {
        const speaking = s.isSpeaking;
        setState(speaking ? "speaking" : "listening");
        setLevel(speaking ? Math.min(1, s.getOutputVolume() * 2.2) : 0);
        raf.current = requestAnimationFrame(tick);
      };
      tick();
    } catch (e) {
      setState("off");
      setError(/limit/.test(String(e)) ? "Batas ngobrol hari ini tercapai" : /Permission|NotAllowed|denied/i.test(String(e)) ? "Izinkan mikrofon untuk ngobrol dengan Mark" : "Mark belum bisa bicara sekarang");
    }
  }, [name]);

  return { state, level, error, text, start, stop };
}
