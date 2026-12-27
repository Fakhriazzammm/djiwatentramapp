import { MERCHANDISE_BRAND_SLUG } from "@/lib/storefront-channel";
import { CheckCircle2, MapPin, Truck, Wallet } from "lucide-react";
import { motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { DeliveryLiveTracker } from "@/components/order-flow/delivery-live-tracker";
import type { Doc } from "@/types/backend-compat";
import type { CartItem, ReceiptState } from "./types";
import { currency } from "./types";
import { getDisplayOrderNumber } from "@djiwaapps/web-shared/lib/order-number";
import { BarcodeLines, ReceiptTotalsBreakdown } from "./shared-components";
import { ReceiptActions } from "./split-bill-sheet";
import { PaymentDocumentAnimation } from "./payment-document-animation";
import { GoogleReviewRedirect } from "./google-review-redirect";
import { resolveReceiptStatus } from "@/lib/receipt-status";

// Status lifecycle order — live tracker di struk
const STATUS_STEPS = [
	{ key: "pending", label: "Diterima" },
	{ key: "preparing", label: "Diproses" },
	{ key: "ready", label: "Siap" },
	{ key: "served", label: "Disajikan" },
	{ key: "completed", label: "Selesai" },
] as const;

// Kunci mengikuti nilai delivery_status yang benar-benar ditulis backend (admin + webhook Biteship),
// bukan status mentah kurir. Webhook memetakan semua status kurir yang sedang jalan ke out_for_delivery.
const DELIVERY_STEPS = [
	{ key: "received", label: "Diterima" },
	{ key: "preparing", label: "Disiapkan" },
	{ key: "ready", label: "Siap dikirim" },
	{ key: "on_the_way", label: "Dalam perjalanan" },
	{ key: "delivered", label: "Terkirim" },
] as const;

function getStatusStepIndex(status?: string) {
	const s = String(status ?? "").toLowerCase();
	const idx = STATUS_STEPS.findIndex((step) => step.key === s);
	if (idx === -1 && (s === "processing" || s === "paid")) return 1;
	return idx;
}

function getDeliveryStepIndex(status?: string) {
	const normalized = String(status ?? "").toLowerCase();
	if (normalized === "cancelled" || normalized === "canceled" || normalized === "failed") return -1;
	if (normalized === "delivered") return 4;
	if (["out_for_delivery", "allocated", "picking_up", "picked", "in_transit", "dropping_off"].includes(normalized)) return 3;
	if (["ready_to_ship", "scheduled"].includes(normalized)) return 2;
	if (["preparing", "packing"].includes(normalized)) return 1;
	return 0;
}

// Progres produksi per bagian (Bar & Kitchen) yang dikirim /api/customer/orders.
// Sumbernya sama dengan tombol ✅ Dibuat / 🏁 Selesai di bot Telegram supervisor,
// jadi pelanggan melihat status yang benar-benar dikerjakan staf.
const STATION_LABEL: Record<string, string> = { kitchen: "Kitchen", barista: "Bar", bar: "Bar" };
const STATION_STATUS_LABEL: Record<string, string> = { new: "Menunggu", dibuat: "Dibuat", selesai: "Siap" };

type ProductionGroup = { groupType?: string; status?: string; completedAt?: string | null };

function productionSummary(groups: ProductionGroup[]) {
	const waiting = groups.filter((group) => String(group.status ?? "") === "new").length;
	const making = groups.filter((group) => String(group.status ?? "") === "dibuat").length;
	if (!waiting && !making) return "Semua bagian siap";
	return [making ? `${making} sedang dibuat` : "", waiting ? `${waiting} menunggu` : ""].filter(Boolean).join(" · ");
}

function getCourierLabel(provider?: string) {
	const normalized = String(provider ?? "").toLowerCase();
	if (normalized === "grab") return "Grab Instant";
	if (normalized === "gojek") return "Gojek Instant";
	if (normalized === "anteraja") return "Anteraja";
	if (normalized === "sicepat") return "SiCepat Express";
	return provider || "Kurir dipilih";
}

function getCreatedAtMs(value: unknown) {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	const parsed = Date.parse(String(value ?? ""));
	return Number.isFinite(parsed) ? parsed : Date.now();
}

function CashierPaymentTimer({ createdAt, onExpire }: { createdAt: unknown; onExpire: () => void }) {
	const expiredRef = useRef(false);
	const deadline = getCreatedAtMs(createdAt) + 5 * 60 * 1000;
	const [remainingMs, setRemainingMs] = useState(() => Math.max(0, deadline - Date.now()));

	useEffect(() => {
		const tick = () => {
			const next = Math.max(0, deadline - Date.now());
			setRemainingMs(next);
			if (next === 0 && !expiredRef.current) {
				expiredRef.current = true;
				onExpire();
			}
		};
		tick();
		const timer = window.setInterval(tick, 1000);
		return () => window.clearInterval(timer);
	}, [deadline, onExpire]);

	const totalSeconds = Math.ceil(remainingMs / 1000);
	const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
	const seconds = (totalSeconds % 60).toString().padStart(2, "0");
	return (
		<div className={cn("rounded-2xl border px-3 py-2.5 text-center", remainingMs > 0 ? "border-amber-200 bg-amber-50 text-amber-950" : "border-red-200 bg-red-50 text-red-950")} role="timer" aria-live="polite">
			<p className="text-[10px] font-black uppercase tracking-[0.14em]">Batas pembayaran ke kasir</p>
			<p className="mt-0.5 text-2xl font-black tabular-nums tracking-[0.12em]">{remainingMs > 0 ? `${minutes}:${seconds}` : "00:00"}</p>
			<p className="mt-0.5 text-[10px] leading-tight">{remainingMs > 0 ? "Bayar dalam 5 menit agar pesanan diproses Bar & Kitchen." : "Batas pembayaran telah lewat. Pesanan dibatalkan dan tidak diproses Bar & Kitchen."}</p>
		</div>
	);
}
export interface ReceiptSectionProps {
	cartSnapshot: CartItem[];
	currentOrder: Doc<"orders"> | undefined;
	dessertLater: boolean;
	logoUrl: string;
	onOpenService?: () => void;
	onOrderAgain: () => void;
	onRetryPayment: () => Promise<void>;
	retryPaymentLabel: string;
	retryingPayment: boolean;
	onHome: () => void;
	onCashierPaymentExpired?: () => void;
	actionsHidden?: boolean;
	receipt: ReceiptState;
	storeName: string;
	total: number;
}

export function renderReceiptSection(props: ReceiptSectionProps) {
	const currentOrder = props.currentOrder as any;
	const orderReference = getDisplayOrderNumber(currentOrder?.orderNumber, {
		sequence: currentOrder?.dailyReceiptNo ?? currentOrder?.daily_receipt_no,
		createdAt: currentOrder?.createdAt,
		source: currentOrder?.source,
		sourceApp: currentOrder?.sourceApp,
		businessUnit: currentOrder?.businessUnit,
		orderType: currentOrder?.orderType,
		platform: currentOrder?.platform,
	}).replace(/^-$/, "") || props.receipt.fallbackReference;
	const orderStatus = props.currentOrder?.status;
	const productionGroups: ProductionGroup[] = Array.isArray(currentOrder?.trackingGroups)
		? (currentOrder.trackingGroups as ProductionGroup[]).filter((group) => Boolean(group) && typeof group?.groupType === "string")
		: [];
	const normalizedOrderStatus = String(orderStatus ?? "").toLowerCase();
	const showProduction = productionGroups.length > 0 && normalizedOrderStatus !== "cancelled" && normalizedOrderStatus !== "pending";
	const mode = orderStatus === "paid" || orderStatus === "completed" ? "paid" : props.receipt.mode;
	const receiptStatus = resolveReceiptStatus(mode, orderStatus);
	const isExpired = mode === "cashier_expired" || String(orderStatus ?? "").toLowerCase() === "cancelled" || String(orderStatus ?? "").toLowerCase() === "expired";
	// The refreshed order is authoritative; receipt state can still contain the
	// pre-settlement choice while the order read is catching up.
	const normalizedPaymentMethod = String(props.currentOrder?.paymentMethod ?? (props.currentOrder as any)?.payment_method ?? props.receipt.paymentChoice).toLowerCase();
	const isWalletPayment = normalizedPaymentMethod.includes("wallet") || normalizedPaymentMethod.includes("djiwa");
	const isCashierPayment = normalizedPaymentMethod === "cash" || normalizedPaymentMethod.includes("cashier") || normalizedPaymentMethod.includes("tunai");
	const isCashierTicket = isCashierPayment && mode === "cashier_pending";
	const cartSnapshotItems = (props.cartSnapshot ?? []).map((item: CartItem) => ({
		productId: item.productId,
		productName: item.name,
		quantity: item.quantity,
		price: item.price,
		variant: item.variant,
	}));
	const orderItems = props.currentOrder?.items ?? cartSnapshotItems;
	const exportItems = orderItems.map((item: any, index: number) => ({
		id: `${item.productId ?? item.productName ?? "item"}-${item.variant ?? "default"}-${index}`,
		name: String(item.productName ?? item.name ?? "Item"),
		quantity: Number(item.quantity ?? 0),
		unitPrice: Number(item.price ?? 0),
		variant: item.variant ? String(item.variant) : undefined,
	}));
	const customerName = props.currentOrder?.customerName || "-";
	const customerDescription = props.currentOrder?.customerDescription || "-";
	const tableNumber = props.currentOrder?.tableNumber || "-";
	const orderTypeValue = String(props.currentOrder?.orderType ?? (props.currentOrder as any)?.order_type ?? "").toLowerCase();
	const isMerchandiseOrder = props.currentOrder?.brandSlug === MERCHANDISE_BRAND_SLUG;
	const orderType = isMerchandiseOrder ? "Preorder Merchandise" : orderTypeValue === "delivery" ? "Delivery" : props.currentOrder?.orderType === "takeaway" ? "Takeaway" : "Dine In";
	const customerNotes = props.currentOrder?.notes || "-";
	const deliveryAddress = (props.currentOrder as any)?.deliveryAddress ?? (props.currentOrder as any)?.delivery_address;
	const deliveryTrackingId = (props.currentOrder as any)?.deliveryTrackingId ?? (props.currentOrder as any)?.delivery_tracking_id;
	const deliveryWaybillId = (props.currentOrder as any)?.deliveryWaybillId ?? (props.currentOrder as any)?.delivery_waybill_id;

	const unifiedStatusLabel = receiptStatus === "cancelled" ? "DIBATALKAN" : receiptStatus === "paid" ? "LUNAS"
		: receiptStatus === "completed" ? "SELESAI"
		: "OPEN BILL";
	const unifiedStatusColor = receiptStatus === "cancelled" ? "text-red-600" : receiptStatus === "paid" ? "text-blue-600"
		: receiptStatus === "completed" ? "text-emerald-600"
		: "text-amber-600";
	const isQrisPayment = normalizedPaymentMethod.includes("qris") || normalizedPaymentMethod.includes("mayar");
	const canRetryPayment = mode !== "paid" && (isWalletPayment || isQrisPayment || isCashierPayment);

	const isDeliveryOrder = orderTypeValue === "delivery";
	const deliveryStatus = (props.currentOrder as any)?.deliveryStatus ?? (props.currentOrder as any)?.delivery_status;
	const courierLabel = getCourierLabel((props.currentOrder as any)?.deliveryProvider ?? (props.currentOrder as any)?.delivery_provider);
	const deliveryStepIndex = getDeliveryStepIndex(deliveryStatus);
	const deliveryCancelled = String(deliveryStatus ?? "").toLowerCase() === "cancelled" || String(deliveryStatus ?? "").toLowerCase() === "canceled";
	const deliveryFailed = String(deliveryStatus ?? "").toLowerCase() === "failed";
	const currentStepIndex = isExpired || (isDeliveryOrder && (deliveryCancelled || deliveryFailed)) ? -1 : isDeliveryOrder ? deliveryStepIndex : getStatusStepIndex(orderStatus);
	const currentStepLabel = currentStepIndex >= 0 ? (isDeliveryOrder ? DELIVERY_STEPS[currentStepIndex].label : STATUS_STEPS[currentStepIndex].label) : null;
	const paymentLabel = isWalletPayment ? "Djiwa Pay" : isQrisPayment ? "QRIS" : "Bayar di Kasir";
	const printerStatusLabel = isCashierTicket ? "Menunggu pembayaran" : mode === "paid" ? "Pembayaran berhasil" : mode === "cashier_expired" ? "Tiket kedaluwarsa" : isQrisPayment ? "Invoice siap dibayar" : "Menyiapkan pembayaran";
	const receiptTitle = mode === "paid" ? "Struk lunas" : mode === "cashier_expired" ? "Tiket kedaluwarsa" : isCashierTicket ? "Tunjukkan ke kasir" : isQrisPayment ? "Lanjutkan pembayaran QRIS" : "Pembayaran Djiwa Pay";
	const receiptDescription = mode === "cashier_pending" ? "Silakan tunjukkan layar ini ke kasir untuk menyelesaikan pembayaran sebelum waktu habis." : mode === "cashier_expired" ? "Batas 5 menit pembayaran telah lewat. Pesanan dibatalkan dan tidak diproses Bar & Kitchen. Silakan pesan ulang." : mode === "mayar_pending" ? "Invoice QRIS sudah dibuat. Status struk akan berubah otomatis setelah dibayar." : mode === "paid" ? "Pembayaran sudah diterima. Pesanan akan diproses restoran." : isWalletPayment ? "Pembayaran Djiwa Pay sedang diproses. Kamu tidak perlu menunjukkan layar ini ke kasir." : "Menyiapkan pembayaran.";
	// Do not reconstruct historical totals from item prices. Show this breakdown
	// only when the backend stored the authoritative tax calculation.
	const persistedTaxBase = Number(props.currentOrder?.taxBaseAmount ?? props.currentOrder?.tax_base_amount);
	const persistedRawTotal = Number(props.currentOrder?.rawTotalAmount ?? props.currentOrder?.raw_total_amount);
	const persistedRounding = Number(props.currentOrder?.roundingAdjustment ?? props.currentOrder?.rounding_adjustment);
	const persistedTotal = Number(props.currentOrder?.totalAmount ?? props.currentOrder?.total_amount);
	const persistedShippingFee = Number(props.currentOrder?.shippingFeeAmount ?? (props.currentOrder as any)?.shipping_fee_amount ?? 0);
	const hasPersistedTotals = [persistedTaxBase, persistedRawTotal, persistedRounding, persistedTotal].every(Number.isFinite);

	return (
		<div className="space-y-2 px-2 py-2 pb-[calc(11rem+env(safe-area-inset-bottom))]">
			{mode === "paid" && (isQrisPayment || isWalletPayment) && !isCashierPayment && currentOrder && (currentOrder._id ?? currentOrder.id ?? props.receipt.orderId) ? <GoogleReviewRedirect orderId={String(currentOrder._id ?? currentOrder.id ?? props.receipt.orderId)} createdAt={currentOrder.createdAt ?? currentOrder.created_at} /> : null}
			{isDeliveryOrder && mode === "paid" && !isExpired ? <DeliveryLiveTracker order={currentOrder} courierLabel={courierLabel} /> : null}
			{currentStepLabel && !(isDeliveryOrder && mode === "paid") ? (
				<div className="mx-auto w-full max-w-sm px-3 py-3">
					<div className="flex items-center justify-between gap-2">
						<p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{isDeliveryOrder ? "Progress pengantaran" : "Status pesanan"}</p>
						<p className={cn("text-right text-xs font-black", unifiedStatusColor)}>{currentStepLabel}</p>
					</div>
					{isDeliveryOrder ? <div className="mt-2 flex items-center gap-2 border-t border-border pt-2"><Truck className="h-4 w-4 shrink-0 text-primary" /><div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Kurir</p><p className="truncate text-xs font-black text-foreground">{courierLabel}</p></div></div> : null}
					<div className="mt-3 flex items-center">
						{(isDeliveryOrder ? DELIVERY_STEPS : STATUS_STEPS).map((step, index) => {
							const reached = index <= currentStepIndex;
							const active = index === currentStepIndex;
							const steps = isDeliveryOrder ? DELIVERY_STEPS : STATUS_STEPS;
							const isLast = index === steps.length - 1;
							return (
								<div key={step.key} className="flex flex-1 flex-col items-center">
									<div className="flex w-full items-center">
										<div className={cn("h-0.5 flex-1 transition-colors duration-700", index === 0 ? "opacity-0" : reached ? "bg-primary" : "bg-muted")} />
										<div className={cn("relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-black transition-all duration-700", active && "animate-pulse ring-4 ring-primary/15", reached ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground/60")}>
											{reached ? <CheckCircle2 className="h-3 w-3" /> : index + 1}
										</div>
										<div className={cn("h-0.5 flex-1 transition-colors duration-700", isLast ? "opacity-0" : reached ? "bg-primary" : "bg-muted")} />
									</div>
									<p className={cn("mt-1.5 text-center text-[9px] font-bold leading-tight", active && "animate-pulse", reached ? "text-foreground" : "text-muted-foreground/60")}>{step.label}</p>
								</div>
							);
						})}
					</div>
				</div>
			) : null}
			{isCashierTicket ? <CashierPaymentTimer createdAt={props.currentOrder?.createdAt} onExpire={() => props.onCashierPaymentExpired?.()} /> : props.receipt.mode === "cashier_expired" ? <div className="rounded-2xl border border-red-200 bg-red-50 px-3 py-2.5 text-center text-red-950"><p className="text-[10px] font-black uppercase tracking-[0.14em]">Pembayaran kedaluwarsa</p><p className="mt-0.5 text-[10px] leading-tight">Order dibatalkan karena tidak dibayar dalam 5 menit. Silakan gunakan Pesan lagi.</p></div> : null}
			<PaymentDocumentAnimation
				isCashierTicket={isCashierTicket || mode === "cashier_expired"}
				orderReference={orderReference}
				total={props.currentOrder?.totalAmount ?? props.total}
				paymentLabel={paymentLabel}
				statusLabel={printerStatusLabel}
			>
				<div className="text-center">
				<div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">{mode === "paid" ? <CheckCircle2 className="h-5 w-5" /> : <Wallet className="h-5 w-5" />}</div>
				<p className="mt-2 text-[10px] font-bold uppercase tracking-[0.18em] text-primary/70">{isExpired ? "Order dibatalkan" : "Langkah 6 dari 6 · Selesai / Struk"}</p>
				<h2 className="mt-1 font-display text-lg font-black tracking-tight">{receiptTitle}</h2>
				<p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{receiptDescription}</p>
				<div className="mt-3 border-t border-border pt-3">{props.logoUrl ? <img alt={props.storeName} className="mx-auto h-10 object-contain" src={props.logoUrl} /> : null}<div className="mt-2.5 space-y-0.5"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Nomor order</p><p className="text-xl font-black tracking-[0.12em] text-foreground">{orderReference}</p></div><div className="mt-3 border-t border-border pt-3"><div className="flex items-center justify-between text-[11px]"><span className="text-muted-foreground">Metode</span><span className="font-bold">{paymentLabel}</span></div><div className="mt-1 flex items-center justify-between text-[11px]"><span className="text-muted-foreground">Status</span><span className={cn("font-bold", unifiedStatusColor)}>{unifiedStatusLabel}</span></div><div className="mt-1 flex items-center justify-between text-[11px]"><span className="text-muted-foreground">Total</span><span className="font-black">{currency(props.currentOrder?.totalAmount ?? props.total)}</span></div></div>
					{isDeliveryOrder && persistedShippingFee > 0 ? <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-[11px]"><span className="text-muted-foreground">Ongkir {courierLabel}</span><span className="font-black text-primary">{currency(persistedShippingFee)}</span></div> : null}
					{hasPersistedTotals ? <ReceiptTotalsBreakdown merchandise={isMerchandiseOrder} rawTotal={persistedRawTotal} taxBase={persistedTaxBase} taxAmount={Number(props.currentOrder?.taxAmount ?? 0)} taxRate={Number((props.currentOrder?.receiptMeta as any)?.taxRateSnapshot ?? 0)} taxEnabled={Number(props.currentOrder?.taxAmount ?? 0) > 0 || Number((props.currentOrder?.receiptMeta as any)?.taxRateSnapshot ?? 0) > 0} serviceChargeAmount={Number(props.currentOrder?.serviceChargeAmount ?? 0)} roundingAdjustment={persistedRounding} total={persistedTotal} /> : null}
					<div className="mt-3 border-t border-border pt-3 text-left">
						<p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Data customer</p>
						<div className="mt-1.5 space-y-1">
							<div className="flex items-center justify-between gap-2 text-[11px]">
								<span className="text-muted-foreground">Nama</span>
								<span className="font-semibold text-foreground">{customerName}</span>
							</div>
							<div className="flex items-start justify-between gap-2 text-[11px]">
								<span className="text-muted-foreground">Ciri</span>
								<span className="max-w-[70%] text-right font-semibold text-foreground">{customerDescription}</span>
							</div>
							{isDeliveryOrder || isMerchandiseOrder ? <>
								<div className="flex items-start justify-between gap-2 text-[11px]"><span className="text-muted-foreground">Kurir</span><span className="text-right font-semibold text-foreground">{courierLabel}</span></div>
								<div className="flex items-start justify-between gap-2 text-[11px]"><span className="flex items-center gap-1 text-muted-foreground"><MapPin className="h-3 w-3" />Alamat</span><span className="max-w-[70%] text-right font-semibold text-foreground">{deliveryAddress || "-"}</span></div>
								{deliveryTrackingId || deliveryWaybillId ? <div className="flex items-start justify-between gap-2 text-[11px]"><span className="text-muted-foreground">Tracking</span><span className="max-w-[70%] text-right font-semibold text-foreground">{deliveryTrackingId || deliveryWaybillId}</span></div> : null}
							</> : <div className="flex items-center justify-between gap-2 text-[11px]"><span className="text-muted-foreground">Meja</span><span className="font-semibold text-foreground">{tableNumber}</span></div>}
							<div className="flex items-center justify-between gap-2 text-[11px]"><span className="text-muted-foreground">Tipe</span><span className="font-semibold text-foreground">{orderType}</span></div>
							<div className="flex items-start justify-between gap-2 text-[11px]">
								<span className="text-muted-foreground">Catatan</span>
								<span className="max-w-[70%] text-right font-semibold text-foreground">{customerNotes}</span>
							</div>
						</div>
					</div>
					{orderItems.length > 0 ? <div data-receipt-section="items" className="mt-3 border-t border-border pt-3 text-left"><p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Detail item</p><div className="mt-1.5 space-y-1">{orderItems.map((item: any, index: number) => <div className="flex items-start justify-between gap-2 text-[11px]" key={`${item.productId}-${item.variant || "default"}-${index}`}><span className="min-w-0 break-words text-foreground">{item.quantity}x {item.productName}{item.variant ? ` (${item.variant})` : ""}</span><span className="shrink-0 font-semibold">{currency((item.price || 0) * (item.quantity || 0))}</span></div>)}</div></div> : null}
					<BarcodeLines value={orderReference} />
					</div>
					</div>
					</PaymentDocumentAnimation>
			{/* ── Progres Bar & Kitchen (tombol bot supervisor) ── */}
			{showProduction ? (
				<motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-2xl bg-card p-3.5 text-left shadow-sm" aria-label="Progres pesanan">
					<div className="flex items-center justify-between gap-2">
						<p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Progres pesanan</p>
						<span className="text-[10px] font-bold text-primary">{productionSummary(productionGroups)}</span>
					</div>
					<div className="mt-2 flex flex-wrap gap-1.5">
						{productionGroups.map((group) => {
							const status = String(group.status ?? "new");
							const done = status === "selesai";
							const making = status === "dibuat";
							return (
								<span key={group.groupType} className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold", done ? "bg-emerald-500/12 text-emerald-700" : making ? "bg-primary/12 text-primary" : "bg-muted text-muted-foreground")}>
									{done ? <CheckCircle2 className="h-3 w-3" /> : <span className={cn("h-1.5 w-1.5 rounded-full", making ? "animate-pulse bg-primary" : "bg-muted-foreground/60")} aria-hidden="true" />}
									{STATION_LABEL[String(group.groupType)] ?? String(group.groupType)}: {STATION_STATUS_LABEL[status] ?? status}
								</span>
							);
						})}
					</div>
					<p className="mt-2 text-[11px] leading-snug text-muted-foreground">{productionSummary(productionGroups) === "Semua bagian siap" ? "Pesananmu siap, sebentar lagi diantar ke meja." : "Bar & Kitchen sedang menyiapkan pesananmu. Halaman ini ikut ter-update sendiri."}</p>
				</motion.div>
			) : null}
			{/* ── Live status tracker ─────────────────────────── */}
			{!props.actionsHidden && !isExpired ? <ReceiptActions items={exportItems} storeName={props.storeName} orderReference={orderReference} payment={paymentLabel} status={unifiedStatusLabel} total={Number(props.currentOrder?.totalAmount ?? props.total)} onRetryPayment={canRetryPayment ? props.onRetryPayment : undefined} retryPaymentLabel="Buat link pembayaran baru" retryingPayment={props.retryingPayment} /> : null}
			<motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 360, damping: 26, delay: 1.05 }} className="mt-3 space-y-2 pb-4">
				<div className="grid grid-cols-2 gap-2">
					<motion.button whileTap={{ scale: 0.96 }} type="button" className="min-h-12 rounded-full bg-white/85 px-3 text-[13px] font-bold text-foreground shadow-[0_6px_20px_rgba(15,35,71,0.08)] ring-1 ring-black/5" onClick={props.onOrderAgain}>Pesan lagi</motion.button>
					{props.onOpenService ? <motion.button whileTap={{ scale: 0.96 }} type="button" className="min-h-12 rounded-full bg-primary px-3 text-[13px] font-bold text-primary-foreground shadow-[0_8px_22px_rgba(0,102,204,0.3)]" onClick={props.onOpenService}>{props.dessertLater ? "Panggil staff / dessert" : "Panggil staff"}</motion.button> : null}
				</div>
				<motion.button whileTap={{ scale: 0.97 }} type="button" className="min-h-11 w-full rounded-full px-3 text-[13px] font-bold text-primary" onClick={props.onHome}>Kembali ke Home</motion.button>
			</motion.div>
		</div>
	);
}
