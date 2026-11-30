import { createLazyFileRoute } from "@tanstack/react-router";
import { MerchFlow } from "@/components/customer/merch-flow";

export const Route = createLazyFileRoute("/$username/merchandise")({ component: MerchandisePage });

function MerchandisePage() {
  const { username } = Route.useParams();
  const { step, o } = Route.useSearch();
  return <MerchFlow username={username} step={step} orderId={o} />;
}
