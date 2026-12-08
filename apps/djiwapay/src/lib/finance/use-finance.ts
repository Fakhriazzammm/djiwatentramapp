import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { allEntries, rollUp } from "./calc";
import { effectiveScope, entriesInScope, hasBusiness, scopedState, type Scope } from "./scope";
import { load, reduce, save, storageKey, type Action } from "./store";
import { diffState, emptySnapshot, fetchServerState, loadSnapshot, mergeStates, pushDiff, rebaseLoanChanges, saveSnapshot, snapshotOf, type Snapshot } from "./sync";
import type { Entry, FinanceState } from "./types";
import type { WalletTransaction } from "../wallet-adapter";
import { getMailboxMap } from "./integrations";

const scopeKey = (profileId: string) => `djiwa-fin-scope:${profileId}`;
const loadScope = (profileId: string): Scope => { try { const v = window.localStorage.getItem(scopeKey(profileId)); return v === "personal" || v === "business" ? v : "all"; } catch { return "all"; } };

const mailboxKey = (profileId: string) => `djiwa-fin-mailbox:${profileId}`;
const loadMailbox = (profileId: string): string => { try { return window.localStorage.getItem(mailboxKey(profileId)) || "all"; } catch { return "all"; } };

export type SyncStatus = "starting" | "syncing" | "ok" | "offline" | "loan-conflict";

/** Local-first finance data mirrored to the Djiwa Pay Postgres through /api/finance. Works fully offline; syncs when it can. */
export function useFinance(profileId: string, transactions: WalletTransaction[]) {
  const [state, setState] = useState<FinanceState>(() => load(profileId));
  const [sync, setSync] = useState<{ status: SyncStatus; at?: number }>({ status: "starting" });
  const [loanConflict, setLoanConflict] = useState(false);
  const [scopePick, setScopePick] = useState<Scope>(() => loadScope(profileId));
  const [mailbox, setMailboxPick] = useState<string>(() => loadMailbox(profileId));
  const [mailboxMap, setMailboxMap] = useState<Record<string, string>>({});
  const first = useRef(true);
  const stateRef = useRef(state); stateRef.current = state;
  const snap = useRef<Snapshot | null>(loadSnapshot(profileId));
  const ready = useRef(false);   // true once the first pull settled
  const busy = useRef(false);
  const lastPull = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => { if (first.current) { first.current = false; return; } save(profileId, state); }, [profileId, state]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === storageKey(profileId)) setState(load(profileId)); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [profileId]);

  const push = useCallback(async () => {
    if (busy.current || !ready.current || !snap.current) return;
    const sent = stateRef.current, body = diffState(snap.current, sent);
    if (!body) { setSync({ status: "ok", at: Date.now() }); return; }
    busy.current = true; setSync((s) => ({ ...s, status: "syncing" }));
    let conflict = false, wiped = false;
    try {
      await pushDiff({ ...body, epoch: snap.current.epoch ?? 0 });
      snap.current = { ...snapshotOf(sent), epoch: snap.current.epoch };   // digest dropped: the next check downloads once saveSnapshot(profileId, snap.current);
      setSync({ status: "ok", at: Date.now() });
    } catch (error) {
      wiped = error instanceof Error && error.message === "DATA_RESET";   // reset elsewhere: adopt the server state
      conflict = error instanceof Error && error.message === "LOAN_CHANGED_BY_EMAIL";
      setSync((s) => ({ ...s, status: conflict ? "loan-conflict" : "offline" }));
    }
    finally { busy.current = false; if (wiped) void pullRef.current(); else if (!conflict && diffState(snap.current!, stateRef.current)) timer.current = setTimeout(push, 1500); }
  }, [profileId]);

  const pull = useCallback(async () => {
    if (busy.current) return;
    busy.current = true; lastPull.current = Date.now(); setSync((s) => ({ ...s, status: "syncing" }));
    try {
      // Only skip the download when this device has nothing pending, so the snapshot really equals the server.
      const known = snap.current?.digest && !diffState(snap.current, stateRef.current) ? snap.current.digest : undefined;
      const got = await fetchServerState(known);
      if ("unchanged" in got) {
        if ((snap.current?.epoch ?? 0) === got.resetEpoch) { ready.current = true; busy.current = false; await push(); return; }
        snap.current = null;   // reset elsewhere: fetch everything below
      }
      const server = "unchanged" in got ? (await fetchServerState()) as Exclude<Awaited<ReturnType<typeof fetchServerState>>, { unchanged: true }> : got;
      // Data reset since this device last synced: its local copy is from before the reset and is dropped, not merged back.
      const wiped = server.exists && (snap.current?.epoch ?? 0) !== server.resetEpoch;
      const local = wiped ? server.state : stateRef.current, stored = wiped ? null : snap.current;
      const pending = !wiped && (!stored || diffState(stored, local) !== null);
      const rebased = server.exists && stored && pending ? rebaseLoanChanges(local, server.state, stored) : null;
      if (rebased?.conflict) setLoanConflict(true);
      const merged = server.exists ? (pending ? mergeStates(rebased?.state ?? local, server.state) : server.state) : local;
      snap.current = server.exists ? { ...snapshotOf(server.state), epoch: server.resetEpoch, digest: server.digest } : emptySnapshot();
      saveSnapshot(profileId, snap.current);
      if (merged !== stateRef.current) setState(merged);
      stateRef.current = merged; ready.current = true;
      busy.current = false;
      await push();
    } catch { busy.current = false; setSync((s) => ({ ...s, status: "offline" })); }
  }, [profileId, push]);
  const pullRef = useRef(pull); pullRef.current = pull;

  useEffect(() => { void pull(); const onVisible = () => { if (document.visibilityState === "visible" && Date.now() - lastPull.current > 20_000) void pull(); }; document.addEventListener("visibilitychange", onVisible); // Edits made in the user's Google Sheet arrive on the server; while the app is open, look for them every minute.
    const poll = window.setInterval(() => { if (document.visibilityState === "visible" && Date.now() - lastPull.current > 55_000) void pull(); }, 60_000);
    return () => { document.removeEventListener("visibilitychange", onVisible); window.clearInterval(poll); clearTimeout(timer.current); }; }, [pull]);
  useEffect(() => { if (!ready.current) return; clearTimeout(timer.current); timer.current = setTimeout(push, 1500); return () => clearTimeout(timer.current); }, [state, push]);

  useEffect(() => { if (mailbox === "all") return; let live = true; void getMailboxMap().then((r) => { if (live) setMailboxMap(r.map); }).catch(() => undefined); return () => { live = false; }; }, [mailbox, state.entries.length]);
  const setMailbox = useCallback((next: string) => { setMailboxPick(next); try { window.localStorage.setItem(mailboxKey(profileId), next); } catch { /* optional */ } }, [profileId]);
  const dispatch = useCallback((action: Action) => setState((current) => reduce(current, action)), []);
  const scope = effectiveScope(scopePick, state.accounts);
  const setScope = useCallback((next: Scope) => { setScopePick(next); try { window.localStorage.setItem(scopeKey(profileId), next); } catch { /* optional */ } }, [profileId]);
  const allRecords: Entry[] = useMemo(() => allEntries(state, transactions), [state, transactions]);
  // Pages compute from `state` and `entries`, which are the slice for the chosen scope; `raw` and `allRecords` are everything.
  // "Sumber email": only records read from one Gmail inbox ("main" = the main Google account, anything else = an extra inbox).
  const fromMailbox = useCallback((e: Entry) => e.source === "email" && Boolean(e.inboundId) && (mailbox === "main" ? !mailboxMap[e.inboundId!] : mailboxMap[e.inboundId!] === mailbox), [mailbox, mailboxMap]);
  const view = useMemo(() => { const v = scopedState(state, scope); return mailbox === "all" ? v : { ...v, entries: v.entries.filter(fromMailbox) }; }, [state, scope, mailbox, fromMailbox]);
  const entries: Entry[] = useMemo(() => { const e = entriesInScope(allRecords, state.accounts, scope); return mailbox === "all" ? e : e.filter(fromMailbox); }, [allRecords, state.accounts, scope, mailbox, fromMailbox]);
  const rolled: Entry[] = useMemo(() => rollUp(entries, state.categories), [entries, state.categories]);
  const business = useMemo(() => hasBusiness(state.accounts), [state.accounts]);
  return { profileId, state: view, raw: state, dispatch, entries, rolled, allRecords, scope, setScope, mailbox, setMailbox, hasBusiness: business, sync, loanConflict, retrySync: pull };
}
export type Finance = ReturnType<typeof useFinance>;
