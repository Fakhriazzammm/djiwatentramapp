import { useState } from "react";
import type { StockOption } from "../../lib/manual-stock";

type Props = {
	label: string; value: string; options: StockOption[]; emptyLabel?: string;
	onChange: (value: string) => void;
	/** from null = tambah; to "" = hapus. */
	onSave: (from: string | null, to: string) => Promise<void>;
};
const box = "h-11 min-w-0 flex-1 border border-[#e4e4e8] bg-white px-3 text-base text-[#111114]";

/** Dropdown dengan cari, tambah, dan ubah pilihan. Dibuka di dalam alur halaman agar enak di HP. */
export function OptionSelect({ label, value, options, emptyLabel, onChange, onSave }: Props) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [editing, setEditing] = useState<{ from: string; to: string } | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const q = query.trim();
	const shown = options.filter((o) => o.value.toLowerCase().includes(q.toLowerCase()));
	const exact = options.some((o) => o.value.toLowerCase() === q.toLowerCase());
	const close = () => { setOpen(false); setQuery(""); setEditing(null); setError(null); };
	const pick = (v: string) => { onChange(v); close(); };
	const save = async (from: string | null, to: string, after: () => void) => {
		setBusy(true); setError(null);
		try { await onSave(from, to); after(); } catch (e) { setError(e instanceof Error ? e.message : "Belum tersimpan"); }
		setBusy(false);
	};
	const unit = label !== "Brand";
	const clean = (v: string) => (unit ? v.trim().toLowerCase() : v.trim());
	return <div className="min-w-0 flex-1">
		<button type="button" aria-label={label} aria-expanded={open} className={`${box} flex w-full items-center justify-between gap-2 text-left`} onClick={() => (open ? close() : setOpen(true))}>
			<span className={`truncate ${value ? "" : "text-muted-foreground"}`}>{value || emptyLabel || "Pilih"}</span><span aria-hidden>{open ? "▴" : "▾"}</span>
		</button>
		{open && <div className="mt-1 border border-[#111114] bg-white p-2">
			<input aria-label={`Cari ${label}`} className={`${box} w-full`} placeholder="Cari atau tulis baru" value={query} onChange={(e) => setQuery(e.target.value)} />
			<ul className="mt-1 max-h-52 overflow-y-auto">
				{emptyLabel && !q && <li><button type="button" className="min-h-11 w-full px-2 text-left text-muted-foreground" onClick={() => pick("")}>{emptyLabel}</button></li>}
				{shown.map((o) => <li key={o.value} className="flex items-center gap-1 border-t border-[#f0f0f2]">
					{editing?.from === o.value ? <>
						<input aria-label={`Nama baru ${o.value}`} className={box} value={editing.to} onChange={(e) => setEditing({ from: o.value, to: e.target.value })} />
						<button type="button" disabled={busy || !editing.to.trim()} className="h-11 px-2 text-xs font-semibold" onClick={() => void save(o.value, clean(editing.to), () => { if (value === o.value) onChange(clean(editing.to)); setEditing(null); })}>Simpan</button>
						{o.count === 0 && <button type="button" disabled={busy} className="h-11 px-2 text-xs text-[#b42318]" onClick={() => void save(o.value, "", () => { if (value === o.value) onChange(""); setEditing(null); })}>Hapus</button>}
						<button type="button" aria-label="Batal" className="h-11 w-9" onClick={() => setEditing(null)}>✕</button>
					</> : <>
						<button type="button" className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 px-2 text-left" onClick={() => pick(o.value)}><span className="truncate">{value === o.value ? "✓ " : ""}{o.value}</span><span className="text-xs text-muted-foreground">{o.count} bahan</span></button>
						{!o.builtin && <button type="button" className="h-11 px-2 text-xs underline" onClick={() => setEditing({ from: o.value, to: o.value })}>Ubah</button>}
					</>}
				</li>)}
			</ul>
			{q && !exact && <button type="button" disabled={busy} className="mt-1 min-h-11 w-full bg-[#111114] px-2 text-sm font-semibold text-white" onClick={() => void save(null, clean(q), () => pick(clean(q)))}>+ Tambah “{clean(q)}”</button>}
			{error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
		</div>}
	</div>;
}
