import { validateCustomerNumber } from "./djiwa-pay-checkout";

export type PpobRouteStage = "detail" | "konfirmasi" | "struk";
export type PpobRoute = { category: string; productCode?: string; stage?: PpobRouteStage };

const categoryPattern = "[^/]+";
const productPattern = "[^/]+";
const stagePattern = "(?:detail|konfirmasi|struk)";
const ppobPattern = new RegExp(`^/ppob(?:/(${categoryPattern})(?:/produk/(${productPattern})/(${stagePattern}))?)?/?$`);
const supportedCategories = new Set(["pulsa", "data", "game", "pln", "pln-bill", "pdam", "bpjs", "tv", "multifinance", "etoll"]);

export function parsePpobPath(pathname: string): PpobRoute | null {
  const match = ppobPattern.exec(pathname);
  if (!match) return null;
  if (match[1] && !supportedCategories.has(decodeURIComponent(match[1]))) return null;
  return { category: match[1] ? decodeURIComponent(match[1]) : "all", ...(match[2] ? { productCode: decodeURIComponent(match[2]) } : {}), ...(match[3] ? { stage: match[3] as PpobRouteStage } : {}) };
}

export type WalletRoute = {
  page: "topup" | "transfer" | "receive" | "history" | "help" | "services" | "wallet" | "summary" | "account" | "budget" | "catat" | "settings" | "calendar" | "health" | "forecast" | "tools" | "integrations" | "review" | "discoveries" | "payees" | "assets" | "map" | "debts" | "goals";
  transactionId?: string;
};

/** Bottom-tab destinations and the standalone pages reachable from them. */
const tabPaths = { "/layanan": "services", "/bayar": "services", "/dompet": "wallet", "/riwayat": "history", "/ringkasan": "summary", "/laporan": "summary", "/akun": "account", "/anggaran": "budget", "/rencana": "budget", "/aset": "assets", "/kekayaan": "wallet", "/kalender": "calendar", "/kesehatan": "health", "/prakiraan": "forecast", "/alat": "tools", "/catat": "catat", "/pengaturan": "settings", "/integrasi": "integrations", "/tinjau": "review", "/temuan": "discoveries", "/penerima": "payees", "/peta": "map", "/hutang": "debts", "/tujuan": "goals" } as const;
const tabPathPattern = /^(\/layanan|\/bayar|\/dompet|\/riwayat|\/ringkasan|\/laporan|\/akun|\/anggaran|\/rencana|\/kekayaan|\/kalender|\/kesehatan|\/prakiraan|\/alat|\/catat|\/pengaturan|\/integrasi|\/tinjau|\/temuan|\/penerima|\/aset|\/peta|\/hutang|\/tujuan)\/?$/;
export const payTabPath = { home: "/", history: "/riwayat", budget: "/rencana", wallet: "/kekayaan" } as const;
export type PayTab = keyof typeof payTabPath;

const walletPagePattern = /^\/wallet\/(topup|transfer|receive|history|help)\/?$/;
const walletTransactionPattern = /^\/wallet\/history\/([^/]+)\/?$/;
const customerWalletPattern = /^\/([^/]+)\/wallet\/?$/;

export function parseCustomerWalletUsername(pathname: string): string | null {
  const match = customerWalletPattern.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

export function parseWalletPath(pathname: string): WalletRoute | null {
  const transactionMatch = walletTransactionPattern.exec(pathname);
  if (transactionMatch) return { page: "history", transactionId: decodeURIComponent(transactionMatch[1]) };
  const pageMatch = walletPagePattern.exec(pathname);
  if (pageMatch) return { page: pageMatch[1] as WalletRoute["page"] };
  const tabMatch = tabPathPattern.exec(pathname);
  return tabMatch ? { page: tabPaths[tabMatch[1] as keyof typeof tabPaths] } : null;
}

export function isKnownPayPath(pathname: string) {
  return pathname === "/" || pathname === "/wallet" || parseCustomerWalletUsername(pathname) !== null || parseWalletPath(pathname) !== null || parsePpobPath(pathname) !== null;
}

export function checkoutCustomerNumberHint(value: string, service?: string) {
  const validation = validateCustomerNumber(value, service);
  return validation.valid ? null : value ? validation.message : null;
}

export function postpaidServiceForCategory(category: string): "pln" | "pdam" | null {
  if (category === "pln-bill") return "pln";
  if (category === "pdam") return "pdam";
  return null;
}
