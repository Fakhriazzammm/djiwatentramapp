// Logika murni Djuni Bakery (pre-order pastry per loyang), tanpa jaringan supaya mudah diuji.

export type BakeryCategory = "Brownies" | "Banana Bread";
export type BakeryDay = { date: string; quota: number; used: number; closed: boolean; reason: string | null };
export type BakeryProduct = { productId: string; category: BakeryCategory; name: string; sizeLabel: string; pieces: number; price: number };
export type BakeryFulfillment = "pickup" | "delivery";
export type BakeryStatus = "pending" | "paid" | "preparing" | "ready" | "completed" | "expired" | "cancelled";

export type BakeryOrder = {
  orderId: string;
  orderNo: string;
  status: BakeryStatus;
  serviceDate: string;
  fulfillment: BakeryFulfillment;
  slot: string;
  recipientName: string;
  recipientPhone: string | null;
  customerEmail?: string | null;
  isGuest?: boolean;
  address: string | null;
  note: string | null;
  subtotal: number;
  deliveryFee: number;
  total: number;
  loyang: number;
  paymentMethod: "mayar" | "wallet";
  invoiceUrl: string | null;
  reservedUntil: string;
  createdAt: string;
  paidAt: string | null;
  items: Array<{ productId: string; name: string; category: string; unitPrice: number; qty: number }>;
};

export type BakeryOverview =
  | { enabled: false }
  | {
      enabled: true;
      today: string;
      minLeadDays: number;
      maxAheadDays: number;
      courierFee: number;
      slots: string[];
      holdMinutes: number;
      days: BakeryDay[];
      products: BakeryProduct[];
      mine: BakeryOrder[];
    };

export type DayState = "ok" | "low" | "full" | "closed" | "off";
export type Cart = Record<string, number>;

/** Peringatan "sisa sedikit" mulai di angka ini. */
export const LOW_QUOTA = 3;

export const remaining = (day: Pick<BakeryDay, "quota" | "used">) => Math.max(0, day.quota - day.used);

export function dayState(day: BakeryDay | undefined): DayState {
  if (!day) return "off";
  if (day.closed) return "closed";
  const left = remaining(day);
  if (left <= 0) return "full";
  return left <= LOW_QUOTA ? "low" : "ok";
}

export const isSelectable = (state: DayState) => state === "ok" || state === "low";

export type MonthCell = { date: string | null; day: number | null };

/** Kisi bulan dengan Senin sebagai hari pertama. `month` berbasis 0 (0 = Januari). */
export function buildMonthGrid(year: number, month: number): MonthCell[] {
  const lead = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const total = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: MonthCell[] = Array.from({ length: lead }, () => ({ date: null, day: null }));
  for (let d = 1; d <= total; d += 1) cells.push({ date: `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`, day: d });
  return cells;
}

export const cartQuantity = (cart: Cart) => Object.values(cart).reduce((sum, qty) => sum + Math.max(0, qty), 0);

export function cartSubtotal(cart: Cart, products: BakeryProduct[]) {
  return products.reduce((sum, product) => sum + product.price * Math.max(0, cart[product.productId] ?? 0), 0);
}

export const orderTotal = (subtotal: number, fulfillment: BakeryFulfillment, courierFee: number) => subtotal + (fulfillment === "delivery" ? courierFee : 0);

export function cartItems(cart: Cart) {
  return Object.entries(cart).filter(([, qty]) => qty > 0).map(([productId, qty]) => ({ productId, qty }));
}

export const formatRupiah = (value: number) => `Rp${Math.round(value).toLocaleString("id-ID")}`;

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const MONTHS_LONG = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const WEEKDAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

export function parseDate(value: string) {
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}
export const formatDateLong = (value: string) => { const d = parseDate(value); return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
export const formatDateShort = (value: string) => { const d = parseDate(value); return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]}`; };
export const monthLabel = (year: number, month: number) => `${MONTHS_LONG[month]} ${year}`;

/** Bulan-bulan yang berisi tanggal yang bisa dipesan, berurutan, tanpa duplikat. */
export function monthsCovered(days: BakeryDay[]): Array<[number, number]> {
  const seen = new Set<string>();
  const out: Array<[number, number]> = [];
  for (const day of days) {
    const d = parseDate(day.date);
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
    if (!seen.has(key)) { seen.add(key); out.push([d.getUTCFullYear(), d.getUTCMonth()]); }
  }
  return out;
}

/** Tanggal terdekat sesudah `after` yang masih bisa dipilih, paling banyak `limit`. */
export function nearestAvailable(days: BakeryDay[], after: string, limit = 3): BakeryDay[] {
  return days.filter((day) => day.date > after && isSelectable(dayState(day))).slice(0, limit);
}

export const ORDER_STEPS: Array<{ status: BakeryStatus; title: (f: BakeryFulfillment) => string; hint: (f: BakeryFulfillment) => string }> = [
  { status: "paid", title: () => "Pesanan dibayar", hint: () => "Kuota tanggal sudah dikunci" },
  { status: "preparing", title: () => "Sedang dibuat", hint: () => "Pastry chef memanggang pesananmu" },
  { status: "ready", title: (f) => (f === "pickup" ? "Siap diambil" : "Siap dikirim"), hint: (f) => (f === "pickup" ? "Ambil di kasir dengan nomor pesanan" : "Kurir membawa pesananmu") },
  { status: "completed", title: () => "Selesai", hint: () => "Selamat menikmati" },
];

/** Indeks langkah yang sedang berjalan (0 sampai 3); -1 bila belum dibayar atau dibatalkan. */
export function stepIndexOf(status: BakeryStatus): number {
  return ORDER_STEPS.findIndex((step) => step.status === status);
}

/** Kunci idempotensi stabil untuk isi keranjang yang sama, supaya klik ganda tidak membuat dua pesanan. */
export function orderSignature(input: { date: string; cart: Cart; fulfillment: BakeryFulfillment; slot: string; method: string; name: string; phone: string; address: string }) {
  const items = Object.entries(input.cart).filter(([, q]) => q > 0).sort(([a], [b]) => a.localeCompare(b)).map(([id, q]) => `${id}:${q}`).join(",");
  return [input.date, items, input.fulfillment, input.slot, input.method, input.name.trim(), input.phone.trim(), input.address.trim()].join("|");
}

export function validDeliveryContact(name: string, phone: string, address: string) {
  return name.trim().length > 0 && phone.replace(/\D/g, "").length >= 9 && address.trim().length > 0;
}

export function validEmail(email: string) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
}

/** Data pemesan lengkap: nama, email, WhatsApp; alamat wajib bila diantar. */
export function validContact(input: { name: string; email: string; phone: string; address: string; fulfillment: BakeryFulfillment }) {
  return input.name.trim().length > 0 && validEmail(input.email) && input.phone.replace(/\D/g, "").length >= 9
    && (input.fulfillment !== "delivery" || input.address.trim().length > 0);
}
