BEGIN;

DO $$
DECLARE
  v_c text := 'travel_domain_test_' || replace(gen_random_uuid()::text, '-', '');
  v_o text := 'dom_' || replace(gen_random_uuid()::text, '-', '');
  v_o2 text := 'dom_' || replace(gen_random_uuid()::text, '-', '');
  r1 jsonb; r2 jsonb; f1 jsonb; f2 jsonb; ins jsonb;
BEGIN
  INSERT INTO pos.customers (source_id, email, name, is_active)
  VALUES (v_c, v_c || '@example.invalid', 'Travel domain test', true);
  INSERT INTO pos.customer_wallets (customer_id, available_balance, status) VALUES (v_c, 50000, 'active');

  r1 := pos.wallet_charge_travel_domain(v_c, v_o, 30000);
  r2 := pos.wallet_charge_travel_domain(v_c, v_o, 30000);
  IF r1->>'result' <> 'charged' OR r2->>'result' <> 'already_charged' OR r1->>'ledgerId' <> r2->>'ledgerId' THEN
    RAISE EXCEPTION 'charge/retry wrong: %, %', r1, r2;
  END IF;
  IF (SELECT available_balance FROM pos.customer_wallets WHERE customer_id = v_c) <> 20000 THEN
    RAISE EXCEPTION 'double charge';
  END IF;

  BEGIN
    PERFORM pos.wallet_charge_travel_domain(v_c, v_o, 25000);
    RAISE EXCEPTION 'different amount must conflict';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'TRAVEL_DOMAIN_CHARGE_CONFLICT' THEN RAISE; END IF;
  END;

  ins := pos.wallet_charge_travel_domain(v_c, v_o2, 25000);
  IF ins->>'result' <> 'insufficient_balance' THEN RAISE EXCEPTION 'must be insufficient: %', ins; END IF;
  IF (pos.wallet_refund_travel_domain(v_o2))->>'result' <> 'not_charged' THEN
    RAISE EXCEPTION 'refund without debit must be not_charged';
  END IF;

  f1 := pos.wallet_refund_travel_domain(v_o);
  f2 := pos.wallet_refund_travel_domain(v_o);
  IF f1->>'result' <> 'refunded' OR f2->>'result' <> 'already_refunded' THEN
    RAISE EXCEPTION 'refund/retry wrong: %, %', f1, f2;
  END IF;
  IF (SELECT available_balance FROM pos.customer_wallets WHERE customer_id = v_c) <> 50000 THEN
    RAISE EXCEPTION 'refund must restore the exact balance once';
  END IF;

  IF has_function_privilege('anon', 'pos.wallet_refund_travel_domain(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'pos.wallet_charge_travel_domain(text,text,bigint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'browser roles must not execute the domain wallet RPCs';
  END IF;
END;
$$;

ROLLBACK;
