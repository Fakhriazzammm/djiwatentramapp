import { resolveDeliveryPostalCode } from "./delivery-postal-code";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

describe("resolveDeliveryPostalCode", () => {
	it("melewati nilai kosong dan memakai kode pos profil", () => {
		expect(resolveDeliveryPostalCode([undefined, "", "46133"])).toBe("46133");
	});

	it("memakai angka lima digit di teks alamat bila kolom kode pos kosong", () => {
		expect(resolveDeliveryPostalCode([undefined, "", null, "Jalan Asrama Nyantong, Tasikmalaya, 46115"])).toBe("46115");
	});

	it("mengabaikan kandidat yang bukan lima digit", () => {
		expect(resolveDeliveryPostalCode(["1234", "12/07", "46A33"])).toBe("");
	});

	it("mengembalikan string kosong saat tidak ada kandidat valid", () => {
		expect(resolveDeliveryPostalCode([undefined, null, ""])).toBe("");
	});
});
