import { createLazyFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { BakeryFlow, guestTokenFor } from "@/components/customer/bakery-flow";
import { useCustomerAuth } from "@/hooks/use-customer-auth";

export const Route = createLazyFileRoute("/djuni-bakery")({ component: PublicDjuniBakeryPage });

function PublicDjuniBakeryPage() {
  const { step, o } = Route.useSearch();
  const navigate = useNavigate();
  const { customer, isAuthenticated } = useCustomerAuth();
  // Pelanggan yang sudah masuk diarahkan ke halaman miliknya (riwayat + Djiwa Pay),
  // kecuali sedang membuka status pesanan yang dibuat sebagai tamu.
  const guestOrder = Boolean(o && guestTokenFor(o));
  useEffect(() => {
    if (!isAuthenticated || !customer?.username || guestOrder) return;
    navigate({ to: "/$username/djuni-bakery", params: { username: customer.username }, search: { step, o }, replace: true });
  }, [isAuthenticated, customer?.username, guestOrder, navigate, step, o]);
  return <BakeryFlow step={step} orderId={o} />;
}
