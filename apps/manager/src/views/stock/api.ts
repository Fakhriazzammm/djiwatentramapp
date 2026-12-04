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
export type { StockItem };
