-- Djiwa Travel reseller store sale paid from the reseller's deposit. Server-signed (the buyer is a
-- guest with no session). Idempotent per Travel order id; refund returns exactly that debit.

CREATE OR REPLACE FUNCTION pos.wallet_charge_travel_reseller_order(
  p_customer_id text, p_order_id text, p_amount bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pos
AS $$
DECLARE
  v_customer_id text := NULLIF(btrim(p_customer_id), '');
  v_order_id text := NULLIF(btrim(p_order_id), '');
  v_key text;
  v_existing pos.customer_wallet_ledger;
  v_wallet pos.customer_wallets;
  v_balance bigint;
  v_ledger_id bigint;
BEGIN
  IF v_customer_id IS NULL OR v_order_id IS NULL OR length(v_order_id) > 128 OR v_order_id !~ '^[A-Za-z0-9_-]+$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'TRAVEL_RESELLER_CHARGE_INVALID_INPUT';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'TRAVEL_RESELLER_CHARGE_INVALID_AMOUNT';
  END IF;
  v_key := 'djiwa-travel-reseller-order:' || v_order_id;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_key, 0));

  SELECT ledger.* INTO v_existing FROM pos.customer_wallet_ledger AS ledger WHERE ledger.idempotency_key = v_key;
  IF FOUND THEN
    IF v_existing.customer_id <> v_customer_id OR v_existing.amount <> p_amount THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'TRAVEL_RESELLER_CHARGE_CONFLICT';
    END IF;
    RETURN jsonb_build_object('ok', true, 'result', 'already_charged', 'ledgerId', v_existing.id::text, 'balance', v_existing.balance_after);
  END IF;

  SELECT * INTO v_wallet FROM pos.customer_wallets WHERE customer_id = v_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'result', 'insufficient_balance', 'balance', 0);
  END IF;
  IF v_wallet.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'result', 'wallet_blocked');
  END IF;
  IF v_wallet.available_balance < p_amount THEN
    RETURN jsonb_build_object('ok', false, 'result', 'insufficient_balance', 'balance', v_wallet.available_balance);
  END IF;

  v_balance := v_wallet.available_balance - p_amount;
  UPDATE pos.customer_wallets SET available_balance = v_balance, total_debited = total_debited + p_amount, updated_at = now()
   WHERE customer_id = v_customer_id;
  INSERT INTO pos.customer_wallet_ledger (customer_id, amount, direction, balance_after, status, transaction_type,
      reference_type, reference_id, idempotency_key, note, source_app)
  VALUES (v_customer_id, p_amount, 'debit', v_balance, 'completed', 'order_debit',
      'travel_reseller_order', v_order_id, v_key, 'Pesanan toko reseller Djiwa Travel', 'djiwa-travel')
  RETURNING id INTO v_ledger_id;
  RETURN jsonb_build_object('ok', true, 'result', 'charged', 'ledgerId', v_ledger_id::text, 'balance', v_balance);
END;
$$;

CREATE OR REPLACE FUNCTION pos.wallet_refund_travel_reseller_order(p_order_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pos
AS $$
DECLARE
  v_order_id text := NULLIF(btrim(p_order_id), '');
  v_debit pos.customer_wallet_ledger;
  v_refund pos.customer_wallet_ledger;
  v_refund_key text;
  v_wallet pos.customer_wallets;
  v_balance bigint;
  v_ledger_id bigint;
BEGIN
  IF v_order_id IS NULL OR length(v_order_id) > 128 OR v_order_id !~ '^[A-Za-z0-9_-]+$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'TRAVEL_RESELLER_REFUND_INVALID_INPUT';
  END IF;
  v_refund_key := 'djiwa-travel-reseller-order-refund:' || v_order_id;
  PERFORM pg_advisory_xact_lock(hashtextextended('djiwa-travel-reseller-order:' || v_order_id, 0));
  SELECT * INTO v_debit FROM pos.customer_wallet_ledger
   WHERE idempotency_key = 'djiwa-travel-reseller-order:' || v_order_id AND status = 'completed' AND direction = 'debit';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'result', 'not_charged'); END IF;
  SELECT * INTO v_refund FROM pos.customer_wallet_ledger WHERE idempotency_key = v_refund_key;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'result', 'already_refunded', 'ledgerId', v_refund.id::text, 'balance', v_refund.balance_after);
  END IF;
  SELECT * INTO v_wallet FROM pos.customer_wallets WHERE customer_id = v_debit.customer_id FOR UPDATE;
  v_balance := v_wallet.available_balance + v_debit.amount;
  UPDATE pos.customer_wallets SET available_balance = v_balance,
         total_debited = GREATEST(total_debited - v_debit.amount, 0), updated_at = now()
   WHERE customer_id = v_debit.customer_id;
  INSERT INTO pos.customer_wallet_ledger (customer_id, amount, direction, balance_after, status, transaction_type,
      reference_type, reference_id, idempotency_key, note, source_app)
  VALUES (v_debit.customer_id, v_debit.amount, 'credit', v_balance, 'completed', 'refund',
      'travel_reseller_order', v_order_id, v_refund_key, 'Pengembalian dana pesanan toko reseller Djiwa Travel', 'djiwa-travel')
  RETURNING id INTO v_ledger_id;
  RETURN jsonb_build_object('ok', true, 'result', 'refunded', 'ledgerId', v_ledger_id::text, 'balance', v_balance);
END;
$$;

REVOKE ALL ON FUNCTION pos.wallet_charge_travel_reseller_order(text, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pos.wallet_refund_travel_reseller_order(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pos.wallet_charge_travel_reseller_order(text, text, bigint) TO service_role, supabase_admin;
GRANT EXECUTE ON FUNCTION pos.wallet_refund_travel_reseller_order(text) TO service_role, supabase_admin;
