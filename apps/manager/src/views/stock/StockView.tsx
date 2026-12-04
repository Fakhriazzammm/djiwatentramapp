import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api, type Role, type StockItem } from "../../lib/api";
import { Empty, Panel, Tabs } from "../../ui";
import { entryDone, entryFromItem, entryToSave, filterList, loadDraft, progressOf, reviewRows, saveDraft, splitOk, totalOf, AREAS, LEVELS, baseUnit, factorOf, num, toleranceOf, type AreaKey, type Draft, type Entry } from "./model";
import { CleanupTab, DEFAULT_POLICY, PackTable, PolicyPanel, type Policy } from "./panels";
import { saveBatch, type SaveItem } from "./api";

type LogRow = { id: number; at: string; actor_name: string | null; actor_role: string | null; source_app: string; what: string; from_value: string | null; to_value: string | null };
type TabKey = "hitung" | "kemasan" | "aturan" | "hapus";
const NOTES_KEY = "opname_notes_v1";
const loadNotes = (): Record<string, string> => { try { const v = JSON.parse(localStorage.getItem(NOTES_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };

export function StockView({ role }: { role: Role }) {
  const dis = role !== "manager";
  const [items, setItems] = useState<StockItem[] | null>(null);
  const [pol, setPol] = useState<Policy>(DEFAULT_POLICY);
  const [log, setLog] = useState<LogRow[]>([]);
  const [tab, setTab] = useState<TabKey>("hitung");
  const [draft, setDraft] = useState<Draft>(() => loadDraft());
  const [notes, setNotes] = useState<Record<string, string>>(() => loadNotes());
  const [area, setArea] = useState<AreaKey | "">("");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [onlyLeft, setOnlyLeft] = useState(false);
  const [pad, setPad] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState("");

  const load = useCallback(async () => {
    try {
      const [d, s, l] = await Promise.all([
        api<{ mode: string; items: StockItem[] }>("/api/manager/stock"),
        api<{ settings: { key: string; value: Partial<Policy> }[] }>("/api/manager/settings"),
        api<{ log: LogRow[] }>("/api/manager/stock/log"),
      ]);
      setItems(d.items); setLog(l.log);
      setPol({ ...DEFAULT_POLICY, ...(s.settings.find((x) => x.key === "opname_policy")?.value ?? {}) });
    } catch { toast.error("Stok belum bisa dimuat"); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { saveDraft(draft); }, [draft]);
  useEffect(() => { try { localStorage.setItem(NOTES_KEY, JSON.stringify(notes)); } catch { /* mode privat */ } }, [notes]);

  const list = items ?? [];
  const codeById = useMemo(() => Object.fromEntries(list.map((i) => [i.source_id, i.category_name ?? i.category ?? ""])), [list]);
  const cats = useMemo(() => [...new Set(list.map((i) => i.category_name).filter((c): c is string => !!c))].sort(), [list]);
  const visible = useMemo(() => filterList(list, q, area, cat, onlyLeft, draft, codeById), [list, q, area, cat, onlyLeft, draft, codeById]);
  const prog = progressOf(list, draft);
  const dirty = useMemo(() => list.filter((i) => {
    const before = entryFromItem(i); const now = draft[i.source_id];
    return JSON.stringify(now ?? null) !== JSON.stringify(before ?? null);
  }), [list, draft]);
  const flagged = useMemo(() => reviewRows(list, draft, pol, pol.important, notes), [list, draft, pol, notes]);

  const setEntry = (id: string, e: Entry) => setDraft((p) => ({ ...p, [id]: e }));
  const clearEntry = (id: string) => setDraft((p) => { const n = { ...p }; delete n[id]; return n; });

  const save = async (rows: StockItem[], silent = false) => {
    if (!rows.length) { if (!silent) toast.error("Belum ada perubahan"); return true; }
    setBusy(true);
    try {
      const payload: SaveItem[] = rows.map((i) => entryToSave(i, draft[i.source_id] ?? entryFromItem(i) ?? { kind: "level", level: "full" }));
      const r = await saveBatch(payload);
      setFlash(`Tersimpan · ${new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })} · Admin ikut diperbarui`);
      if (!silent) toast.success(`${r.saved} bahan tersimpan`);
      await load();
      return true;
    } catch (e) { toast.error((e as Error).message || "Opname belum tersimpan"); return false; }
    finally { setBusy(false); }
  };

  const star = async (it: StockItem) => {
    if (dis) return;
    const on = !pol.important.includes(it.source_id);
    try { await api("/api/manager/stock/important", { method: "POST", body: { inventoryId: it.source_id, on } }); setPol({ ...pol, important: on ? [...pol.important, it.source_id] : pol.important.filter((x) => x !== it.source_id) }); }
    catch { toast.error("Hanya Manager yang bisa mengubah bahan penting"); }
  };

  const setPolicy = async (patch: Partial<Policy>) => {
    if (dis) return;
    const next = { ...pol, ...patch };
    setPol(next);
    try { await api("/api/manager/settings/opname_policy", { method: "PUT", body: { value: next } }); setFlash("Aturan tersimpan otomatis"); const l = await api<{ log: LogRow[] }>("/api/manager/stock/log"); setLog(l.log); }
    catch { toast.error("Aturan belum tersimpan"); void load(); }
  };

  const nextUndone = (from?: string) => {
    const seq = list.filter((i) => (!area || i.category === area));
    const start = from ? seq.findIndex((i) => i.source_id === from) + 1 : 0;
    return seq.slice(Math.max(start, 0)).find((i) => !entryDone(draft[i.source_id])) ?? seq.find((i) => !entryDone(draft[i.source_id]));
  };

  if (!items) return <div className="empty">Memuat stok…</div>;
  const padItem = pad ? list.find((i) => i.source_id === pad) : undefined;

  return (
    <div className="fin">
      <div className="ph" style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: "var(--r)", padding: "8px 10px", gap: 8, flexWrap: "wrap" }}>
        <Tabs items={[["hitung", "Hitung"], ["kemasan", "Isi kemasan"], ["aturan", "Aturan"], ["hapus", "Hapus"]]} value={tab} onChange={setTab} style={{ margin: 0 }} />
        <span className="hl" />
        <span className="xlink flash"><i className="dotc ok" />{flash || "Sinkron dengan Admin"}</span>
      </div>

      {tab === "hitung" && <>
        <div className="op-areas">
          <button className={`op-area ${area === "" ? "on" : ""}`} onClick={() => setArea("")}><b>Semua</b><span>{prog.done}/{prog.total}</span><i className="op-bar"><i style={{ width: `${prog.total ? prog.done / prog.total * 100 : 0}%` }} /></i></button>
          {AREAS.map((a) => {
            const rows = list.filter((i) => (i.category || "kitchen") === a.key);
            if (!rows.length) return null;
            const p = progressOf(rows, draft);
            return <button key={a.key} className={`op-area ${area === a.key ? "on" : ""}`} onClick={() => setArea(a.key)}><b>{a.label}</b><span>{p.done}/{p.total}</span><i className="op-bar"><i style={{ width: `${p.total ? p.done / p.total * 100 : 0}%` }} /></i></button>;
          })}
        </div>

        <Panel>
          <div className="op-tools">
            <input className="f op-search" placeholder="Cari bahan" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="f op-cat" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Semua kategori</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
            <button className={`chipb ${onlyLeft ? "on" : ""}`} onClick={() => setOnlyLeft((v) => !v)}>Sisa {prog.total - prog.done}</button>
          </div>
          {visible.length === 0 && <Empty>Tidak ada bahan yang cocok</Empty>}
          {groupByCat(visible, codeById).map(([name, rows]) => (
            <div key={name}>
              <div className="op-glabel"><span>{name} · {rows.length}</span>
                <button className="chipb" onClick={() => rows.filter((i) => !entryDone(draft[i.source_id]) && factorOf(i) <= 0).forEach((i) => setEntry(i.source_id, { kind: "level", level: "full" }))}>✓ Sisanya ada</button>
              </div>
              {rows.map((i) => <CountRow key={i.source_id} i={i} entry={draft[i.source_id]} system={pol.blind ? null : Number(i.quantity ?? 0)} star={!dis} important={pol.important.includes(i.source_id)} onStar={() => void star(i)} onPad={() => setPad(i.source_id)} onLevel={(l) => setEntry(i.source_id, { kind: "level", level: l })} onClear={() => clearEntry(i.source_id)} />)}
            </div>
          ))}
        </Panel>

        <div className="op-dock">
          <span className="op-dock-prog"><b>{prog.done}</b>/{prog.total} dihitung{dirty.length > 0 && <em> · {dirty.length} belum disimpan</em>}</span>
          <button className="btn s" disabled={busy || !dirty.length} onClick={() => void save(dirty)}>Simpan</button>
          <button className="btn p" disabled={busy} onClick={() => dirty.length ? setReview(true) : toast.error("Isi dulu beberapa bahan")}>Tinjau & kirim</button>
        </div>
      </>}

      {tab === "kemasan" && <PackTable items={list} onSaved={() => void load()} />}
      {tab === "aturan" && <PolicyPanel pol={pol} log={log} dis={dis} onChange={(p) => void setPolicy(p)} />}
      {tab === "hapus" && <CleanupTab canEdit={!dis} onChanged={() => void load()} />}

      {padItem && <PadSheet i={padItem} entry={draft[padItem.source_id]} system={pol.blind ? null : Number(padItem.quantity ?? 0)} onChange={(e) => setEntry(padItem.source_id, e)} onClose={() => setPad(null)} onNext={() => { const n = nextUndone(padItem.source_id); setPad(n ? n.source_id : null); }} onClear={() => { clearEntry(padItem.source_id); setPad(null); }} />}
      {review && <ReviewSheet rows={flagged} total={dirty.length} notes={notes} setNote={(id, v) => setNotes((p) => ({ ...p, [id]: v }))} onReCount={(id) => { setReview(false); setPad(id); }} busy={busy} onClose={() => setReview(false)} onSend={async () => { if (await save(dirty)) { setReview(false); setNotes({}); } }} />}
    </div>
  );
}

function groupByCat(rows: StockItem[], codeById: Record<string, string>): [string, StockItem[]][] {
  const m = new Map<string, StockItem[]>();
  for (const i of rows) { const k = codeById[i.source_id] || "Lainnya"; const l = m.get(k); if (l) l.push(i); else m.set(k, [i]); }
  return [...m.entries()];
}

function CountRow({ i, entry, system, star, important, onStar, onPad, onLevel, onClear }: { i: StockItem; entry: Entry | undefined; system: number | null; star: boolean; important: boolean; onStar: () => void; onPad: () => void; onLevel: (l: "full" | "low" | "out") => void; onClear: () => void }) {
  const countable = factorOf(i) > 0;
  const done = entryDone(entry);
  const total = entry ? totalOf(i, entry) : 0;
  const off = entry?.kind === "count" && system !== null && Number(i.mode) !== 0 && total !== system;
  return (
    <div className={`op-row ${done ? "done" : ""}`}>
      <div className="op-name">
        <b>{i.ingredient_name}</b>
        <span>{i.sku || "—"} · {countable ? `1 ${i.preferred_purchase_unit ?? "kemasan"} = ${factorOf(i)} ${baseUnit(i)}` : baseUnit(i)}</span>
      </div>
      {countable ? (
        <button className={`op-step ${done ? "on" : ""}`} onClick={onPad} >
          <b>{entry?.kind === "count" ? totalOf(i, entry) : "—"}</b>
          <small>{entry?.kind === "count" && splitOk(i) && num(entry.packs) ? `${num(entry.packs)} ${i.preferred_purchase_unit} + ${num(entry.loose)}` : baseUnit(i)}</small>
        </button>
      ) : (
        <span className="op-yn">
          {LEVELS.map((l) => <button key={l.key} className={`${l.key} ${entry?.kind === "level" && entry.level === l.key ? "on" : ""}`} onClick={() => onLevel(l.key)}>{l.label}</button>)}
        </span>
      )}
      <button className={`op-star ${important ? "on" : ""}`} disabled={!star} title={star ? (important ? "Bahan penting" : "Tandai penting") : "Hanya Manager"} aria-label={`Penting ${i.ingredient_name}`} onClick={onStar}>{important ? "★" : "☆"}</button>
      {done && <button className="op-x2" aria-label={`Kosongkan ${i.ingredient_name}`} onClick={onClear}>×</button>}
      {off && <span className="op-off">sistem {system}</span>}
    </div>
  );
}

function PadSheet({ i, entry, system, onChange, onClose, onNext, onClear }: { i: StockItem; entry: Entry | undefined; system: number | null; onChange: (e: Entry) => void; onClose: () => void; onNext: () => void; onClear: () => void }) {
  const [field, setField] = useState<"packs" | "loose">(splitOk(i) ? "packs" : "loose");
  const e: Entry = entry?.kind === "count" ? entry : { kind: "count", packs: "", loose: "" };
  const value = field === "packs" ? e.packs : e.loose;
  const key = (d: string) => onChange({ ...e, [field]: (value === "0" ? "" : value) + d });
  const back = () => onChange({ ...e, [field]: value.slice(0, -1) });
  const addPack = () => onChange({ ...e, packs: String(num(e.packs) + 1) });
  const total = totalOf(i, e);
  return (
    <div className="op-ov" onClick={onClose}>
      <div className="op-sheet pad-mode" role="dialog" aria-modal="true" aria-label={`Hitung ${i.ingredient_name}`} onClick={(ev) => ev.stopPropagation()}>
        <div className="op-sheet-h"><h3>{i.ingredient_name}</h3><button className="op-x" aria-label="Tutup" onClick={onClose}>✕</button></div>
        <p className="op-sheet-sub">{i.sku} · {splitOk(i) ? `1 ${i.preferred_purchase_unit} = ${factorOf(i)} ${baseUnit(i)}` : baseUnit(i)}{system !== null && <> · sistem {system}</>}</p>
        {splitOk(i) && <div className="op-fields">
          <button className={`op-field ${field === "packs" ? "on" : ""}`} onClick={() => setField("packs")}><span>{i.preferred_purchase_unit}</span><b>{e.packs || "0"}</b></button>
          <button className={`op-field ${field === "loose" ? "on" : ""}`} onClick={() => setField("loose")}><span>{baseUnit(i)} lepas</span><b>{e.loose || "0"}</b></button>
        </div>}
        <div className="op-total">= <b>{total}</b> {baseUnit(i)}</div>
        <div className="op-pad">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => <button key={d} onClick={() => key(d)}>{d}</button>)}
          <button onClick={back} aria-label="Hapus angka">⌫</button>
          <button onClick={() => key("0")}>0</button>
          <button onClick={() => onChange({ ...e, packs: "", loose: "0" })}>Habis</button>
        </div>
        {splitOk(i) && <button className="btn" onClick={addPack}>+ 1 {i.preferred_purchase_unit}</button>}
        <div className="op-sheet-actions">
          <button className="btn" onClick={onClear}>Belum dicek</button>
          <button className="btn p" disabled={!entryDone(e) || totalOf(i, e) === 0 && e.loose !== "0" && e.packs === ""} onClick={onNext}>Lanjut →</button>
        </div>
      </div>
    </div>
  );
}

function ReviewSheet({ rows, total, notes, setNote, onReCount, busy, onClose, onSend }: { rows: { i: StockItem; total: number; system: number; pct: number }[]; total: number; notes: Record<string, string>; setNote: (id: string, v: string) => void; onReCount: (id: string) => void; busy: boolean; onClose: () => void; onSend: () => void }) {
  return (
    <div className="op-ov" onClick={onClose}>
      <div className="op-sheet" role="dialog" aria-modal="true" aria-label="Tinjau opname" onClick={(e) => e.stopPropagation()}>
        <div className="op-sheet-h"><h3>Tinjau sebelum kirim</h3><button className="op-x" aria-label="Tutup" onClick={onClose}>✕</button></div>
        {rows.length === 0
          ? <div className="op-note">Semua selisih masih dalam batas wajar. {total} bahan siap dikirim.</div>
          : <>
            <div className="op-note warn">{rows.length} bahan selisihnya cukup besar. Isi alasan atau hitung ulang dulu.</div>
            <div className="op-sheet-list">
              {rows.map((r) => <div key={r.i.source_id} className="op-review">
                <div className="op-name"><b>{r.i.ingredient_name}</b><span>hitung {r.total} · sistem {r.system} · selisih {Math.round(r.pct)}%</span></div>
                <input className="f" placeholder="Alasan, contoh: terpakai katering" maxLength={200} value={notes[r.i.source_id] ?? ""} onChange={(e) => setNote(r.i.source_id, e.target.value)} />
                <button className="btn s" onClick={() => onReCount(r.i.source_id)}>Hitung ulang</button>
              </div>)}
            </div>
          </>}
        <div className="op-sheet-actions">
          <button className="btn" onClick={onClose}>Kembali</button>
          <button className="btn p" disabled={busy || rows.length > 0} onClick={onSend}>Kirim {total} bahan</button>
        </div>
      </div>
    </div>
  );
}

export const tolerance = toleranceOf;
