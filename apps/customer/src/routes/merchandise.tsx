import { createFileRoute } from "@tanstack/react-router";
import { validateMerchSearch } from "@/components/customer/merch-flow";

// Tautan publik merchandise tanpa username: tamu bisa pre-order dan bayar QRIS tanpa akun.
export const Route = createFileRoute("/merchandise")({ validateSearch: validateMerchSearch });
