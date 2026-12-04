import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, type Role, type StockItem } from "../../lib/api";
import { Empty, Panel, Tabs, wib } from "../../ui";
import { AREAS, FILTERS, areaOf, filterItems, groupByCat, isCount, isOn, stateOf, toggled, withQty, type FilterKey, type StockState } from "./model";
import { CleanupTab } from "./panels";
import { EditSheet } from "./edit";
import { ReceiptsTab } from "./receipts";
import { saveStock } from "./api";

type LogRow = { id: number; at: string; actor_name: string | null; source_app: string; what: string; from_value: string | null; to_value: string | null };
type TabKey = "hitung" | "struk" | "hapus" | "riwayat";
const apply = (i: StockItem, s: StockState): StockItem => ({ ...i, mode: s.mode, status: s.status, quantity: s.quantity === null ? "0" : String(s.quantity) });

export function StockView({ role }: { role: Role }) {
  const canEdit = role === "manager" || role === "supervisor";
  const [items, setItems] = useState<StockItem[] | null>(null);
  const [log, setLog] = useState<LogRow[]>([]);
  const [tab, setTab] = useState<TabKey>("hitung");
  const [q, setQ] = useState("");
  const [area, setArea] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [edit, setEdit] = useState<string | null>(null);
  const [status, setStatus] = useState("Tersimpan otomatis");
  const [undo, setUndo] = useState<{ id: string; prev: StockState; label: string } | null>(null);
  // Antrean simpan per bahan: ketukan beruntun digabung, kiriman satu bahan tidak saling mendahului.
  const stamps = useRef(new Map<string, number | null>());
  const pending = useRef(new Map<string, { item: StockItem; state: StockState; timer: number }>());
  const chains = useRef(new Map<string, Promise<void>>());
  const lastQty = useRef(new Map<string, number>());
  const inflight = useRef(0);

  const load = useCallback(async () => {
    try {
      const d = await api<{ items: StockItem[] }>("/api/manager/stock");
      if (pending.current.size || inflight.current) return;
      stamps.current = new Map(d.items.map((i) => [i.source_id, i.updatedAt ?? null]));
      setItems(d.items);
    } catch { toast.error("Stok belum bisa dimuat"); }
  }, []);

  const flush = useCallback((id: string) => {
    const p = pending.current.get(id);
    if (!p) return;
    window.clearTimeout(p.timer); pending.current.delete(id); inflight.current += 1;
    const next = (chains.current.get(id) ?? Promise.resolve()).then(async () => {
      let failed = false;
      try {
        const r = await saveStock({ inventoryId: id, ...p.state, unit: p.item.unit || "pcs", expectedUpdatedAt: stamps.current.get(id) ?? null });
        stamps.current.set(id, r.item.updatedAt);
        setStatus(`Tersimpan ${new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}`);
      } catch (e) { failed = true; toast.error(`${p.item.ingredient_name}: ${(e as Error).message || "belum tersimpan"}`); setStatus("Ada yang gagal disimpan"); }
      inflight.current -= 1;
      if (failed) await load();
    });
    chains.current.set(id, next);
  }, [load]);

  useEffect(() => {
    try { localStorage.removeItem("opname_draft_v1"); localStorage.removeItem("opname_notes_v1"); } catch { /* mode privat */ }
    void load();
    const onVis = () => { if (document.visibilityState === "visible") void load(); else for (const id of [...pending.current.keys()]) flush(id); };
    document.addEventListener("visibilitychange", onVis);
    const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30000);
    return () => { document.removeEventListener("visibilitychange", onVis); window.clearInterval(t); for (const id of [...pending.current.keys()]) flush(id); };
  }, [load, flush]);
  useEffect(() => { if (tab === "riwayat") api<{ log: LogRow[] }>("/api/manager/stock/log").then((l) => setLog(l.log)).catch(() => toast.error("Riwayat belum bisa dimuat")); }, [tab]);
  useEffect(() => { if (!undo) return; const t = window.setTimeout(() => setUndo(null), 5000); return () => window.clearTimeout(t); }, [undo]);

  const change = (i: StockItem, state: StockState, remember = true) => {
    const id = i.source_id;
    if (isCount(i) && Number(i.quantity) > 0) lastQty.current.set(id, Number(i.quantity));
    const before = pending.current.get(id);
    if (before) window.clearTimeout(before.timer);
    setItems((p) => p?.map((x) => x.source_id === id ? apply(x, state) : x) ?? p);
    pending.current.set(id, { item: i, state, timer: window.setTimeout(() => flush(id), 700) });
    setStatus("Menyimpan…");
    if (remember) setUndo((u) => ({ id, prev: u?.id === id && before ? u.prev : stateOf(i), label: `${i.ingredient_name} → ${state.status === "out" ? "habis" : state.quantity ?? "ada"}` }));
  };
  const openEdit = async (id: string) => { flush(id); await chains.current.get(id); setUndo(null); setEdit(id); };

  const list = items ?? [];
  const visible = useMemo(() => filterItems(items ?? [], q, area, filter), [items, q, area, filter]);
  const brands = useMemo(() => [...new Set(list.map((i) => i.brand).filter((b): b is string => !!b))].sort(), [list]);
  if (!items) return <div className="empty">Memuat stok…</div>;
  const editing = edit ? list.find((i) => i.source_id === edit) : undefined;

  return (
    <div className="fin">
      <div className="ph" style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: "var(--r)", padding: "8px 10px", gap: 8, flexWrap: "wrap" }}>
        <Tabs items={[["hitung", "Hitung"], ["struk", "Struk"], ["hapus", "Hapus"], ["riwayat", "Riwayat"]]} value={tab} onChange={setTab} style={{ margin: 0 }} />
        <span className="hl" />
        <span className="meta" role="status">{status}</span>
      </div>

      {tab === "hitung" && <Panel>
        <div className="op-tools"><input className="f op-search" placeholder="Cari bahan atau brand" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="f op-cat" aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}><option value="">Semua area</option>{AREAS.filter((a) => list.some((i) => areaOf(i) === a.key)).map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}</select></div>
        <div className="op-tools">{FILTERS.map((f) => <button key={f.key} className={`chipb ${filter === f.key ? "on" : ""}`} onClick={() => setFilter(f.key)}>{f.label}{f.key !== "all" && ` ${filterItems(list, "", area, f.key).length}`}</button>)}</div>
        {visible.length === 0 && <Empty>Tidak ada bahan yang cocok</Empty>}
        {groupByCat(visible).map(([name, rows]) => (
          <div key={name}>
            <div className="op-glabel"><span>{name} · {rows.length}</span>
              {rows.some((i) => isOn(i) === null) && <button className="chipb" onClick={() => { rows.filter((i) => isOn(i) === null).forEach((i) => change(i, toggled(i), false)); }}>✓ Sisanya ada</button>}
            </div>
            {rows.map((i) => <Row key={i.source_id} i={i} canEdit={canEdit} onEdit={() => void openEdit(i.source_id)} onToggle={() => change(i, toggled(i, lastQty.current.get(i.source_id)))} onQty={(n) => change(i, withQty(n))} />)}
          </div>
        ))}
      </Panel>}

      {tab === "struk" && <ReceiptsTab onChanged={() => void load()} />}
      {tab === "hapus" && <CleanupTab canEdit={canEdit} canDelete={role === "manager"} onChanged={() => void load()} />}
      {tab === "riwayat" && <Panel title="Riwayat perubahan">
        {log.length === 0 && <Empty>BELUM ADA PERUBAHAN</Empty>}
        {log.map((l) => <div key={l.id} className="op-row"><div className="op-name"><b style={{ whiteSpace: "normal" }}>{l.what}</b><span>{wib(l.at)} · {l.actor_name ?? "—"} · {l.source_app}</span></div></div>)}
      </Panel>}

      {undo && tab === "hitung" && <div className="op-toast" role="status"><span>{undo.label}</span><button onClick={() => { const i = list.find((x) => x.source_id === undo.id); if (i) change(i, undo.prev, false); setUndo(null); }}>Urungkan</button></div>}
      {editing && <EditSheet i={editing} brands={brands} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void load(); }} />}
    </div>
  );
}

function Row({ i, canEdit, onEdit, onToggle, onQty }: { i: StockItem; canEdit: boolean; onEdit: () => void; onToggle: () => void; onQty: (n: number) => void }) {
  const on = isOn(i);
  const qty = isCount(i) ? Number(i.quantity ?? 0) : null;
  const [typing, setTyping] = useState<string | null>(null);
  const commit = () => { if (typing !== null && typing !== "" && Number(typing) !== qty) onQty(Number(typing)); setTyping(null); };
  const unit = i.unit || "pcs";
  return (
    <div className={`op-row2 ${on === false ? "out" : ""}`}>
      <button className="op-name op-namebtn" disabled={!canEdit} onClick={onEdit} aria-label={`Ubah data ${i.ingredient_name}`}>
        <b>{i.ingredient_name}</b>
        <span><em className={i.brand ? "op-brand" : "op-brand none"}>{i.brand || (canEdit ? "+ brand" : "tanpa brand")}</em>{i.packUnit && i.packSize ? `1 ${i.packUnit} = ${i.packSize} ${unit}` : i.sku}</span>
      </button>
      {on === false ? <span className="op-hab">Habis</span> : (
        <span className="op-sisa">
          <button aria-label={`Kurangi ${i.ingredient_name}`} disabled={qty === null} onClick={() => onQty((qty ?? 0) - 1)}>−</button>
          <label><input inputMode="numeric" aria-label={`Sisa ${i.ingredient_name}`} placeholder="—" value={typing ?? (qty === null ? "" : String(qty))} onFocus={(e) => e.target.select()} onChange={(e) => setTyping(e.target.value.replace(/\D/g, "").slice(0, 7))} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /><small>{unit}</small></label>
          <button aria-label={`Tambah ${i.ingredient_name}`} onClick={() => onQty((qty ?? 0) + 1)}>+</button>
        </span>
      )}
      <button role="switch" aria-checked={on === true} aria-label={`${i.ingredient_name} tersedia`} className={`op-sw ${on === true ? "on" : on === false ? "off" : ""}`} onClick={onToggle} />
    </div>
  );
}
