import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Empty, Panel } from "../../ui";
import { ARCHIVE_REASONS } from "./model";
import { archiveItems, deleteItem, fetchCleanup, restoreItems, type ArchivedRow, type Candidate, type Cleanup } from "./api";

const cannot = (e: unknown) => (e instanceof Error && e.message) || "Permintaan gagal. Coba lagi.";

/* ---------- Hapus / arsip bahan ---------- */
const TABS: { key: "struk" | "twins" | "all" | "archived"; label: string; hint: string }[] = [
  { key: "struk", label: "Tak ada di struk", hint: "Tidak muncul di struk November. Periksa dulu, belum tentu tidak dipakai." },
  { key: "twins", label: "Mungkin kembar", hint: "Nama mirip. Simpan satu saja, arsipkan yang lain." },
  { key: "all", label: "Semua bahan", hint: "Pilih manual bahan yang benar-benar tidak dipakai." },
  { key: "archived", label: "Arsip", hint: "Bisa dipulihkan kalau ternyata masih dipakai." },
];
export function CleanupTab({ canEdit, canDelete, onChanged }: { canEdit: boolean; canDelete: boolean; onChanged: () => void }) {
  const [data, setData] = useState<Cleanup | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"struk" | "twins" | "all" | "archived">("struk");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState<null | { kind: "archive" | "delete"; rows: { id: string; name: string; uses: number }[] }>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setData(await fetchCleanup()); setErr(null); } catch (e) { setErr(cannot(e)); } }, []);
  useEffect(() => { void load(); }, [load]);
  const all: Candidate[] = useMemo(() => {
    if (!data) return [];
    const flat = tab === "archived" ? data.archived : tab === "twins" ? data.twins.flat() : tab === "struk" ? data.noReceipt : [];
    return flat;
  }, [data, tab]);
  const archived = data?.archived ?? [];
  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    const base: (Candidate | ArchivedRow)[] = tab === "archived" ? archived : all;
    return base.filter((x) => !s || x.name.toLowerCase().includes(s) || x.sku.toLowerCase().includes(s));
  }, [tab, q, all, archived]);

  const togg = (id: string) => setSel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try { await fn(); toast.success(okMsg); setSel(new Set()); setConfirm(null); setReason(""); await load(); onChanged(); }
    catch (e) { toast.error(cannot(e)); } finally { setBusy(false); }
  };

  return <>
    <KpiRow items={[{ v: data?.noReceipt.length ?? 0, l: "Tak ada di struk" }, { v: data?.twins.length ?? 0, l: "Mungkin kembar" }, { v: archived.length, l: "Di arsip" }, { v: (data?.noReceipt.length ?? 0) + (data?.twins.length ?? 0), l: "Kandidat bersih" }]} />
    <Panel title="Bersihkan bahan" meta={canDelete ? "Manager" : canEdit ? "Hapus permanen: Manager" : "Hanya bisa dilihat"}>
      <div className="op-tools">
        {TABS.map((t) => <button key={t.key} className={`chipb ${tab === t.key ? "on" : ""}`} onClick={() => { setTab(t.key); setSel(new Set()); }}>{t.label}</button>)}
        <input className="f" placeholder="Cari bahan…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 190, padding: "6px 10px", marginLeft: "auto" }} />
      </div>
      <div className="op-hint">{TABS.find((t) => t.key === tab)?.hint}</div>
      {err && <div role="alert" className="pad meta" style={{ color: "var(--red)" }}>{err}</div>}
      {tab === "twins" ? (
        (data?.twins ?? []).map((pair, idx) => {
          const s = q.trim().toLowerCase();
          if (s && !pair.some((p) => p.name.toLowerCase().includes(s))) return null;
          return <div key={idx} className="op-pair">
            {pair.map((p) => <div key={p.id} className={`op-pick ${sel.has(p.id) ? "on" : ""}`} onClick={() => canEdit && togg(p.id)}>
              <span className="op-ck" aria-hidden="true" />
              <div className="op-name"><b>{p.name}</b><span>{p.sku || "—"} · dipakai {p.uses} resep</span></div>
            </div>)}
            <button className="btn s" disabled={!canEdit || busy} onClick={() => { setSel(new Set(pair.map((p) => p.id))); setConfirm({ kind: "archive", rows: pair.map((p) => ({ id: p.id, name: p.name, uses: p.uses })) }); }}>Pilih & arsipkan</button>
          </div>;
        })
      ) : (
        <div className="op-list">
          {visible.length === 0 && <Empty>{tab === "archived" ? "ARSIP KOSONG" : "TIDAK ADA BAHAN DI DAFTAR INI"}</Empty>}
          {visible.map((x) => {
            const a = tab === "archived";
            const uses = "uses" in x ? x.uses : 0;
            return <div key={x.id} className={`op-pick ${sel.has(x.id) ? "on" : ""} ${uses > 0 ? "lock" : ""}`} onClick={() => canEdit && !a && uses === 0 && togg(x.id)}>
              {!a && <span className="op-ck" aria-hidden="true" />}
              <div className="op-name"><b>{x.name}</b><span>{x.sku || "—"} · dipakai {uses} resep{a && (x as ArchivedRow).reason ? ` · ${(x as ArchivedRow).reason}` : ""}</span></div>
              {uses > 0 ? <span className="tg w">Dipakai resep</span> : a ? <span style={{ display: "flex", gap: 4 }}>
                <button className="btn s" disabled={!canEdit || busy} onClick={(e) => { e.stopPropagation(); void run(() => restoreItems([x.id]), `${x.name} dipulihkan`); }}>Pulihkan</button>
                <button className="btn s r" disabled={!canDelete || busy} onClick={(e) => { e.stopPropagation(); setConfirm({ kind: "delete", rows: [{ id: x.id, name: x.name, uses }] }); }}>Hapus</button>
              </span> : <span className="tg">{tab === "struk" ? "Tak ada di struk" : ""}</span>}
            </div>;
          })}
        </div>
      )}
      {tab !== "archived" && sel.size > 0 && <div className="op-bulk">
        <b>{sel.size} dipilih</b>
        <button className="btn s" disabled={busy} onClick={() => setSel(new Set())}>Batal</button>
        <button className="btn s r" disabled={!canEdit || busy} onClick={() => setConfirm({ kind: "archive", rows: [...sel].map((id) => ({ id, name: (all.find((a) => a.id === id) ?? archived.find((a) => a.id === id))?.name ?? id, uses: 0 })) })}>Arsipkan</button>
      </div>}
    </Panel>
    {confirm && <ConfirmSheet confirm={confirm} reason={reason} setReason={setReason} busy={busy} canEdit={canEdit} onClose={() => setConfirm(null)}
      onArchive={() => void run(() => archiveItems(confirm.rows.map((r) => r.id), reason || ARCHIVE_REASONS[0]), `${confirm.rows.length} bahan diarsipkan`)}
      onDelete={() => void run(() => deleteItem(confirm.rows[0].id), `${confirm.rows[0].name} dihapus permanen`)} />}
  </>;
}

function ConfirmSheet({ confirm, reason, setReason, busy, canEdit, onClose, onArchive, onDelete }: { confirm: { kind: "archive" | "delete"; rows: { id: string; name: string; uses: number }[] }; reason: string; setReason: (v: string) => void; busy: boolean; canEdit: boolean; onClose: () => void; onArchive: () => void; onDelete: () => void }) {
  const [sure, setSure] = useState(false);
  const perm = confirm.kind === "delete";
  const locked = confirm.rows.filter((r) => r.uses > 0).length;
  return <div className="op-ov" onClick={onClose}>
    <div className="op-sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
      <div className="op-sheet-h"><h3>{perm ? "Hapus permanen?" : `Arsipkan ${confirm.rows.length} bahan?`}</h3><button className="op-x" aria-label="Tutup" onClick={onClose}>✕</button></div>
      <div className={`op-note ${perm ? "warn" : ""}`}>{perm ? <><b>{confirm.rows[0].name}</b> hilang selamanya dan tidak bisa dipulihkan. Riwayat opname lama tetap tersimpan.</> : locked ? `${locked} bahan dipakai resep dan akan dilewati otomatis. Sisanya hilang dari opname, belanja, dan daftar stok, tapi masih bisa dipulihkan.` : "Bahan hilang dari opname, belanja, dan daftar stok, tapi masih bisa dipulihkan kapan saja."}</div>
      <div className="op-sheet-list">{confirm.rows.map((r) => <div key={r.id} className="op-pick nohover"><div className="op-name"><b>{r.name}</b><span>dipakai {r.uses} resep</span></div></div>)}</div>
      {perm
        ? <><label className="op-sure"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /><span>Saya paham ini tidak bisa dibatalkan</span></label>
          <button className="btn r" disabled={!sure || busy || !canEdit} onClick={onDelete}>Hapus permanen</button></>
        : <><label style={{ marginTop: 0 }} className="meta">Alasan</label>
          <div className="op-tools">{ARCHIVE_REASONS.map((r) => <button key={r} className={`chipb ${reason === r ? "on" : ""}`} onClick={() => setReason(r)}>{r}</button>)}</div>
          <button className="btn r" disabled={busy || !canEdit} onClick={onArchive}>Arsipkan</button></>}
    </div>
  </div>;
}

function KpiRow({ items }: { items: { v: React.ReactNode; l: string }[] }) {
  return <div className="kpis" style={{ gridTemplateColumns: `repeat(${items.length},1fr)` }}>{items.map((k) => <div key={k.l}><b>{k.v}</b><div className="kl">{k.l}</div></div>)}</div>;
}
