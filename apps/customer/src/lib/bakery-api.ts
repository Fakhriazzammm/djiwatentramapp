import { invokeEdgeFunction } from "@/lib/api-helper";
import type { BakeryFulfillment, BakeryOrder, BakeryOverview } from "@/lib/bakery-logic";

type Identity = { sourceId?: string | null; email?: string | null; guestToken?: string | null };
type Wrapped<T> = { result?: T };

export async function fetchBakery(identity: Identity): Promise<BakeryOverview> {
  const response = await invokeEdgeFunction<Wrapped<BakeryOverview>>("bakery-preorder", { action: "overview", sourceId: identity.sourceId ?? "", email: identity.email ?? "" });
  return response.result ?? { enabled: false };
}

export type CreateBakeryOrderInput = Identity & {
  serviceDate: string;
  items: Array<{ productId: string; qty: number }>;
  fulfillment: BakeryFulfillment;
  slot: string;
  recipientName: string;
  recipientPhone: string;
  address: string;
  note: string;
  paymentMethod: "mayar" | "wallet";
  idempotencyKey: string;
  returnUrl: string;
  /** Email pemesan (wajib untuk semua, termasuk tamu). */
  contactEmail: string;
  /** Token acak milik tamu; hanya dikirim bila belum masuk. */
  guestToken?: string;
};

export type CreatedBakeryOrder = { orderId: string; status: string; paymentMethod: "mayar" | "wallet"; invoiceUrl?: string; total: number };

export async function createBakeryOrder(input: CreateBakeryOrderInput): Promise<CreatedBakeryOrder> {
  const response = await invokeEdgeFunction<Wrapped<CreatedBakeryOrder>>("bakery-preorder", { action: "create-order", ...input });
  if (!response.result?.orderId) throw new Error("Pesanan belum tersimpan. Silakan coba lagi.");
  return response.result;
}

export async function fetchBakeryOrder(identity: Identity & { orderId: string }): Promise<Partial<BakeryOrder>> {
  const response = await invokeEdgeFunction<Wrapped<Partial<BakeryOrder>>>("bakery-preorder", { action: "status", ...identity });
  return response.result ?? {};
}

export async function cancelBakeryPending(identity: Identity & { orderId: string }) {
  await invokeEdgeFunction("bakery-preorder", { action: "cancel-pending", ...identity });
}
