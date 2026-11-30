-- Merchandise pre-order di app customer (pengganti apps/merchandise).
-- Pola sama dengan Djuni Bakery, tanpa kalender/kuota: barang siap 7 hari setelah lunas.
-- Pelanggan terdaftar (QRIS atau Djiwa Pay) dan tamu (QRIS saja, token tamu di-hash).

CREATE TABLE IF NOT EXISTS pos.merch_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT true,
  lead_days int NOT NULL DEFAULT 7 CHECK (lead_days BETWEEN 0 AND 60),
  courier_fee bigint NOT NULL DEFAULT 12000 CHECK (courier_fee >= 0),
  hold_minutes int NOT NULL DEFAULT 120 CHECK (hold_minutes BETWEEN 10 AND 1440),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO pos.merch_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS pos.merch_products (
  product_id text PRIMARY KEY,
  name text NOT NULL,
  description text,
  price bigint NOT NULL CHECK (price > 0),
  image_url text,
  is_available boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  max_per_order int NOT NULL DEFAULT 10 CHECK (max_per_order > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pos.merch_orders (
  order_id text PRIMARY KEY,
  seq bigserial,
  order_no text,
  customer_id text REFERENCES pos.customers(source_id),
  customer_email text NOT NULL,
  guest_token_hash text,
  fulfillment text NOT NULL CHECK (fulfillment IN ('pickup', 'delivery')),
  recipient_name text NOT NULL,
  recipient_phone text NOT NULL,
  delivery_address text,
  note text,
  subtotal bigint NOT NULL CHECK (subtotal > 0),
  delivery_fee bigint NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  total bigint NOT NULL CHECK (total > 0),
  qty int NOT NULL CHECK (qty > 0),
  lead_days int NOT NULL DEFAULT 7,
  ready_date date,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'ready', 'completed', 'expired', 'cancelled')),
  payment_method text NOT NULL DEFAULT 'mayar' CHECK (payment_method IN ('mayar', 'wallet')),
  invoice_id text,
  invoice_url text,
  transaction_id text UNIQUE,
  idempotency_key text NOT NULL UNIQUE,
  reserved_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  ready_at timestamptz,
  completed_at timestamptz,
  updated_by text,
  CONSTRAINT merch_orders_identity_check CHECK (customer_id IS NOT NULL OR guest_token_hash IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_merch_orders_customer ON pos.merch_orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_merch_orders_guest ON pos.merch_orders(guest_token_hash) WHERE guest_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_merch_orders_status ON pos.merch_orders(status, created_at DESC);

CREATE TABLE IF NOT EXISTS pos.merch_order_items (
  order_id text NOT NULL REFERENCES pos.merch_orders(order_id) ON DELETE CASCADE,
  product_id text NOT NULL REFERENCES pos.merch_products(product_id),
  name text NOT NULL,
  unit_price bigint NOT NULL,
  qty int NOT NULL CHECK (qty > 0),
  PRIMARY KEY (order_id, product_id)
);

ALTER TABLE pos.merch_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.merch_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.merch_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.merch_order_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pos.merch_settings, pos.merch_products, pos.merch_orders, pos.merch_order_items FROM PUBLIC, anon, authenticated;

INSERT INTO pos.merch_products (product_id, name, description, price, image_url, sort_order)
VALUES ('merch_tumbler_djiwa', 'Tumbler Djiwa Tentram', 'Tumbler eksklusif Djiwa Tentram, krem dengan tutup hitam dan tali.', 149000, '/assets/merch/tumbler-djiwa-tentram.webp', 1)
ON CONFLICT (product_id) DO NOTHING;

CREATE OR REPLACE FUNCTION pos.merch_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date $$;

CREATE OR REPLACE FUNCTION pos.merch_order_json(p_order_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT jsonb_build_object(
    'orderId', o.order_id, 'orderNo', o.order_no, 'status', o.status, 'fulfillment', o.fulfillment,
    'recipientName', o.recipient_name, 'recipientPhone', o.recipient_phone, 'address', o.delivery_address, 'note', o.note,
    'customerEmail', o.customer_email, 'isGuest', o.customer_id IS NULL,
    'subtotal', o.subtotal, 'deliveryFee', o.delivery_fee, 'total', o.total, 'qty', o.qty, 'leadDays', o.lead_days,
    'readyDate', coalesce(o.ready_date, pos.merch_today() + o.lead_days), 'paymentMethod', o.payment_method,
    'invoiceUrl', o.invoice_url, 'reservedUntil', o.reserved_until, 'createdAt', o.created_at, 'paidAt', o.paid_at,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('productId', i.product_id, 'name', i.name, 'unitPrice', i.unit_price, 'qty', i.qty) ORDER BY i.name)
                       FROM pos.merch_order_items i WHERE i.order_id = o.order_id), '[]'::jsonb))
  FROM pos.merch_orders o WHERE o.order_id = p_order_id
$$;

CREATE OR REPLACE FUNCTION pos.merch_overview(p_customer_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_s pos.merch_settings; v_products jsonb; v_mine jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO v_s FROM pos.merch_settings WHERE id = 1;
  IF NOT v_s.enabled THEN RETURN jsonb_build_object('enabled', false); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('productId', product_id, 'name', name, 'description', description, 'price', price,
    'imageUrl', image_url, 'maxPerOrder', max_per_order) ORDER BY sort_order, name), '[]'::jsonb)
  INTO v_products FROM pos.merch_products WHERE is_available;
  IF p_customer_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(pos.merch_order_json(order_id) ORDER BY created_at DESC), '[]'::jsonb) INTO v_mine
    FROM (SELECT order_id, created_at FROM pos.merch_orders WHERE customer_id = p_customer_id AND status NOT IN ('pending', 'expired', 'cancelled') ORDER BY created_at DESC LIMIT 20) m;
  END IF;
  RETURN jsonb_build_object('enabled', true, 'today', pos.merch_today(), 'leadDays', v_s.lead_days, 'readyDate', pos.merch_today() + v_s.lead_days,
    'courierFee', v_s.courier_fee, 'holdMinutes', v_s.hold_minutes, 'products', v_products, 'mine', v_mine);
END $$;

CREATE OR REPLACE FUNCTION pos.merch_create_order(
  p_customer_id text, p_items jsonb, p_fulfillment text, p_recipient_name text, p_recipient_phone text, p_address text, p_note text,
  p_payment_method text, p_idempotency_key text, p_customer_email text, p_guest_token_hash text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE
  v_s pos.merch_settings; v_existing pos.merch_orders; v_item jsonb; v_prod pos.merch_products; v_qty int; v_total_qty int := 0;
  v_subtotal bigint := 0; v_fee bigint := 0; v_order_id text := 'mch_' || replace(gen_random_uuid()::text, '-', ''); v_seq bigint;
  v_phone text := nullif(regexp_replace(coalesce(p_recipient_phone, ''), '[^0-9+]', '', 'g'), '');
BEGIN
  IF coalesce(btrim(p_idempotency_key), '') = '' THEN RAISE EXCEPTION 'idempotency_key wajib diisi'; END IF;
  SELECT * INTO v_existing FROM pos.merch_orders WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.customer_id IS DISTINCT FROM p_customer_id OR v_existing.guest_token_hash IS DISTINCT FROM p_guest_token_hash THEN RAISE EXCEPTION 'Kunci pesanan sudah dipakai'; END IF;
    RETURN pos.merch_order_json(v_existing.order_id);
  END IF;
  SELECT * INTO v_s FROM pos.merch_settings WHERE id = 1;
  IF NOT v_s.enabled THEN RAISE EXCEPTION 'Merchandise sedang tidak menerima pesanan'; END IF;
  IF p_fulfillment NOT IN ('pickup', 'delivery') THEN RAISE EXCEPTION 'Jenis pengambilan tidak valid'; END IF;
  IF p_payment_method NOT IN ('mayar', 'wallet') THEN RAISE EXCEPTION 'Metode pembayaran tidak valid'; END IF;
  IF p_customer_id IS NULL AND coalesce(p_guest_token_hash, '') = '' THEN RAISE EXCEPTION 'Identitas pemesan wajib diisi'; END IF;
  IF p_customer_id IS NULL AND p_payment_method <> 'mayar' THEN RAISE EXCEPTION 'Tamu hanya dapat membayar dengan QRIS'; END IF;
  IF coalesce(btrim(p_recipient_name), '') = '' THEN RAISE EXCEPTION 'Nama wajib diisi'; END IF;
  IF coalesce(btrim(p_customer_email), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Email pemesan wajib diisi dengan benar'; END IF;
  IF v_phone IS NULL OR length(regexp_replace(v_phone, '\D', '', 'g')) < 9 THEN RAISE EXCEPTION 'Nomor WhatsApp wajib diisi dengan benar'; END IF;
  IF p_fulfillment = 'delivery' THEN
    IF coalesce(btrim(p_address), '') = '' THEN RAISE EXCEPTION 'Alamat pengantaran wajib diisi'; END IF;
    v_fee := v_s.courier_fee;
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Pilih minimal 1 produk'; END IF;

  INSERT INTO pos.merch_orders (order_id, customer_id, customer_email, guest_token_hash, fulfillment, recipient_name, recipient_phone, delivery_address, note,
    subtotal, delivery_fee, total, qty, lead_days, payment_method, idempotency_key, reserved_until)
  VALUES (v_order_id, p_customer_id, lower(btrim(p_customer_email)), nullif(p_guest_token_hash, ''), p_fulfillment, btrim(p_recipient_name), v_phone,
    CASE WHEN p_fulfillment = 'delivery' THEN nullif(btrim(p_address), '') END, nullif(left(btrim(coalesce(p_note, '')), 300), ''),
    1, v_fee, 1 + v_fee, 1, v_s.lead_days, p_payment_method, p_idempotency_key, now() + make_interval(mins => v_s.hold_minutes))
  RETURNING seq INTO v_seq;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_item ->> 'qty')::int;
    SELECT * INTO v_prod FROM pos.merch_products WHERE product_id = v_item ->> 'productId';
    IF NOT FOUND OR NOT v_prod.is_available THEN RAISE EXCEPTION 'Produk tidak tersedia'; END IF;
    IF v_qty IS NULL OR v_qty < 1 OR v_qty > v_prod.max_per_order THEN RAISE EXCEPTION 'Jumlah % maksimal % per pesanan', v_prod.name, v_prod.max_per_order; END IF;
    INSERT INTO pos.merch_order_items (order_id, product_id, name, unit_price, qty)
    VALUES (v_order_id, v_prod.product_id, v_prod.name, v_prod.price, v_qty)
    ON CONFLICT (order_id, product_id) DO UPDATE SET qty = pos.merch_order_items.qty + excluded.qty;
    v_total_qty := v_total_qty + v_qty;
    v_subtotal := v_subtotal + v_prod.price * v_qty;
  END LOOP;

  UPDATE pos.merch_orders SET subtotal = v_subtotal, total = v_subtotal + v_fee, qty = v_total_qty,
    order_no = 'MCH-' || to_char(pos.merch_today(), 'DDMM') || '-' || lpad(v_seq::text, 4, '0') WHERE order_id = v_order_id;
  RETURN pos.merch_order_json(v_order_id);
END $$;

CREATE OR REPLACE FUNCTION pos.merch_attach_invoice(p_order_id text, p_invoice_id text, p_transaction_id text, p_invoice_url text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pos, public AS $$
  UPDATE pos.merch_orders SET invoice_id = p_invoice_id, transaction_id = nullif(p_transaction_id, ''), invoice_url = p_invoice_url
  WHERE order_id = p_order_id AND status = 'pending'
$$;

CREATE OR REPLACE FUNCTION pos.merch_order_status(p_order_id text, p_customer_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT coalesce((SELECT pos.merch_order_json(order_id) FROM pos.merch_orders WHERE order_id = p_order_id AND customer_id = p_customer_id), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION pos.merch_guest_order_status(p_order_id text, p_token_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT coalesce((SELECT pos.merch_order_json(order_id) FROM pos.merch_orders
    WHERE order_id = p_order_id AND guest_token_hash IS NOT NULL AND guest_token_hash = p_token_hash), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION pos.merch_cancel_pending(p_order_id text, p_customer_id text, p_token_hash text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_n int;
BEGIN
  UPDATE pos.merch_orders SET status = 'cancelled', updated_by = 'customer'
  WHERE order_id = p_order_id AND status = 'pending'
    AND ((p_customer_id IS NOT NULL AND customer_id = p_customer_id) OR (p_token_hash IS NOT NULL AND guest_token_hash = p_token_hash));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('cancelled', v_n > 0);
END $$;

-- Pelunasan idempoten: catat pemasukan dan kirim kabar ke grup Telegram [Transaksi] lewat outbox Djuni Bakery.
CREATE OR REPLACE FUNCTION pos.merch_settle_order(p_order_id text, p_transaction_id text, p_provider_amount bigint, p_method text DEFAULT 'mayar', p_paid_at timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_o pos.merch_orders; v_now_ms double precision := extract(epoch FROM now()) * 1000; v_items jsonb; v_ready date; v_customer pos.customers;
BEGIN
  SELECT * INTO v_o FROM pos.merch_orders WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pesanan tidak ditemukan'; END IF;
  IF v_o.status IN ('paid', 'ready', 'completed') THEN RETURN jsonb_build_object('ok', true, 'dedup', true, 'status', v_o.status); END IF;
  -- Uang yang sudah masuk tidak boleh hilang: pembayaran Mayar untuk pesanan kedaluwarsa/dibatalkan tetap diterima.
  IF v_o.status = 'cancelled' AND p_method <> 'mayar' THEN RAISE EXCEPTION 'Pesanan sudah dibatalkan'; END IF;
  IF p_provider_amount IS NULL OR p_provider_amount <> v_o.total THEN RAISE EXCEPTION 'Nominal pembayaran tidak sesuai'; END IF;
  IF EXISTS (SELECT 1 FROM pos.merch_orders WHERE transaction_id = p_transaction_id AND order_id <> p_order_id) THEN RAISE EXCEPTION 'Transaksi sudah dipakai'; END IF;
  v_ready := (p_paid_at AT TIME ZONE 'Asia/Jakarta')::date + v_o.lead_days;
  UPDATE pos.merch_orders SET status = 'paid', transaction_id = p_transaction_id, payment_method = p_method, paid_at = p_paid_at, ready_date = v_ready WHERE order_id = p_order_id;
  SELECT * INTO v_customer FROM pos.customers WHERE source_id = v_o.customer_id;
  SELECT jsonb_agg(jsonb_build_object('name', name, 'qty', qty) ORDER BY name) INTO v_items FROM pos.merch_order_items WHERE order_id = p_order_id;

  INSERT INTO pos.financial_transactions (source_id, tx_type, amount, category, description, tx_date, payment_method, status, metadata, creation_time, raw)
  VALUES ('fin_mch_' || p_order_id, 'income', v_o.total, 'Penjualan Merchandise',
          'Merchandise ' || v_o.order_no || ' · ' || v_o.qty || ' item', v_now_ms, p_method, 'completed',
          jsonb_build_object('kind', 'merchandise', 'orderId', p_order_id, 'orderNo', v_o.order_no, 'qty', v_o.qty),
          v_now_ms, jsonb_build_object('kind', 'merchandise_settlement', 'orderId', p_order_id))
  ON CONFLICT (source_id) DO NOTHING;

  INSERT INTO pos.bakery_outbox (event_type, dedupe_key, payload)
  VALUES ('merch_order_paid', 'merch_order_paid:' || p_order_id, jsonb_build_object(
    'orderId', p_order_id, 'orderNo', v_o.order_no, 'readyDate', v_ready, 'fulfillment', v_o.fulfillment,
    'customerName', coalesce(v_customer.name, v_o.recipient_name), 'customerEmail', v_o.customer_email, 'isGuest', v_o.customer_id IS NULL,
    'recipientName', v_o.recipient_name, 'recipientPhone', v_o.recipient_phone, 'address', v_o.delivery_address, 'note', v_o.note,
    'items', coalesce(v_items, '[]'::jsonb), 'qty', v_o.qty, 'subtotal', v_o.subtotal, 'deliveryFee', v_o.delivery_fee, 'total', v_o.total, 'paymentMethod', p_method))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'dedup', false, 'status', 'paid', 'orderNo', v_o.order_no, 'readyDate', v_ready);
END $$;

CREATE OR REPLACE FUNCTION pos.merch_pending_payments() RETURNS TABLE(order_id text, invoice_id text, transaction_id text, total bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT o.order_id, o.invoice_id, o.transaction_id, o.total FROM pos.merch_orders o
  WHERE o.status IN ('pending', 'expired', 'cancelled') AND o.payment_method = 'mayar' AND o.invoice_id IS NOT NULL AND o.created_at > now() - interval '3 days'
  ORDER BY o.created_at LIMIT 100
$$;

CREATE OR REPLACE FUNCTION pos.merch_expire_pending() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_n int;
BEGIN
  UPDATE pos.merch_orders SET status = 'expired' WHERE status = 'pending' AND reserved_until <= now() - interval '1 day';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'merch_today()', 'merch_order_json(text)', 'merch_overview(text)',
    'merch_create_order(text,jsonb,text,text,text,text,text,text,text,text,text)', 'merch_attach_invoice(text,text,text,text)',
    'merch_order_status(text,text)', 'merch_guest_order_status(text,text)', 'merch_cancel_pending(text,text,text)',
    'merch_settle_order(text,text,bigint,text,timestamptz)', 'merch_pending_payments()', 'merch_expire_pending()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION pos.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION pos.%s TO service_role', f);
  END LOOP;
END $grants$;

DO $cron$
DECLARE v_job bigint;
BEGIN
  FOR v_job IN SELECT jobid FROM cron.job WHERE jobname = 'merch-expire' LOOP PERFORM cron.unschedule(v_job); END LOOP;
  PERFORM cron.schedule('merch-expire', '17 * * * *', $job$select pos.merch_expire_pending();$job$);
END $cron$;
