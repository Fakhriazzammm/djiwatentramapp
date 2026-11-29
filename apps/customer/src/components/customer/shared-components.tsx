import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";
import { Check, ChevronRight, Minus, Plus, Trash2, Truck, Utensils } from "lucide-react";
import { Djiwa3DIcon } from "@djiwaapps/web-shared";
import { ImageWithPlaceholder } from "@/components/customer/image-with-placeholder";
import type { CartItem } from "./types";
import { currency } from "./types";

export function BadgePill({ label }: { label: string }) {
	return <span className="rounded-full bg-white/12 px-2 py-0.5 text-[10px] font-semibold text-white/85 backdrop-blur">{label}</span>;
}

export function chipClassName(active: boolean, compact = false) {
	return cn(
		compact ? "min-h-10 whitespace-nowrap rounded-full px-4 py-1.5 text-[14px] font-semibold leading-none transition-all duration-300" : "min-h-11 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition-all duration-300",
		active ? "bg-foreground text-background shadow-sm" : "bg-white text-muted-foreground shadow-[inset_0_0_0_1px_rgba(60,60,67,0.16)]"
	);
}

export function BottomButton({
	badge,
	disabled,
	icon,
	label,
	onClick,
	primary,
}: {
	badge?: string;
	disabled?: boolean;
	icon: ReactNode;
	label: string;
	onClick: () => void;
	primary?: boolean;
}) {
	const shouldReduceMotion = useReducedMotion();
	const tapScale = shouldReduceMotion ? 1 : 0.92;
	const spring = { type: "spring" as const, stiffness: 420, damping: 28, mass: 0.7 };

	return (
		<motion.button
			type="button"
			whileTap={{ scale: tapScale }}
			whileHover={shouldReduceMotion ? undefined : { y: -1 }}
			transition={spring}
			className={cn(
				"relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-[14px] px-1.5 py-1.5 text-[10px] font-bold",
				primary ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
				disabled ? "opacity-40" : ""
			)}
			disabled={disabled}
			onClick={onClick}
		>
			{badge ? (
				<motion.span
					initial={shouldReduceMotion ? false : { scale: 0.7, opacity: 0 }}
					animate={{ scale: 1, opacity: 1 }}
					transition={spring}
					className="absolute right-1.5 top-0.5 flex min-w-3.5 items-center justify-center rounded-full bg-orange-500 px-1 text-[11px] text-white"
				>
					{badge}
				</motion.span>
			) : null}
			<motion.span
				animate={shouldReduceMotion ? { scale: 1 } : { scale: 1.06, y: -1 }}
				transition={spring}
				className="flex h-4 items-center justify-center"
			>
				{icon}
			</motion.span>
			<span>{label}</span>
		</motion.button>
	);
}

export function CartRow({
	item,
	onDecrease,
	onIncrease,
	onRemove,
}: {
	item: CartItem;
	onDecrease: () => void;
	onIncrease: () => void;
	onRemove: () => void;
}) {
	return (
		<div className="rounded-[20px] border border-border bg-card p-3 shadow-sm">
			<div className="flex gap-2.5">
				<div className="h-12 w-12 overflow-hidden rounded-xl bg-muted">
					{item.image ? (
						<ImageWithPlaceholder src={item.image} alt={item.name} containerClassName="h-full w-full" className="object-cover" loading="lazy" decoding="async" fallback={<Utensils aria-hidden="true" className="h-4 w-4" strokeWidth={2} />} />
					) : (
						<div className="flex h-full w-full items-center justify-center text-muted-foreground"><Utensils aria-hidden="true" className="h-4 w-4" strokeWidth={2} /></div>
					)}
				</div>
				<div className="min-w-0 flex-1">
					<div className="flex items-start justify-between gap-2">
						<div>
							<p className="text-xs font-black leading-snug">{item.name}</p>
							{item.variant ? (
								<p className="mt-0.5 text-[10px] text-muted-foreground">{item.variant}</p>
							) : null}
						</div>
						<button
							type="button"
							className="flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive"
							aria-label={`Hapus ${item.name} dari keranjang`}
							onClick={onRemove}
						>
							<Trash2 className="h-3.5 w-3.5" />
						</button>
					</div>
					<div className="mt-2.5 flex items-center justify-between">
						<p className="text-xs font-black text-primary">{currency(item.price * item.quantity)}</p>
						<div className="flex items-center gap-1.5 rounded-full border border-border bg-background px-1.5 py-0.5">
							<button
								type="button"
								className="flex h-11 w-11 items-center justify-center rounded-full bg-muted"
								aria-label={`Kurangi jumlah ${item.name}`}
								onClick={onDecrease}
							>
								<Minus className="h-3.5 w-3.5" />
							</button>
							<span className="min-w-[1.25rem] text-center text-xs font-black">{item.quantity}</span>
							<button
								type="button"
								className="flex h-11 w-11 items-center justify-center rounded-full bg-primary text-primary-foreground"
								aria-label={`Tambah jumlah ${item.name}`}
								onClick={onIncrease}
							>
								<Plus className="h-3.5 w-3.5" />
							</button>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

export function SummaryCardLines({
	shippingFee = 0,
	freeRefillCharge,
	productGrossSubtotal,
	promoDiscount,
	djiwaPayDiscount = 0,
	djiwaPayDiscountRate,
	loyaltyDiscount = 0,
	paymentChoice,
	serviceChargeAmount,
	serviceChargeRate,
	taxEnabled = false,
	taxAmount,
	taxRate,
	total,
}: {
	shippingFee?: number;
	freeRefillCharge: number;
	productGrossSubtotal: number;
	promoDiscount: number;
	djiwaPayDiscount?: number;
	djiwaPayDiscountRate?: number;
	loyaltyDiscount?: number;
	paymentChoice?: "cashier" | "wallet" | "mayar";
	serviceChargeAmount: number;
	serviceChargeRate: number;
	taxEnabled?: boolean;
	taxAmount: number;
	taxRate: number;
	total: number;
}) {
	// The checkout caller predates the persisted tax fields. Derive these values
	// from the values it already supplies; receipt history uses persisted values.
	const taxBase = Math.max(0, productGrossSubtotal + freeRefillCharge - promoDiscount - djiwaPayDiscount - loyaltyDiscount);
	const rawTotal = taxBase + shippingFee + serviceChargeAmount + taxAmount;
	const roundingAdjustment = total - rawTotal;
	const isCashierFree = paymentChoice === "cashier";
	const payDiscount = djiwaPayDiscount > 0 ? "Djiwa Pay " + (djiwaPayDiscountRate ?? 20) + "%" : null;

	return (
		<div className="space-y-1.5 rounded-xl bg-muted/35 p-3">
			<Line label="Subtotal produk" value={currency(productGrossSubtotal)} />
			{freeRefillCharge > 0 ? <Line label="Free refill minuman" value={currency(freeRefillCharge)} /> : null}
			{promoDiscount > 0 ? (
				<Line label="Promo / diskon" value={`-${currency(promoDiscount)}`} className="text-orange-600" />
			) : null}
			{djiwaPayDiscount > 0 ? (
				<Line label={payDiscount ?? "Diskon Djiwa Pay"} value={`-${currency(djiwaPayDiscount)}`} className="text-emerald-600" />
			) : null}
			{loyaltyDiscount > 0 ? (
				<Line label="Hadiah stempel" value={`-${currency(loyaltyDiscount)}`} className="text-emerald-600" />
			) : null}
			{shippingFee > 0 ? <Line label="Biaya pengantaran" value={currency(shippingFee)} /> : null}
			<Line label={`Service Charge (${serviceChargeRate}%)`} value={isCashierFree ? "Gratis / Rp0" : currency(serviceChargeAmount)} />
			{taxEnabled ? <Line label={`PBJT/Pajak Restoran (${taxRate}%)`} value={isCashierFree ? "Gratis / Rp0" : currency(taxAmount)} /> : null}
			{taxEnabled ? <Line label="Dasar pajak" value={currency(taxBase)} /> : null}
			{taxEnabled ? <p className="text-[10px] leading-relaxed text-muted-foreground">
				{isCashierFree ? "Pembayaran tunai di kasir: PBJT dan service charge Rp0 sesuai kebijakan operasional." : `PBJT makanan dan minuman Kota Tasikmalaya ${taxRate}%. Service charge ditampilkan terpisah dan bukan pajak daerah.`}
			</p> : <p className="text-[10px] leading-relaxed text-muted-foreground">Harga menu sudah termasuk Pajak Barang dan Jasa Tertentu (PBJT) atas makanan dan/atau minuman sesuai ketentuan yang berlaku di Kota Tasikmalaya.</p>}
			{roundingAdjustment !== 0 ? <Line label="Pembulatan" value={currency(roundingAdjustment)} className={roundingAdjustment > 0 ? "text-amber-700" : "text-emerald-700"} /> : null}
			<div className="flex items-center justify-between border-t border-border pt-2">
				<span className="text-xs font-black uppercase tracking-[0.16em] text-foreground">Total</span>
				<span className="text-lg font-black text-foreground">{currency(total)}</span>
			</div>

		</div>
	);
}

/** Breakdown for an order whose tax calculation was persisted by the backend. */
export function ReceiptTotalsBreakdown({
	rawTotal,
	taxBase,
	taxAmount = 0,
	taxRate = 10,
	taxEnabled = true,
	serviceChargeAmount = 0,
	roundingAdjustment,
	total,
}: {
	rawTotal: number;
	taxBase: number;
	taxAmount?: number;
	taxRate?: number;
	taxEnabled?: boolean;
	serviceChargeAmount?: number;
	roundingAdjustment: number;
	total: number;
}) {
	return (
		<div className="mt-3 border-t border-border pt-3 text-left">
			<p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Rincian pembulatan</p>
			<div className="mt-1.5 space-y-1">
				{taxEnabled ? <Line label="Dasar pajak" value={currency(taxBase)} /> : null}
				{taxEnabled ? <Line label={`PBJT/Pajak Restoran (${taxRate}%)`} value={currency(taxAmount)} /> : null}
				{!taxEnabled ? <p className="text-[10px] leading-relaxed text-muted-foreground">Harga menu sudah termasuk PBJT atas makanan dan/atau minuman sesuai ketentuan yang berlaku di Kota Tasikmalaya.</p> : null}
				<Line label="Service charge" value={currency(serviceChargeAmount)} />
				<Line label="Sebelum pembulatan" value={currency(rawTotal)} />
				{roundingAdjustment !== 0 ? <Line label="Pembulatan" value={currency(roundingAdjustment)} className={roundingAdjustment > 0 ? "text-amber-700" : "text-emerald-700"} /> : null}
				<Line label="Total dibayar" value={currency(total)} />
			</div>

		</div>
	);
}

export function Line({
	className,
	label,
	value,
}: {
	className?: string;
	label: string;
	value: string;
}) {
	return (
		<div className="flex items-center justify-between gap-3 text-xs">
			<span className="text-muted-foreground">{label}</span>
			<span className={cn("font-semibold text-foreground", className)}>{value}</span>
		</div>
	);
}

export function BarcodeLines({ value }: { value: string }) {
	const svgRef = useRef<SVGSVGElement>(null);

	useEffect(() => {
		let cancelled = false;
		if (!svgRef.current || !value.trim()) return;
		void import("jsbarcode").then(({ default: JsBarcode }) => {
			if (cancelled || !svgRef.current) return;
			JsBarcode(svgRef.current, value.trim(), {
				format: "CODE128",
				displayValue: false,
				margin: 12,
				height: 84,
				width: 2,
				background: "#ffffff",
				lineColor: "#000000",
			});
		});
		return () => {
			cancelled = true;
		};
	}, [value]);

	return (
		<div className="mt-4 rounded-xl border border-border bg-white px-3 py-3 shadow-inner">
			<div className="flex h-20 items-center justify-center overflow-hidden">
				<svg ref={svgRef} className="h-[74px] max-w-full" role="img" aria-label={`Barcode ${value}`} />
			</div>
			<p className="mt-3 text-center font-mono text-xs font-bold tracking-[0.18em] text-foreground">{value}</p>
		</div>
	);
}

export type CustomerOrderMode = "dine_in" | "delivery";

export function CustomerOrderModeSelection({ onSelect }: { onSelect: (mode: CustomerOrderMode) => void; themeColor?: string }) {
	const reduce = useReducedMotion();
	const spring = { type: "spring" as const, stiffness: 340, damping: 26 };
	const options = [
		{ key: "dine_in" as const, title: "Dine In", hint: "Makan di tempat", icon: "restaurant-cafe" as const },
		{ key: "delivery" as const, title: "Delivery", hint: "Antar ke alamat", icon: "delivery-management" as const },
	];
	return (
		<motion.section initial="hidden" animate="show" variants={{ hidden: {}, show: { transition: { staggerChildren: 0.09, delayChildren: 0.05 } } }} className="space-y-3 px-4 py-3" aria-labelledby="order-mode-title">
			<motion.div variants={{ hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: [0.32, 0.72, 0, 1] } } }} className="text-center">
				<p className="text-[13px] font-semibold text-primary">Mulai pesanan</p>
				<h1 id="order-mode-title" className="mt-1 font-display text-[30px] font-extrabold leading-[1.08] tracking-[-0.04em]">Bagaimana kamu ingin menerima pesanan?</h1>
				<p className="mt-1.5 text-[15px] text-muted-foreground">Pilih dulu cara pesanan agar langkah berikutnya sesuai kebutuhanmu.</p>
			</motion.div>
			<div className="grid gap-3">
				{options.map((option) => (
					<motion.button
						key={option.key}
						type="button"
						onClick={() => onSelect(option.key)}
						variants={{ hidden: { opacity: 0, y: 22, scale: 0.97 }, show: { opacity: 1, y: 0, scale: 1, transition: spring } }}
						whileHover={reduce ? undefined : { y: -3 }}
						whileTap={reduce ? undefined : { scale: 0.97 }}
						className="group relative flex min-h-[112px] items-center gap-4 overflow-hidden rounded-[26px] bg-white p-4 text-left shadow-[0_10px_30px_rgba(15,35,71,0.08)]"
					>
						<motion.span animate={reduce ? undefined : { y: [0, -5, 0], rotate: [0, 2, 0] }} transition={{ duration: 5, repeat: Infinity, ease: "easeInOut", delay: option.key === "delivery" ? 1.2 : 0 }} className="flex h-[84px] w-[84px] shrink-0 items-center justify-center">
							<Djiwa3DIcon name={option.icon} size="lg" alt="" className="h-[84px] w-[84px] object-contain drop-shadow-[0_14px_14px_rgba(15,35,71,0.22)]" />
						</motion.span>
						<span className="min-w-0 flex-1">
							<span className="block font-display text-[22px] font-extrabold tracking-[-0.02em]">{option.title}</span>
							<span className="mt-0.5 block text-[14px] text-muted-foreground">{option.hint}</span>
						</span>
						<span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary transition-transform group-hover:translate-x-0.5"><ChevronRight className="h-[18px] w-[18px]" strokeWidth={2.6} /></span>
					</motion.button>
				))}
			</div>
		</motion.section>
	);
}

export function CustomerOrderProgress({ step, mode = "dine_in", onModeChange }: { step: "table" | "address" | "party" | "refill" | "menu" | "shipping" | "review" | "payment" | "receipt"; mode?: CustomerOrderMode; onModeChange?: (mode: CustomerOrderMode) => void }) {
	const steps = mode === "delivery"
		? [
			{ key: "address", label: "Alamat pengantaran", shortLabel: "Alamat" },
			{ key: "menu", label: "Pilih menu", shortLabel: "Menu" },
			{ key: "shipping", label: "Pengantaran", shortLabel: "Kirim" },
			{ key: "review", label: "Review pesanan", shortLabel: "Review" },
			{ key: "payment", label: "Pembayaran", shortLabel: "Bayar" },
			{ key: "receipt", label: "Selesai / Tracking", shortLabel: "Selesai" },
		] as const
		: [
			{ key: "table", label: "Pilih meja", shortLabel: "Meja" },
			{ key: "party", label: "Jumlah orang", shortLabel: "Orang" },
			{ key: "menu", label: "Pilih menu", shortLabel: "Menu" },
			{ key: "review", label: "Review pesanan", shortLabel: "Review" },
			{ key: "payment", label: "Pembayaran", shortLabel: "Bayar" },
			{ key: "receipt", label: "Selesai / Struk", shortLabel: "Selesai" },
		] as const;
	const normalizedStep = step === "refill" ? "party" : step;
	const activeIndex = Math.max(0, steps.findIndex((item) => item.key === normalizedStep));
	const activeStep = steps[activeIndex];

	return (
		<div className="mx-2 mt-2" aria-label={`Progress order: Langkah ${activeIndex + 1} dari ${steps.length}, ${activeStep.label}`}>
			{onModeChange ? <div className="mb-2 rounded-xl border border-primary/15 bg-primary/5 p-1.5" role="group" aria-label="Jenis pesanan">
				<p className="px-2 pb-1 text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">Pilih jenis pesanan</p>
				<div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/70 p-1">
					{([{ key: "dine_in", label: "Dine In", description: "Makan di tempat" }, { key: "delivery", label: "Delivery", description: "Antar ke alamat" }] as const).map((option) => <button key={option.key} type="button" onClick={() => onModeChange(option.key)} aria-pressed={mode === option.key} className={cn("min-h-12 rounded-lg px-3 py-1.5 text-left transition-all", mode === option.key ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-foreground")}><span className="block text-xs font-black">{option.label}</span><span className="mt-0.5 block text-[10px] font-semibold leading-tight">{option.description}</span></button>)}
				</div>
			</div> : null}
		<div className="rounded-2xl border border-border/70 bg-card/95 px-3 py-2.5 shadow-sm">
			<div className="flex items-center justify-between gap-3">
				<div className="min-w-0">
					<p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Progress pesanan</p>
					<p className="mt-0.5 truncate text-xs font-black text-foreground">{activeStep.label}</p>
				</div>
				<span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-black text-primary">Langkah {activeIndex + 1} dari {steps.length}</span>
			</div>
			<div className="mt-2.5 flex items-start" role="progressbar" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={activeIndex + 1} aria-valuetext={`Langkah ${activeIndex + 1} dari ${steps.length}: ${activeStep.label}`}>
				{steps.map((item, index) => (
					<div key={item.key} className="relative flex min-w-0 flex-1 flex-col items-center">
						{index < steps.length - 1 ? <div className={cn("absolute left-1/2 right-[-50%] top-3.5 z-0 h-1 rounded-full", index < activeIndex ? "bg-primary" : "bg-muted")} aria-hidden="true" /> : null}
						<div className={cn("relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 bg-card text-[10px] font-black transition-colors", index < activeIndex ? "border-primary bg-primary text-primary-foreground" : index === activeIndex ? "border-primary text-primary ring-4 ring-primary/10" : "border-muted-foreground/25 text-muted-foreground")}>{index < activeIndex ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}</div>
						<span className={cn("mt-1.5 w-full px-0.5 text-center text-[9px] font-semibold leading-tight text-muted-foreground", index === activeIndex && "font-black text-primary")}>{item.shortLabel}</span>
					</div>
				))}
			</div>
		</div>
		</div>
	);
}
