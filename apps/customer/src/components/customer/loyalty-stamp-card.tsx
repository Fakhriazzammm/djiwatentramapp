import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Djiwa3DIcon } from "@djiwaapps/web-shared";
import { NewTag } from "@/components/customer/new-badge";
import { LOYALTY_SELECTED_KEY, rewardHint, rewardTitle, type LoyaltyCard, type LoyaltyReward } from "@/lib/loyalty-client";
import "./loyalty-stamp.css";

const currencyId = (v: number) => `Rp${Math.round(v).toLocaleString("id-ID")}`;
const isMilestone = (n: number) => n === 5 || n === 10;

function scallop() {
	let d = "";
	for (let i = 0; i < 32; i++) {
		const a = (i / 32) * Math.PI * 2, r = i % 2 ? 20.5 : 22.5;
		d += `${i ? "L" : "M"}${(24 + Math.cos(a) * r).toFixed(2)} ${(24 + Math.sin(a) * r).toFixed(2)}`;
	}
	return `${d}Z`;
}
const SCALLOP = scallop();

/** Segel stempel bergerigi bergambar cangkir; emas untuk stempel 5 dan 10, biru untuk lainnya. */
function Seal({ gold, rest, rot }: { gold: boolean; rest: boolean; rot: number }) {
	const c = gold ? ["#ffe28a", "#ffbf2e", "#ff8a3d", "#7a3b00"] : ["#6fb6ff", "#2f8cf0", "#0b66c3", "#ffffff"];
	const id = gold ? "ls-g-gold" : "ls-g-blue";
	return (
		<svg viewBox="0 0 48 48" className={`h-full w-full overflow-visible ${rest ? "ls-rest" : ""}`} style={{ transform: `rotate(${rot}deg)` }} aria-hidden="true">
			<defs><radialGradient id={id} cx="35%" cy="30%"><stop offset="0" stopColor={c[0]} /><stop offset=".55" stopColor={c[1]} /><stop offset="1" stopColor={c[2]} /></radialGradient></defs>
			<path d={SCALLOP} fill={`url(#${id})`} />
			<circle cx="24" cy="24" r="15.5" fill="none" stroke={c[3]} strokeOpacity=".55" strokeWidth="1.2" strokeDasharray="2 2" />
			<path className="ls-draw" d="M15 22h16v5a8 8 0 01-16 0zM31 23h2.5a3 3 0 010 6H31M20 15c-1 2 1 3 0 5M25 15c-1 2 1 3 0 5" fill="none" stroke={c[3]} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
			<ellipse className="ls-shine" cx="18" cy="15" rx="7" ry="3.5" fill="#fff" transform="rotate(-30 18 15)" />
		</svg>
	);
}

/** Percikan dan cincin kejut dari tengah slot, lewat Web Animations API supaya tidak perlu state per partikel. */
function burst(el: HTMLElement, big: boolean) {
	const ring = document.createElement("div");
	ring.className = "ls-ring";
	el.appendChild(ring);
	window.setTimeout(() => ring.remove(), 900);
	const colors = ["#ffe28a", "#2f8cf0", "#ff8a3d", "#8ae8ff", "#ffffff"];
	for (let k = 0; k < (big ? 34 : 18); k++) {
		const p = document.createElement("i");
		Object.assign(p.style, { position: "absolute", left: "50%", top: "50%", width: "7px", height: "7px", borderRadius: "9999px", pointerEvents: "none", background: colors[k % 5] });
		el.appendChild(p);
		const a = Math.random() * Math.PI * 2, d = (big ? 90 : 46) + Math.random() * 50;
		p.animate(
			[{ transform: "translate(-50%,-50%) scale(1)", opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d}px) scale(0)`, opacity: 0 }],
			{ duration: 700 + Math.random() * 500, easing: "cubic-bezier(.1,.8,.3,1)" },
		).onfinish = () => p.remove();
	}
}

function confetti(host: HTMLElement, count: number) {
	const symbols = ["☕", "✨", "⭐", "🍜", "🎉"];
	for (let k = 0; k < count; k++) {
		const c = document.createElement("div");
		c.textContent = symbols[k % 5];
		Object.assign(c.style, { position: "absolute", left: "50%", top: "48%", fontSize: "18px", pointerEvents: "none", zIndex: "60" });
		host.appendChild(c);
		const dx = (Math.random() - 0.5) * 420, dy = -(120 + Math.random() * 260);
		c.animate(
			[
				{ transform: "translate(0,0) rotate(0)", opacity: 1 },
				{ transform: `translate(${dx}px,${dy}px) rotate(${Math.random() * 600}deg)`, opacity: 1, offset: 0.45 },
				{ transform: `translate(${dx * 1.2}px,${dy + 620}px) rotate(${Math.random() * 800}deg)`, opacity: 0 },
			],
			{ duration: 1700 + Math.random() * 700, easing: "ease-out" },
		).onfinish = () => c.remove();
	}
}

/** Kartu ringkas di beranda: progres 10 titik, sisa pesanan menuju hadiah, dan status stempel hari ini. */
export function HomeLoyaltyCard({ card, onOpen }: { card: LoyaltyCard | null; onOpen: () => void }) {
	const reduce = useReducedMotion();
	if (card && !card.enabled) return null;
	const n = card ? card.stamps.length : 0;
	const next = n < 5 ? 5 : 10;
	const left = n >= 10 ? 0 : next - n;
	const available = card?.rewards.filter((r) => r.status === "available").length ?? 0;
	const subtitle = !card ? "Pesan tiap hari, kumpulkan stempel" : available > 0 ? `${available} hadiah siap dipakai` : n >= 10 ? "Kartu penuh" : `${left} pesanan lagi dapat hadiah`;
	return (
		<motion.button
			type="button"
			onClick={onOpen}
			initial={reduce ? false : { opacity: 0, y: 20 }}
			animate={{ opacity: 1, y: 0 }}
			transition={{ duration: 0.55, delay: 0.38 }}
			whileTap={{ scale: 0.985 }}
			aria-label="Buka Kartu Stempel Djiwa"
			className="relative mt-2.5 block w-full overflow-hidden rounded-[20px] bg-card px-3 py-2.5 text-left shadow-[0_0_0_1px_hsl(var(--border)),0_4px_12px_rgba(20,60,110,0.05)]"
		>
			<span aria-hidden="true" className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-[radial-gradient(circle,rgba(255,191,46,.28),transparent_70%)]" />
			<span className="relative flex items-center gap-2.5">
				<Djiwa3DIcon name="loyalty-stamp-card" size="sm" className="h-11 w-11" />
				<span className="min-w-0 flex-1">
					<span className="flex items-center gap-1.5 text-[13px] font-extrabold">Kartu Stempel<NewTag id="loyalty-stamp" /></span>
					<span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{subtitle}</span>
				</span>
				<span className="text-xl font-black tabular-nums text-primary">{n}<span className="text-xs font-semibold text-muted-foreground">/10</span></span>
			</span>
			<span className="relative mt-2.5 grid grid-cols-10 gap-1" aria-hidden="true">
				{Array.from({ length: 10 }, (_, i) => {
					const pos = i + 1, on = pos <= n, gift = isMilestone(pos);
					return <i key={pos} className={`aspect-square rounded-full transition-all duration-500 ${on ? (gift ? "bg-gradient-to-br from-[#ffbf2e] to-[#ff8a3d] shadow-[0_0_8px_rgba(255,170,40,.6)]" : "bg-gradient-to-br from-[#2f8cf0] to-primary") : `bg-muted ${gift ? "ring-2 ring-[#ffbf2e]" : "ring-[1.5px] ring-border"}`}`} />;
				})}
			</span>
		</motion.button>
	);
}

type SheetProps = {
	card: LoyaltyCard | null;
	loading: boolean;
	open: boolean;
	onClose: () => void;
	onSeen: () => void;
	onOrder: () => void;
	onUseReward: (rewardId: string) => void;
};

/** Sheet detail: kartu 10 stempel, animasi untuk stempel baru, pengungkapan hadiah, dan daftar hadiah. */
export function LoyaltyCardSheet({ card, loading, open, onClose, onSeen, onOrder, onUseReward }: SheetProps) {
	const reduce = Boolean(useReducedMotion());
	const gridRef = useRef<HTMLDivElement>(null);
	const cardRef = useRef<HTMLDivElement>(null);
	const sheetRef = useRef<HTMLDivElement>(null);
	const [stamped, setStamped] = useState<Set<number>>(new Set());
	const [reveal, setReveal] = useState<LoyaltyReward | null>(null);
	const [revealDone, setRevealDone] = useState(false);
	const [tilt, setTilt] = useState<{ x: number; y: number } | null>(null);
	const played = useRef(false);

	const serverStamps = card?.stamps ?? [];
	const unseen = useMemo(() => serverStamps.filter((s) => !s.seen).map((s) => s.position), [serverStamps]);
	const pendingRewards = useMemo(() => (card?.rewards ?? []).filter((r) => !r.revealed && r.status === "available"), [card]);

	// Saat sheet dibuka: stempel lama langsung tampil, stempel baru dibanting satu per satu.
	useEffect(() => {
		if (!open || !card) { played.current = false; return; }
		if (played.current) return;
		played.current = true;
		const base = new Set(serverStamps.filter((s) => s.seen).map((s) => s.position));
		setStamped(base);
		if (unseen.length === 0 && pendingRewards.length === 0) return;
		const timers: number[] = [];
		unseen.forEach((pos, i) => {
			timers.push(window.setTimeout(() => {
				setStamped((cur) => new Set(cur).add(pos));
				timers.push(window.setTimeout(() => {
					const slot = gridRef.current?.querySelector<HTMLElement>(`[data-slot="${pos}"]`);
					if (slot) burst(slot, isMilestone(pos));
					const c = cardRef.current;
					if (c && !reduce) { c.classList.remove("ls-shake"); void c.offsetWidth; c.classList.add("ls-shake"); }
				}, 240));
			}, 500 + i * 900));
		});
		const end = 500 + unseen.length * 900 + 700;
		timers.push(window.setTimeout(() => {
			if (pendingRewards[0]) { setRevealDone(false); setReveal(pendingRewards[0]); } else onSeen();
		}, end));
		return () => timers.forEach((t) => window.clearTimeout(t));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, card]);

	useEffect(() => {
		if (!reveal) return;
		const t = window.setTimeout(() => {
			setRevealDone(true);
			if (sheetRef.current) confetti(sheetRef.current, reveal.milestone === 10 ? 56 : 34);
		}, 2700);
		return () => window.clearTimeout(t);
	}, [reveal]);

	const n = serverStamps.length;
	const next = n < 5 ? 5 : 10;
	const rewards = (card?.rewards ?? []).filter((r) => r.status === "available");
	const history = (card?.rewards ?? []).filter((r) => r.status !== "available").slice(0, 3);
	const doneCount = card ? Math.max(stamped.size, 0) : 0;
	const rail = `${Math.min(100, (Math.max(doneCount, n - unseen.length) / 10) * 100)}%`;

	// Daftar putaran undian: acak label hadiah lain, hadiah asli di akhir.
	const reelItems = useMemo(() => {
		if (!reveal) return [] as string[];
		const fillers = ["Diskon 10%", "Gratis Air Mineral", "Diskon 15%", "Gratis Banana Bread", "Diskon 20%", "Gratis Lemon Tea"];
		return [...Array.from({ length: 22 }, (_, i) => fillers[(i * 5 + 3) % fillers.length]), rewardTitle(reveal), fillers[0]];
	}, [reveal]);

	const claim = () => { setReveal(null); onSeen(); };

	return (
		<AnimatePresence>
			{open ? (
				<motion.div className="fixed inset-0 z-[70] flex justify-center bg-black/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
					<motion.div
						ref={sheetRef}
						role="dialog"
						aria-label="Kartu Stempel Djiwa"
						onClick={(e) => e.stopPropagation()}
						initial={reduce ? false : { y: "100%" }}
						animate={{ y: 0 }}
						exit={{ y: "100%" }}
						transition={{ type: "spring", stiffness: 260, damping: 30 }}
						className="relative mt-10 flex w-full max-w-md flex-col overflow-y-auto rounded-t-[28px] bg-background px-3.5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3"
					>
						<div className="mx-auto h-1.5 w-10 rounded-full bg-border" />
						<div className="mb-3 mt-3 flex items-center justify-between">
							<h2 className="flex items-center gap-2 text-lg font-black tracking-tight"><Djiwa3DIcon name="loyalty-stamp-press" size="micro" className="h-7 w-7" />Kartu Stempel</h2>
							<button type="button" onClick={onClose} aria-label="Tutup" className="flex h-11 w-11 items-center justify-center rounded-full bg-card shadow-[0_0_0_1px_hsl(var(--border))]"><X className="h-4 w-4" /></button>
						</div>

						<div style={{ perspective: 900 }}>
							<div
								ref={cardRef}
								onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setTilt({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }); }}
								onPointerLeave={() => setTilt(null)}
								className="relative overflow-hidden rounded-[28px] p-4 shadow-[0_0_0_1px_hsl(var(--border)),0_18px_36px_-18px_rgba(11,102,195,.5)]"
								style={{
									background: "linear-gradient(135deg,#f6fbff 0%,#dcecff 55%,#cfe3ff 100%)",
									transform: tilt && !reduce ? `rotateY(${(tilt.x - 0.5) * 14}deg) rotateX(${(0.5 - tilt.y) * 14}deg)` : undefined,
									transition: "transform .15s ease-out",
								}}
							>
								<span aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-55 mix-blend-soft-light" style={{ background: `radial-gradient(240px 180px at ${(tilt?.x ?? 0.3) * 100}% ${(tilt?.y ?? 0.15) * 100}%,rgba(255,255,255,.95),transparent 62%),conic-gradient(from ${(tilt?.x ?? 0.2) * 360}deg,#ff9ad9,#8ae8ff,#fff48a,#8affb0,#ff9ad9)` }} />
								<div className="relative flex items-start justify-between">
									<div><p className="text-[15px] font-black text-[#0d2c57]">Djiwa Tentram</p><p className="mt-0.5 text-[11.5px] text-slate-600">1 hari, 1 pesanan, 1 stempel</p></div>
									<p className="text-[34px] font-black leading-none tracking-tight text-primary tabular-nums">{Math.max(stamped.size, n - unseen.length)}<span className="text-[13px] font-semibold text-slate-500">/10</span></p>
								</div>
								<div ref={gridRef} className="relative my-4 grid grid-cols-5 gap-x-2 gap-y-3">
									{Array.from({ length: 10 }, (_, i) => {
										const pos = i + 1, gift = isMilestone(pos);
										const on = stamped.has(pos) || (!open && serverStamps.some((s) => s.position === pos));
										const isNext = !on && pos === Math.max(stamped.size, n - unseen.length) + 1;
										return (
											<div key={pos} data-slot={pos} className={`relative grid aspect-square place-items-center rounded-full bg-white text-[13px] font-bold text-slate-500 shadow-[inset_0_2px_5px_rgba(20,60,110,.14),0_0_0_1.5px_hsl(var(--border))] ${gift ? "!shadow-[inset_0_2px_5px_rgba(20,60,110,.1),0_0_0_2px_#ffbf2e]" : ""} ${isNext ? "ls-slot-next" : ""}`}>
												{gift ? null : <span>{pos}</span>}
												{gift && !on ? <Djiwa3DIcon name="loyalty-reward-gift" size="micro" className="ls-bob h-3/5 w-3/5" /> : null}
												{on ? <div className={`pointer-events-none absolute -inset-[3px] ${stamped.has(pos) && unseen.includes(pos) ? "ls-slam" : ""}`}><Seal gold={gift} rest={!unseen.includes(pos)} rot={((pos * 37) % 16) - 8} /></div> : null}
											</div>
										);
									})}
								</div>
								<div className="relative h-[9px] overflow-hidden rounded-full bg-primary/15"><i className="ls-rail-fill absolute inset-y-0 left-0 rounded-full transition-[width] duration-1000" style={{ width: rail }} /></div>
								<div className="relative mt-2 flex justify-between text-[11.5px] text-slate-600">
									<span>{n >= 10 ? "Kartu penuh!" : <><b className="text-primary">{next - n}</b> lagi menuju {next === 5 ? "hadiah acak" : "hadiah spesial"}</>}</span>
									<span>Hadiah di stempel <b className="text-primary">5</b> &amp; <b className="text-primary">10</b></span>
								</div>
							</div>
						</div>

						<div className={`mt-3 flex items-center gap-3 rounded-2xl px-3.5 py-3 ${card?.todayStamped ? "bg-emerald-50 text-emerald-900" : "bg-primary/10 text-foreground"}`}>
							<span className="min-w-0 flex-1 text-[12.5px] font-semibold leading-snug">{card?.todayStamped ? "Stempel hari ini sudah masuk. Kembali besok untuk stempel berikutnya." : `Pesan hari ini (min. ${currencyId(card?.minOrderAmount ?? 15000)}) dan stempelnya masuk setelah pesanan lunas.`}</span>
							{card?.todayStamped ? null : <button type="button" onClick={onOrder} className="min-h-11 shrink-0 rounded-xl bg-primary px-4 text-[13px] font-bold text-primary-foreground active:scale-[.97]">Pesan</button>}
						</div>

						<h3 className="mb-2 mt-5 text-sm font-bold">Hadiah saya</h3>
						<div className="grid gap-2">
							{loading && !card ? <p className="rounded-2xl bg-card p-3 text-center text-xs text-muted-foreground shadow-[0_0_0_1px_hsl(var(--border))]">Memuat kartu...</p> : null}
							{card && rewards.length === 0 ? <p className="rounded-2xl bg-card p-3 text-center text-xs text-muted-foreground shadow-[0_0_0_1px_hsl(var(--border))]">Belum ada hadiah. Kumpulkan 5 stempel pertama.</p> : null}
							{rewards.map((r) => (
								<div key={r.id} className="flex items-center gap-3 rounded-2xl bg-card p-3 shadow-[0_0_0_1px_hsl(var(--border))]">
									<span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10"><Djiwa3DIcon name="loyalty-reward-gift" size="micro" className="h-8 w-8" /></span>
									<span className="min-w-0 flex-1"><b className="block truncate text-[13px]">{rewardTitle(r)}</b><span className="block text-[11.5px] text-muted-foreground">{rewardHint(r)} · sampai {new Date(r.expiresAt).toLocaleDateString("id-ID", { day: "numeric", month: "short" })}</span></span>
									<button type="button" onClick={() => onUseReward(r.id)} className="min-h-11 shrink-0 rounded-xl bg-primary px-3.5 text-xs font-bold text-primary-foreground active:scale-[.97]">Pakai</button>
								</div>
							))}
							{history.map((r) => (
								<div key={r.id} className="flex items-center gap-3 rounded-2xl bg-muted/40 p-3 opacity-70"><span className="min-w-0 flex-1 text-[12px]"><b>{rewardTitle(r)}</b> · {r.status === "used" ? "sudah dipakai" : "kedaluwarsa"}</span></div>
							))}
						</div>
						<p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">Diskon hadiah maksimal {card?.maxDiscountPercent ?? 20}% dan tidak digabung dengan diskon Djiwa Pay. Stempel tidak hangus.</p>

						<AnimatePresence>
							{reveal ? (
								<motion.div className="absolute inset-0 z-40 grid place-items-center rounded-t-[28px] bg-[radial-gradient(circle_at_50%_40%,rgba(13,44,87,.9),rgba(5,14,32,.96))] text-center text-white backdrop-blur" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
									<div className="w-[290px]">
										<span className="inline-block rounded-full bg-gradient-to-r from-[#ffbf2e] to-[#ff8a3d] px-2.5 py-1 text-[10.5px] font-extrabold tracking-wider text-[#5b3300]">{reveal.milestone === 10 ? "HADIAH KARTU PENUH" : "HADIAH STEMPEL 5"}</span>
										<div className={`relative mx-auto mt-4 h-36 w-36 ${revealDone ? "ls-chest-open" : "ls-chest"}`}>
											<div className="ls-orbit" aria-hidden="true">{Array.from({ length: 8 }, (_, i) => <i key={i} style={{ transform: `rotate(${i * 45}deg)` }} />)}</div>
											<Djiwa3DIcon name="loyalty-reward-gift" size="xl" className="h-36 w-36 drop-shadow-[0_10px_26px_rgba(255,191,46,.65)]" />
										</div>
										<div className="mx-auto mt-4 h-[60px] w-[260px] overflow-hidden rounded-2xl bg-white/15 shadow-[inset_0_0_0_1.5px_rgba(255,255,255,.3)]" aria-hidden="true">
											<div style={{ transform: `translateY(${-60 * 22}px)`, transition: "transform 2.4s cubic-bezier(.1,.8,.1,1)" }} ref={(el) => { if (el) { el.style.transition = "none"; el.style.transform = "translateY(0)"; void el.offsetHeight; el.style.transition = "transform 2.4s cubic-bezier(.1,.8,.1,1)"; el.style.transform = `translateY(${-60 * 22}px)`; } }}>
												{reelItems.map((t, i) => <p key={i} className="m-0 h-[60px] text-base font-bold leading-[60px]">{t}</p>)}
											</div>
										</div>
										<div className={`mt-4 transition-all duration-700 ${revealDone ? "scale-100 opacity-100" : "scale-50 opacity-0"}`}>
											<p className="bg-gradient-to-r from-[#ffe58a] via-white to-[#ffb36a] bg-clip-text text-2xl font-black text-transparent">{rewardTitle(reveal)}</p>
											<p className="mt-1 text-xs opacity-80">{rewardHint(reveal)}</p>
										</div>
										{revealDone ? <button type="button" onClick={claim} className="mt-4 min-h-11 rounded-full bg-gradient-to-r from-[#ffbf2e] to-[#ff8a3d] px-7 text-sm font-extrabold text-[#4a2300]">Simpan ke Hadiah Saya</button> : null}
									</div>
								</motion.div>
							) : null}
						</AnimatePresence>
					</motion.div>
				</motion.div>
			) : null}
		</AnimatePresence>
	);
}

/** Pemilih hadiah di checkout. Tidak ditampilkan bila tidak ada hadiah; menjelaskan alasan bila tidak bisa dipakai. */
export function LoyaltyRewardPicker({
	rewards,
	selectedId,
	onSelect,
	disabledReason,
	discounts,
}: {
	rewards: LoyaltyReward[];
	selectedId: string | null;
	onSelect: (id: string | null) => void;
	disabledReason: string | null;
	discounts: Record<string, number>;
}) {
	const available = rewards.filter((r) => r.status === "available");
	if (available.length === 0) return null;
	return (
		<div className="rounded-[24px] bg-white p-4 shadow-[0_10px_30px_rgba(15,35,71,0.07)]">
			<p className="flex items-center gap-2 text-sm font-black"><Djiwa3DIcon name="loyalty-reward-gift" size="micro" className="h-7 w-7" />Hadiah stempel</p>
			{disabledReason ? <p className="mt-2 rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{disabledReason}</p> : null}
			<div className="mt-2 grid gap-2" role="radiogroup" aria-label="Pilih hadiah stempel">
				{available.map((r) => {
					const value = discounts[r.id] ?? 0, usable = !disabledReason && value > 0, selected = selectedId === r.id;
					return (
						<button
							key={r.id}
							type="button"
							role="radio"
							aria-checked={selected}
							disabled={!usable}
							onClick={() => onSelect(selected ? null : r.id)}
							className={`flex min-h-11 items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${selected ? "bg-primary/10 ring-2 ring-primary" : "bg-muted/40 ring-1 ring-border"} ${usable ? "active:scale-[.99]" : "opacity-55"}`}
						>
							<span className="min-w-0 flex-1"><b className="block truncate text-[13px]">{rewardTitle(r)}</b><span className="block text-[11.5px] text-muted-foreground">{usable ? `Potongan ${currencyId(value)}` : r.kind === "free_product" ? "Tambahkan produknya ke keranjang" : rewardHint(r)}</span></span>
							<span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${selected ? "border-primary bg-primary" : "border-border"}`}>{selected ? <span className="h-2 w-2 rounded-full bg-white" /> : null}</span>
						</button>
					);
				})}
			</div>
		</div>
	);
}

export { LOYALTY_SELECTED_KEY };
