import { invokeEdgeFunction } from "@/lib/api-helper";

export type MerchFulfillment = "pickup" | "delivery";
export type MerchStatus = "pending" | "paid" | "ready" | "completed" | "expired" | "cancelled";
export type MerchProduct = { productId: string; name: string; description: string | null; price: number; imageUrl: string | null; maxPerOrder: number };
export type MerchOrder = {
  orderId: string; orderNo: string; status: MerchStatus; fulfillment: MerchFulfillment; recipientName: string; recipientPhone: string;
  address: string | null; note: string | null; customerEmail: string; isGuest: boolean; subtotal: number; deliveryFee: number; total: number;
  qty: number; leadDays: number; readyDate: string; paymentMethod: "mayar" | "wallet"; invoiceUrl: string | null; createdAt: string; paidAt: string | null;
  items: Array<{ productId: string; name: string; unitPrice: number; qty: number }>;
};
export type MerchOverview =
  | { enabled: false }
  | { enabled: true; today: string; leadDays: number; readyDate: string; courierFee: number; holdMinutes: number; products: MerchProduct[]; mine: MerchOrder[] };

type Identity = { sourceId?: string | null; email?: string | null; guestToken?: string | null };
type Wrapped<T> = { result?: T };

export async function fetchMerch(identity: Identity): Promise<MerchOverview> {
  const response = await invokeEdgeFunction<Wrapped<MerchOverview>>("merch-preorder", { action: "overview", sourceId: identity.sourceId ?? "", email: identity.email ?? "" });
  return response.result ?? { enabled: false };
}

export type CreateMerchOrderInput = Identity & {
  items: Array<{ productId: string; qty: number }>;
  fulfillment: MerchFulfillment;
  recipientName: string;
  recipientPhone: string;
  contactEmail: string;
  address: string;
  note: string;
  paymentMethod: "mayar" | "wallet";
  idempotencyKey: string;
  returnUrl: string;
};

export type CreatedMerchOrder = { orderId: string; status: string; paymentMethod: "mayar" | "wallet"; invoiceUrl?: string; total: number };

export async function createMerchOrder(input: CreateMerchOrderInput): Promise<CreatedMerchOrder> {
  const response = await invokeEdgeFunction<Wrapped<CreatedMerchOrder>>("merch-preorder", { action: "create-order", ...input });
  if (!response.result?.orderId) throw new Error("Pesanan belum tersimpan. Silakan coba lagi.");
  return response.result;
}

export async function fetchMerchOrder(identity: Identity & { orderId: string }): Promise<Partial<MerchOrder>> {
  const response = await invokeEdgeFunction<Wrapped<Partial<MerchOrder>>>("merch-preorder", { action: "status", ...identity });
  return response.result ?? {};
}

export const merchRupiah = (value: number) => `Rp${Math.round(value).toLocaleString("id-ID")}`;
export function merchDate(value: string) {
  const d = new Date(`${value.slice(0, 10)}T00:00:00+07:00`);
  return Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" }).format(d);
}
export const validMerchContact = (c: { name: string; email: string; phone: string; address: string; fulfillment: MerchFulfillment }) =>
  c.name.trim().length > 0 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email.trim()) && c.phone.replace(/\D/g, "").length >= 9 && (c.fulfillment !== "delivery" || c.address.trim().length > 0);
