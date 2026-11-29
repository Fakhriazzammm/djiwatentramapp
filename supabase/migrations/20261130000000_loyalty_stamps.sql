-- Kartu Stempel Djiwa.
-- Satu pesanan customer yang lunas = satu stempel, maksimal satu stempel per hari (WIB) per pelanggan.
-- Stempel ke-5 dan ke-10 mengundi hadiah dari pos.loyalty_reward_pool (diskon maksimal 20% atau produk gratis).
-- Seluruh penulisan lewat trigger/edge function (service role); tabel tidak terbuka untuk anon/authenticated.

CREATE TABLE IF NOT EXISTS pos.loyalty_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT true,
  stamps_per_card smallint NOT NULL DEFAULT 10 CHECK (stamps_per_card = 10),
  min_order_amount numeric NOT NULL DEFAULT 15000 CHECK (min_order_amount >= 0),
  reward_valid_days integer NOT NULL DEFAULT 30 CHECK (reward_valid_days BETWEEN 1 AND 365),
  max_discount_percent numeric NOT NULL DEFAULT 20 CHECK (max_discount_percent BETWEEN 1 AND 20),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO pos.loyalty_settings (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS pos.loyalty_reward_pool (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone smallint NOT NULL CHECK (milestone IN (5, 10)),
  kind text NOT NULL CHECK (kind IN ('percent_discount', 'free_product')),
  label text NOT NULL,
  percent numeric CHECK (percent IS NULL OR (percent > 0 AND percent <= 20)),
  max_discount_amount numeric CHECK (max_discount_amount IS NULL OR max_discount_amount > 0),
  product_source_id text REFERENCES pos.products(source_id) ON UPDATE CASCADE,
  weight integer NOT NULL DEFAULT 1 CHECK (weight > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT loyalty_pool_shape CHECK (
    (kind = 'percent_discount' AND percent IS NOT NULL AND max_discount_amount IS NOT NULL AND product_source_id IS NULL)
    OR (kind = 'free_product' AND product_source_id IS NOT NULL AND percent IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS pos.loyalty_stamps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id text NOT NULL REFERENCES pos.customers(source_id) ON DELETE CASCADE,
  card_no integer NOT NULL CHECK (card_no >= 1),
  position smallint NOT NULL CHECK (position BETWEEN 1 AND 10),
  stamp_day date NOT NULL,
  order_id text NOT NULL,
  seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, stamp_day),
  UNIQUE (order_id),
  UNIQUE (customer_id, card_no, position)
);

CREATE TABLE IF NOT EXISTS pos.loyalty_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id text NOT NULL REFERENCES pos.customers(source_id) ON DELETE CASCADE,
  stamp_id uuid REFERENCES pos.loyalty_stamps(id) ON DELETE SET NULL,
  card_no integer NOT NULL,
  milestone smallint NOT NULL CHECK (milestone IN (5, 10)),
  kind text NOT NULL CHECK (kind IN ('percent_discount', 'free_product')),
  label text NOT NULL,
  percent numeric CHECK (percent IS NULL OR (percent > 0 AND percent <= 20)),
  max_discount_amount numeric,
  product_source_id text,
  product_name text,
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'used')),
  expires_at timestamptz NOT NULL,
  order_id text,
  used_at timestamptz,
  seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, card_no, milestone)
);
CREATE INDEX IF NOT EXISTS idx_loyalty_rewards_customer ON pos.loyalty_rewards (customer_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_loyalty_rewards_order ON pos.loyalty_rewards (order_id) WHERE order_id IS NOT NULL;

ALTER TABLE pos.loyalty_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.loyalty_reward_pool ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.loyalty_stamps ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.loyalty_rewards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pos.loyalty_settings, pos.loyalty_reward_pool, pos.loyalty_stamps, pos.loyalty_rewards FROM anon, authenticated, PUBLIC;
GRANT ALL ON pos.loyalty_settings, pos.loyalty_reward_pool, pos.loyalty_stamps, pos.loyalty_rewards TO service_role;

-- Isi awal hadiah: produk dan harga mengikuti katalog Djiwa sendiri.
INSERT INTO pos.loyalty_reward_pool (milestone, kind, label, percent, max_discount_amount, product_source_id, weight)
SELECT * FROM (VALUES
  (5::smallint, 'percent_discount', 'Diskon 10%',        10::numeric, 15000::numeric, NULL::text, 5),
  (5::smallint, 'percent_discount', 'Diskon 15%',        15::numeric, 20000::numeric, NULL::text, 3),
  (5::smallint, 'free_product',     'Gratis Air Mineral', NULL::numeric, NULL::numeric, 'jh79aq4sppnwrqg9d2fx09g4vh83crjf', 4),
  (5::smallint, 'free_product',     'Gratis Banana Bread', NULL::numeric, NULL::numeric, 'jh7aa0jp8dch2vb2rdgxz5txg1820gjt', 2),
  (10::smallint,'percent_discount', 'Diskon 20%',        20::numeric, 30000::numeric, NULL::text, 3),
  (10::smallint,'free_product',     'Gratis Lemon Tea',   NULL::numeric, NULL::numeric, 'jh79g1g7rzf2fdr7zydrtvg0n9821g6e', 3),
  (10::smallint,'free_product',     'Gratis Nasi Ayam Charsiu', NULL::numeric, NULL::numeric, 'jh718sbzfp53nn7a6hz7gjdp4s82166x', 2),
  (10::smallint,'free_product',     'Gratis Matcha Premium', NULL::numeric, NULL::numeric, 'jh7d2qgyv0n04c4m0vhxyxsxjs820yae', 1)
) v(milestone, kind, label, percent, max_discount_amount, product_source_id, weight)
WHERE NOT EXISTS (SELECT 1 FROM pos.loyalty_reward_pool)
  AND (v.product_source_id IS NULL OR EXISTS (SELECT 1 FROM pos.products p WHERE p.source_id = v.product_source_id));

-- Menghitung stempel saat pesanan lunas. Kegagalan di sini tidak boleh menggagalkan pesanan.
CREATE OR REPLACE FUNCTION pos.loyalty_award_stamp(p_order_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pos', 'public'
AS $$
DECLARE
  o pos.orders;
  s pos.loyalty_settings;
  v_ms double precision;
  v_day date;
  v_count integer;
  v_pos smallint;
  v_card integer;
  v_stamp uuid;
  v_pool pos.loyalty_reward_pool;
BEGIN
  SELECT * INTO s FROM pos.loyalty_settings WHERE id = 1;
  IF NOT FOUND OR NOT s.enabled THEN RETURN; END IF;

  SELECT * INTO o FROM pos.orders WHERE source_id = p_order_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF lower(coalesce(o.status, '')) NOT IN ('paid', 'completed', 'settled') THEN RETURN; END IF;
  IF coalesce(trim(o.customer_source_id), '') = '' THEN RETURN; END IF;
  IF coalesce(o.source, '') <> 'customer_self_service' THEN RETURN; END IF;
  IF coalesce(o.brand_slug, '') IN ('merchandise', 'b2b', 'mie-yamin') THEN RETURN; END IF;
  IF coalesce(o.receipt_kind, '') IN ('merchandise', 'b2b') THEN RETURN; END IF;
  IF o.booking_source_id IS NOT NULL THEN RETURN; END IF;
  IF coalesce(o.total_amount, 0) - coalesce(o.shipping_fee_amount, 0) < s.min_order_amount THEN RETURN; END IF;
  PERFORM 1 FROM pos.customers WHERE source_id = o.customer_source_id;
  IF NOT FOUND THEN RETURN; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('loyalty:' || o.customer_source_id));

  v_ms := coalesce(o.created_at, o.creation_time);
  v_day := (CASE WHEN v_ms IS NULL OR v_ms <= 0 THEN now() ELSE to_timestamp(v_ms / 1000.0) END AT TIME ZONE 'Asia/Jakarta')::date;
  IF EXISTS (SELECT 1 FROM pos.loyalty_stamps WHERE customer_id = o.customer_source_id AND stamp_day = v_day) THEN RETURN; END IF;

  SELECT count(*) INTO v_count FROM pos.loyalty_stamps WHERE customer_id = o.customer_source_id;
  v_card := v_count / 10 + 1;
  v_pos := (v_count % 10) + 1;

  INSERT INTO pos.loyalty_stamps (customer_id, card_no, position, stamp_day, order_id)
  VALUES (o.customer_source_id, v_card, v_pos, v_day, o.source_id)
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_stamp;
  IF v_stamp IS NULL THEN RETURN; END IF;

  IF v_pos IN (5, 10) THEN
    SELECT * INTO v_pool
    FROM pos.loyalty_reward_pool rp
    WHERE rp.milestone = v_pos AND rp.is_active
      AND (rp.kind = 'percent_discount' OR EXISTS (SELECT 1 FROM pos.products p WHERE p.source_id = rp.product_source_id AND p.is_available))
    ORDER BY -ln(greatest(random(), 1e-9)) / rp.weight
    LIMIT 1;
    IF FOUND THEN
      INSERT INTO pos.loyalty_rewards (customer_id, stamp_id, card_no, milestone, kind, label, percent, max_discount_amount, product_source_id, product_name, expires_at)
      VALUES (
        o.customer_source_id, v_stamp, v_card, v_pos, v_pool.kind, v_pool.label,
        v_pool.percent, v_pool.max_discount_amount, v_pool.product_source_id,
        (SELECT name FROM pos.products WHERE source_id = v_pool.product_source_id),
        now() + make_interval(days => s.reward_valid_days)
      )
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION pos.loyalty_award_stamp(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pos.trg_loyalty_award_stamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pos', 'public'
AS $$
BEGIN
  IF lower(coalesce(NEW.status, '')) IN ('paid', 'completed', 'settled')
     AND (TG_OP = 'INSERT' OR lower(coalesce(OLD.status, '')) IS DISTINCT FROM lower(coalesce(NEW.status, ''))) THEN
    BEGIN
      PERFORM pos.loyalty_award_stamp(NEW.source_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'loyalty_award_stamp gagal untuk %: %', NEW.source_id, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION pos.trg_loyalty_award_stamp() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_loyalty_award_stamp ON pos.orders;
CREATE TRIGGER trg_loyalty_award_stamp
  AFTER INSERT OR UPDATE OF status ON pos.orders
  FOR EACH ROW EXECUTE FUNCTION pos.trg_loyalty_award_stamp();

-- Memakai hadiah: pesanan membawa receipt_meta.loyaltyRewardId dan loyaltyDiscount.
-- Server memeriksa pemilik, status, masa berlaku, dan batas diskon sebelum hadiah ditandai terpakai.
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

DROP TRIGGER IF EXISTS trg_loyalty_consume_reward ON pos.orders;
CREATE TRIGGER trg_loyalty_consume_reward
  BEFORE INSERT ON pos.orders
  FOR EACH ROW EXECUTE FUNCTION pos.loyalty_consume_reward();

-- Pesanan dibatalkan sebelum lunas: hadiah kembali bisa dipakai.
CREATE OR REPLACE FUNCTION pos.loyalty_release_reward()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pos', 'public'
AS $$
BEGIN
  IF lower(coalesce(NEW.status, '')) = 'cancelled' AND lower(coalesce(OLD.status, '')) IS DISTINCT FROM 'cancelled' THEN
    UPDATE pos.loyalty_rewards
       SET status = 'available', order_id = NULL, used_at = NULL
     WHERE order_id = NEW.source_id AND status = 'used';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION pos.loyalty_release_reward() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_loyalty_release_reward ON pos.orders;
CREATE TRIGGER trg_loyalty_release_reward
  AFTER UPDATE OF status ON pos.orders
  FOR EACH ROW EXECUTE FUNCTION pos.loyalty_release_reward();
