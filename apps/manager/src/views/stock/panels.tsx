import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api, type StockItem } from "../../lib/api";
import { Empty, hm, Panel, rp } from "../../ui";
import { ARCHIVE_REASONS, baseUnit, factorOf, needFill, PACKS } from "./model";
import { archiveItems, deleteItem, fetchCleanup, restoreItems, type ArchivedRow, type Candidate, type Cleanup } from "./api";

const cannot = (e: unknown) => (e as Error).message || "Gagal";

/* ---------- Isi kemasan: 1 kemasan = berapa satuan dasar ---------- */
export function PackTable({ items, onSaved }: { items: StockItem[]; onSaved: () => void }) {
  const [q, setQ] = useState("");
  const [onlyNeed, setOnlyNeed] = useState(true);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter((i) => (!onlyNeed || needFill(i)) && (!s || i.ingredient_name.toLowerCase().includes(s) || (i.sku ?? "").toLowerCase().includes(s)));
  }, [items, q, onlyNeed]);
  const nNeed = items.filter(needFill).length;
  return <>
    <KpiRow items={[{ v: items.length, l: "Bahan" }, { v: nNeed, l: "Belum ada isi kemasan" }, { v: items.filter((i) => factorOf(i) > 0).length, l: "Sudah ada isi" }]} />
    <Panel title="Isi kemasan" meta={onlyNeed ? "Menampilkan yang belum diisi" : "Semua bahan"}>
      <div className="ph" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--line)" }}>
        <input className="f" placeholder="Cari bahan…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 200, padding: "6px 10px" }} />
        <button className={`btn s ${onlyNeed ? "p" : ""}`} onClick={() => setOnlyNeed((v) => !v)}>{onlyNeed ? "Belum diisi" : "Semua"}</button>
        <span className="meta" style={{ marginLeft: "auto" }}>{list.length} bahan</span>
      </div>
      {list.length === 0 && <Empty>Tidak ada bahan</Empty>}
      {list.slice(0, 200).map((it) => <PackRow key={it.source_id} it={it} onSaved={onSaved} />)}
      {list.length > 200 && <div className="meta" style={{ padding: 12 }}>Menampilkan 200 pertama · pakai pencarian.</div>}
    </Panel>
  </>;
}

function PackRow({ it, onSaved }: { it: StockItem; onSaved: () => void }) {
  const f0 = factorOf(it);
  const [unit, setUnit] = useState(it.preferred_purchase_unit ?? "");
  const [factor, setFactor] = useState(f0 > 0 ? String(f0) : "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setUnit(it.preferred_purchase_unit ?? ""); setFactor(factorOf(it) > 0 ? String(factorOf(it)) : ""); }, [it]);
  const save = async (u = unit, f = factor) => {
    const n = Number(String(f).replace(",", "."));
    if (u && f !== "" && !(n > 0)) { toast.error("Isi angka lebih dari 0"); return; }
    if (u === (it.preferred_purchase_unit ?? "") && Number(f || 0) === f0) return;
    setBusy(true);
    try {
      await api("/api/manager/stock/conversion", {
        method: "POST",
        body: { inventoryId: it.source_id, baseUnit: it.base_unit || it.unit, purchaseUnit: u, contentToBaseFactor: f === "" ? null : n, packNetQuantity: f === "" ? null : 1, packNetUnit: it.base_unit || it.unit },
      });
      toast.success(`${it.ingredient_name} tersimpan`);
      onSaved();
    } catch { toast.error("Isi kemasan belum tersimpan"); } finally { setBusy(false); }
  };
  const base = baseUnit(it);
  return (
    <div className={`opr ${needFill(it) ? "need" : ""}`}>
      <div className="opn1"><b style={{ fontWeight: 550 }}>{it.ingredient_name}</b><div className="meta">{it.sku ? <>{it.sku} · {it.category_name}</> : (it.category ?? "Bahan")}</div></div>
      <div className="open-wide" data-l="">
        <span className="meta">1</span>
        <select className="sel" value={unit} disabled={busy} onChange={(e) => { setUnit(e.target.value); if (e.target.value === "") { setFactor(""); void save("", ""); } else if (factor) void save(e.target.value, factor); }}>
          <option value="">— tidak pakai kemasan</option>
          {[...new Set([...PACKS, ...(it.preferred_purchase_unit ? [it.preferred_purchase_unit] : [])])].map((u) => <option key={u}>{u}</option>)}
        </select>
        {unit && <>= <input className="f" inputMode="decimal" placeholder="isi" style={{ width: 74, padding: "6px 8px" }} value={factor} disabled={busy} onChange={(e) => setFactor(e.target.value)} onBlur={() => void save()} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} /><span className="meta">{base}</span></>}
      </div>
      <div data-l="">{needFill(it) ? <span className="tg md">Isi dulu</span> : <span className="tg ok">Siap</span>}</div>
    </div>
  );
}

/* ---------- Aturan opname ---------- */
export type Policy = { blind: boolean; cycle: boolean; perDay: number; tolDefault: number; tolImportant: number; tolAction: "review" | "auto"; recount: boolean; recountAbove: number; photoAbove: number; finalJournal: boolean; clockoutBar: boolean; clockoutDapur: boolean; schedBar: string; schedDapur: string; schedGudang: string; important: string[] };
export const DEFAULT_POLICY: Policy = { blind: true, cycle: true, perDay: 12, tolDefault: 2, tolImportant: 1, tolAction: "review", recount: true, recountAbove: 3, photoAbove: 100000, finalJournal: false, clockoutBar: true, clockoutDapur: true, schedBar: "Harian", schedDapur: "Rabu", schedGudang: "Bulanan", important: [] };
const SCHED = ["Harian", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Mingguan", "Bulanan", "Tidak ada"];
export const PRESETS: { key: string; label: string; hint: string; patch: Partial<Policy> }[] = [
  { key: "ketat", label: "Ketat", hint: "selisih kecil pun ditinjau", patch: { tolDefault: 1, tolImportant: 0.5, blind: true, cycle: false, recount: true, recountAbove: 2, photoAbove: 50000, tolAction: "review" } },
  { key: "normal", label: "Normal", hint: "rekomendasi harian", patch: { tolDefault: 2, tolImportant: 1, blind: true, cycle: true, perDay: 12, recount: true, recountAbove: 3, photoAbove: 100000, tolAction: "review" } },
  { key: "longgar", label: "Longgar", hint: "hanya selisih besar ditinjau", patch: { tolDefault: 5, tolImportant: 3, blind: false, cycle: false, recount: false, photoAbove: 250000, tolAction: "auto" } },
];
const presetOf = (p: Policy) => PRESETS.find((x) => x.patch.tolDefault === p.tolDefault && x.patch.tolImportant === p.tolImportant)?.key ?? "";

export function PolicyPanel({ pol, log, dis, onChange }: { pol: Policy; log: { id: number; at: string; actor_name: string | null; actor_role: string | null; source_app: string; what: string; from_value: string | null; to_value: string | null }[]; dis: boolean; onChange: (patch: Partial<Policy>) => void }) {
  const [adv, setAdv] = useState(false);
  const now = presetOf(pol);
  const num = (k: keyof Policy, suffix?: string) => <><NumInput value={Number(pol[k])} disabled={dis || (k === "tolImportant" && !pol.important.length)} onCommit={(v) => onChange({ [k]: v } as Partial<Policy>)} />{suffix && <span className="meta">{suffix}</span>}</>;
  const tog = (k: keyof Policy, label: string, hint?: string) => (
    <div className="mr" style={{ padding: "9px 0" }}>
      <span><b style={{ fontWeight: 550 }}>{label}</b>{hint && <span className="meta" style={{ display: "block", fontWeight: 400 }}>{hint}</span>}</span>
      <button className={`cb ${pol[k] ? "on" : ""}`} disabled={dis} onClick={() => onChange({ [k]: !pol[k] } as Partial<Policy>)}>{pol[k] ? "✓" : ""}</button>
    </div>
  );
  const sel = (k: "schedBar" | "schedDapur" | "schedGudang", label: string) => <div><label style={{ marginTop: 0 }}>{label}</label><select className="f" disabled={dis} value={pol[k]} onChange={(e) => onChange({ [k]: e.target.value } as Partial<Policy>)}>{SCHED.map((x) => <option key={x}>{x}</option>)}</select></div>;
  return <>
    <Panel title="Aturan opname" meta={dis ? "Hanya Manager/Owner yang bisa mengubah" : "Tersimpan otomatis"}>
      <div className="pad" style={{ display: "grid", gap: 10 }}>
        <div className="op-preset">
          {PRESETS.map((p) => <button key={p.key} className={`op-pre ${now === p.key ? "on" : ""}`} disabled={dis} onClick={() => onChange(p.patch)}><b>{p.label}</b><span>{p.hint}</span></button>)}
        </div>
        <div className="op-rules">
          {tog("blind", "Hitung tanpa lihat angka sistem", "Angka stok disembunyikan sampai bahan dikirim")}
          {tog("cycle", "Opname bertahap", "Hitung sebagian bahan tiap hari")}
          {tog("recount", "Minta hitung ulang bila selisih besar")}
          {tog("finalJournal", "Catat jurnal otomatis saat selesai")}
          {tog("clockoutBar", "Kasir menghitung Bar saat tutup shift")}
          {tog("clockoutDapur", "Kasir menghitung Dapur saat tutup shift")}
        </div>
        <div className="op-tols">
          <span className="meta">Selisih yang masih wajar</span>{num("tolDefault", "% bahan biasa")}<span className="meta">· penting ★</span>{num("tolImportant", "%")}
          <span className="meta">· bila lebih</span><select className="sel" disabled={dis} value={pol.tolAction} onChange={(e) => onChange({ tolAction: e.target.value as Policy["tolAction"] })}><option value="review">ditinjau</option><option value="auto">dikoreksi otomatis</option></select>
        </div>
        {pol.cycle && <div className="meta">Bertahap {num("perDay", "bahan / hari")} · sisanya dijadwalkan otomatis</div>}
        <button className="btn s" style={{ justifySelf: "start" }} onClick={() => setAdv((v) => !v)}>{adv ? "Sembunyikan rincian" : "Rincian lanjutan"}</button>
        {adv && <div className="op-adv">
          {tog("cycle", "Bertahap per area")}
          <div className="row2"><div><label style={{ marginTop: 0 }}>Hitung ulang bila selisih lebih dari (%)</label><NumInput full value={pol.recountAbove} disabled={dis || !pol.recount} onCommit={(v) => onChange({ recountAbove: v })} /></div>
            <div><label style={{ marginTop: 0 }}>Foto wajib bila nilai selisih (Rp)</label><NumInput full value={pol.photoAbove} disabled={dis} onCommit={(v) => onChange({ photoAbove: v })} /></div></div>
          <div className="row2">{sel("schedBar", "Jadwal Bar")}{sel("schedDapur", "Jadwal Dapur")}{sel("schedGudang", "Jadwal Gudang")}</div>
        </div>}
      </div>
    </Panel>
    <Panel title="Riwayat perubahan" meta="Manager ⇄ Admin">
      <div className="tw2"><table><thead><tr><th>Waktu</th><th>Oleh</th><th>Dari</th><th>Perubahan</th><th>Nilai</th></tr></thead>
        <tbody>{log.map((l) => <tr key={l.id}><td className="mono">{hm(l.at)}</td><td>{l.actor_name ?? "—"}</td><td><span className={`tg ${l.source_app === "Admin" ? "o" : ""}`}>{l.source_app}</span></td><td>{l.what}</td><td className="mono">{l.from_value} → {l.to_value}</td></tr>)}</tbody></table>
        {log.length === 0 && <Empty>BELUM ADA PERUBAHAN</Empty>}</div>
    </Panel>
  </>;
}

/* ---------- Hapus / arsip bahan ---------- */
const TABS: { key: "struk" | "twins" | "all" | "archived"; label: string; hint: string }[] = [
  { key: "struk", label: "Tak ada di struk", hint: "Tidak muncul di struk November. Periksa dulu, belum tentu tidak dipakai." },
  { key: "twins", label: "Mungkin kembar", hint: "Nama mirip. Simpan satu saja, arsipkan yang lain." },
  { key: "all", label: "Semua bahan", hint: "Pilih manual bahan yang benar-benar tidak dipakai." },
  { key: "archived", label: "Arsip", hint: "Bisa dipulihkan kalau ternyata masih dipakai." },
];
export function CleanupTab({ canEdit, onChanged }: { canEdit: boolean; onChanged: () => void }) {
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
    <Panel title="Bersihkan bahan" meta={canEdit ? "Manager" : "Hanya bisa dilihat"}>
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
                <button className="btn s r" disabled={!canEdit || busy} onClick={(e) => { e.stopPropagation(); setConfirm({ kind: "delete", rows: [{ id: x.id, name: x.name, uses }] }); }}>Hapus</button>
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

/* ---------- kecil ---------- */
export function NumInput({ value, disabled, onCommit, full }: { value: number; disabled?: boolean; onCommit: (v: number) => void; full?: boolean }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => { const n = Number(v.replace(",", ".")); if (Number.isFinite(n) && n >= 0 && n !== value) onCommit(n); else setV(String(value)); };
  return <input type="text" inputMode="decimal" className={full ? "f" : "f opn"} disabled={disabled} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />;
}

function KpiRow({ items }: { items: { v: React.ReactNode; l: string }[] }) {
  return <div className="kpis" style={{ gridTemplateColumns: `repeat(${items.length},1fr)` }}>{items.map((k) => <div key={k.l}><b>{k.v}</b><div className="kl">{k.l}</div></div>)}</div>;
}

export const money = (v: number) => rp(v);
