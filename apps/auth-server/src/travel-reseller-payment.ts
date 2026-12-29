import { MAX_BODY_BYTES, MIN_SECRET_BYTES, hasValidSignature, jsonResponse, readBoundedBody } from "./travel-wallet-payment.js";

/**
 * Reseller store sale paid from the reseller's deposit. The buyer is a guest, so this is signed
 * server-to-server only (no customer session): the signature proves Travel itself asked for it.
 */
type Result = { ok?: unknown; result?: unknown; ledgerId?: unknown; balance?: unknown };

type Dependencies = {
  secret: () => string;
  now?: () => number;
  isActiveCustomer: (customerId: string) => Promise<boolean>;
  charge: (i: { customerId: string; orderId: string; amount: number }) => Promise<Result>;
  refund: (i: { orderId: string }) => Promise<Result>;
};

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const CUSTOMER_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

function parse(raw: string) {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(",");
  if (typeof o.orderId !== "string" || !ID_RE.test(o.orderId)) return null;
  if (o.action === "refund" && keys === "action,orderId") return { action: "refund" as const, orderId: o.orderId };
  if (
    o.action === "charge" &&
    keys === "action,amount,customerId,orderId" &&
    typeof o.customerId === "string" &&
    CUSTOMER_RE.test(o.customerId) &&
    typeof o.amount === "number" &&
    Number.isSafeInteger(o.amount) &&
    o.amount > 0
  )
    return { action: "charge" as const, orderId: o.orderId, customerId: o.customerId, amount: o.amount };
  return null;
}

const bal = (r: Result) => (typeof r.balance === "number" && Number.isSafeInteger(r.balance) ? { balance: r.balance } : {});
const ledger = (r: Result) => (typeof r.ledgerId === "string" || typeof r.ledgerId === "number" ? String(r.ledgerId) : "");

export function createTravelResellerPaymentEndpoint(deps: Dependencies) {
  const now = deps.now ?? Date.now;
  return async function handle(request: Request): Promise<Response> {
    if (request.method !== "POST") return jsonResponse({ success: false, error: "METHOD_NOT_ALLOWED" }, 405);
    const secret = deps.secret();
    if (Buffer.byteLength(secret, "utf8") < MIN_SECRET_BYTES)
      return jsonResponse({ success: false, error: "PAYMENT_BRIDGE_UNAVAILABLE" }, 503);
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
      return jsonResponse({ success: false, error: "INVALID_INPUT" }, 415);
    const declared = request.headers.get("content-length");
    if (declared !== null && (!Number.isSafeInteger(Number(declared)) || Number(declared) > MAX_BODY_BYTES))
      return jsonResponse({ success: false, error: "INVALID_INPUT" }, 413);
    const body = await readBoundedBody(request);
    if (body.kind === "too_large") return jsonResponse({ success: false, error: "INVALID_INPUT" }, 413);
    if (body.kind === "read_error") return jsonResponse({ success: false, error: "INVALID_INPUT" }, 400);
    if (!hasValidSignature(body.text, request.headers.get("x-travel-timestamp"), request.headers.get("x-travel-signature"), secret, now()))
      return jsonResponse({ success: false, error: "INVALID_SIGNATURE" }, 401);
    const input = parse(body.text);
    if (!input) return jsonResponse({ success: false, error: "INVALID_INPUT" }, 400);
    try {
      if (input.action === "refund") {
        const r = await deps.refund({ orderId: input.orderId });
        if (r?.ok === true && (r.result === "refunded" || r.result === "already_refunded"))
          return jsonResponse({ success: true, status: r.result, transactionId: ledger(r), ...bal(r) }, 200);
        if (r?.ok === false && r.result === "not_charged") return jsonResponse({ success: true, status: "not_charged" }, 200);
        return jsonResponse({ success: false, error: "PAYMENT_RESULT_UNKNOWN" }, 503);
      }
      if (!(await deps.isActiveCustomer(input.customerId)))
        return jsonResponse({ success: false, error: "CUSTOMER_UNAVAILABLE" }, 403);
      const r = await deps.charge({ customerId: input.customerId, orderId: input.orderId, amount: input.amount });
      if (r?.ok === true && (r.result === "charged" || r.result === "already_charged")) {
        const transactionId = ledger(r);
        if (!transactionId) return jsonResponse({ success: false, error: "PAYMENT_RESULT_UNKNOWN" }, 503);
        return jsonResponse({ success: true, status: r.result, transactionId, ...bal(r) }, 200);
      }
      if (r?.ok === false && r.result === "insufficient_balance")
        return jsonResponse({ success: false, error: "INSUFFICIENT_BALANCE", ...bal(r) }, 409);
      if (r?.ok === false && r.result === "wallet_blocked") return jsonResponse({ success: false, error: "WALLET_BLOCKED" }, 423);
      return jsonResponse({ success: false, error: "PAYMENT_RESULT_UNKNOWN" }, 503);
    } catch {
      return jsonResponse({ success: false, error: "PAYMENT_RESULT_UNKNOWN" }, 503);
    }
  };
}
