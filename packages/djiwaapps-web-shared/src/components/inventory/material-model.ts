export const PACK_UNITS = ["dus", "karton", "pack", "box", "karung", "tray", "ikat"];

/** Konversi jumlah saat satuan diganti memakai isi kemasan. null = tidak bisa dihitung otomatis. */
export function convertQty(qty: number, from: string, to: string, packUnit: string, packSize: number): number | null {
	if (from === to) return qty;
	if (!packUnit || !(packSize > 1)) return null;
	if (from === packUnit) return qty * packSize;
	if (to === packUnit) return qty % packSize === 0 ? qty / packSize : null;
	return null;
}
