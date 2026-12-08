import { motion, useReducedMotion } from "framer-motion";
import { Ic, spring, type IconName } from "../shell/dpx-ui";
import { skinOf } from "./wallet-deck";
import { rupiah } from "../../lib/djiwa-pay-format";
import type { Account } from "../../lib/finance/types";
import "./wallet-cards.css";

const TYPE_LABEL: Record<string, string> = { cash: "Dompet fisik", bank: "Rekening bank", ewallet: "E-wallet", card: "Kartu kredit", other: "Lainnya" };
const ICON: Record<string, IconName> = { cash: "wallet", bank: "bank", ewallet: "phone", card: "card", other: "wallet" };
const CARD_H = 172, STEP = 106;

/** Brand mark on the card: the bank's name as a monogram chip (no official logo files are bundled), an icon for cash and wallets. */
function Mark({ a }: { a: Account }) {
  const word = a.name.trim().split(/[\s•]/)[0].toUpperCase().slice(0, 7);
  if (a.type === "bank" || a.type === "card") return <span className="wc-logo" style={{ fontSize: word.length <= 3 ? 13 : word.length <= 5 ? 10.5 : 8.5 }} aria-hidden="true">{word}</span>;
  return <span className="wc-logo" aria-hidden="true"><Ic n={ICON[a.type] ?? "wallet"} /></span>;
}
export function Network({ n }: { n?: "visa" | "mastercard" }) {
  if (n === "mastercard") return <svg className="wc-net" viewBox="0 0 48 30" role="img" aria-label="Mastercard"><circle cx="17" cy="15" r="12" fill="#EB001B" /><circle cx="31" cy="15" r="12" fill="#F79E1B" /><path d="M24 5.2a12 12 0 0 1 0 19.6 12 12 0 0 1 0-19.6z" fill="#FF5F00" /></svg>;
  if (n === "visa") return <svg className="wc-net" viewBox="0 0 60 22" role="img" aria-label="Visa"><text x="30" y="18" textAnchor="middle" fontFamily="Georgia,'Times New Roman',serif" fontStyle="italic" fontWeight="800" fontSize="21" letterSpacing="-1" fill="#fff">VISA</text></svg>;
  return null;
}

/** Wallets as a stack of cards: each shows its bank mark, card network and balance. They rise in one after another and lift on press. */
export function WalletCardList({ accounts, balances, visible, onOpen }: { accounts: Account[]; balances: Record<string, number>; visible: boolean; onOpen: (id: string) => void }) {
  const reduced = useReducedMotion(), n = accounts.length;
  if (!n) return null;
  return <div className="wc-stack" style={{ height: (n - 1) * STEP + CARD_H }}>
    {accounts.map((a, i) => {
      const skin = skinOf(a.name, a.type), bal = balances[a.id] ?? 0, text = `${bal < 0 ? "−" : ""}${rupiah(Math.abs(bal))}`;
      return <motion.button key={a.id} type="button" className="wc-card" aria-label={`${a.name}, saldo ${visible ? text : "disembunyikan"}. Ketuk untuk detail`}
        style={{ top: i * STEP, zIndex: i + 1, height: CARD_H, background: `linear-gradient(145deg, ${skin.from}, ${skin.to})`, ["--ac" as string]: skin.accent }}
        initial={reduced ? false : { opacity: 0, y: 46, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...spring, delay: reduced ? 0 : i * 0.06 }}
        whileHover={reduced ? undefined : { y: -6 }} whileTap={{ scale: 0.985 }} onClick={() => onOpen(a.id)}>
        <i className="wc-sheen" aria-hidden="true" />
        <span className="wc-top"><Mark a={a} /><span className="wc-nm"><b>{a.name}</b><small>{TYPE_LABEL[a.type] ?? "Lainnya"}</small></span><Network n={a.network} /></span>
        <span className={`wc-bal ${bal < 0 ? "neg" : ""}`}>{visible ? text : "•••••••"}</span>
        <span className="wc-foot">{a.network ? (a.network === "visa" ? "Visa" : "Mastercard") : TYPE_LABEL[a.type]}<em>Ketuk untuk detail</em></span>
      </motion.button>;
    })}
  </div>;
}
