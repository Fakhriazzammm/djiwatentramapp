BEGIN;
DO $$
DECLARE
  v_c text := 'travel_rs_test_' || replace(gen_random_uuid()::text, '-', '');
  v_o text := 'ord_' || replace(gen_random_uuid()::text, '-', '');
  v_o2 text := 'ord_' || replace(gen_random_uuid()::text, '-', '');
  r1 jsonb; r2 jsonb; f1 jsonb; f2 jsonb;
BEGIN
  INSERT INTO pos.customers (source_id, email, name, is_active) VALUES (v_c, v_c || '@example.invalid', 'rs test', true);
  INSERT INTO pos.customer_wallets (customer_id, available_balance, status) VALUES (v_c, 50000, 'active');
  r1 := pos.wallet_charge_travel_reseller_order(v_c, v_o, 30000);
  r2 := pos.wallet_charge_travel_reseller_order(v_c, v_o, 30000);
  IF r1->>'result' <> 'charged' OR r2->>'result' <> 'already_charged' THEN RAISE EXCEPTION 'charge wrong % %', r1, r2; END IF;
  IF (SELECT available_balance FROM pos.customer_wallets WHERE customer_id = v_c) <> 20000 THEN RAISE EXCEPTION 'double charge'; END IF;
  IF (pos.wallet_charge_travel_reseller_order(v_c, v_o2, 25000))->>'result' <> 'insufficient_balance' THEN RAISE EXCEPTION 'must be insufficient'; END IF;
  f1 := pos.wallet_refund_travel_reseller_order(v_o);
  f2 := pos.wallet_refund_travel_reseller_order(v_o);
  IF f1->>'result' <> 'refunded' OR f2->>'result' <> 'already_refunded' THEN RAISE EXCEPTION 'refund wrong % %', f1, f2; END IF;
  IF (SELECT available_balance FROM pos.customer_wallets WHERE customer_id = v_c) <> 50000 THEN RAISE EXCEPTION 'refund balance'; END IF;
  IF has_function_privilege('anon', 'pos.wallet_refund_travel_reseller_order(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'pos.wallet_charge_travel_reseller_order(text,text,bigint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'browser roles must not execute';
  END IF;
END $$;
ROLLBACK;
