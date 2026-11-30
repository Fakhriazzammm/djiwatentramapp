import { createFileRoute } from "@tanstack/react-router";
import { validateMerchSearch } from "@/components/customer/merch-flow";

export const Route = createFileRoute("/$username/merchandise")({ validateSearch: validateMerchSearch });
