import { invokeEdgeFunction } from "@/lib/api-helper";

export type LoyaltyRewardKind = "percent_discount" | "free_product";

export type LoyaltyReward = {
	id: string;
	cardNo: number;
	milestone: 5 | 10;
	kind: LoyaltyRewardKind;
	label: string;
	percent: number | null;
	maxDiscountAmount: number | null;
	productId: string | null;
	productName: string | null;
	status: "available" | "used" | "expired";
	expiresAt: string;
	/** false = hadiah baru yang belum pernah diungkap lewat animasi. */
	revealed: boolean;
};

export type LoyaltyStamp = { position: number; day: string; seen: boolean };

export type LoyaltyCard = {
	enabled: boolean;
	minOrderAmount: number;
	maxDiscountPercent: number;
	cardNo: number;
	totalStamps: number;
	stamps: LoyaltyStamp[];
	todayStamped: boolean;
	rewards: LoyaltyReward[];
};

/** Batas diskon persen; server menolak lebih dari ini. */
export const LOYALTY_MAX_PERCENT = 20;
export const LOYALTY_SELECTED_KEY = "djiwa-loyalty-selected";

export async function fetchLoyaltyCard(sourceId: string, email: string): Promise<LoyaltyCard> {
	const res = await invokeEdgeFunction<{ card: LoyaltyCard }>("customer-loyalty", { action: "get", sourceId, email });
	return res.card;
}

export async function markLoyaltySeen(sourceId: string, email: string): Promise<LoyaltyCard> {
	const res = await invokeEdgeFunction<{ card: LoyaltyCard }>("customer-loyalty", { action: "seen", sourceId, email });
	return res.card;
}

type CartLine = { productId: string; price: number; quantity: number };

/**
 * Nilai potongan sebuah hadiah untuk keranjang ini. Diskon persen dibatasi persen hadiah, batas rupiah
 * hadiah, dan 20% subtotal. Produk gratis memotong harga satu porsi produk itu bila ada di keranjang.
 * Server memeriksa ulang batas yang sama saat pesanan dibuat.
 */
export function computeLoyaltyDiscount(reward: LoyaltyReward | null | undefined, cart: CartLine[], productSubtotal: number): number {
	if (!reward || reward.status !== "available") return 0;
	if (reward.kind === "percent_discount") {
		const percent = Math.min(reward.percent ?? 0, LOYALTY_MAX_PERCENT);
		const byPercent = Math.floor((productSubtotal * percent) / 100);
		return Math.max(0, Math.min(byPercent, reward.maxDiscountAmount ?? byPercent));
	}
	const line = cart.find((item) => item.productId === reward.productId && item.quantity > 0);
	return line ? Math.max(0, Math.round(line.price)) : 0;
}

export function rewardTitle(reward: LoyaltyReward) {
	return reward.kind === "free_product" && reward.productName ? `Gratis ${reward.productName}` : reward.label;
}

export function rewardHint(reward: LoyaltyReward) {
	if (reward.kind === "free_product") return "1 porsi, produk harus ada di keranjang";
	const cap = reward.maxDiscountAmount ? `, maks. Rp${reward.maxDiscountAmount.toLocaleString("id-ID")}` : "";
	return `Dari subtotal menu${cap}`;
}
