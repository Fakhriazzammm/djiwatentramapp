import { hasValidCustomerPhone } from "@/lib/customer-profile-completeness";

export type DeliveryRequirementKey = "address" | "location" | "postalCode" | "name" | "phone";
export type DeliveryRequirement = { key: DeliveryRequirementKey; message: string };

/** Data minimum agar kurir bisa dipesan: alamat, titik lokasi, kode pos, nama dan WhatsApp penerima. */
export function getMissingDeliveryRequirements(input: {
	address?: string | null;
	hasLocation: boolean;
	postalCode?: string | null;
	recipientName?: string | null;
	phone?: string | null;
}): DeliveryRequirement[] {
	const missing: DeliveryRequirement[] = [];
	if (String(input.address ?? "").trim().length < 10) missing.push({ key: "address", message: "Alamat lengkap (jalan, nomor, kecamatan, kota)" });
	if (!input.hasLocation) missing.push({ key: "location", message: "Titik lokasi pengantaran di peta" });
	if (!/^\d{5}$/.test(String(input.postalCode ?? ""))) missing.push({ key: "postalCode", message: "Kode pos 5 digit" });
	if (!String(input.recipientName ?? "").trim()) missing.push({ key: "name", message: "Nama penerima" });
	if (!hasValidCustomerPhone(input.phone)) missing.push({ key: "phone", message: "Nomor WhatsApp penerima (min. 10 digit)" });
	return missing;
}
