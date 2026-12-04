import { api } from "../../lib/api";
import type { StockItem } from "../../lib/api";

export type Candidate = { id: string; name: string; sku: string; categoryCode: string; uses: number };
export type ArchivedRow = Candidate & { reason: string | null; by: string | null; at: string };
export type Cleanup = { noReceipt: Candidate[]; twins: Candidate[][]; archived: ArchivedRow[] };
export type SaveItem = { inventoryId: string; mode: "count" | "availability"; quantity?: number; status?: string; level?: string; unit: string };

export const fetchCleanup = () => api<Cleanup>("/api/manager/stock/cleanup");
export const saveBatch = (items: SaveItem[]) => api<{ saved: number }>("/api/manager/stock/batch", { method: "POST", body: { items } });
export const archiveItems = (ids: string[], reason: string) => api<{ archived: number; locked: number }>("/api/manager/stock/archive", { method: "POST", body: { ids, reason } });
export const restoreItems = (ids: string[]) => api<{ restored: number }>("/api/manager/stock/restore", { method: "POST", body: { ids } });
export const deleteItem = (id: string) => api<{ name: string }>("/api/manager/stock/delete", { method: "POST", body: { id } });
export type { StockItem };
