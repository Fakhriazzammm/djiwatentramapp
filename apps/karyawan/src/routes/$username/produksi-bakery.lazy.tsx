import { createLazyFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useYumiAuth } from "@djiwaapps/web-shared";
import { DsButton, DsEmpty, DsGroup, DsIconButton, DsNote, DsPageTitle, DsPills, DsRow, DsTag } from "@djiwaapps/web-shared/components/ds";
import { invokeEdgeFunction } from "@djiwaapps/web-shared/lib/api-helper";
import { useStaffProfile } from "../$username.lazy";

export const Route = createLazyFileRoute("/$username/produksi-bakery")({ component: ProduksiBakeryPage });

type Order = {
	orderId: string; orderNo: string; status: "paid" | "preparing" | "ready" | "completed" | "cancelled"; serviceDate: string; fulfillment: "pickup" | "delivery";
	slot: string; customerName: string; recipientName: string; recipientPhone: string | null; address: string | null; note: string | null; loyang: number;
	items: Array<{ productId: string; name: string; qty: number }>;
};
type Result = { orders: Order[]; totals: Array<{ name: string; qty: number }>; quota: number | null; used: number | null };

const todayWib = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jakarta" }).format(new Date());
const addDays = (date: string, n: number) => new Date(new Date(`${date}T00:00:00+07:00`).getTime() + n * 864e5).toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
const dayLabel = (date: string, i: number) => (i === 0 ? "Hari ini" : i === 1 ? "Besok" : new Date(`${date}T00:00:00+07:00`).toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Jakarta" }));
const STATUS = { paid: ["warn", "Dibayar"], preparing: ["info", "Diproduksi"], ready: ["ok", "Siap"], completed: ["ok", "Selesai"], cancelled: ["danger", "Dibatalkan"] } as const;
const NEXT = { paid: ["preparing", "Mulai produksi"], preparing: ["ready", "Tandai siap"] } as const;

function ProduksiBakeryPage() {
	const { navigate, username } = useStaffProfile();
	const { token } = useYumiAuth();
	const days = useMemo(() => Array.from({ length: 5 }, (_, i) => addDays(todayWib(), i)), []);
	const [date, setDate] = useState(days[1]);
	const [data, setData] = useState<Result | null>(null);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState<string | null>(null);

	const load = useCallback(async () => {
		if (!token) return;
		try {
			const res = await invokeEdgeFunction<{ result?: Result }>("bakery-preorder", { action: "ops-orders", staffToken: token, date });
			setData(res.result ?? null);
			setError("");
		} catch (e) { setError(e instanceof Error ? e.message : "Gagal memuat produksi"); }
	}, [token, date]);
	useEffect(() => { setData(null); void load(); const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30_000); return () => window.clearInterval(t); }, [load]);

	const advance = async (order: Order, to: string) => {
		if (!token || busy) return;
		setBusy(order.orderId);
		try { await invokeEdgeFunction("bakery-preorder", { action: "ops-advance", staffToken: token, orderId: order.orderId, to }); await load(); }
		catch (e) { setError(e instanceof Error ? e.message : "Status gagal diperbarui"); }
		finally { setBusy(null); }
	};

	const active = (data?.orders ?? []).filter((o) => o.status !== "cancelled");
	const loyang = active.reduce((sum, o) => sum + o.loyang, 0);
	return (
		<div>
			<DsPageTitle left={<DsIconButton aria-label="Kembali" onClick={() => navigate({ to: "/$username/beranda" as any, params: { username } })}>‹</DsIconButton>}>Produksi Djuni Bakery</DsPageTitle>
			<DsPills items={days.map((d, i): [string, string] => [d, dayLabel(d, i)])} value={date} onChange={setDate} />
			{error ? <DsNote tone="danger">{error}</DsNote> : null}
			{!data && !error ? <div role="status" aria-label="Memuat produksi" className="ds-empty">Memuat…</div> : null}
			{data ? (
				<>
					<DsGroup>
						<DsRow title={`${loyang} loyang dari ${active.length} pesanan`} sub={data.quota !== null ? `Kuota ${data.quota} loyang` : undefined} />
						{data.totals.map((t) => <DsRow key={t.name} title={t.name} trail={<b>{t.qty} loyang</b>} />)}
					</DsGroup>
					{data.orders.length === 0 ? <DsEmpty icon="">Belum ada pesanan di tanggal ini.</DsEmpty> : data.orders.map((o) => {
						const next = NEXT[o.status as keyof typeof NEXT];
						const [tone, label] = STATUS[o.status];
						const ready = o.status === "ready";
						return (
							<DsGroup key={o.orderId}>
								<DsRow title={o.customerName} sub={`${o.orderNo} · ${o.fulfillment === "pickup" ? "Ambil" : "Antar"} ${o.slot}`} trail={<DsTag tone={tone}>{label}</DsTag>} />
								<DsRow title={o.items.map((i) => `${i.name} ×${i.qty}`).join(", ")} sub={[o.note ? `Catatan: ${o.note}` : "", o.fulfillment === "delivery" ? `${o.recipientName} · ${o.recipientPhone ?? ""} · ${o.address ?? ""}` : ""].filter(Boolean).join(" · ") || undefined} />
								{next ? <DsButton block disabled={busy === o.orderId} onClick={() => void advance(o, next[0])}>{next[1]}</DsButton> : null}
								{ready ? <DsButton block disabled={busy === o.orderId} onClick={() => void advance(o, "completed")}>{o.fulfillment === "pickup" ? "Serahkan ke pelanggan" : "Serahkan ke kurir"}</DsButton> : null}
							</DsGroup>
						);
					})}
				</>
			) : null}
		</div>
	);
}
