/** Pengingat tagihan rutin: sekali sehari pada pagi/siang WIB, untuk tagihan yang jatuh tempo hari ini atau besok. */
import { notifyUser, type PushPayload } from "./push.js";
import type { Sender } from "./push.js";

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };
const WIB_MS = 7 * 3600_000;
const OPEN_HOUR = 8, CLOSE_HOUR = 20;   // a reminder belongs to the day, never to the night

const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/** One tick: bills due today or tomorrow, still unpaid this month, once per day per bill. */
export async function runBillReminders(d: { db: Db; now?: Date; send?: Sender }): Promise<number> {
  const now = d.now ?? new Date();
  const wib = new Date(now.getTime() + WIB_MS);
  const hour = wib.getUTCHours();
  if (hour < OPEN_HOUR || hour > CLOSE_HOUR) return 0;
  const todayAt = new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate()));
  const tomorrowAt = new Date(todayAt.getTime() + 86400_000);
  const rows = (await d.db.query("select user_id, id, name, amount, day, paid from finance.bills where day = any($1::int[])", [[todayAt.getUTCDate(), tomorrowAt.getUTCDate()]])).rows;
  let sent = 0;
  for (const b of rows) {
    const isToday = Number(b.day) === todayAt.getUTCDate();
    const dueAt = isToday ? todayAt : tomorrowAt;
    const month = monthKey(dueAt);
    if (Array.isArray(b.paid) && b.paid.map(String).includes(month)) continue;   // already paid for that month
    const amount = Math.round(Number(b.amount)) || 0;
    const name = String(b.name).slice(0, 40);
    sent += await notifyUser(d.db, String(b.user_id), {
      id: `bill-${b.id}-${isToday ? "today" : "soon"}-${month}`, topic: "tagihan", tone: "warn", label: "Pengingat tagihan",
      title: isToday ? `${name} jatuh tempo hari ini` : `Besok: ${name}`,
      message: isToday ? "Siapkan dananya, atau tandai sudah dibayar setelah membayar." : "Tagihan ini jatuh tempo besok.",
      amount, route: "/kalender", at: now.toISOString(),
    } as PushPayload, d.send);
  }
  return sent;
}
