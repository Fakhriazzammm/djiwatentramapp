import { useCallback, useEffect, useRef, useState } from "react";
import { useCustomerAuth } from "@/hooks/use-customer-auth";
import { readCustomerWalletNotifications } from "@/lib/customer-wallet-adapter";

const WALLET_NOTIFICATIONS_CHANGED_EVENT = "djiwa-customer-wallet-notifications-changed";

/** Tell the shell that unread wallet notifications changed (read, or new data arrived). */
export function notifyWalletNotificationsChanged() {
	if (typeof window !== "undefined") window.dispatchEvent(new Event(WALLET_NOTIFICATIONS_CHANGED_EVENT));
}

/**
 * Unread Djiwa Pay notifications: transfers, admin balance changes, and Jumat
 * Berkah reports. Read state lives on the server, so the bell counts exactly
 * what the inbox shows and clears as soon as the inbox marks items read.
 */
export function useUnreadWalletNotificationCount() {
	const { customer, isAuthenticated } = useCustomerAuth();
	const [count, setCount] = useState(0);
	const inFlight = useRef(false);
	const sourceId = customer?.sourceId;
	const email = customer?.email;

	const refresh = useCallback(async () => {
		if (!isAuthenticated || !sourceId || !email) {
			setCount(0);
			return;
		}
		if (inFlight.current) return;
		inFlight.current = true;
		try {
			const items = await readCustomerWalletNotifications(sourceId, email);
			setCount(items.filter((item) => item.unread).length);
		} catch {
			// The badge is informational; keep the last known count on a transient failure.
		} finally {
			inFlight.current = false;
		}
	}, [email, isAuthenticated, sourceId]);

	useEffect(() => {
		void refresh();
		if (typeof window === "undefined") return;
		const handler = () => { void refresh(); };
		window.addEventListener(WALLET_NOTIFICATIONS_CHANGED_EVENT, handler);
		window.addEventListener("focus", handler);
		return () => {
			window.removeEventListener(WALLET_NOTIFICATIONS_CHANGED_EVENT, handler);
			window.removeEventListener("focus", handler);
		};
	}, [refresh]);

	return count;
}
