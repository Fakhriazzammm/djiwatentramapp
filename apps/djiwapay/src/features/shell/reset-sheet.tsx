import { useEffect, useState } from "react";
import { Btn, Ic, Seg, Sheet } from "./dpx-ui";
import { getGoogle, resetFinanceData, type ResetResult } from "../../lib/finance/integrations";
import { clearLocal } from "../../lib/finance/sync";

const PERIODS = [["30", "30 hari"], ["90", "3 bln"], ["180", "6 bln"], ["365", "1 thn"], ["0", "Semua"]] as const;
type Period = (typeof PERIODS)[number][0];

const GONE = ["Semua catatan, termasuk yang dari email dan foto struk", "Dompet, kategori, anggaran, tujuan, hutang, cicilan, tagihan", "Aset, saham, dan kantong", "Email yang sudah dibaca, impor email, dan aturan kategori yang dipelajari"];
const KEPT = ["Data diri, nomor HP, email, PIN, dan kata sandi", "Saldo dan riwayat transaksi Djiwa Pay", "Koneksi Google dan alamat penerusan email", "Notifikasi push di perangkatmu"];

/** Reset all finance data on the server and every device, then optionally read connected Gmail again from scratch. */
export function ResetSheet({ profileId, onClose }: { profileId: string; onClose: () => void }) {
  const [gmail, setGmail] = useState<boolean | null>(null);
  const [reimport, setReimport] = useState(true);
  const [period, setPeriod] = useState<Period>("90");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { let live = true; getGoogle().then((g) => { if (live) setGmail(Boolean(g.connected && g.features.gmail)); }).catch(() => { if (live) setGmail(false); }); return () => { live = false; }; }, []);

  const ready = typed.trim().toUpperCase() === "RESET" && !busy;
  const run = async () => {
    setBusy(true); setError(null);
    let r: ResetResult;
    try { r = await resetFinanceData(gmail && reimport ? Number(period) : null); }
    catch { setBusy(false); setError("Reset gagal. Datamu belum berubah. Periksa koneksi lalu coba lagi."); return; }
    clearLocal(profileId);
    // A full reload drops every cached view of the old data; onboarding starts from an empty account.
    window.location.replace(r.importId ? "/integrasi?impor=1" : "/");
  };

  return <Sheet title="Reset data keuangan" onClose={busy ? () => {} : onClose}>
    <div className="dpx-note dpx-danger" role="alert"><Ic n="warn" /><div><b>Mulai dari awal?</b> Semua data keuangan dihapus dari server dan semua perangkat. Tidak bisa dibatalkan.</div></div>
    <div className="dpx-glabel">Yang dihapus</div>
    <div className="dpx-group dpx-white">{GONE.map((t) => <div key={t} className="dpx-flex" style={{ alignItems: "flex-start", gap: 8, padding: "4px 0" }}><Ic n="trash" size="sm" /><span className="dpx-sub" style={{ margin: 0 }}>{t}</span></div>)}</div>
    <div className="dpx-glabel">Yang tetap</div>
    <div className="dpx-group dpx-white">{KEPT.map((t) => <div key={t} className="dpx-flex" style={{ alignItems: "flex-start", gap: 8, padding: "4px 0" }}><Ic n="check" size="sm" /><span className="dpx-sub" style={{ margin: 0 }}>{t}</span></div>)}</div>
    <a className="dpx-btn dpx-soft" style={{ width: "100%", marginTop: 12, textDecoration: "none" }} href="/api/finance/backup" download><Ic n="dl" size="sm" /> Unduh cadangan dulu</a>

    {gmail ? <>
      <div className="dpx-glabel">Setelah reset</div>
      <div className="dpx-group dpx-white">
        <label className="dpx-flex" style={{ justifyContent: "space-between", cursor: "pointer" }}><span><b>Impor ulang email pembayaran</b><div className="dpx-sub">Gmail dipindai lagi dari awal. Kamu meninjau hasilnya sebelum disimpan.</div></span><input type="checkbox" checked={reimport} onChange={(e) => setReimport(e.target.checked)} aria-label="Impor ulang email setelah reset" /></label>
        {reimport ? <div className="dpx-mt8"><Seg id="reset-period" label="Periode impor" value={period} onChange={setPeriod} options={PERIODS} /></div> : null}
      </div>
    </> : gmail === false ? <p className="dpx-sub" style={{ marginTop: 10 }}>Hubungkan Gmail di Integrasi Google setelah reset untuk mengimpor email pembayaran lagi.</p> : null}

    <label className="dpx-field" style={{ display: "block", marginTop: 14 }}><span>Ketik <b>RESET</b> untuk melanjutkan</span>
      <div className="dpx-input"><input value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} aria-label="Ketik RESET" placeholder="RESET" /></div>
    </label>
    {error ? <p className="dpx-sub" role="alert" style={{ color: "var(--danger, #c0391b)", marginTop: 8 }}>{error}</p> : null}
    <div className="dpx-flex dpx-mt">
      <Btn type="button" className="dpx-btn dpx-soft" style={{ margin: 0 }} disabled={busy} onClick={onClose}>Batal</Btn>
      <Btn type="button" className="dpx-btn dpx-danger" style={{ margin: 0 }} disabled={!ready} onClick={() => void run()}>{busy ? "Mereset…" : "Reset sekarang"}</Btn>
    </div>
  </Sheet>;
}
