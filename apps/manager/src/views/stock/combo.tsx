import { useEffect, useState } from "react";
import { fetchOptions, saveOption, type StockOption, type StockOptions } from "./api";
import { UNITS } from "./model";

export function useStockOptions(onRenamed?: () => void) {
  const [options, setOptions] = useState<StockOptions>({ brands: [], units: UNITS.map((value) => ({ value, count: 0, builtin: true })) });
  useEffect(() => { fetchOptions().then(setOptions).catch(() => {}); }, []);
  const save = (kind: "brand" | "unit") => async (from: string | null, to: string) => { setOptions(await saveOption(kind, from, to)); if (from) onRenamed?.(); };
  return { options, save };
}

type Props = {
  label: string; value: string; options: StockOption[]; emptyLabel?: string; lower?: boolean;
  onChange: (value: string) => void;
  /** from null = tambah; to "" = hapus. */
  onSave: (from: string | null, to: string) => Promise<void>;
};

/** Dropdown dengan cari, tambah, dan ubah pilihan. Dibuka di dalam sheet agar enak di HP. */
export function Combo({ label, value, options, emptyLabel, lower, onChange, onSave }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ from: string; to: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = (v: string) => (lower ? v.trim().toLowerCase() : v.trim());
  const q = clean(query);
  const shown = options.filter((o) => o.value.toLowerCase().includes(q.toLowerCase()));
  const exact = options.some((o) => o.value.toLowerCase() === q.toLowerCase());
  const close = () => { setOpen(false); setQuery(""); setEditing(null); setError(null); };
  const pick = (v: string) => { onChange(v); close(); };
  const save = async (from: string | null, to: string, after: () => void) => {
    setBusy(true); setError(null);
    try { await onSave(from, to); after(); } catch (e) { setError((e as Error).message || "Belum tersimpan"); }
    setBusy(false);
  };
  return <div className="opsel">
    <button type="button" className={`opsel-btn ${open ? "open" : ""}`} aria-label={label} aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
      <span className={value ? "" : "opsel-empty"}>{value || emptyLabel || "Pilih"}</span>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {open && <div className="opsel-pop">
      <input className="opsel-q" aria-label={`Cari ${label}`} placeholder="Cari atau tulis baru" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="opsel-list">
        {emptyLabel && !q && <div className="opsel-row"><button type="button" className="opsel-pick opsel-empty" onClick={() => pick("")}>{emptyLabel}</button></div>}
        {shown.map((o) => <div key={o.value} className={`opsel-row ${value === o.value ? "on" : ""}`}>
          {editing?.from === o.value ? <>
            <input className="opsel-q" aria-label={`Nama baru ${o.value}`} value={editing.to} onChange={(e) => setEditing({ from: o.value, to: e.target.value })} />
            <button type="button" className="opsel-act" disabled={busy || !clean(editing.to)} onClick={() => void save(o.value, clean(editing.to), () => { if (value === o.value) onChange(clean(editing.to)); setEditing(null); })}>Simpan</button>
            {o.count === 0 && <button type="button" className="opsel-act r" disabled={busy} onClick={() => void save(o.value, "", () => { if (value === o.value) onChange(""); setEditing(null); })}>Hapus</button>}
            <button type="button" className="opsel-act" aria-label="Batal" onClick={() => setEditing(null)}>✕</button>
          </> : <>
            <button type="button" className="opsel-pick" onClick={() => pick(o.value)}><span>{o.value}</span><small>{value === o.value ? "✓ dipilih" : `${o.count} bahan`}</small></button>
            {!o.builtin && <button type="button" className="opsel-act" onClick={() => setEditing({ from: o.value, to: o.value })}>Ubah</button>}
          </>}
        </div>)}
        {!shown.length && <div className="opsel-none">Belum ada. Tambahkan di bawah.</div>}
      </div>
      {q && !exact && <button type="button" className="opsel-add" disabled={busy} onClick={() => void save(null, q, () => pick(q))}>+ Tambah “{q}”</button>}
      {error && <div className="opsel-err" role="alert">{error}</div>}
    </div>}
  </div>;
}
