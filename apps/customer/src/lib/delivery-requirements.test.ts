import { getMissingDeliveryRequirements } from "./delivery-requirements";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

describe("getMissingDeliveryRequirements", () => {
	const ok = { address: "Jl. Bojong Tengah No. 34, Tasikmalaya", hasLocation: true, postalCode: "46133", recipientName: "Budi", phone: "081234567890" };
	it("kosong bila semua data lengkap", () => expect(getMissingDeliveryRequirements(ok).length).toBe(0));
	it("melaporkan semua yang kurang", () => {
		const keys = getMissingDeliveryRequirements({ address: "", hasLocation: false, postalCode: "", recipientName: " ", phone: "08" }).map((item) => item.key);
		expect(keys.join(",")).toBe("address,location,postalCode,name,phone");
	});
	it("menolak kode pos bukan 5 digit", () => expect(getMissingDeliveryRequirements({ ...ok, postalCode: "4613" }).map((i) => i.key).join(",")).toBe("postalCode"));
});
