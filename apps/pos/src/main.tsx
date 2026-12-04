import ReactDOM from "react-dom/client";
import { RouterProvider, createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme-provider";
import { CartProvider } from "@/context/cart-context";
import { AppDataProvider } from "@/context/app-data-context";
import { ErrorBoundary } from "@/components/error-boundary";
import { AppUpdatePrompt } from "@/components/app-update-prompt";
import { startAppUpdatePolling, checkForAppUpdate } from "@/lib/app-update";
import { registerSW } from "virtual:pwa-register";
import "./index.css";
import { installNumberInputBehavior } from "@djiwaapps/web-shared";

// Set up Router instance

installNumberInputBehavior();

// Kiosk POS: blokir zoom — pinch (gesture iOS Safari), Ctrl+wheel (desktop),
// dan multi-touch touchmove. Single-finger scroll tetap normal.
function installZoomLock() {
	if (typeof document === "undefined") return;
	const block = (event: Event) => event.preventDefault();
	for (const type of ["gesturestart", "gesturechange", "gestureend"]) {
		document.addEventListener(type, block, { passive: false });
	}
	document.addEventListener(
		"wheel",
		(event) => {
			if (event.ctrlKey) event.preventDefault();
		},
		{ passive: false },
	);
	document.addEventListener(
		"touchmove",
		(event) => {
			if (event.touches.length > 1) event.preventDefault();
		},
		{ passive: false },
	);
}
installZoomLock();
const router = createRouter({
	routeTree,
	defaultPreload: "intent",
	context: {},
});

// Register things for typesafety
declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}

const rootElement = document.getElementById("root")!;

// registerType: "autoUpdate" di vite.config.ts — SW auto-aktifasi + reload.
// JANGAN kasih onNeedRefresh karena itu masukkin "prompt mode" yang bikin
// SW stuck di "waiting" dan loop. Biarkan autoUpdate urus semuanya.
registerSW();
startAppUpdatePolling();

// Force check on visibility change — panggil checkForAppUpdate langsung,
// bukan lewat SW lifecycle (bisa false-positive byte-diff).
if (typeof document !== "undefined") {
	let lastCheck = 0;
	const MIN_CHECK_INTERVAL = 30_000;

	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState !== "visible") return;
		const now = Date.now();
		if (now - lastCheck < MIN_CHECK_INTERVAL) return;
		lastCheck = now;
		void checkForAppUpdate();
	});
}

if (!rootElement.innerHTML) {
	const root = ReactDOM.createRoot(rootElement);
	root.render(
		<ErrorBoundary>
			<ThemeProvider
				attribute="class"
				defaultTheme="light"
				disableTransitionOnChange
				storageKey="vite-ui-theme"
			>
				<AppDataProvider>
					<CartProvider>
						<RouterProvider router={router} />
						<AppUpdatePrompt />
						<Toaster richColors />
					</CartProvider>
				</AppDataProvider>
			</ThemeProvider>
		</ErrorBoundary>
	);
}
