export const MERCHANDISE_BRAND_SLUG = "merchandise";
export const isMerchandiseStorefront = import.meta.env.VITE_STOREFRONT_CHANNEL === MERCHANDISE_BRAND_SLUG;
export const storefrontBrandSlug = isMerchandiseStorefront
	? MERCHANDISE_BRAND_SLUG
	: import.meta.env.VITE_BRAND_SLUG || "djiwatentram";
export const storefrontBrandName = isMerchandiseStorefront
	? "Djiwa Merchandise"
	: import.meta.env.VITE_BRAND_NAME || "Djiwatentram";
export const storefrontOrderStart = isMerchandiseStorefront ? "menu" : "table";
