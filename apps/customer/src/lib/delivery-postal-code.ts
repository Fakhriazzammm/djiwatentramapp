/**
 * Kode pos pengantaran bisa berasal dari beberapa sumber: titik lokasi yang dipilih,
 * isian alamat, profil pelanggan, atau angka lima digit di dalam teks alamat.
 *
 * Ambil kandidat valid pertama. Rantai `??` biasa berhenti pada string kosong, sehingga
 * nilai kosong dari satu sumber (mis. Nominatim tidak mengembalikan postcode) menutupi
 * sumber lain yang sebenarnya lengkap dan membuat tarif kurir tidak pernah diminta.
 */
export function resolveDeliveryPostalCode(candidates: ReadonlyArray<string | null | undefined>): string {
	for (const candidate of candidates) {
		const digits = String(candidate ?? "").replace(/\D/g, "");
		if (/^\d{5}$/.test(digits)) return digits;
	}
	return "";
}
