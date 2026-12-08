/** Notifikasi otomatis untuk pergerakan saldo Djiwa Pay.
 *  Buku besar dompet ada di database auth (pos.*), jadi worker ini membacanya lewat AUTH_DATABASE_URL dan
 *  mengirim kabar yang sama seperti yang tampil di riwayat. Langkah internal (hold, capture, release) tidak dikabarkan. */
import { notifyUser, type PushPayload } from "./push.js";
import type { Sender } from "./push.js";

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };
type Move = { tone: PushPayload["tone"]; label: string; sign: "+" | "−" | "⇄"; title: string };

/** Yang berarti bagi orangnya. */
export const WALLET_MOVES: Record<string, Move> = {
  topup_completed: { tone: "in", label: "Isi saldo", sign: "+", title: "Saldo masuk" },
  refund: { tone: "in", label: "Pengembalian dana", sign: "+", title: "Dana kembali" },
  manual_credit: { tone: "in", label: "Saldo Djiwa Pay", sign: "+", title: "Saldo bertambah" },
  manual_debit: { tone: "out", label: "Saldo Djiwa Pay", sign: "−", title: "Saldo berkurang" },
  adjustment: { tone: "move", label: "Penyesuaian saldo", sign: "⇄", title: "Saldo disesuaikan" },
  transaction_reward: { tone: "in", label: "Reward transaksi", sign: "+", title: "Reward masuk" },
  order_debit: { tone: "out", label: "Pembayaran pesanan", sign: "−", title: "Pesanan dibayar" },
  transfer_in: { tone: "in", label: "Transfer masuk", sign: "+", title: "Transfer masuk" },
  transfer_out: { tone: "out", label: "Transfer keluar", sign: "−", title: "Transfer terkirim" },
};

/** One tick: every completed movement in the last window that the person has not been told about yet. */
export async function runWalletWatch(d: { ledger: Db; db: Db; minutes?: number; send?: Sender }): Promise<number> {
  const rows = (await d.ledger.query(
    "select id, customer_id, amount, direction, transaction_type, note, created_at from pos.customer_wallet_ledger where status = 'completed' and created_at > now() - ($1 * interval '1 minute') order by id",
    [d.minutes ?? 30],
  )).rows;
  let sent = 0;
  for (const r of rows) {
    const move = WALLET_MOVES[String(r.transaction_type)];
    if (!move) continue;
    if (String(r.direction) === "credit" && move.sign === "−") continue;   // direction wins over the label if they ever disagree
    if (String(r.direction) === "debit" && move.sign === "+") continue;
    const amount = Math.round(Number(r.amount)) || 0;
    const note = String(r.note ?? "").trim().slice(0, 80);
    sent += await notifyUser(d.db, String(r.customer_id), {
      id: `wallet-${r.id}`, topic: "transaksi", tone: move.tone, label: move.label, title: move.title,
      message: note || "Saldo Djiwa Pay kamu berubah.", amount, sign: move.sign, route: "/riwayat",
      at: new Date(r.created_at).toISOString(),
    }, d.send);
  }
  return sent;
}
