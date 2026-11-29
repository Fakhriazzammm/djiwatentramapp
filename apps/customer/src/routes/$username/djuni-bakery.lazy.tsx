import { createLazyFileRoute } from "@tanstack/react-router";
import { BakeryFlow } from "@/components/customer/bakery-flow";

export const Route = createLazyFileRoute("/$username/djuni-bakery")({ component: DjuniBakeryPage });

function DjuniBakeryPage() {
  const { username } = Route.useParams();
  const { step, o } = Route.useSearch();
  return <BakeryFlow username={username} step={step} orderId={o} />;
}
