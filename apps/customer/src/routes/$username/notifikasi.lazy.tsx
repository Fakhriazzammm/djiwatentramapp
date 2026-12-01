import { CustomerHeader } from "@/components/customer/customer-shell";
import { createLazyFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Bell, CheckCheck, LogIn } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useCustomerAuth } from "@/hooks/use-customer-auth";
import { useCustomerOrders } from "@/hooks/use-customer-data";
import { currency } from "@/components/customer/types";
import { getDisplayOrderNumber } from "@djiwaapps/web-shared/lib/order-number";
import { CustomerSectionSkeleton } from "@/components/customer/customer-states";
import { CustomerPushActivation } from "@/components/customer/customer-push-activation";
import { ReviewPromptCarousel } from "@/components/customer/review-prompt-carousel";
import { markAllCustomerWalletNotificationsRead, markCustomerWalletNotificationRead, readCustomerWalletNotifications, type CustomerWalletNotification } from "@/lib/customer-wallet-adapter";
import { notifyWalletNotificationsChanged } from "@/hooks/use-customer-wallet-notifications";

export const Route = createLazyFileRoute("/$username/notifikasi")({
	component: NotifikasiPage,
});

const SEEN_KEY = "djiwa-customer-notif-seen";

const STATUS_MESSAGE: Record<string, string> = {
	pending: "sedang menunggu konfirmasi",
	preparing: "sedang disiapkan dapur",
	processing: "sedang diproses",
	ready: "sudah siap — silakan diambil",
	served: "sudah disajikan, selamat menikmati!",
	completed: "telah selesai. Terima kasih!",
	paid: "pembayarannya sudah diterima",
	cancelled: "dibatalkan",
	canceled: "dibatalkan",
};

const timeAgo = (ms: number) => {
	const diff = Date.now() - ms;
	if (diff < 60_000) return "Baru saja";
	if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} menit lalu`;
	if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} jam lalu`;
	if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} hari lalu`;
	return new Date(ms).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
};

function NotifikasiPage() {
	const { username } = Route.useParams();
	const navigate = useNavigate();
	const { isAuthenticated, isLoading: authLoading, customer } = useCustomerAuth();
	const { orders, isLoading } = useCustomerOrders();
	const [walletNotifications, setWalletNotifications] = useState<CustomerWalletNotification[] | undefined>(undefined);
	const [walletNotificationsError, setWalletNotificationsError] = useState<string | null>(null);
	useEffect(() => {
		if (!customer?.sourceId || !customer.email || !isAuthenticated) { setWalletNotifications([]); return; }
		let cancelled = false;
		void readCustomerWalletNotifications(customer.sourceId, customer.email).then((items) => { if (!cancelled) setWalletNotifications(items); }).catch((error) => { if (!cancelled) { setWalletNotifications([]); setWalletNotificationsError(error instanceof Error ? error.message : "Notifikasi saldo belum dapat dimuat"); } });
		return () => { cancelled = true; };
	}, [customer?.email, customer?.sourceId, isAuthenticated]);

	// Timestamp terakhir kali halaman ini dibuka → penanda "belum dibaca"
	// First visit: seed ke sekarang agar riwayat lama tidak tampil "baru semua".
	const [lastSeen, setLastSeen] = useState<number>(() => {
		try {
			const stored = localStorage.getItem(SEEN_KEY);
			if (stored === null) {
				localStorage.setItem(SEEN_KEY, String(Date.now()));
				return Date.now();
			}
			return Number(stored ?? 0);
		} catch {
			return Date.now();
		}
	});

	const persistLastSeen = (timestamp: number) => {
		const next = Math.max(lastSeen, timestamp);
		setLastSeen(next);
		try { localStorage.setItem(SEEN_KEY, String(next)); } catch {}
	};

	const markAllRead = async () => {
		persistLastSeen(Date.now());
		if (!customer?.sourceId || !customer.email) return;
		try { await markAllCustomerWalletNotificationsRead(customer.sourceId, customer.email); setWalletNotifications((items) => items?.map((item) => ({ ...item, unread: false }))); notifyWalletNotificationsChanged(); } catch { /* local order notifications remain usable */ }
	};
	const markNotificationRead = async (createdAt: number, walletNotificationId?: string) => {
		persistLastSeen(createdAt);
		if (!walletNotificationId || !customer?.sourceId || !customer.email) return;
		try { await markCustomerWalletNotificationRead(customer.sourceId, customer.email, walletNotificationId); setWalletNotifications((items) => items?.map((item) => item.id === walletNotificationId ? { ...item, unread: false } : item)); notifyWalletNotificationsChanged(); } catch { /* best effort */ }
	};

	const goHome = () => navigate({ to: "/$username", params: { username } });

	const memberGreeting = useMemo(() => {
		if (!customer?.sourceId || !customer.createdAt) return null;
		const createdAt = Date.parse(customer.createdAt);
		if (!Number.isFinite(createdAt) || Date.now() - createdAt < 0 || Date.now() - createdAt > 24 * 60 * 60 * 1000) return null;
		return {
			id: `member-greeting-${customer.sourceId}`,
			title: `Selamat datang, ${customer.name || "Member"}!`,
			message: "Akun member kamu sudah aktif. Mulai pesan, gunakan Djiwa Pay, dan cek promo spesial untukmu.",
			createdAt,
			 unread: createdAt > lastSeen,
			isGreeting: true,
		};
	}, [customer?.createdAt, customer?.name, customer?.sourceId, lastSeen]);

	const notifications = useMemo(() => {
		if (!orders || walletNotifications === undefined) return undefined;
		const orderNotifications = orders.map((order) => {
			const statusKey = order.status?.toLowerCase?.() ?? "";
			return {
				id: order.id,
				title: `Pesanan #${getDisplayOrderNumber(order.orderNumber, { sequence: (order as any).dailyReceiptNo ?? (order as any).daily_receipt_no, createdAt: order.createdAt, source: (order as any).source, sourceApp: (order as any).sourceApp, businessUnit: (order as any).businessUnit, orderType: (order as any).orderType, platform: (order as any).platform }) || order.id.slice(0, 8)}`,
				message: `Pesananmu (${currency(order.totalAmount)}) ${STATUS_MESSAGE[statusKey] ?? `berstatus ${order.status}`}.`,
				createdAt: order.createdAt,
				unread: order.createdAt > lastSeen,
				isGreeting: false,
			};
		});
		const walletItems = walletNotifications.map((item) => ({
			id: `wallet-${item.id}`,
			title: item.title,
			message: item.message,
			createdAt: Date.parse(item.created_at),
			unread: item.unread,
			isGreeting: false,
			walletNotificationId: item.id,
			notificationType: item.notification_type,
		}));
		return memberGreeting ? [memberGreeting, ...walletItems, ...orderNotifications] : [...walletItems, ...orderNotifications];
	}, [memberGreeting, orders, lastSeen, walletNotifications]);
	const unreadCount = notifications?.filter((notification) => notification.unread).length ?? 0;

	return (
		<div className="app-page min-h-app">
			<div className="app-shell mx-auto min-h-app max-w-md bg-background">
				<CustomerHeader title="Notifikasi" subtitle="Djiwa Tentram" onBack={goHome} leading={<ArrowLeft className="h-4 w-4" />} right={isAuthenticated && unreadCount > 0 ? <button type="button" onClick={markAllRead} className="flex min-h-10 items-center gap-1 rounded-xl px-2 text-[10px] font-black text-primary transition-colors hover:bg-primary/10 active:scale-[.97]" aria-label="Tandai semua notifikasi sudah dibaca"><CheckCheck className="h-3.5 w-3.5" /> Tandai dibaca</button> : undefined} />

				<main className="px-3 py-4">
					<CustomerPushActivation />
					<ReviewPromptCarousel orders={orders} className="mb-3" />
					{authLoading ? (
						<CustomerSectionSkeleton label="Memeriksa akun" />
					) : !isAuthenticated ? (
						/* ── Guest: ajak login ── */
						<div className="flex flex-col items-center rounded-3xl border border-border bg-card px-4 py-10 text-center shadow-sm">
							<Bell aria-hidden="true" className="h-8 w-8 text-primary" strokeWidth={2} />
							<h2 className="mt-3 font-display text-base font-black">Notifikasi</h2>
							<p className="mt-1 text-xs leading-relaxed text-muted-foreground">
								Masuk sebagai member untuk menerima update status pesanan dan info promo di sini.
							</p>
							<button
								type="button"
								onClick={goHome}
								className="mt-4 flex min-h-11 items-center gap-1.5 rounded-[14px] bg-primary px-4 py-2.5 text-xs font-black text-white shadow-sm"
							>
								<LogIn className="h-3.5 w-3.5" /> Masuk / Daftar
							</button>
						</div>
					) : isLoading || notifications === undefined ? (
						<CustomerSectionSkeleton label="Memuat notifikasi" />
					) : notifications.length === 0 ? (
						<div className="flex flex-col items-center rounded-3xl border border-dashed border-border px-4 py-10 text-center">
							<Bell className="h-6 w-6 text-muted-foreground/50" />
							<p className="mt-2 text-xs text-muted-foreground">Belum ada notifikasi. Update pesananmu akan muncul di sini.</p>
							<button
								type="button"
								onClick={() => navigate({ to: "/$username/order", params: { username }, search: { step: "table" } })}
								className="mt-3 min-h-11 rounded-[14px] bg-primary px-4 py-2.5 text-xs font-black text-white shadow-sm"
							>
								Pesan sekarang
							</button>
						</div>
					) : (
						<div className="space-y-2">
							{walletNotificationsError ? <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">{walletNotificationsError}</p> : null}
							{notifications.map((notif) => (
								<button
									type="button"
									key={notif.id}
								onClick={() => { const walletNotificationId = "walletNotificationId" in notif && typeof notif.walletNotificationId === "string" ? notif.walletNotificationId : undefined; void markNotificationRead(notif.createdAt, walletNotificationId); if (notif.isGreeting) goHome(); else if ("notificationType" in notif && typeof notif.notificationType === "string" && notif.notificationType.startsWith("jumat_berkah")) navigate({ to: "/$username/jumat-berkah", params: { username }, search: {} }); else if (walletNotificationId) navigate({ to: "/$username/saldo", params: { username } }); else navigate({ to: "/$username/riwayat", params: { username } }); }}
									className={`flex w-full gap-3 rounded-[20px] border px-3 py-3 text-left shadow-sm transition-all duration-[180ms] active:scale-[.98] ${notif.unread ? "border-primary/30 bg-primary/5" : "border-border bg-card"}`}
								>
									<div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${notif.unread ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`}>
										<Bell className="h-3.5 w-3.5" />
									</div>
									<div className="min-w-0">
										<div className="flex items-center gap-1.5">
											<p className="break-words text-xs font-black">{notif.title}</p>
											{notif.unread ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" /> : null}
										</div>
										<p className="text-[11px] leading-snug text-muted-foreground">{notif.message}</p>
										<p className="mt-0.5 text-[10px] text-muted-foreground/70">{timeAgo(notif.createdAt)}</p>
									</div>
								</button>
							))}
						</div>
					)}
				</main>
			</div>
		</div>
	);
}
