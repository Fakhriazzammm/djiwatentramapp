import { createLazyFileRoute } from "@tanstack/react-router";
import { StockistPage } from "@djiwaapps/web-shared/components/inventory/stockist-page";

export const Route = createLazyFileRoute("/admin/stok-master")({
	component: StockistPage,
});
