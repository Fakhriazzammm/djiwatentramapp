import { createFileRoute } from "@tanstack/react-router";
import { MerchAdmin } from "./-merch-admin";

export const Route = createFileRoute("/admin/merchandise/orders")({ component: () => <MerchAdmin section="pesanan" /> });
