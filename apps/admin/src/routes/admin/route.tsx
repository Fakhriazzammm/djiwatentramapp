import {
	createFileRoute,
	Link,
	Outlet,
	useLocation,
	useNavigate,
	useSearch,
} from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import {
	Archive,
	Building2,
	Workflow,
	BookOpen,
	Bell,
	Calculator,
	Calendar,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	ClipboardList,
	ChefHat,
	Beer,
	FileBarChart,
	FileText,
	FileSignature,
	Gauge,
	Gamepad2,
	Grid3X3,
	PanelLeft,
	LayoutDashboard,
	List,
	LogOut,
	Monitor,
	MoreHorizontal,
	Package,
	Percent,
	ShieldAlert,
	Settings,
	ShoppingBag,
	Smartphone,
	Sparkles,
	Truck,
	User,
	UserPlus,
	Users,
	Wallet,
	X,
	Receipt,
	ArrowLeft,
	BarChart3,
	CalendarDays,
	CheckCircle2,
	Search, HeartHandshake, CakeSlice,
	Megaphone,
	MessageSquare,
	Inbox,
	CalendarCheck,
	Mail } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { filterCommandItems, type AdminCommandItem } from "@/lib/admin-command-search";
import { AdminDialogHost } from "@/components/admin/admin-dialog-host";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useHybridSiteSettings } from "@/hooks/use-hybrid-pos-data";
import { useYumiAuth } from "@/hooks/useYumiAuth";
import { APP_VERSION } from "@/lib/version";
import { Footer } from "@/components/layout/Footer";
import { AdminNotificationCenter } from "@/components/admin-notification-center";

export const Route = createFileRoute("/admin")({
	component: AdminRouteLayout,
});

// Page title map for mobile header
const PAGE_TITLES: Record<string, string> = {
	"/admin": "Dashboard",
	"/admin/products": "Produk",
	"/admin/recipe": "Resep",
	"/admin/recipe/hpp": "HPP",
	"/admin/recipe/base": "Base Recipe",
	"/admin/inventory": "Inventaris",
	"/admin/stock-overview": "Ringkasan Stok",
	"/admin/finance": "Keuangan",
	"/admin/finance/flow": "Arus Dana",
	"/admin/finance/reports": "Laporan Keuangan",
	"/admin/finance/shift-reports": "Laporan Shift",
	"/admin/finance/transactions": "Riwayat Transaksi",
	"/admin/finance/accounting": "Chart of Accounts",
	"/admin/finance/expenses": "Pengeluaran",
	"/admin/orders": "Pesanan",
	"/admin/delivery": "Delivery Customer",
	"/admin/notifications": "Notifikasi",
	"/admin/order-mie-yamin": "Order Mie Yamin",
	"/admin/order-mie-yamin/orders": "Pesanan Mie Yamin",
	"/admin/order-mie-yamin/delivery": "Pengiriman Mie Yamin",
	"/admin/order-mie-yamin/settings": "Konfigurasi Mie Yamin",
	"/admin/order-mie-yamin/settings/notifications": "Notifikasi Mie Yamin",
	"/admin/discounts": "Promosi",
	"/admin/ai-chat": "Djiwa Tentram AI",
	"/admin/settings": "Pengaturan",
	"/admin/operational-team": "Tim Operasional",
	"/admin/karyawan": "Karyawan · Ringkasan Karyawan",
	"/admin/karyawan/": "Karyawan · Ringkasan Karyawan",
	"/admin/karyawan/data": "Karyawan · Data Karyawan",
	"/admin/karyawan/kehadiran": "Karyawan · Kehadiran",
	"/admin/karyawan/kehadiran/jadwal": "Karyawan · Jadwal",
	"/admin/karyawan/kehadiran/pengaturan": "Karyawan · Pengaturan Kehadiran",
	"/admin/karyawan/payroll": "Karyawan · Payroll",
	"/admin/karyawan/payroll/slip": "Karyawan · Slip Gaji",
	"/admin/karyawan/onboarding/kontrak": "Karyawan · Kontrak",
	"/admin/karyawan/cuti-izin": "Karyawan · Cuti & Izin",
	"/admin/karyawan/laporan": "Karyawan · Laporan",
	"/admin/operational-team/attendance": "Absensi",
	"/admin/operational-team/payroll": "Gaji & Role",
	"/admin/operational-team/payroll/slip": "Slip Gaji",
	"/admin/operational-team/attendance/pengaturan": "Pengaturan Absensi",
	"/admin/operational-team/register": "Register Karyawan",
	"/admin/operational-team/register/onboarding": "Onboarding Karyawan",
	"/admin/operational-team/register/contract": "Kontrak Kerja",
	"/admin/operational-team/karyawan": "Karyawan",
	"/admin/operational-team/karyawan/data": "Data Karyawan",
	"/admin/operational-team/register/riwayat": "Riwayat Kontrak",
	"/admin/operational-team/rekrutmen": "Rekrutmen",
	"/admin/rekrutmen": "Rekrutmen · Dashboard",
	"/admin/rekrutmen/": "Rekrutmen · Dashboard",
	"/admin/rekrutmen/candidates": "Rekrutmen · Kandidat",
	"/admin/rekrutmen/positions": "Rekrutmen · Posisi Lowongan",
	"/admin/rekrutmen/interviews": "Rekrutmen · Interview",
	"/admin/rekrutmen/onboarding": "Rekrutmen · Onboarding",
	"/admin/rekrutmen/reports": "Rekrutmen · Laporan",
		"/admin/forecasting": "Forecasting",
	"/admin/booking": "Booking",
	"/admin/kitchen": "Dapur",
	"/admin/bar": "Bar",
	"/admin/customer-service": "Layanan Customer",
	"/admin/minigames": "Mini Games",
	"/admin/jumat-berkah": "Jumat Berkah",
	"/admin/djuni-bakery": "Djuni Bakery",
	"/admin/manager": "Manager & Supervisor",
	"/admin/customers": "Pelanggan",
	"/admin/email-marketing": "Email Marketing",
	"/admin/djiwa-app": "Dashboard",
	"/admin/kol": "KOL Marketing · Ringkasan",
	"/admin/kol-creators": "Creator KOL",
	"/admin/kol-campaigns": "Kampanye KOL",
	"/admin/kol-community": "Komunitas KOL",
	"/admin/kol-visits": "Visit KOL",
	"/admin/kol-inquiries": "Inquiry KOL",
	"/admin/kol-brand": "Brand KOL",
	"/admin/kol-rewards": "Reward & Anggaran KOL",
	"/admin/kol-review": "Review Konten KOL",
	"/admin/kol-announcements": "Pengumuman KOL",
	"/admin/merchandise": "Merchandise · Ringkasan",
	"/admin/merchandise/": "Merchandise · Ringkasan",
	"/admin/merchandise/campaigns": "Produk & Pre-order",
	"/admin/merchandise/orders": "Pesanan Merchandise",
	"/admin/merchandise/refunds": "Review Refund Merchandise",
	"/admin/merchandise/settings": "Pengaturan Merchandise",
};

// Bottom nav items (Djiwa Tentram AI at center index 2)
const BOTTOM_NAV_ITEMS = [
	{ to: "/admin", icon: LayoutDashboard, asset: "/assets/mobile-nav/dashboard-3d.png?v=0.2.228", label: "Dasbor", exact: true, permission: "analytics:view" },
	{ to: "/admin/orders", icon: ClipboardList, asset: "/assets/mobile-nav/orders-3d.png?v=0.2.228", label: "Pesanan", permission: "orders:view" },
	{
		to: "/admin/ai-chat",
		icon: Sparkles,
		asset: "/assets/mobile-nav/yumi-ai-3d.png?v=0.2.228",
		label: "Yumi AI",
		exact: true,
		isCenter: true,
	},
	{ to: "/admin/finance", icon: Wallet, asset: "/assets/mobile-nav/finance-3d.png?v=0.2.228", label: "Keuangan", permission: "finance:view" },
	{ to: "", icon: MoreHorizontal, asset: "/assets/mobile-nav/more-3d.png?v=0.2.228", label: "Lainnya", isMore: true },
];

// Pages that belong to "Lainnya" menu
const MORE_MENU_PATHS = [
	"/admin/order-mie-yamin",
	"/admin/order-mie-yamin/orders",
	"/admin/order-mie-yamin/delivery",
	"/admin/order-mie-yamin/settings",
	"/admin/order-mie-yamin/settings/notifications",
	"/admin/products",
	"/admin/recipe",
	"/admin/recipe/hpp",
	"/admin/recipe/base",
	"/admin/inventory",
	"/admin/stock-overview",
	"/admin/discounts",
	"/admin/forecasting",
	"/admin/booking",
	"/admin/kitchen",
	"/admin/bar",
	"/admin/customer-service",
	"/admin/minigames",
	"/admin/jumat-berkah",
	"/admin/djuni-bakery",
	"/admin/manager",
	"/admin/customers",
	"/admin/email-marketing",
	"/admin/djiwa-app",
	"/admin/kol",
	"/admin/kol-creators",
	"/admin/kol-campaigns",
	"/admin/kol-community",
	"/admin/kol-visits",
	"/admin/kol-inquiries",
	"/admin/kol-brand",
	"/admin/kol-rewards",
	"/admin/kol-review",
	"/admin/kol-announcements",
	"/admin/merchandise",
	"/admin/merchandise/",
	"/admin/merchandise/campaigns",
	"/admin/merchandise/orders",
	"/admin/merchandise/refunds",
	"/admin/merchandise/settings",
	"/admin/operational-team",
	"/admin/karyawan",
	"/admin/karyawan/data",
	"/admin/karyawan/kehadiran",
	"/admin/karyawan/payroll",
	"/admin/karyawan/onboarding/kontrak",
	"/admin/karyawan/cuti-izin",
	"/admin/karyawan/laporan",
	"/admin/settings",
];

// Quick menu items grouped by section (accessible from bottom sheet)
const QUICK_MENU_SECTIONS = [
	{
		label: "Manajemen",
		items: [
			{ to: "/admin/order-mie-yamin", icon: ClipboardList, label: "Order Mie Yamin", permission: "orders:view" },
			{ to: "/admin/products", icon: Package, label: "Produk", permission: "products:manage" },
			{ to: "/admin/recipe", icon: BookOpen, label: "Resep", permission: "inventory:manage" },
			{ to: "/admin/recipe/hpp", icon: Calculator, label: "HPP", permission: "inventory:manage" },
			{ to: "/admin/recipe/base", icon: FileText, label: "Base Recipe", permission: "inventory:manage" },
			{ to: "/admin/inventory", icon: Archive, label: "Inventaris", permission: "inventory:manage" },
			{ to: '/admin/stock-overview', icon: BarChart3, label: 'Ringkasan Stok', permission: 'inventory:manage' },
		],
	},
	{
		label: "Merchandise",
		items: [
			{ to: "/admin/merchandise/", icon: LayoutDashboard, label: "Ringkasan", permission: "orders:view" },
			{ to: "/admin/merchandise/campaigns", icon: Package, label: "Produk & Pre-order", permission: "products:manage" },
			{ to: "/admin/merchandise/orders", icon: Truck, label: "Pesanan & Fulfillment", permission: "orders:view" },
			{ to: "/admin/merchandise/refunds", icon: Receipt, label: "Review Refund", permission: "orders:view" },
			{ to: "/admin/merchandise/settings", icon: Settings, label: "Pengaturan", permission: "products:manage" },
		],
	},
	{
		label: "Keuangan",
		items: [
			{ to: "/admin/finance", icon: Wallet, label: "Keuangan", permission: "finance:view" },
			{ to: "/admin/finance/flow", icon: Workflow, label: "Arus Dana", permission: "finance:view" },
			{ to: "/admin/finance/transactions", icon: ClipboardList, label: "Transaksi", permission: "finance:view" },
			{ to: "/admin/finance/accounting", icon: BookOpen, label: "Akuntansi", permission: "finance:view" },
			{ to: "/admin/finance/expenses", icon: Receipt, label: "Pengeluaran", permission: "finance:view" },
			{ to: "/admin/finance/reports", icon: FileBarChart, label: "Laporan", permission: "finance:view" },
			{ to: "/admin/finance/shift-reports", icon: Users, label: "Laporan Shift", permission: "finance:view" },
			{ to: "/admin/recipe/hpp", icon: Calculator, label: "HPP", permission: "finance:view" },
		],
	},
	{
		label: "Operasional",
		items: [
			{ to: "/admin/kitchen", icon: ChefHat, label: "Dapur" },
			{ to: "/admin/bar", icon: Beer, label: "Bar" },
			{ to: "/admin/customer-service", icon: Bell, label: "Layanan", permission: "orders:view" },
		],
	},
	{
		label: "DELIVERY",
		items: [
			{ to: "/admin/delivery", icon: Truck, label: "Delivery Customer", permission: "orders:view" },
		],
	},
	{
		label: "BOOKING",
		items: [
			{ to: "/admin/booking", icon: LayoutDashboard, label: "Dashboard", permission: "orders:view" },
			{ to: "/admin/booking/calendar", icon: CalendarDays, label: "Kalender", permission: "orders:view" },
			{ to: "/admin/booking/orders", icon: List, label: "Semua Booking", permission: "orders:view" },
			{ to: "/admin/booking/capacity", icon: Gauge, label: "Kapasitas", permission: "orders:view" },
			{ to: "/admin/booking/settings", icon: Settings, label: "Konfigurasi", permission: "orders:view" },
		],
	},
	{
		label: "Djiwa App",
		items: [
			{ to: "/admin/djiwa-app", icon: LayoutDashboard, label: "Dashboard", permission: "analytics:view" },
			{ to: "/admin/customers", icon: Users, label: "Pelanggan" },
			{ to: "/admin/email-marketing", icon: Mail, label: "Email Marketing" },
		],
	},
	{
		label: "REKRUTMEN APP",
		items: [
			{ to: "/admin/rekrutmen", icon: LayoutDashboard, label: "Dashboard", permission: "users:manage" },
			{ to: "/admin/rekrutmen/candidates", icon: Users, label: "Kandidat", permission: "users:manage" },
			{ to: "/admin/rekrutmen/positions", icon: FileText, label: "Posisi Lowongan", permission: "users:manage" },
			{ to: "/admin/rekrutmen/interviews", icon: CalendarDays, label: "Interview", permission: "users:manage" },
			{ to: "/admin/rekrutmen/onboarding", icon: ClipboardList, label: "Onboarding", permission: "users:manage" },
			{ to: "/admin/rekrutmen/reports", icon: BarChart3, label: "Laporan", permission: "users:manage" },
		],
	},
	{
		label: "KARYAWAN APP",
		items: [
			{ to: "/admin/karyawan", icon: LayoutDashboard, label: "Ringkasan Karyawan", permission: "users:manage" },
			{ to: "/admin/karyawan/data", icon: Users, label: "Data Karyawan", permission: "users:manage" },
			{ to: "/admin/karyawan/kehadiran", icon: FileBarChart, label: "Kehadiran", permission: "users:manage" },
			{ to: "/admin/karyawan/payroll", icon: Wallet, label: "Payroll", permission: "users:manage" },
			{ to: "/admin/karyawan/onboarding/kontrak", icon: FileSignature, label: "Dokumen & Kontrak", permission: "users:manage" },
			{ to: "/admin/karyawan/cuti-izin", icon: CalendarDays, label: "Cuti & Izin", permission: "users:manage" },
			{ to: "/admin/karyawan/laporan", icon: BarChart3, label: "Laporan", permission: "users:manage" },
		],
	},
	{
		label: "Marketing",
		items: [
			{ to: "/admin/discounts", icon: Percent, label: "Promosi", permission: "products:manage" },
			{ to: "/admin/minigames", icon: Gamepad2, label: "Mini Games", permission: "products:manage" },
			{ to: "/admin/jumat-berkah", icon: HeartHandshake, label: "Jumat Berkah", permission: "orders:view" },
			{ to: "/admin/djuni-bakery", icon: CakeSlice, label: "Djuni Bakery", permission: "orders:view" },
			{ to: "/admin/kol-brand", icon: Building2, label: "Brand KOL", permission: "analytics:view" },
			{ to: "/admin/manager", icon: BookOpen, label: "Manager & Supervisor", permission: "users:manage" },
		],
	},
	{
		label: "Lainnya",
		items: [
			{ to: "/admin/forecasting", icon: Grid3X3, label: "Forecast", permission: "analytics:view" },
			{ to: "/admin/settings", icon: Settings, label: "Pengaturan", permission: "settings:manage" },
		],
	},
];

const OPERATIONAL_PATHS = [
  "/admin/kitchen",
  "/admin/bar",
  "/admin/customer-service",
];

// Flat list for backward compat
const QUICK_MENU_ITEMS = QUICK_MENU_SECTIONS.flatMap((s) => s.items);

const COMMAND_ITEMS: AdminCommandItem[] = [
	{ to: "/admin", label: "Dashboard", group: "Utama", permission: "analytics:view", keywords: ["beranda", "home"] },
	{ to: "/admin/kol-brand", label: "Brand KOL", group: "Marketing", permission: "analytics:view", keywords: ["kampanye", "laporan", "top-up"] },
	{ to: "/admin/orders", label: "Pesanan", group: "Utama", permission: "orders:view", keywords: ["order", "transaksi"] },
	{ to: "/admin/ai-chat", label: "Djiwa Tentram AI", group: "Utama", keywords: ["ai", "yumi", "asisten"] },
	...QUICK_MENU_SECTIONS.flatMap((section) =>
		section.items.map((item) => ({
			to: item.to,
			label: item.label,
			group: section.label,
			permission: item.permission,
		})),
	),
];

// Finance sub-routes for auto-expanding the submenu
const FINANCE_PATHS = [
	"/admin/finance",
	"/admin/finance/flow",
	"/admin/finance/reports",
	"/admin/finance/shift-reports",
	"/admin/finance/transactions",
	"/admin/finance/accounting",
	"/admin/finance/expenses",
];

const DJIWA_APP_PATHS = [
	"/admin/djiwa-app",
	"/admin/customers",
	"/admin/email-marketing",
];

const MERCHANDISE_PATHS = [
	"/admin/merchandise",
	"/admin/merchandise/",
	"/admin/merchandise/campaigns",
	"/admin/merchandise/orders",
	"/admin/merchandise/refunds",
	"/admin/merchandise/settings",
];

const KOL_MARKETING_PATHS = [
	"/admin/kol",
	"/admin/kol-creators",
	"/admin/kol-campaigns",
	"/admin/kol-community",
	"/admin/kol-visits",
	"/admin/kol-inquiries",
	"/admin/kol-brand",
	"/admin/kol-rewards",
	"/admin/kol-review",
	"/admin/kol-announcements",
];

const BOOKING_PATHS = [
	"/admin/booking",
	"/admin/booking/orders",
	"/admin/booking/calendar",
	"/admin/booking/capacity",
	"/admin/booking/settings",
];

const ORDER_MIE_YAMIN_PATHS = [
	"/admin/order-mie-yamin",
];

const REKRUTMEN_PATHS = [
	"/admin/rekrutmen",
	"/admin/rekrutmen/candidates",
	"/admin/rekrutmen/positions",
	"/admin/rekrutmen/interviews",
	"/admin/rekrutmen/onboarding",
	"/admin/rekrutmen/reports",
];

const KARYAWAN_PATHS = [
	"/admin/karyawan",
	"/admin/karyawan/data",
	"/admin/karyawan/kehadiran",
	"/admin/karyawan/kehadiran/jadwal",
	"/admin/karyawan/kehadiran/pengaturan",
	"/admin/karyawan/payroll",
	"/admin/karyawan/payroll/slip",
	"/admin/karyawan/onboarding/kontrak",
	"/admin/karyawan/cuti-izin",
	"/admin/karyawan/laporan",
];

const OPERATIONAL_TEAM_PATHS = [
	"/admin/operational-team",
];

export function AdminRouteLayout() {
	return <AdminLayout />;
}

export function AdminLayout({ children }: { children?: ReactNode }) {
	const navigate = useNavigate();
	const { user: authUser, logout, isAdmin, role, isAuthenticated, isLoading } = useYumiAuth();
	const [isAccessDenied, setIsAccessDenied] = useState(false);

	const hasPermission = (permId?: string) => {
		if (isAdmin) return true;
		if (!permId) return true;
		return role?.permissions?.includes(permId) || false;
	};
	const [isCollapsed, setIsCollapsed] = useState(() => typeof window === "undefined" || localStorage.getItem("admin-sidebar-collapsed") !== "false");
	const [isQuickMenuOpen, setIsQuickMenuOpen] = useState(false);
	const [isCommandOpen, setIsCommandOpen] = useState(false);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
				event.preventDefault();
				setIsCommandOpen((open) => !open);
				return;
			}
			if (event.key === "Escape" && isQuickMenuOpen) {
				setIsQuickMenuOpen(false);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isQuickMenuOpen]);
	const [adminPopupDensity] = useState<"compact" | "normal">(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-popup-density");
			if (saved === "normal" || saved === "compact") return saved;
		}
		return "compact";
	});

	const settings = useHybridSiteSettings();
	const storeName = settings?.storeName || "Djiwa Tentram";
	const appName = settings?.appName || "Djiwa Tentram";
	const developerName = settings?.developerName || "Zantara Technology";
	const headerLogoUrl = settings?.headerLogoUrl || settings?.logoUrl || "";

	const location = useLocation();
	useEffect(() => { if (location.pathname === "/admin/manager") setIsCollapsed(true); }, [location.pathname]);
	// Use non-strict search to avoid type errors during route tree generation
	const search = useSearch({ strict: false }) as any;
	const isFromHomeEntry = Boolean(
		(location.state as { fromHomeEntry?: boolean } | undefined)?.fromHomeEntry,
	);
	const [isHomeEntryMode, setIsHomeEntryMode] = useState(isFromHomeEntry);
	
	const isAIChat = location.pathname === "/admin/ai-chat";
	const isOperational = OPERATIONAL_PATHS.some(p => location.pathname.startsWith(p));
	const isStockPage = ["/admin/inventory", "/admin/stock-overview"].includes(location.pathname.replace(/\/$/, ""));
	const [managerTitle, setManagerTitle] = useState("Penugasan");
	useEffect(() => {
		const update = (event: Event) => setManagerTitle((event as CustomEvent<string>).detail);
		window.addEventListener("manager-panel-title", update);
		return () => window.removeEventListener("manager-panel-title", update);
	}, []);
	const currentPageTitle = location.pathname === "/admin/manager" ? managerTitle : PAGE_TITLES[location.pathname] || "Admin";

	// Route Guard
	useEffect(() => {
		if (isAuthenticated && !isLoading) {
			const currentPath = location.pathname;
			const allItems = [...BOTTOM_NAV_ITEMS, ...QUICK_MENU_ITEMS];
			const matchedItem = allItems
				.filter((item) => item.to && currentPath.startsWith(item.to))
				.sort((a, b) => b.to.length - a.to.length)[0];
			
			if (matchedItem?.permission && !hasPermission(matchedItem.permission)) {
				setIsAccessDenied(true);
			} else {
				setIsAccessDenied(false);
			}
		}
	}, [location.pathname, isAuthenticated, isLoading, role, isAdmin]);

	const isOnOperationalPath = OPERATIONAL_PATHS.some((p) => location.pathname.startsWith(p));
	const [isOperationalOpen, setIsOperationalOpen] = useState(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-operational-open");
			if (saved !== null) return saved === "true";
		}
		return isOnOperationalPath;
	});

	useEffect(() => {
		if (isOnOperationalPath) setIsOperationalOpen(true);
	}, [isOnOperationalPath]);

	useEffect(() => {
		localStorage.setItem("admin-operational-open", String(isOperationalOpen));
	}, [isOperationalOpen]);

	// Auto-open finance submenu if on a finance route
	const isOnFinancePath = FINANCE_PATHS.some((p) =>
		location.pathname.startsWith(p),
	);
	const [isFinanceOpen, setIsFinanceOpen] = useState(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-finance-open");
			if (saved !== null) return saved === "true";
		}
		return isOnFinancePath;
	});

	// Keep finance submenu open when navigating to a finance sub-route
	useEffect(() => {
		if (isOnFinancePath) setIsFinanceOpen(true);
	}, [isOnFinancePath]);

	const isOnKaryawanPath = KARYAWAN_PATHS.some((p) => location.pathname.startsWith(p));
	const [isKaryawanOpen, setIsKaryawanOpen] = useState(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-karyawan-open");
			if (saved !== null) return saved === "true";
		}
		return isOnKaryawanPath;
	});

	useEffect(() => {
		if (isOnKaryawanPath) setIsKaryawanOpen(true);
	}, [isOnKaryawanPath]);

	useEffect(() => {
		localStorage.setItem("admin-karyawan-open", String(isKaryawanOpen));
	}, [isKaryawanOpen]);

	const isOnOperationalTeamPath = OPERATIONAL_TEAM_PATHS.some((p) =>
		location.pathname.startsWith(p),
	);
	const [isOperationalTeamOpen, setIsOperationalTeamOpen] = useState(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-operational-team-open");
			if (saved !== null) return saved === "true";
		}
		return isOnOperationalTeamPath;
	});

	useEffect(() => {
		if (isOnOperationalTeamPath) setIsOperationalTeamOpen(true);
	}, [isOnOperationalTeamPath]);

	const isOnDjiwaAppPath = DJIWA_APP_PATHS.some((p) => location.pathname.startsWith(p));
	const [isDjiwaAppOpen, setIsDjiwaAppOpen] = useState(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-djiwa-app-open");
			if (saved !== null) return saved === "true";
		}
		return isOnDjiwaAppPath;
	});

	useEffect(() => {
		if (isOnDjiwaAppPath) setIsDjiwaAppOpen(true);
	}, [isOnDjiwaAppPath]);

	const isOnBookingPath = BOOKING_PATHS.some((p) => location.pathname.startsWith(p));
	const isOnOrderMieYaminPath = ORDER_MIE_YAMIN_PATHS.some((p) => location.pathname.startsWith(p));
	const [isBookingOpen, setIsBookingOpen] = useState(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-booking-open");
			if (saved !== null) return saved === "true";
		}
		return isOnBookingPath;
	});

	const isOnRecruitmentPath = REKRUTMEN_PATHS.some((p) => location.pathname.startsWith(p));
	const [isRecruitmentOpen, setIsRecruitmentOpen] = useState(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-rekrutmen-open");
			if (saved !== null) return saved === "true";
		}
		return isOnRecruitmentPath;
	});

	useEffect(() => {
		if (isOnRecruitmentPath) setIsRecruitmentOpen(true);
	}, [isOnRecruitmentPath]);

	const isOnKolMarketingPath = KOL_MARKETING_PATHS.some((p) => location.pathname.startsWith(p));
	const [isKolMarketingOpen, setIsKolMarketingOpen] = useState(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-kol-marketing-open");
			if (saved !== null) return saved === "true";
		}
		return isOnKolMarketingPath;
	});

	useEffect(() => {
		if (isOnKolMarketingPath) setIsKolMarketingOpen(true);
	}, [isOnKolMarketingPath]);

	const isOnMerchandisePath = MERCHANDISE_PATHS.some((p) => location.pathname.startsWith(p));
	const [isMerchandiseOpen, setIsMerchandiseOpen] = useState(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-merchandise-open");
			if (saved !== null) return saved === "true";
		}
		return isOnMerchandisePath;
	});
	useEffect(() => { if (isOnMerchandisePath) setIsMerchandiseOpen(true); }, [isOnMerchandisePath]);
	useEffect(() => { localStorage.setItem("admin-merchandise-open", String(isMerchandiseOpen)); }, [isMerchandiseOpen]);

	useEffect(() => {
		localStorage.setItem("admin-rekrutmen-open", String(isRecruitmentOpen));
	}, [isRecruitmentOpen]);

	useEffect(() => {
		localStorage.setItem("admin-kol-marketing-open", String(isKolMarketingOpen));
	}, [isKolMarketingOpen]);

	useEffect(() => {
		if (isOnBookingPath) setIsBookingOpen(true);
	}, [isOnBookingPath]);

	const [isOrderMieYaminOpen, setIsOrderMieYaminOpen] = useState(() => {
		if (typeof window !== "undefined") {
			const saved = localStorage.getItem("admin-order-mie-yamin-open");
			if (saved !== null) return saved === "true";
		}
		return isOnOrderMieYaminPath;
	});

	useEffect(() => {
		if (isOnOrderMieYaminPath) setIsOrderMieYaminOpen(true);
	}, [isOnOrderMieYaminPath]);

	useEffect(() => {
		localStorage.setItem("admin-sidebar-collapsed", String(isCollapsed));
	}, [isCollapsed]);

	useEffect(() => {
		localStorage.setItem("admin-finance-open", String(isFinanceOpen));
	}, [isFinanceOpen]);

	useEffect(() => {
		localStorage.setItem("admin-operational-team-open", String(isOperationalTeamOpen));
	}, [isOperationalTeamOpen]);

	useEffect(() => {
		localStorage.setItem("admin-djiwa-app-open", String(isDjiwaAppOpen));
	}, [isDjiwaAppOpen]);

	useEffect(() => {
		localStorage.setItem("admin-booking-open", String(isBookingOpen));
	}, [isBookingOpen]);

	useEffect(() => {
		localStorage.setItem("admin-order-mie-yamin-open", String(isOrderMieYaminOpen));
	}, [isOrderMieYaminOpen]);

	useEffect(() => {
		if (isFromHomeEntry) {
			setIsHomeEntryMode(true);
		}
	}, [isFromHomeEntry]);

	// Close quick menu on route change
	useEffect(() => {
		setIsQuickMenuOpen(false);
	}, []);

	useEffect(() => {
		document.body.classList.add("admin-shell");
		document.body.setAttribute("data-admin-density", adminPopupDensity);
		return () => {
			document.body.classList.remove("admin-shell");
			document.body.removeAttribute("data-admin-density");
		};
	}, [adminPopupDensity]);

	return (
		<div
			className="flex h-app w-full overflow-hidden bg-background"
			data-admin-density={adminPopupDensity}
			data-admin-shell="true"
			data-command-dashboard={location.pathname.replace(/\/$/, "") === "/admin" ? "true" : undefined}
		>
			{/* === DESKTOP SIDEBAR (hidden on mobile) === */}
			<aside
				className={`relative hidden flex-col border-border border-r bg-sidebar text-sidebar-foreground transition-all duration-300 ease-in-out md:flex ${isCollapsed ? "w-16" : "w-64"
					}`}
			>
				<div className="flex h-14 items-center gap-2 border-border border-b px-4">
					<span className="command-brand" aria-label="Djiwa Tentram">D</span>
					<AnimatePresence>
						{!isCollapsed && (
							<motion.span
								animate={{ opacity: 1, x: 0 }}
								className="truncate font-bold text-base tracking-tight"
								exit={{ opacity: 0, x: -10 }}
								initial={{ opacity: 0, x: -10 }}
							>
								{storeName}
							</motion.span>
						)}
					</AnimatePresence>
				</div>

				{/* Toggle Button */}
				<button
					className="absolute top-20 -right-3 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-background shadow-sm transition-transform hover:scale-110 active:scale-95"
					aria-label={isCollapsed ? "Perluas sidebar" : "Ciutkan sidebar"}
					onClick={() => setIsCollapsed(!isCollapsed)}
					type="button"
				>
					{isCollapsed ? (
						<ChevronRight className="h-3 w-3" />
					) : (
						<ChevronLeft className="h-3 w-3" />
					)}
				</button>

				<div id="manager-owner-navigation" />
				<nav className="flex-1 overflow-y-auto p-2">
					{/* Djiwa Tentram AI - standalone at top */}
					<DesktopNavLink
						icon={<Sparkles />}
						isCollapsed={isCollapsed}
						label="Djiwa Tentram AI"
						to="/admin/ai-chat"
					/>

					{/* UTAMA */}
					<SidebarSection isCollapsed={isCollapsed} label="Utama" />
					<DesktopNavLink
						activeOptions={{ exact: true }}
						icon={<LayoutDashboard />}
						isCollapsed={isCollapsed}
						label="Dashboard"
						to="/admin"
						permission="analytics:view"
					/>
					<DesktopNavLink
						icon={<ClipboardList />}
						isCollapsed={isCollapsed}
						label="Pesanan"
						to="/admin/orders"
						permission="orders:view"
					/>
					<DesktopNavLink
						icon={<ShieldAlert />}
						isCollapsed={isCollapsed}
						label="Moderasi Komunitas"
						to="/admin/community"
					/>
					<SidebarSection isCollapsed={isCollapsed} label="Manajemen" />
					<DesktopNavLink
						icon={<Package />}
						isCollapsed={isCollapsed}
						label="Produk"
						to="/admin/products"
						permission="products:manage"
					/>
					<DesktopNavLink
						icon={<BookOpen />}
						isCollapsed={isCollapsed}
						label="Resep"
						to="/admin/recipe"
						permission="inventory:manage"
					/>
					<DesktopNavLink
						icon={<Calculator />}
						isCollapsed={isCollapsed}
						label="HPP"
						to="/admin/recipe/hpp"
						permission="inventory:manage"
					/>
					<DesktopNavLink
						icon={<Archive />}
						isCollapsed={isCollapsed}
						label="Inventaris"
						to="/admin/inventory"
						permission="inventory:manage"
					/>
					<DesktopNavLink
						icon={<BarChart3 />}
						isCollapsed={isCollapsed}
						label="Ringkasan Stok"
						to="/admin/stock-overview"
						permission="inventory:manage"
					/>
					{/* OPERASIONAL - Collapsible */}
					{isCollapsed ? (
						<>
							<DesktopNavLink icon={<ChefHat />} isCollapsed={isCollapsed} label="Dapur" to="/admin/kitchen" />
							<DesktopNavLink icon={<Beer />} isCollapsed={isCollapsed} label="Bar" to="/admin/bar" />
							<DesktopNavLink icon={<Bell />} isCollapsed={isCollapsed} label="Layanan Customer" to="/admin/customer-service" permission="orders:view" />
						</>
					) : (
						<>
							<button className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 font-medium text-sm transition-all ${isOnOperationalPath ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`} onClick={() => setIsOperationalOpen(!isOperationalOpen)} type="button">
								<span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5"><LayoutDashboard /></span>
								<span className="flex-1 truncate text-left">OPERASIONAL</span>
								<motion.span animate={{ rotate: isOperationalOpen ? 180 : 0 }} className="shrink-0" transition={{ duration: 0.2 }}><ChevronDown className="h-4 w-4" /></motion.span>
							</button>
							<AnimatePresence initial={false}>
								{isOperationalOpen && (
									<motion.div animate={{ height: "auto", opacity: 1 }} className="overflow-hidden" exit={{ height: 0, opacity: 0 }} initial={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: "easeInOut" }}>
										<div className="ml-4 space-y-0.5 border-muted-foreground/20 border-l pl-3 pt-1">
											<DesktopSubNavLink icon={<ChefHat />} label="Dapur" to="/admin/kitchen" />
											<DesktopSubNavLink icon={<Beer />} label="Bar" to="/admin/bar" />
											<DesktopSubNavLink icon={<Bell />} label="Layanan Customer" to="/admin/customer-service" permission="orders:view" />
										</div>
									</motion.div>
								)}
							</AnimatePresence>
						</>
					)}

					{/* DELIVERY - Standalone */}
					<SidebarSection isCollapsed={isCollapsed} label="DELIVERY" />
					<DesktopNavLink icon={<Truck />} isCollapsed={isCollapsed} label="Delivery Customer" to="/admin/delivery" permission="orders:view" />

					{/* KARYAWAN - Section */}
					<SidebarSection isCollapsed={isCollapsed} label="Karyawan" />
					{/* KARYAWAN APP - Collapsible */}
					{isCollapsed ? (
						<>
							<DesktopNavLink icon={<Users />} isCollapsed={isCollapsed} label="Karyawan" to="/admin/karyawan" permission="users:manage" />
							<DesktopNavLink icon={<FileBarChart />} isCollapsed={isCollapsed} label="Kehadiran" to="/admin/karyawan/kehadiran" permission="users:manage" />
							<DesktopNavLink icon={<Wallet />} isCollapsed={isCollapsed} label="Payroll" to="/admin/karyawan/payroll" permission="users:manage" />
							<DesktopNavLink icon={<CalendarDays />} isCollapsed={isCollapsed} label="Cuti & Izin" to="/admin/karyawan/cuti-izin" permission="users:manage" />
							<DesktopNavLink icon={<BarChart3 />} isCollapsed={isCollapsed} label="Laporan" to="/admin/karyawan/laporan" permission="users:manage" />
						</>
					) : (
						<>
							<button className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 font-medium text-sm transition-all ${isOnKaryawanPath ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`} onClick={() => setIsKaryawanOpen(!isKaryawanOpen)} type="button">
								<span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5"><Users /></span>
								<span className="flex-1 truncate text-left">KARYAWAN APP</span>
								<motion.span animate={{ rotate: isKaryawanOpen ? 180 : 0 }} className="shrink-0" transition={{ duration: 0.2 }}><ChevronDown className="h-4 w-4" /></motion.span>
							</button>
							<AnimatePresence initial={false}>
								{isKaryawanOpen && (
									<motion.div animate={{ height: "auto", opacity: 1 }} className="overflow-hidden" exit={{ height: 0, opacity: 0 }} initial={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: "easeInOut" }}>
										<div className="ml-4 space-y-0.5 border-muted-foreground/20 border-l pl-3 pt-1">
											<DesktopSubNavLink activeOptions={{ exact: true }} icon={<LayoutDashboard />} label="Ringkasan Karyawan" to="/admin/karyawan" permission="users:manage" />
											<DesktopSubNavLink icon={<Users />} label="Data Karyawan" to="/admin/karyawan/data" permission="users:manage" />
											<DesktopSubNavLink icon={<FileBarChart />} label="Kehadiran" to="/admin/karyawan/kehadiran" permission="users:manage" />
											<DesktopSubNavLink icon={<CalendarDays />} label="Jadwal" to="/admin/karyawan/kehadiran/jadwal" permission="users:manage" />
											<DesktopSubNavLink icon={<Wallet />} label="Payroll" to="/admin/karyawan/payroll" permission="users:manage" />
											<DesktopSubNavLink icon={<FileSignature />} label="Dokumen & Kontrak" to="/admin/karyawan/onboarding/kontrak" permission="users:manage" />
											<DesktopSubNavLink icon={<CalendarDays />} label="Cuti & Izin" to="/admin/karyawan/cuti-izin" permission="users:manage" />
											<DesktopSubNavLink icon={<BarChart3 />} label="Laporan" to="/admin/karyawan/laporan" permission="users:manage" />
										</div>
									</motion.div>
								)}
							</AnimatePresence>
						</>
					)}

					{/* KEUANGAN - Collapsible */}
					<SidebarSection isCollapsed={isCollapsed} label="Keuangan" />
					{isCollapsed ? (
						<>
							<DesktopNavLink
								icon={<Wallet />}
								isCollapsed={isCollapsed}
								label="Keuangan"
								to="/admin/finance"
								permission="finance:view"
							/>
							<DesktopNavLink
								icon={<Workflow />}
								isCollapsed={isCollapsed}
								label="Arus Dana"
								to="/admin/finance/flow"
								permission="finance:view"
							/>
							<DesktopNavLink
								icon={<ClipboardList />}
								isCollapsed={isCollapsed}
								label="Transaksi"
								to="/admin/finance/transactions"
								permission="finance:view"
							/>
							<DesktopNavLink
								icon={<BookOpen />}
								isCollapsed={isCollapsed}
								label="Akuntansi"
								to="/admin/finance/accounting"
								permission="finance:view"
							/>
							<DesktopNavLink
								icon={<FileBarChart />}
								isCollapsed={isCollapsed}
								label="Laporan"
								to="/admin/finance/reports"
								permission="finance:view"
							/>
							<DesktopNavLink
								icon={<Users />}
								isCollapsed={isCollapsed}
								label="Laporan Shift"
								to="/admin/finance/shift-reports"
								permission="finance:view"
							/>
							<DesktopNavLink
								icon={<Calculator />}
								isCollapsed={isCollapsed}
								label="HPP"
								to="/admin/recipe/hpp"
								permission="finance:view"
							/>
						</>
					) : (
						<>
							{/* Collapsible parent button */}
							<button
								className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 font-medium text-sm transition-all ${isOnFinancePath
										? "bg-primary/10 text-primary"
										: "text-muted-foreground hover:bg-muted hover:text-foreground"
									}`}
								onClick={() => setIsFinanceOpen(!isFinanceOpen)}
								type="button"
							>
								<span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5">
									<Wallet />
								</span>
								<span className="flex-1 truncate text-left">Keuangan</span>
								<motion.span
									animate={{ rotate: isFinanceOpen ? 180 : 0 }}
									className="shrink-0"
									transition={{ duration: 0.2 }}
								>
									<ChevronDown className="h-4 w-4" />
								</motion.span>
							</button>

							{/* Collapsible sub-items */}
							<AnimatePresence initial={false}>
								{isFinanceOpen && (
									<motion.div
										animate={{ height: "auto", opacity: 1 }}
										className="overflow-hidden"
										exit={{ height: 0, opacity: 0 }}
										initial={{ height: 0, opacity: 0 }}
										transition={{ duration: 0.2, ease: "easeInOut" }}
									>
										<div className="ml-4 space-y-0.5 border-muted-foreground/20 border-l pl-3 pt-1">
											<DesktopSubNavLink
												activeOptions={{ exact: true }}
												icon={<Wallet />}
												label="Overview"
												to="/admin/finance"
												permission="finance:view"
											/>
									<DesktopSubNavLink
										icon={<Workflow />}
										label="Arus Dana"
										to="/admin/finance/flow"
										permission="finance:view"
									/>
									<DesktopSubNavLink
										icon={<ClipboardList />}
										label="Transaksi"
										to="/admin/finance/transactions"
										permission="finance:view"
									/>
									<DesktopSubNavLink
											icon={<BookOpen />}
											label="Akuntansi"
											to="/admin/finance/accounting"
											permission="finance:view"
										/>
										<DesktopSubNavLink
											icon={<Receipt />}
											label="Pengeluaran"
											to="/admin/finance/expenses"
											permission="finance:view"
										/>
										<DesktopSubNavLink
															icon={<FileBarChart />}
															label="Laporan"
												to="/admin/finance/reports"
												permission="finance:view"
											/>
											<DesktopSubNavLink
												icon={<Users />}
												label="Laporan Shift"
												to="/admin/finance/shift-reports"
												permission="finance:view"
											/>
											<DesktopSubNavLink
												icon={<Calculator />}
												label="HPP"
												to="/admin/recipe/hpp"
												permission="finance:view"
											/>
										</div>
									</motion.div>
								)}
							</AnimatePresence>
						</>
					)}

					{/* BOOKING APP */}
					<SidebarSection isCollapsed={isCollapsed} label="BOOKING APP" />
					{isCollapsed ? (
						<DesktopNavLink icon={<CalendarDays />} isCollapsed={isCollapsed} label="Dashboard Booking" to="/admin/booking" permission="orders:view" />
					) : (
						<>
							<button className={`mt-4 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 font-medium text-sm transition-all ${isOnBookingPath ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`} onClick={() => setIsBookingOpen(!isBookingOpen)} type="button">
								<span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5"><CalendarDays /></span>
								<span className="flex-1 truncate text-left">Booking</span>
								<motion.span animate={{ rotate: isBookingOpen ? 180 : 0 }} className="shrink-0" transition={{ duration: 0.2 }}><ChevronDown className="h-4 w-4" /></motion.span>
							</button>
							<AnimatePresence initial={false}>
								{isBookingOpen && <motion.div animate={{ height: "auto", opacity: 1 }} className="overflow-hidden" exit={{ height: 0, opacity: 0 }} initial={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: "easeInOut" }}>
									<div className="ml-4 space-y-0.5 border-muted-foreground/20 border-l pl-3 pt-1">
										<DesktopSubNavLink activeOptions={{ exact: true }} icon={<LayoutDashboard />} label="Dashboard" to="/admin/booking" permission="orders:view" />
										<DesktopSubNavLink icon={<List />} label="Semua Booking" to="/admin/booking/orders" permission="orders:view" />
										<DesktopSubNavLink icon={<CalendarDays />} label="Kalender" to="/admin/booking/calendar" permission="orders:view" />
										<DesktopSubNavLink icon={<Gauge />} label="Kapasitas" to="/admin/booking/capacity" permission="orders:view" />
										<DesktopSubNavLink icon={<Settings />} label="Konfigurasi" to="/admin/booking/settings" permission="orders:view" />
									</div>
								</motion.div>}
							</AnimatePresence>
						</>
					)}

					{/* ORDER MIE YAMIN APP */}
					<SidebarSection isCollapsed={isCollapsed} label="ORDER MIE YAMIN APP" />
					{isCollapsed ? (
						<DesktopNavLink icon={<ShoppingBag />} isCollapsed={isCollapsed} label="Dashboard Mie Yamin" to="/admin/order-mie-yamin" permission="orders:view" />
					) : (
						<>
							<button className={`mt-4 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 font-medium text-sm transition-all ${isOnOrderMieYaminPath ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`} onClick={() => setIsOrderMieYaminOpen(!isOrderMieYaminOpen)} type="button">
								<span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5"><ShoppingBag /></span>
								<span className="flex-1 truncate text-left">Order Mie Yamin</span>
								<motion.span animate={{ rotate: isOrderMieYaminOpen ? 180 : 0 }} className="shrink-0" transition={{ duration: 0.2 }}><ChevronDown className="h-4 w-4" /></motion.span>
							</button>
							<AnimatePresence initial={false}>
								{isOrderMieYaminOpen && <motion.div animate={{ height: "auto", opacity: 1 }} className="overflow-hidden" exit={{ height: 0, opacity: 0 }} initial={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: "easeInOut" }}>
									<div className="ml-4 space-y-0.5 border-muted-foreground/20 border-l pl-3 pt-1">
										<DesktopSubNavLink activeOptions={{ exact: true }} icon={<LayoutDashboard />} label="Dashboard" to="/admin/order-mie-yamin" permission="orders:view" />
										<DesktopSubNavLink icon={<List />} label="Pesanan" to="/admin/order-mie-yamin/orders" permission="orders:view" />
										<DesktopSubNavLink icon={<Truck />} label="Pengiriman" to="/admin/order-mie-yamin/delivery" permission="orders:view" />
										<DesktopSubNavLink icon={<Settings />} label="Konfigurasi" to="/admin/order-mie-yamin/settings" permission="orders:view" />
										<DesktopSubNavLink icon={<Bell />} label="Notifikasi" to="/admin/order-mie-yamin/settings/notifications" permission="orders:view" />
									</div>
								</motion.div>}
							</AnimatePresence>
						</>
					)}

					{/* DJIWA APP */}
					<SidebarSection isCollapsed={isCollapsed} label="Djiwa App" />
					{isCollapsed ? (
						<>
							<DesktopNavLink icon={<LayoutDashboard />} isCollapsed={isCollapsed} label="Dashboard" to="/admin/djiwa-app" permission="analytics:view" />
							<DesktopNavLink icon={<Users />} isCollapsed={isCollapsed} label="Pelanggan" to="/admin/customers" />
							<DesktopNavLink icon={<Mail />} isCollapsed={isCollapsed} label="Email Marketing" to="/admin/email-marketing" />
						</>
					) : (
						<>
							<button className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 font-medium text-sm transition-all ${isOnDjiwaAppPath ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`} onClick={() => setIsDjiwaAppOpen(!isDjiwaAppOpen)} type="button">
								<span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5"><Smartphone /></span>
								<span className="flex-1 truncate text-left">Djiwa App</span>
								<motion.span animate={{ rotate: isDjiwaAppOpen ? 180 : 0 }} className="shrink-0" transition={{ duration: 0.2 }}><ChevronDown className="h-4 w-4" /></motion.span>
							</button>
							<AnimatePresence initial={false}>
								{isDjiwaAppOpen && <motion.div animate={{ height: "auto", opacity: 1 }} className="overflow-hidden" exit={{ height: 0, opacity: 0 }} initial={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: "easeInOut" }}>
									<div className="ml-4 space-y-0.5 border-muted-foreground/20 border-l pl-3 pt-1">
										<DesktopSubNavLink activeOptions={{ exact: true }} icon={<LayoutDashboard />} label="Dashboard" to="/admin/djiwa-app" permission="analytics:view" />
										<DesktopSubNavLink icon={<Users />} label="Pelanggan" to="/admin/customers" />
										<DesktopSubNavLink icon={<Mail />} label="Email Marketing" to="/admin/email-marketing" />
									</div>
								</motion.div>}
							</AnimatePresence>
						</>
					)}

					{/* REKRUTMEN APP */}
					<SidebarSection isCollapsed={isCollapsed} label="REKRUTMEN APP" />
					{isCollapsed ? (
						<>
							<DesktopNavLink icon={<LayoutDashboard />} isCollapsed={isCollapsed} label="Dashboard" to="/admin/rekrutmen" permission="users:manage" />
							<DesktopNavLink icon={<Users />} isCollapsed={isCollapsed} label="Kandidat" to="/admin/rekrutmen/candidates" permission="users:manage" />
							<DesktopNavLink icon={<FileText />} isCollapsed={isCollapsed} label="Posisi Lowongan" to="/admin/rekrutmen/positions" permission="users:manage" />
							<DesktopNavLink icon={<CalendarDays />} isCollapsed={isCollapsed} label="Interview" to="/admin/rekrutmen/interviews" permission="users:manage" />
							<DesktopNavLink icon={<ClipboardList />} isCollapsed={isCollapsed} label="Onboarding" to="/admin/rekrutmen/onboarding" permission="users:manage" />
							<DesktopNavLink icon={<BarChart3 />} isCollapsed={isCollapsed} label="Laporan" to="/admin/rekrutmen/reports" permission="users:manage" />
						</>
					) : (
						<>
							<button className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 font-medium text-sm transition-all ${isOnRecruitmentPath ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`} onClick={() => setIsRecruitmentOpen(!isRecruitmentOpen)} type="button">
								<span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5"><Users /></span>
								<span className="flex-1 truncate text-left">Recruitment App</span>
								<motion.span animate={{ rotate: isRecruitmentOpen ? 180 : 0 }} className="shrink-0" transition={{ duration: 0.2 }}><ChevronDown className="h-4 w-4" /></motion.span>
							</button>
							<AnimatePresence initial={false}>
								{isRecruitmentOpen && <motion.div animate={{ height: "auto", opacity: 1 }} className="overflow-hidden" exit={{ height: 0, opacity: 0 }} initial={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: "easeInOut" }}>
									<div className="ml-4 space-y-0.5 border-muted-foreground/20 border-l pl-3 pt-1">
										<DesktopSubNavLink activeOptions={{ exact: true }} icon={<LayoutDashboard />} label="Dashboard" to="/admin/rekrutmen" permission="users:manage" />
										<DesktopSubNavLink icon={<Users />} label="Kandidat" to="/admin/rekrutmen/candidates" permission="users:manage" />
										<DesktopSubNavLink icon={<FileText />} label="Posisi Lowongan" to="/admin/rekrutmen/positions" permission="users:manage" />
										<DesktopSubNavLink icon={<CalendarDays />} label="Interview" to="/admin/rekrutmen/interviews" permission="users:manage" />
										<DesktopSubNavLink icon={<ClipboardList />} label="Onboarding" to="/admin/rekrutmen/onboarding" permission="users:manage" />
										<DesktopSubNavLink icon={<BarChart3 />} label="Laporan" to="/admin/rekrutmen/reports" permission="users:manage" />
									</div>
								</motion.div>}
							</AnimatePresence>
						</>
					)}

					{/* KOL MARKETING APP */}
					<SidebarSection isCollapsed={isCollapsed} label="KOL MARKETING APP" />
					{isCollapsed ? (
						<>
							<DesktopNavLink icon={<LayoutDashboard />} isCollapsed={isCollapsed} label="Ringkasan" to="/admin/kol" permission="analytics:view" />
							<DesktopNavLink icon={<Users />} isCollapsed={isCollapsed} label="Creator" to="/admin/kol-creators" permission="analytics:view" />
							<DesktopNavLink icon={<Megaphone />} isCollapsed={isCollapsed} label="Kampanye" to="/admin/kol-campaigns" permission="analytics:view" />
							<DesktopNavLink icon={<MessageSquare />} isCollapsed={isCollapsed} label="Komunitas" to="/admin/kol-community" permission="analytics:view" />
							<DesktopNavLink icon={<CalendarCheck />} isCollapsed={isCollapsed} label="Visit" to="/admin/kol-visits" permission="analytics:view" />
							<DesktopNavLink icon={<Inbox />} isCollapsed={isCollapsed} label="Inquiry" to="/admin/kol-inquiries" permission="analytics:view" />
							<DesktopNavLink icon={<Building2 />} isCollapsed={isCollapsed} label="Brand" to="/admin/kol-brand" permission="analytics:view" />
							<DesktopNavLink icon={<Wallet />} isCollapsed={isCollapsed} label="Reward" to="/admin/kol-rewards" permission="analytics:view" />
							<DesktopNavLink icon={<CalendarCheck />} isCollapsed={isCollapsed} label="Review Konten" to="/admin/kol-review" permission="analytics:view" />
							<DesktopNavLink icon={<Megaphone />} isCollapsed={isCollapsed} label="Pengumuman" to="/admin/kol-announcements" permission="analytics:view" />
						</>
					) : (
						<>
							<button className={`mt-4 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 font-medium text-sm transition-all ${isOnKolMarketingPath ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`} onClick={() => setIsKolMarketingOpen(!isKolMarketingOpen)} type="button">
								<span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5"><Sparkles /></span><span className="flex-1 truncate text-left">KOL Marketing</span><motion.span animate={{ rotate: isKolMarketingOpen ? 180 : 0 }} className="shrink-0" transition={{ duration: 0.2 }}><ChevronDown className="h-4 w-4" /></motion.span>
							</button>
							<AnimatePresence initial={false}>
								{isKolMarketingOpen && <motion.div animate={{ height: "auto", opacity: 1 }} className="overflow-hidden" exit={{ height: 0, opacity: 0 }} initial={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: "easeInOut" }}><div className="ml-4 space-y-0.5 border-muted-foreground/20 border-l pl-3 pt-1">
									<DesktopSubNavLink activeOptions={{ exact: true }} icon={<LayoutDashboard />} label="Ringkasan" to="/admin/kol" permission="analytics:view" />
									<DesktopSubNavLink icon={<Users />} label="Creator" to="/admin/kol-creators" permission="analytics:view" />
									<DesktopSubNavLink icon={<Megaphone />} label="Kampanye" to="/admin/kol-campaigns" permission="analytics:view" />
									<DesktopSubNavLink icon={<MessageSquare />} label="Komunitas" to="/admin/kol-community" permission="analytics:view" />
									<DesktopSubNavLink icon={<CalendarCheck />} label="Visit" to="/admin/kol-visits" permission="analytics:view" />
									<DesktopSubNavLink icon={<Inbox />} label="Inquiry" to="/admin/kol-inquiries" permission="analytics:view" />
									<DesktopSubNavLink icon={<Building2 />} label="Brand" to="/admin/kol-brand" permission="analytics:view" />
									<DesktopSubNavLink icon={<Wallet />} label="Reward & Anggaran" to="/admin/kol-rewards" permission="analytics:view" />
									<DesktopSubNavLink icon={<CalendarCheck />} label="Review Konten" to="/admin/kol-review" permission="analytics:view" />
									<DesktopSubNavLink icon={<Megaphone />} label="Pengumuman" to="/admin/kol-announcements" permission="analytics:view" />
								</div></motion.div>}
							</AnimatePresence>
						</>
					)}

					{/* MERCHANDISE */}
					<SidebarSection isCollapsed={isCollapsed} label="MERCHANDISE" />
					{isCollapsed ? (
						<>
							<DesktopNavLink icon={<LayoutDashboard />} isCollapsed={isCollapsed} label="Ringkasan Merchandise" to="/admin/merchandise/" permission="orders:view" />
							<DesktopNavLink icon={<Package />} isCollapsed={isCollapsed} label="Produk & Pre-order" to="/admin/merchandise/campaigns" permission="products:manage" />
							<DesktopNavLink icon={<Truck />} isCollapsed={isCollapsed} label="Pesanan Merchandise" to="/admin/merchandise/orders" permission="orders:view" />
							<DesktopNavLink icon={<Receipt />} isCollapsed={isCollapsed} label="Review Refund" to="/admin/merchandise/refunds" permission="orders:view" />
							<DesktopNavLink icon={<Settings />} isCollapsed={isCollapsed} label="Pengaturan Merchandise" to="/admin/merchandise/settings" permission="products:manage" />
						</>
					) : (
						<>
							<button className={`mt-4 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 font-medium text-sm transition-all ${isOnMerchandisePath ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`} onClick={() => setIsMerchandiseOpen(!isMerchandiseOpen)} type="button">
								<span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5"><Package /></span><span className="flex-1 truncate text-left">Merchandise</span><motion.span animate={{ rotate: isMerchandiseOpen ? 180 : 0 }} className="shrink-0" transition={{ duration: 0.2 }}><ChevronDown className="h-4 w-4" /></motion.span>
							</button>
							<AnimatePresence initial={false}>{isMerchandiseOpen && <motion.div animate={{ height: "auto", opacity: 1 }} className="overflow-hidden" exit={{ height: 0, opacity: 0 }} initial={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: "easeInOut" }}><div className="ml-4 space-y-0.5 border-muted-foreground/20 border-l pl-3 pt-1">
									<DesktopSubNavLink activeOptions={{ exact: true }} icon={<LayoutDashboard />} label="Ringkasan" to="/admin/merchandise/" permission="orders:view" />
									<DesktopSubNavLink icon={<Package />} label="Produk & Pre-order" to="/admin/merchandise/campaigns" permission="products:manage" />
									<DesktopSubNavLink icon={<Truck />} label="Pesanan & Fulfillment" to="/admin/merchandise/orders" permission="orders:view" />
									<DesktopSubNavLink icon={<Receipt />} label="Review Refund" to="/admin/merchandise/refunds" permission="orders:view" />
									<DesktopSubNavLink icon={<Settings />} label="Pengaturan" to="/admin/merchandise/settings" permission="products:manage" />
								</div></motion.div>}</AnimatePresence>
						</>
					)}

					{/* MARKETING */}
					<SidebarSection isCollapsed={isCollapsed} label="Marketing" />
					<DesktopNavLink icon={<Percent />} isCollapsed={isCollapsed} label="Promosi" to="/admin/discounts" permission="products:manage" />
					<DesktopNavLink icon={<Gamepad2 />} isCollapsed={isCollapsed} label="Mini Games" to="/admin/minigames" permission="products:manage" />
					<DesktopNavLink icon={<HeartHandshake />} isCollapsed={isCollapsed} label="Jumat Berkah" to="/admin/jumat-berkah" permission="orders:view" />
					<DesktopNavLink icon={<CakeSlice />} isCollapsed={isCollapsed} label="Djuni Bakery" to="/admin/djuni-bakery" permission="orders:view" />
					<DesktopNavLink icon={<BookOpen />} isCollapsed={isCollapsed} label="Manager & Supervisor" to="/admin/manager" permission="users:manage" />
				</nav>

				{/* Footer: User Profile + Pengaturan + Keluar */}
				<div className="border-border border-t p-2 space-y-1">
					{/* User Profile */}
					<button
						className={`flex w-full items-center gap-2 rounded-md px-2 py-2 transition-colors hover:bg-muted/50 ${isCollapsed ? "justify-center" : ""
							}`}
						onClick={() => {
							const profilePath = authUser?.slug 
								? `/karyawan/${authUser.slug}` 
								: (authUser as any)?.username 
									? `/karyawan/${(authUser as any).username}` 
									: "/attendance";
							navigate({ to: profilePath as any });
						}}
						title={isCollapsed ? authUser?.name || "Profil" : undefined}
						type="button"
					>
						<div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 font-bold text-primary text-xs">
							{authUser?.name?.charAt(0) || "U"}
						</div>
						<AnimatePresence>
							{!isCollapsed && (
								<motion.div
									animate={{ opacity: 1, x: 0 }}
									className="min-w-0 flex-1 text-left"
									exit={{ opacity: 0, x: -5 }}
									initial={{ opacity: 0, x: -5 }}
								>
									<p className="truncate font-medium text-foreground text-sm leading-tight">
										{authUser?.name || "User"}
									</p>
									<p className="truncate text-muted-foreground text-[11px] leading-tight">
										{storeName}
									</p>
								</motion.div>
							)}
						</AnimatePresence>
					</button>

					{/* Pengaturan */}
					<DesktopNavLink
						icon={<Settings />}
						isCollapsed={isCollapsed}
						label="Pengaturan"
						to="/admin/settings"
						permission="settings:manage"
					/>

					{/* System Monitor - external link */}
					<a
						href="https://supabase.djiwatentram.web.id/monitor/"
						target="_blank"
						rel="noopener noreferrer"
						className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 font-medium text-sm transition-all hover:bg-muted hover:text-foreground ${isCollapsed ? "justify-center px-0" : "text-muted-foreground"
						}`}
						title={isCollapsed ? "System Monitor" : undefined}
					>
						<Monitor className="h-5 w-5 shrink-0" />
						<AnimatePresence>
							{!isCollapsed && (
								<motion.span
									animate={{ opacity: 1, x: 0 }}
									className="truncate"
									exit={{ opacity: 0, x: -5 }}
									initial={{ opacity: 0, x: -5 }}
								>
									System Monitor
								</motion.span>
							)}
						</AnimatePresence>
					</a>

					{/* Keluar */}
					<button
						className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 font-medium text-muted-foreground text-sm transition-all hover:bg-destructive/10 hover:text-destructive ${isCollapsed ? "justify-center px-0" : ""
							}`}
						onClick={() => {
							logout();
							navigate({ to: "/" });
						}}
						title={isCollapsed ? "Keluar" : undefined}
						type="button"
					>
						<LogOut className="h-5 w-5 shrink-0" />
						<AnimatePresence>
							{!isCollapsed && (
								<motion.span
									animate={{ opacity: 1, x: 0 }}
									className="truncate"
									exit={{ opacity: 0, x: -5 }}
									initial={{ opacity: 0, x: -5 }}
								>
									Keluar
								</motion.span>
							)}
						</AnimatePresence>
					</button>
				</div>
			</aside>

			{/* === MAIN CONTENT === */}
			<main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
				{/* Mobile Header */}
				<header className={isAIChat ? "hidden" : "flex h-14 shrink-0 items-center justify-between border-border border-b bg-card/95 px-4 backdrop-blur-sm md:px-4"}>
					<button type="button" className="command-menu-toggle" aria-label={isCollapsed ? "Perluas menu" : "Ciutkan menu"} onClick={() => setIsCollapsed(!isCollapsed)}><PanelLeft size={16} /></button>
					{/* Mobile: Show page title + store brand */}
					<div className="flex items-center gap-3">
						<div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary md:hidden">
							{headerLogoUrl ? (
								<img alt={`${storeName} logo`} className="h-6 w-6 object-contain" src={headerLogoUrl}/>
							) : (
								<img alt="Djiwa Tentram" className="h-full w-full object-contain" src="/logo-djiwa.png"/>
							)}
						</div>
						<div>
							<p className="command-breadcrumb">Admin / {location.pathname === "/admin/manager" ? "Manager" : "Ringkasan"} / {currentPageTitle}</p>
							<h1 className="font-bold text-base leading-tight md:text-lg">
								{currentPageTitle}
							</h1>
							<p className="text-[10px] text-muted-foreground leading-none md:hidden">
								{storeName}
							</p>
						</div>
					</div>
					<div id="admin-dashboard-live-status" className="hidden lg:block" />
					<div className="flex items-center gap-2">
						<button
							aria-keyshortcuts="Control+K Meta+K"
							aria-label="Cari menu (Ctrl+K)"
							className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
							onClick={() => setIsCommandOpen(true)}
							title="Cari menu (Ctrl+K)"
							type="button"
						>
							<Search className="h-4 w-4" />
						</button>
						<AdminNotificationCenter onNavigate={(path) => navigate({ to: path as any })} />
						<DropdownMenu>
							<DropdownMenuTrigger
								render={(props) => (
									<button
										{...props}
										className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-primary/10 font-bold text-primary text-xs transition-all hover:scale-105 hover:bg-primary/20 active:scale-[.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
										aria-label="Buka menu akun"
										type="button"
									>
										{authUser?.name?.charAt(0) || "U"}
									</button>
								)}
							/>
							<DropdownMenuContent align="end" className="w-56">
								<DropdownMenuLabel>{authUser?.name || "Akun Saya"}</DropdownMenuLabel>
								<DropdownMenuSeparator />
								<DropdownMenuItem
									onClick={() => navigate({ to: "/admin/settings" })}
								>
									<Settings className="mr-2 h-4 w-4" />
									<span>Pengaturan</span>
								</DropdownMenuItem>
								<DropdownMenuItem onClick={() => {
									const profilePath = authUser?.slug 
										? `/karyawan/${authUser.slug}` 
										: (authUser as any)?.username 
											? `/karyawan/${(authUser as any).username}` 
											: "/attendance";
									navigate({ to: profilePath as any });
								}}>
									<User className="mr-2 h-4 w-4" />
									<span>Profil</span>
								</DropdownMenuItem>
								<DropdownMenuSeparator />
								<DropdownMenuItem
									className="text-destructive focus:text-destructive"
								onClick={() => {
									logout();
									navigate({ to: "/" });
								}}
								>
									<LogOut className="mr-2 h-4 w-4" />
									<span>Keluar</span>
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
						<button type="button" className="hidden h-10 rounded-full border border-[#e4e4e8] bg-white px-4 text-xs font-medium md:block" onClick={() => { logout(); navigate({ to: "/" }); }}>Logout</button>
					</div>
				</header>

				{/* Page Content - AI Chat and Operational views use internal scroll, others use page scroll */}
				<div
					className={(isAIChat || isOperational) ? "min-w-0 flex-1 overflow-hidden" : isStockPage ? "min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[#f2f2f5] pb-20 md:pb-0" : "min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-3 pb-20 md:p-4 md:pb-4"}
				>
					{isAccessDenied ? (
						<PermissionDenied onBack={() => navigate({ to: "/admin" })} />
					) : (
						children ?? <Outlet />
					)}
				</div>

				{/* Footer - visible on both desktop and mobile */}
				{!isAIChat && location.pathname.replace(/\/$/, "") !== "/admin" && (
					<Footer compact className="border-t bg-muted/20" />
				)}
			</main>

			{/* === MOBILE QUICK MENU OVERLAY === */}
			<AnimatePresence>
				{isQuickMenuOpen && (
					<>
						{/* Backdrop */}
						<motion.div
							animate={{ opacity: 1 }}
							className="fixed inset-0 z-40 bg-black/50 md:hidden"
							exit={{ opacity: 0 }}
							initial={{ opacity: 0 }}
							onClick={() => setIsQuickMenuOpen(false)}
						/>
						{/* Quick Menu Panel */}
						<motion.div
							animate={{ y: 0, opacity: 1 }}
							aria-label="Menu admin"
							aria-modal="true"
							className="fixed right-0 bottom-0 left-0 z-50 max-h-[calc(100dvh-4rem)] overflow-y-auto rounded-t-2xl border-border border-t bg-card px-3 pt-2.5 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl md:hidden"
							role="dialog"
							exit={{ y: "100%", opacity: 0 }}
							initial={{ y: "100%", opacity: 0 }}
							transition={{ type: "spring", damping: 25, stiffness: 300 }}
						>
							{/* Handle bar */}
							<div className="mx-auto mb-2 h-1 w-8 rounded-full bg-muted" />

							{/* Header */}
							<div className="mb-2.5 flex items-center justify-between">
								<h3 className="font-semibold text-foreground">Menu</h3>
								<button
									className="flex h-9 w-9 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors hover:bg-muted/80 active:scale-[.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
									aria-label="Tutup menu"
									onClick={() => setIsQuickMenuOpen(false)}
									type="button"
								>
									<X className="h-4 w-4" />
								</button>
							</div>

							{/* Grouped Quick Menu */}
							<div className="space-y-2">
								{QUICK_MENU_SECTIONS.map((section) => (
									<div key={section.label}>
										<p className="mb-1 px-1 font-semibold text-[9px] text-muted-foreground uppercase tracking-wider">
											{section.label}
										</p>
										<div className="grid grid-cols-3 gap-1.5">
											{section.items.map((item) => {
												const hasPermission = !item.permission || isAdmin || role?.permissions?.includes(item.permission);
												if (!hasPermission) return null;

												return (
													<Link
														className="flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-lg bg-muted/50 px-1.5 py-2 transition-colors active:bg-muted"
														key={item.to}
														onClick={() => setIsQuickMenuOpen(false)}
														to={item.to}
													>
														<div
															className={`flex h-8 w-8 items-center justify-center rounded-md ${location.pathname === item.to
																	? "bg-primary text-primary-foreground"
																	: "bg-background text-foreground"
																}`}
														>
															<item.icon className="h-4 w-4" />
														</div>
														<span className="line-clamp-2 text-center font-medium text-[9px] text-foreground leading-tight">
															{item.label}
														</span>
													</Link>
												);
											})}
										</div>
									</div>
								))}

								{/* Logout button */}
								<div className="border-border border-t pt-2">
									<button
										className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-destructive/10 p-2 transition-colors active:bg-destructive/20"
								onClick={() => {
									setIsQuickMenuOpen(false);
									logout();
									navigate({ to: "/" });
								}}
										type="button"
									>
										<LogOut className="h-4 w-4 text-destructive" />
										<span className="font-medium text-destructive text-xs">
											Keluar
										</span>
									</button>
								</div>
							</div>
						</motion.div>
					</>
				)}
			</AnimatePresence>

			<AdminDialogHost />
			<AdminCommandPalette
				hasPermission={hasPermission}
				items={COMMAND_ITEMS}
				onClose={() => setIsCommandOpen(false)}
				onSelect={(to) => {
					setIsCommandOpen(false);
					navigate({ to: to as any });
				}}
				open={isCommandOpen}
			/>

			{/* === MOBILE HOME ENTRY NAVIGATION === */}
			{isHomeEntryMode && (
				<nav className="safe-area-bottom fixed inset-x-0 bottom-0 z-40 border-border border-t bg-background/95 backdrop-blur-md md:hidden">
					<div className="flex items-stretch px-2">
						<Link
							className="flex flex-1 flex-col items-center justify-center gap-1 py-2 transition-colors active:scale-95"
							to="/admin"
						>
							<div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
								<ArrowLeft className="h-4 w-4" />
							</div>
							<span className="font-medium text-[11px] leading-tight text-primary">
								Kembali ke Home
							</span>
						</Link>
					</div>
				</nav>
			)}

			{/* === MOBILE BOTTOM NAVIGATION === */}
			{!isHomeEntryMode && !isOperational && !isAIChat && (
				<nav aria-label="Navigasi utama admin" className="safe-area-bottom fixed inset-x-0 bottom-0 z-40 border-[#e5e5ea] border-t bg-white/95 shadow-[0_-8px_28px_rgba(0,0,0,.06)] backdrop-blur-xl md:hidden">
					<div className="mx-auto grid w-full max-w-md grid-cols-5 items-end gap-1 px-1 pb-1 pt-2">
						{BOTTOM_NAV_ITEMS.map((item, index) => {
							const hasPermission = !item.permission || isAdmin || role?.permissions?.includes(item.permission);
							if (!hasPermission) return null;

							const isMore = "isMore" in item && item.isMore;

							const isActive = isMore
								? MORE_MENU_PATHS.some((p) =>
									location.pathname.startsWith(p),
								)
								: item.exact
									? location.pathname === item.to
									: location.pathname.startsWith(item.to);

							// Lainnya button - opens quick menu sheet
							if (isMore) {
								return (
									<button
										className="group flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-1 py-1 transition-transform active:scale-[.96]"
										key="lainnya"
										onClick={() => setIsQuickMenuOpen(true)}
										type="button"
									>
										<div
											className={`flex h-8 w-12 items-center justify-center rounded-[14px] transition-all ${isActive || isQuickMenuOpen
													? "bg-[#eaf3ff] text-[#007aff]"
													: "text-[#8e8e93] group-hover:bg-[#f5f5f7]"
												}`}
										>
											{item.asset ? <img alt="" className="h-7 w-7 object-contain" src={item.asset} /> : <item.icon className="h-4 w-4" />}
											</div>
											<span
												className={`text-[10px] font-semibold leading-tight ${isActive || isQuickMenuOpen ? "text-[#007aff]" : "text-[#8e8e93]"}`}
											>
												{item.label}
											</span>
									</button>
								);
							}

							// Regular navigation items
							return (
								<Link
									className="group flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-1 py-1 transition-transform active:scale-[.96]"
									key={item.to}
									to={item.to}
								>
									<div
										className={`flex h-8 w-12 items-center justify-center rounded-[14px] transition-all ${isActive
												? "bg-[#eaf3ff] text-[#007aff]"
												: "text-[#8e8e93] group-hover:bg-[#f5f5f7]"
											}`}
									>
										{item.asset ? (
											<img alt="" className="h-7 w-7 object-contain" src={item.asset} />
										) : (
											<item.icon className="h-4 w-4" />
										)}
									</div>
									<span
										className={`text-[10px] font-semibold leading-tight ${isActive ? "text-[#007aff]" : "text-[#8e8e93]"}`}
									>
										{item.label}
									</span>
								</Link>
							);
						})}
					</div>
				</nav>
			)}

			{/* === MOBILE OPERATIONAL BOTTOM NAVIGATION === */}
			{!isHomeEntryMode && isOperational && (
				<nav className="safe-area-bottom fixed inset-x-0 bottom-0 z-40 border-border border-t bg-background/95 backdrop-blur-md md:hidden">
					<div className="flex items-stretch px-2">
						<Link
							className="flex flex-1 flex-col items-center justify-center gap-1 py-2 transition-colors active:scale-95"
							to="/dashboard"
						>
							<div className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground">
								<ArrowLeft className="h-4 w-4" />
							</div>
							<span className="font-medium text-[11px] leading-tight text-muted-foreground">
								Kembali
							</span>
						</Link>

						<Link
							className="flex flex-1 flex-col items-center justify-center gap-1 py-2 transition-colors active:scale-95"
							search={{ tab: "orders" } as any}
							to={location.pathname as any}
						>
							<div
								className={`flex h-7 w-7 items-center justify-center rounded-lg transition-all ${search.tab !== "stock"
										? "bg-primary text-primary-foreground shadow-sm"
										: "text-muted-foreground"
									}`}
							>
								<ClipboardList className="h-4 w-4" />
							</div>
							<span
								className={`font-medium text-[11px] leading-tight ${search.tab !== "stock"
										? "text-primary"
										: "text-muted-foreground"
									}`}
							>
								Pesanan
							</span>
						</Link>

						<Link
							className="flex flex-1 flex-col items-center justify-center gap-1 py-2 transition-colors active:scale-95"
							search={{ tab: "stock" } as any}
							to={location.pathname as any}
						>
							<div
								className={`flex h-7 w-7 items-center justify-center rounded-lg transition-all ${search.tab === "stock"
										? "bg-primary text-primary-foreground shadow-sm"
										: "text-muted-foreground"
									}`}
							>
								<Package className="h-4 w-4" />
							</div>
							<span
								className={`font-medium text-[11px] leading-tight ${search.tab === "stock"
										? "text-primary"
										: "text-muted-foreground"
									}`}
							>
								Stok
							</span>
						</Link>
					</div>
				</nav>
			)}
		</div>
	);
}


function AdminCommandPalette({
	open,
	items,
	hasPermission,
	onSelect,
	onClose,
}: {
	open: boolean;
	items: AdminCommandItem[];
	hasPermission: (permission?: string) => boolean;
	onSelect: (to: string) => void;
	onClose: () => void;
}) {
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(0);

	useEffect(() => {
		if (open) {
			setQuery("");
			setActive(0);
		}
	}, [open]);

	const results = useMemo(
		() => (open ? filterCommandItems(items, query, hasPermission) : []),
		[items, query, hasPermission, open],
	);

	if (!open) return null;

	const choose = (index: number) => {
		const item = results[index];
		if (item) onSelect(item.to);
	};

	const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "ArrowDown") {
			event.preventDefault();
			setActive((index) => Math.min(index + 1, Math.max(results.length - 1, 0)));
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			setActive((index) => Math.max(index - 1, 0));
		} else if (event.key === "Enter") {
			event.preventDefault();
			choose(active);
		} else if (event.key === "Escape") {
			onClose();
		}
	};

	return (
		<div
			className="fixed inset-0 z-[60] flex items-start justify-center bg-black/40 p-4 pt-[12vh]"
			onClick={onClose}
		>
			<div
				aria-label="Cari menu admin"
				aria-modal="true"
				className="w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
				onClick={(event) => event.stopPropagation()}
				role="dialog"
			>
				<div className="flex items-center gap-2 border-border border-b px-4">
					<Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
					<input
						aria-activedescendant={results[active] ? `admin-command-${active}` : undefined}
						aria-controls="admin-command-results"
						aria-expanded="true"
						aria-label="Cari menu"
						autoFocus
						className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
						onChange={(event) => {
							setQuery(event.target.value);
							setActive(0);
						}}
						onKeyDown={onKeyDown}
						placeholder="Cari menu, halaman, atau fitur…"
						role="combobox"
						value={query}
					/>
					<kbd className="hidden rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground sm:inline">Esc</kbd>
				</div>
				<ul className="max-h-[60vh] overflow-y-auto p-2" id="admin-command-results" role="listbox">
					{results.length === 0 ? (
						<li className="px-3 py-8 text-center text-sm text-muted-foreground">Tidak ada menu yang cocok</li>
					) : (
						results.map((item, index) => (
							<li
								aria-selected={index === active}
								className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm ${index === active ? "bg-primary/10 text-primary" : "text-foreground"}`}
								id={`admin-command-${index}`}
								key={item.to}
								onClick={() => choose(index)}
								onMouseEnter={() => setActive(index)}
								role="option"
							>
								<span className="truncate font-medium">{item.label}</span>
								<span className="shrink-0 text-[11px] text-muted-foreground">{item.group}</span>
							</li>
						))
					)}
				</ul>
			</div>
		</div>
	);
}

function PermissionDenied({ onBack }: { onBack: () => void }) {
	return (
		<motion.div 
			initial={{ opacity: 0, scale: 0.95 }}
			animate={{ opacity: 1, scale: 1 }}
			className="flex h-full w-full flex-col items-center justify-center p-8 text-center"
		>
			<div className="relative mb-8">
				<div className="absolute -inset-4 rounded-full bg-destructive/10 blur-2xl animate-pulse" />
				<div className="relative flex h-24 w-24 items-center justify-center rounded-3xl bg-card border border-border shadow-2xl">
					<Sparkles className="absolute -top-2 -right-2 h-8 w-8 text-amber-500 animate-bounce" />
					<Users className="h-12 w-12 text-destructive" />
				</div>
			</div>

			<div className="max-w-md space-y-4">
				<h2 className="text-3xl font-black tracking-tight uppercase">Akses Terbatas</h2>
				<p className="text-muted-foreground font-medium leading-relaxed">
					Maaf, Anda tidak memiliki izin yang diperlukan untuk mengakses fitur ini. 
					Silakan hubungi administrator untuk memperbarui level akses role Anda.
				</p>
			</div>

			<div className="mt-12 flex flex-col items-center gap-4">
				<button
					onClick={onBack}
					className="group relative flex h-12 items-center gap-3 overflow-hidden rounded-2xl bg-primary px-8 font-bold text-primary-foreground shadow-lg transition-all hover:scale-105 hover:shadow-primary/25 active:scale-95"
				>
					<ArrowLeft className="h-5 w-5 transition-transform group-hover:-translate-x-1" />
					<span>Kembali ke Beranda</span>
				</button>
				
				<p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/50">
					Keamanan Sistem Djiwa Tentram
				</p>
			</div>
		</motion.div>
	);
}

/* Sidebar Section Header */
function SidebarSection({
	label,
	isCollapsed,
}: {
	label: string;
	isCollapsed: boolean;
}) {
	return (
		<div className="mt-4 mb-1 first:mt-0">
			{isCollapsed ? (
				<div className="mx-auto h-px w-6 rounded-full bg-border" />
			) : (
				<span className="px-3 font-mono font-semibold text-[10px] text-muted-foreground/70 uppercase tracking-[0.1em]">
					{label}
				</span>
			)}
		</div>
	);
}

/* Desktop Sidebar NavLink */
function DesktopNavLink({
	to,
	icon,
	label,
	activeOptions,
	isCollapsed,
	permission,
}: {
	to: string;
	icon: React.ReactNode;
	label: string;
	activeOptions?: { exact?: boolean };
	isCollapsed: boolean;
	permission?: string;
}) {
	const { isAdmin, role } = useYumiAuth();
	const pathname = useLocation().pathname.replace(/\/$/, "");
	const target = to.replace(/\/$/, "");
	const selected = activeOptions?.exact ? pathname === target : pathname === target || pathname.startsWith(`${target}/`);
	const hasPermission = !permission || isAdmin || role?.permissions?.includes(permission);

	if (!hasPermission) return null;

	return (
		<Link
			data-command-nav="true"
			data-active={selected}
			aria-label={label}
			aria-current={selected ? "page" : undefined}
			activeOptions={activeOptions}
			activeProps={{
				className: "bg-[#eaf1ff] text-[#2f6fdf] dark:bg-primary/15 dark:text-primary",
			}}
			className={`flex items-center gap-3 rounded-xl px-3 py-2.5 font-medium text-sm transition-[background-color,color,transform] duration-200 ease-out active:scale-[0.98] motion-reduce:transition-none ${isCollapsed ? "justify-center px-0" : ""
				}`}
			inactiveProps={{
				className: "text-muted-foreground hover:translate-x-0.5 hover:bg-[#f2f2f5] hover:text-foreground dark:hover:bg-muted",
			}}
			title={isCollapsed ? label : undefined}
			to={to}
		>
			<span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5">{commandNavIcon(to) ?? icon}</span>
			<AnimatePresence>
				{!isCollapsed && (
					<motion.span
						animate={{ opacity: 1, x: 0 }}
						className="truncate"
						exit={{ opacity: 0, x: -5 }}
						initial={{ opacity: 0, x: -5 }}
					>
						{label}
					</motion.span>
				)}
			</AnimatePresence>
		</Link>
	);
}

/* Desktop Sidebar Sub-NavLink (for collapsible sections) */
function DesktopSubNavLink({
	to,
	icon,
	label,
	activeOptions,
	permission,
}: {
	to: string;
	icon: React.ReactNode;
	label: string;
	activeOptions?: { exact?: boolean };
	permission?: string;
}) {
	const { isAdmin, role } = useYumiAuth();
	const hasPermission = !permission || isAdmin || role?.permissions?.includes(permission);

	if (!hasPermission) return null;

	return (
		<Link
			activeOptions={activeOptions}
			activeProps={{
				className: "bg-primary/10 text-primary",
			}}
			className="flex items-center gap-2 rounded-md px-2 py-1.5 font-medium text-xs transition-all"
			inactiveProps={{
				className: "text-muted-foreground hover:bg-muted hover:text-foreground",
			}}
			to={to}
		>
			<span className="shrink-0 [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>
			<span className="truncate">{label}</span>
		</Link>
	);
}

// The prototype uses compact outline glyphs with square, monochrome selection.
function commandNavIcon(to: string) {
 const paths: Record<string, string> = {
  "/admin": "M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z",
  "/admin/orders": "M9 4h6v3H9z M7 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-1",
  "/admin/products": "M21 8l-9-5-9 5v8l9 5 9-5z M3 8l9 5 9-5 M12 13v8",
  "/admin/inventory": "M21 8l-9-5-9 5v8l9 5 9-5z M3 8l9 5 9-5 M12 13v8",
  "/admin/finance": "M3 7h18v12H3z M3 11h18 M7 15h3",
  "/admin/settings": "M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12",
 };
 const d = paths[to];
 return d ? <svg data-prototype-icon="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg> : null;
}
