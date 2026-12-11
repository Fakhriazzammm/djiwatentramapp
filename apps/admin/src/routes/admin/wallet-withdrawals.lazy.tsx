import { createLazyFileRoute } from "@tanstack/react-router";
import { WalletWithdrawalsPage } from "./-kol/wallet-withdrawals";

export const Route = createLazyFileRoute("/admin/wallet-withdrawals")({ component: WalletWithdrawalsPage });
