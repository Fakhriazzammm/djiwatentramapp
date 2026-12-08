import { isMerchandiseStorefront, storefrontOrderStart } from "@/lib/storefront-channel";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const orderSearchSchema = z.object({
	step: z
		.enum(["table", "address", "party", "refill", "menu", "shipping", "review", "payment", "receipt"])
		.optional()
		.default(storefrontOrderStart),
	orderId: z.string().optional(),
	productSourceId: z.string().optional(),
	runRewardId: z.string().uuid().optional(),
	table: z.preprocess(
		(value) => (value === undefined || value === null ? value : String(value)),
		z.string().optional(),
	),
});

/** Merchandise storefronts skip the table step: checkout becomes the address step, and the table flow becomes the menu. */
const merchandiseStep = (step: unknown) => {
	if (step === "checkout") return "address";
	if (step === "table" || step === "party" || step === "refill") return "menu";
	return step;
};

export const Route = createFileRoute("/$username/order")({
	validateSearch: (search: Record<string, unknown>) =>
		orderSearchSchema.parse(isMerchandiseStorefront ? { ...search, step: merchandiseStep(search.step) } : search),
});
