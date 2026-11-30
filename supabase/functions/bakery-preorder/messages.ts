// Pesan Telegram Djuni Bakery. Teks polos (tanpa parse_mode) supaya catatan pelanggan tidak bisa menyisipkan markup.
// Pengirim: bot supervisor Kaelis (TELEGRAM_SUPERVISOR_BOT_TOKEN), administrator di grup [Transaksi] dan [Stock Pastry].

export type OutboxEvent = { event_type: string; payload: Record<string, unknown> };
export type TelegramTarget = "transaction" | "stock";
export type TelegramMessage = { texts: Partial<Record<TelegramTarget, string>> };

const rupiah = (value: unknown) => `Rp${Number(value || 0).toLocaleString("id-ID")}`;
const num = (value: unknown) => Number(value || 0);
const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const HEADER = "DJUNI BAKERY";

export function formatServiceDate(value: unknown): string {
  const raw = str(value);
  if (!raw) return "-";
  const date = new Date(`${raw.slice(0, 10)}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" }).format(date);
}

type Item = { name?: unknown; qty?: unknown };
function itemLines(items: unknown): string[] {
  return (Array.isArray(items) ? (items as Item[]) : []).map((item) => `- ${str(item.name)} × ${num(item.qty)} loyang`);
}

export function buildTelegramMessage(event: OutboxEvent): TelegramMessage | null {
  const p = event.payload ?? {};
  switch (event.event_type) {
    case "order_paid": {
      const delivery = str(p.fulfillment) === "delivery";
      const method = str(p.paymentMethod) === "wallet" ? "Djiwa Pay" : "Mayar";
      const base = [`Tanggal: ${formatServiceDate(p.serviceDate)} · ${str(p.slot)}`, delivery ? "Jenis: Diantar kurir" : "Jenis: Ambil di toko"];
      const transaction = [
        `${HEADER} · Pesanan baru lunas`,
        `No: ${str(p.orderNo)}`,
        `Pelanggan: ${str(p.customerName) || "-"}${p.isGuest === true ? " (tamu)" : ""}`,
        `Email: ${str(p.customerEmail) || "-"}`,
        `WhatsApp: ${str(p.recipientPhone) || "-"}`,
        ...base,
        ...(delivery ? [`Penerima: ${str(p.recipientName)} · ${str(p.recipientPhone) || "-"}`, `Alamat: ${str(p.address) || "-"}`] : []),
        ...(str(p.note) ? [`Catatan: ${str(p.note)}`] : []),
        "Pesanan:", ...itemLines(p.items),
        `Subtotal ${rupiah(p.subtotal)}${num(p.deliveryFee) > 0 ? ` + ongkir ${rupiah(p.deliveryFee)}` : ""}`,
        `Total ${rupiah(p.total)} (${method})`,
        `Kuota tanggal itu: ${num(p.usedAfter)}/${num(p.quota)} loyang`,
      ];
      const stock = [
        `${HEADER} · Pre-order masuk`,
        `No: ${str(p.orderNo)}`,
        ...base,
        "Yang harus dibuat:", ...itemLines(p.items),
        `Terpesan tanggal itu: ${num(p.usedAfter)} dari ${num(p.quota)} loyang (sisa ${Math.max(0, num(p.quota) - num(p.usedAfter))})`,
      ];
      if (str(p.note)) stock.push(`Catatan: ${str(p.note)}`);
      // Dua pesan berbeda: transaksi memuat uang dan alamat, stok hanya yang perlu dibuat.
      return { texts: { transaction: transaction.join("\n"), stock: stock.join("\n") } };
    }
    case "merch_order_paid": {
      // Merchandise pre-order (app customer). Hanya ke grup [Transaksi].
      const delivery = str(p.fulfillment) === "delivery";
      const method = str(p.paymentMethod) === "wallet" ? "Djiwa Pay" : "Mayar";
      const lines = (Array.isArray(p.items) ? (p.items as Item[]) : []).map((item) => `- ${str(item.name)} × ${num(item.qty)}`);
      return { texts: { transaction: [
        "MERCHANDISE · Pre-order lunas",
        `No: ${str(p.orderNo)}`,
        `Pelanggan: ${str(p.customerName) || "-"}${p.isGuest === true ? " (tamu)" : ""}`,
        `Email: ${str(p.customerEmail) || "-"}`,
        `WhatsApp: ${str(p.recipientPhone) || "-"}`,
        `Siap: ${formatServiceDate(p.readyDate)} (pre-order 7 hari)`,
        delivery ? "Jenis: Diantar kurir" : "Jenis: Ambil di toko",
        ...(delivery ? [`Penerima: ${str(p.recipientName)} · ${str(p.recipientPhone) || "-"}`, `Alamat: ${str(p.address) || "-"}`] : []),
        "Pesanan:", ...lines,
        ...(str(p.note) ? [`Catatan: ${str(p.note)}`] : []),
        `Subtotal ${rupiah(p.subtotal)}${num(p.deliveryFee) > 0 ? ` + ongkir ${rupiah(p.deliveryFee)}` : ""}`,
        `Total ${rupiah(p.total)} (${method})`,
      ].join("\n") } };
    }
    case "quota_full":
      return { texts: { stock: [`${HEADER} · Kuota penuh`, `${formatServiceDate(p.serviceDate)}: ${num(p.used)}/${num(p.quota)} loyang. Tidak ada pesanan baru untuk tanggal ini.`].join("\n") } };
    case "daily_production":
    case "today_production": {
      const title = event.event_type === "daily_production" ? "Daftar produksi BESOK" : "Pengingat produksi HARI INI";
      return { texts: { stock: [`${HEADER} · ${title}`, formatServiceDate(p.serviceDate), `${num(p.loyang)} loyang dari ${num(p.orders)} pesanan (kuota ${num(p.quota)})`, ...itemLines(p.items)].join("\n") } };
    }
    case "order_cancelled": {
      const body = [`${HEADER} · Pesanan dibatalkan`, `No: ${str(p.orderNo)}`, `${formatServiceDate(p.serviceDate)} · ${num(p.loyang)} loyang · ${rupiah(p.total)}`, `Oleh: ${str(p.by) || "staff"}`, "Pengembalian dana diproses manual oleh admin."].join("\n");
      return { texts: { transaction: body, stock: body } };
    }
    case "test": {
      const body = `${HEADER} · Tes koneksi Telegram berhasil.`;
      return { texts: { transaction: body, stock: body } };
    }
    default:
      return null;
  }
}

