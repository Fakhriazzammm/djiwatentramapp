import { useCallback, useEffect, useRef, useState } from "react";
import { fetchLoyaltyCard, markLoyaltySeen, type LoyaltyCard } from "@/lib/loyalty-client";

/** Kartu stempel pelanggan: dimuat saat dibuka dan dimuat ulang tiap tab kembali aktif (stempel masuk di server saat pesanan lunas). */
export function useLoyaltyCard(customer: { sourceId?: string | null; email?: string | null } | null | undefined) {
	const sourceId = customer?.sourceId ?? "";
	const email = customer?.email ?? "";
	const [card, setCard] = useState<LoyaltyCard | null>(null);
	const [loading, setLoading] = useState(false);
	const alive = useRef(true);

	const refresh = useCallback(async () => {
		if (!sourceId || !email) return;
		setLoading(true);
		try {
			const next = await fetchLoyaltyCard(sourceId, email);
			if (alive.current) setCard(next);
		} catch {
			/* kartu opsional: biarkan data terakhir */
		} finally {
			if (alive.current) setLoading(false);
		}
	}, [sourceId, email]);

	const markSeen = useCallback(async () => {
		if (!sourceId || !email) return;
		try {
			const next = await markLoyaltySeen(sourceId, email);
			if (alive.current) setCard(next);
		} catch {
			/* animasi akan terulang di kunjungan berikutnya */
		}
	}, [sourceId, email]);

	useEffect(() => {
		alive.current = true;
		void refresh();
		const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
		document.addEventListener("visibilitychange", onVisible);
		return () => { alive.current = false; document.removeEventListener("visibilitychange", onVisible); };
	}, [refresh]);

	return { card, loading, refresh, markSeen };
}
