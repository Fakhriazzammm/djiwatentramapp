// Antrean penarikan saldo Djiwa Pay ke rekening bank. Transfer dilakukan manual; halaman ini mencatat statusnya.
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Btn, Card, EmptyBlock, ErrorBox, Label, Loading, NoAccess, Page, PageHeader, StatusTag } from "./kol-ui";
import { dateOnly, dateTime, rupiah, useRewardApi } from "./kol-rewards-api";

type Item = { request_id: string; customer_name: string | null; customer_email: string | null; amount: number | string; fee: number | string; net_amount: number | string; bank_name: string; account_number: string; account_name: string; status: string; eta_from: string; eta_to: string; bank_reference: string | null; rejection_reason: string | null; created_at: string };
type Data = { items: Item[]; totals: Array<{ status: string; n: number; net: string | number }> };
const FILTERS: Array<[string, string]> = [["open", "Perlu diproses"], ["paid", "Selesai"], ["rejected", "Ditolak"], ["failed", "Gagal"], ["cancelled", "Dibatalkan"]];
const LABEL: Record<string, string> = { pending_review: "Menunggu", processing: "Diproses", paid: "Selesai", failed: "Gagal", rejected: "Ditolak", cancelled: "Dibatalkan" };
const COLOR: Record<string, string> = { pending_review: "#b7791f", processing: "#2f6fdf", paid: "#16a34a", failed: "#dc2626", rejected: "#dc2626", cancelled: "#666672" };
const ERR: Record<string, string> = { INVALID_STATE: "Status sudah berubah. Muat ulang.", REFERENCE_REQUIRED: "Nomor referensi bank wajib diisi.", REASON_REQUIRED: "Alasan wajib diisi (min. 3 huruf).", NOT_FOUND: "Permintaan tidak ditemukan." };

export function WalletWithdrawalsPage() {
  const { call, canManage } = useRewardApi("wallet-withdrawals");
  const [status, setStatus] = useState("open");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    setError("");
    try { setData(await call<Data>(`?status=${status}`)); } catch (e) { setError(e instanceof Error ? e.message : "Gagal memuat."); }
  }, [call, status]);
  useEffect(() => { if (canManage) void load(); }, [canManage, load]);
  if (!canManage) return <NoAccess />;

  const act = async (id: string, action: "process" | "paid" | "reject" | "fail") => {
    let body: Record<string, string> = {};
    if (action === "paid") { const reference = window.prompt("Nomor referensi transfer bank:")?.trim(); if (!reference) return; body = { reference }; }
    if (action === "reject" || action === "fail") { const reason = window.prompt("Alasan (dilihat kreator):")?.trim(); if (!reason) return; body = { reason }; }
    setBusy(id);
    try { await call(`/${id}/${action}`, "POST", body); toast.success("Tersimpan."); await load(); }
    catch (e) { const m = e instanceof Error ? e.message : ""; toast.error(ERR[m] ?? (m || "Gagal.")); }
    finally { setBusy(""); }
  };

  return (
    <Page>
      <PageHeader title="Penarikan Djiwa Pay" description="Transfer manual ke rekening bank kreator. Saldo sudah ditahan; tandai Selesai setelah transfer, atau Tolak/Gagal untuk mengembalikan saldo."
        actions={<Btn onClick={() => void load()}><RefreshCw className="h-3.5 w-3.5" />Muat ulang</Btn>} />
      <div className="grid grid-cols-2 gap-3">
        {(["pending_review", "processing"] as const).map((s) => { const t = data?.totals.find((x) => x.status === s); return <Card key={s}><Label>{LABEL[s].toUpperCase()}</Label><div className="mt-2 text-[22px] font-semibold tabular-nums">{t?.n ?? 0} <span className="text-[13px] font-normal text-[#666672]">· {rupiah(Number(t?.net ?? 0))}</span></div></Card>; })}
      </div>
      <div className="flex flex-wrap gap-1.5">{FILTERS.map(([k, l]) => <Btn key={k} size="sm" variant={status === k ? "primary" : "outline"} aria-pressed={status === k} onClick={() => setStatus(k)}>{l}</Btn>)}</div>
      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {!data && !error ? <Loading /> : data && data.items.length === 0 ? <EmptyBlock title="Tidak ada permintaan" /> : (
        <div className="space-y-3">
          {data?.items.map((w) => (
            <Card key={w.request_id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><StatusTag color={COLOR[w.status] ?? "#666672"}>{LABEL[w.status] ?? w.status}</StatusTag><span className="text-[12px] text-[#666672]">{dateTime(w.created_at)}</span></div>
                  <div className="mt-1 text-[14px] font-semibold text-[#111114]">{w.customer_name || "Customer"} <span className="font-normal text-[#666672]">{w.customer_email}</span></div>
                  <div className="mt-2 text-[13px] text-[#111114]">{w.bank_name} · <b className="tabular-nums">{w.account_number}</b> · a.n. {w.account_name}</div>
                  <div className="mt-1 text-[12px] text-[#666672]">Estimasi tiba {dateOnly(w.eta_from)} – {dateOnly(w.eta_to)}{w.bank_reference ? ` · Ref ${w.bank_reference}` : ""}{w.rejection_reason ? ` · ${w.rejection_reason}` : ""}</div>
                </div>
                <div className="text-right"><Label>TRANSFER</Label><div className="text-[20px] font-semibold tabular-nums">{rupiah(Number(w.net_amount))}</div><div className="text-[11px] text-[#666672]">{rupiah(Number(w.amount))} − biaya {rupiah(Number(w.fee))}</div></div>
              </div>
              {(w.status === "pending_review" || w.status === "processing") && (
                <div className="mt-3 flex flex-wrap gap-2 border-t border-[#e4e4e8] pt-3">
                  {w.status === "pending_review" && <Btn size="sm" disabled={busy === w.request_id} onClick={() => void act(w.request_id, "process")}>Mulai proses</Btn>}
                  {w.status === "processing" && <Btn size="sm" variant="primary" disabled={busy === w.request_id} onClick={() => void act(w.request_id, "paid")}>Tandai selesai</Btn>}
                  <Btn size="sm" disabled={busy === w.request_id} onClick={() => void act(w.request_id, w.status === "processing" ? "fail" : "reject")}>{w.status === "processing" ? "Gagal, kembalikan saldo" : "Tolak"}</Btn>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </Page>
  );
}
