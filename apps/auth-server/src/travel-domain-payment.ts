import { MAX_BODY_BYTES, MIN_SECRET_BYTES, hasValidSignature, jsonResponse, readBoundedBody } from "./travel-wallet-payment.js";

/**
 * Djiwa Travel reseller domain purchase. `charge` debits the signed-in customer's wallet;
 * `refund` returns exactly that debit and is signed-only, because it runs from Travel Admin
 * where there is no customer session. Both are idempotent per domain order id.
 */

type Result = { ok?: unknown; result?: unknown; ledgerId?: unknown; balance?: unknown };

type Dependencies = {
  secret: () => string;
  now?: () => number;
  resolveCustomerId: (headers: Headers) => Promise<string | null>;
  isActiveCustomer: (customerId: string) => Promise<boolean>;
  charge: (input: { customerId: string; domainOrderId: string; amount: number }) => Promise<Result>;
  refund: (input: { domainOrderId: string }) => Promise<Result>;
};

type Parsed =
  | { action: "charge"; domainOrderId: string; amount: number }
  | { action: "refund"; domainOrderId: string };

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function parse(raw: string): Parsed | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(",");
  if (typeof o.domainOrderId !== "string" || !ID_RE.test(o.domainOrderId)) return null;
  if (o.action === "refund" && keys === "action,domainOrderId")
    return { action: "refund", domainOrderId: o.domainOrderId };
  if (
    o.action === "charge" &&
    keys === "action,amount,domainOrderId" &&
    typeof o.amount === "number" &&
    Number.isSafeInteger(o.amount) &&
    o.amount > 0
  )
    return { action: "charge", domainOrderId: o.domainOrderId, amount: o.amount };
  return null;
}

const bal = (r: Result) =>
  typeof r.balance === "number" && Number.isSafeInteger(r.balance) ? { balance: r.balance } : {};
const ledger = (r: Result) =>
  typeof r.ledgerId === "string" || typeof r.ledgerId === "number" ? String(r.ledgerId) : "";

export function createTravelDomainPaymentEndpoint(deps: Dependencies) {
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
    if (
      !hasValidSignature(
        body.text,
        request.headers.get("x-travel-timestamp"),
        request.headers.get("x-travel-signature"),
        secret,
        now(),
      )
    )
      return jsonResponse({ success: false, error: "INVALID_SIGNATURE" }, 401);
    const input = parse(body.text);
    if (!input) return jsonResponse({ success: false, error: "INVALID_INPUT" }, 400);

    try {
      let result: Result;
      if (input.action === "refund") {
        result = await deps.refund({ domainOrderId: input.domainOrderId });
        if (result?.ok === true && (result.result === "refunded" || result.result === "already_refunded"))
          return jsonResponse({ success: true, status: result.result, transactionId: ledger(result), ...bal(result) }, 200);
        if (result?.ok === false && result.result === "not_charged")
          return jsonResponse({ success: true, status: "not_charged" }, 200);
        return jsonResponse({ success: false, error: "PAYMENT_RESULT_UNKNOWN" }, 503);
      }
      const customerId = (await deps.resolveCustomerId(request.headers))?.trim();
      if (!customerId) return jsonResponse({ success: false, error: "UNAUTHORIZED" }, 401);
      if (!(await deps.isActiveCustomer(customerId)))
        return jsonResponse({ success: false, error: "CUSTOMER_UNAVAILABLE" }, 403);
      result = await deps.charge({ customerId, domainOrderId: input.domainOrderId, amount: input.amount });
      if (result?.ok === true && (result.result === "charged" || result.result === "already_charged")) {
        const transactionId = ledger(result);
        if (!transactionId) return jsonResponse({ success: false, error: "PAYMENT_RESULT_UNKNOWN" }, 503);
        return jsonResponse({ success: true, status: result.result, transactionId, ...bal(result) }, 200);
      }
      if (result?.ok === false && result.result === "insufficient_balance")
        return jsonResponse({ success: false, error: "INSUFFICIENT_BALANCE", ...bal(result) }, 409);
      if (result?.ok === false && result.result === "wallet_blocked")
        return jsonResponse({ success: false, error: "WALLET_BLOCKED" }, 423);
      return jsonResponse({ success: false, error: "PAYMENT_RESULT_UNKNOWN" }, 503);
    } catch {
      return jsonResponse({ success: false, error: "PAYMENT_RESULT_UNKNOWN" }, 503);
    }
  };
}
