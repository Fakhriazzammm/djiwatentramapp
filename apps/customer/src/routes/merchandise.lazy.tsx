import { createLazyFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { MerchFlow, merchGuestTokenFor } from "@/components/customer/merch-flow";
import { useCustomerAuth } from "@/hooks/use-customer-auth";

export const Route = createLazyFileRoute("/merchandise")({ component: PublicMerchandisePage });

function PublicMerchandisePage() {
  const { step, o } = Route.useSearch();
  const navigate = useNavigate();
  const { customer, isAuthenticated } = useCustomerAuth();
  const guestOrder = Boolean(o && merchGuestTokenFor(o));
  useEffect(() => {
    if (!isAuthenticated || !customer?.username || guestOrder) return;
    navigate({ to: "/$username/merchandise", params: { username: customer.username }, search: { step, o }, replace: true });
  }, [isAuthenticated, customer?.username, guestOrder, navigate, step, o]);
  return <MerchFlow step={step} orderId={o} />;
}
