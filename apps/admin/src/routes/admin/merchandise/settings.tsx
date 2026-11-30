import { createFileRoute } from "@tanstack/react-router";
import { MerchAdmin } from "./-merch-admin";

export const Route = createFileRoute("/admin/merchandise/settings")({ component: () => <MerchAdmin section="pengaturan" /> });
