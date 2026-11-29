-- Pembayaran Djiwa Pay dihitung ulang di server (validate_djiwa_pay_order_pricing) dan menimpa diskon pesanan.
-- Hadiah stempel tidak boleh dipakai di jalur itu, supaya hadiah tidak terpakai tanpa memberi potongan.
CREATE OR REPLACE FUNCTION pos.loyalty_consume_reward()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pos', 'public'
AS $$
DECLARE
  v_rid uuid;
  r pos.loyalty_rewards;
  v_claimed numeric;
  v_cap numeric;
  v_base numeric;
BEGIN
  IF NEW.receipt_meta IS NULL OR NEW.receipt_meta->>'loyaltyRewardId' IS NULL THEN RETURN NEW; END IF;

  BEGIN v_rid := (NEW.receipt_meta->>'loyaltyRewardId')::uuid;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Hadiah stempel tidak valid'; END;

  IF lower(coalesce(NEW.payment_method, '')) IN ('wallet', 'djiwa_pay', 'djiwapay') THEN
    RAISE EXCEPTION 'Hadiah stempel tidak bisa dipakai bersama pembayaran Djiwa Pay';
  END IF;

  SELECT * INTO r FROM pos.loyalty_rewards WHERE id = v_rid FOR UPDATE;
  IF NOT FOUND OR r.customer_id IS DISTINCT FROM NEW.customer_source_id THEN
    RAISE EXCEPTION 'Hadiah stempel bukan milik akun ini';
  END IF;
  IF r.status <> 'available' OR r.expires_at <= now() THEN
    RAISE EXCEPTION 'Hadiah stempel sudah dipakai atau kedaluwarsa';
  END IF;
  IF NEW.voucher_source_id IS NOT NULL THEN
    RAISE EXCEPTION 'Hadiah stempel tidak bisa digabung dengan diskon lain';
  END IF;

  v_claimed := coalesce(NULLIF(NEW.receipt_meta->>'loyaltyDiscount', '')::numeric, 0);
  IF v_claimed <= 0 THEN RAISE EXCEPTION 'Nilai hadiah stempel tidak valid'; END IF;

  IF r.kind = 'percent_discount' THEN
    v_base := coalesce(NEW.subtotal_amount, coalesce(NEW.total_amount, 0) + coalesce(NEW.discount_amount, 0));
    v_cap := least(floor(v_base * r.percent / 100), coalesce(r.max_discount_amount, floor(v_base * r.percent / 100)));
  ELSE
    SELECT price INTO v_cap FROM pos.products WHERE source_id = r.product_source_id;
  END IF;
  IF v_cap IS NULL OR v_claimed > v_cap + 0.5 THEN
    RAISE EXCEPTION 'Nilai hadiah stempel melebihi batas';
  END IF;

  UPDATE pos.loyalty_rewards SET status = 'used', order_id = NEW.source_id, used_at = now() WHERE id = r.id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION pos.loyalty_consume_reward() FROM PUBLIC, anon, authenticated;
