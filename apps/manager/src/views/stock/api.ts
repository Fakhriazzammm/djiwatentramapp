import { api } from "../../lib/api";
import type { StockItem } from "../../lib/api";
import type { StockState } from "./model";

export type Candidate = { id: string; name: string; sku: string; categoryCode: string; uses: number };
export type ArchivedRow = Candidate & { reason: string | null; by: string | null; at: string };
export type Cleanup = { noReceipt: Candidate[]; twins: Candidate[][]; archived: ArchivedRow[] };
export type ItemPatch = { inventoryId: string; name?: string; brand?: string; unit?: string; packUnit?: string; packSize?: number | null; quantity?: number };

export const saveStock = (body: StockState & { inventoryId: string; unit: string; expectedUpdatedAt: number | null }) =>
  api<{ item: { updatedAt: number } }>("/api/manager/stock/save", { method: "POST", body });
export const updateItem = (body: ItemPatch) => api<{ item: unknown }>("/api/manager/stock/item", { method: "POST", body });
export const fetchCleanup = () => api<Cleanup>("/api/manager/stock/cleanup");
export const archiveItems = (ids: string[], reason: string) => api<{ archived: number; locked: number }>("/api/manager/stock/archive", { method: "POST", body: { ids, reason } });
export const restoreItems = (ids: string[]) => api<{ restored: number }>("/api/manager/stock/restore", { method: "POST", body: { ids } });
export const deleteItem = (id: string) => api<{ name: string }>("/api/manager/stock/delete", { method: "POST", body: { id } });
export type ReceiptMaterial = { inventoryId: string; name: string; brand: string | null; unit: string; quantity: number | null; status: string };
export type ReceiptItem = { linkId: string; rawName: string; quantity: number | null; unit: string | null; merchant: string | null; status: "pending" | "confirmed" | "ignored"; material: ReceiptMaterial | null; options: ReceiptMaterial[]; picked: string | null; add: number | null; base: number | null };
export const fetchReceipts = () => api<{ pending: number; items: ReceiptItem[] }>("/api/manager/receipts");
export const searchMaterials = (q: string) => api<{ options: ReceiptMaterial[] }>(`/api/manager/receipts?q=${encodeURIComponent(q)}`);
export const receiptAction = (linkId: string, action: string, input: Record<string, unknown> = {}) => api<{ item: ReceiptItem }>("/api/manager/receipts/action", { method: "POST", body: { linkId, action, input } });
export type StockOption = { value: string; count: number; builtin: boolean };
export type StockOptions = { brands: StockOption[]; units: StockOption[] };
export const fetchOptions = () => api<StockOptions>("/api/manager/stock/options");
export const saveOption = (kind: "brand" | "unit", from: string | null, to: string) => api<StockOptions>("/api/manager/stock/options", { method: "POST", body: { kind, from, to } });
export type { StockItem };
