-- Djuni Bakery: pre-order pastry per loyang (Brownies, Banana Bread) dengan tanggal pilihan pelanggan.
-- Berdiri sendiri seperti Jumat Berkah: tidak masuk pos.orders / shift / kasir. Pembayaran lunas di muka
-- (Mayar atau Djiwa Pay), dicatat sebagai pendapatan "Penjualan Djuni Bakery" di pos.financial_transactions.
-- Semua tulis lewat RPC SECURITY DEFINER (service_role only). Additive dan idempoten.

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- ───────────────────────────── settings ─────────────────────────────
CREATE TABLE IF NOT EXISTS pos.bakery_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT true,
  min_lead_days int NOT NULL DEFAULT 1 CHECK (min_lead_days BETWEEN 0 AND 30),
  max_ahead_days int NOT NULL DEFAULT 30 CHECK (max_ahead_days BETWEEN 1 AND 180),
  default_quota int NOT NULL DEFAULT 10 CHECK (default_quota BETWEEN 0 AND 500),
  courier_fee bigint NOT NULL DEFAULT 12000 CHECK (courier_fee >= 0),
  slots text[] NOT NULL DEFAULT ARRAY['09.00–11.00', '11.00–13.00', '13.00–15.00', '15.00–17.00'],
  hold_minutes int NOT NULL DEFAULT 120 CHECK (hold_minutes BETWEEN 10 AND 1440),
  telegram_transaction_chat_id text,
  telegram_stock_chat_id text,
  cron_token text NOT NULL DEFAULT encode(gen_random_bytes(24), 'hex'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Grup [Transaksi] Djiwa Tentram dan [Stock Pastry] Djiwa Tentram (bot supervisor Kaelis administrator di keduanya).
INSERT INTO pos.bakery_settings (id, telegram_transaction_chat_id, telegram_stock_chat_id) VALUES (1, '-1003927364523', '-5341562028') ON CONFLICT (id) DO NOTHING;

-- ───────────────────────────── notification types ─────────────────────────────
ALTER TABLE public.pos_notifications DROP CONSTRAINT IF EXISTS pos_notifications_notification_type_check;
ALTER TABLE public.pos_notifications ADD CONSTRAINT pos_notifications_notification_type_check CHECK (
  notification_type = ANY (ARRAY[
    'order_cashier_pending', 'order_mayar_pending', 'order_paid', 'order_payment_failed', 'order_cancelled',
    'admin_info', 'admin_briefing', 'wallet_transfer_sent', 'wallet_transfer_received',
    'jumat_berkah_paid', 'jumat_berkah_admin', 'jumat_berkah_report',
    'djuni_bakery_paid', 'djuni_bakery_admin', 'djuni_bakery_ready', 'djuni_bakery_completed'
  ])
);

-- ───────────────────────────── produk ─────────────────────────────
CREATE TABLE IF NOT EXISTS pos.bakery_products (
  product_id text PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('Brownies', 'Banana Bread')),
  name text NOT NULL,
  size_label text NOT NULL,
  pieces int NOT NULL DEFAULT 8 CHECK (pieces > 0),
  price bigint NOT NULL DEFAULT 125000 CHECK (price > 0),
  is_available boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO pos.bakery_products (product_id, category, name, size_label, pieces, price, sort_order) VALUES
  ('bkr_brownies_fudge',  'Brownies',     'Brownies Fudge Klasik',     '10×20×4 cm', 8, 125000, 1),
  ('bkr_brownies_keju',   'Brownies',     'Brownies Keju Almond',      '10×20×4 cm', 8, 125000, 2),
  ('bkr_banana_original', 'Banana Bread', 'Banana Bread Original',     '10×20×7 cm', 8, 125000, 3),
  ('bkr_banana_choco',    'Banana Bread', 'Banana Bread Choco Walnut', '10×20×7 cm', 8, 125000, 4)
ON CONFLICT (product_id) DO NOTHING;

-- ───────────────────────────── aturan per tanggal ─────────────────────────────
CREATE TABLE IF NOT EXISTS pos.bakery_date_rules (
  service_date date PRIMARY KEY,
  quota_override int CHECK (quota_override BETWEEN 0 AND 500),
  is_closed boolean NOT NULL DEFAULT false,
  reason text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────────── pesanan ─────────────────────────────
CREATE TABLE IF NOT EXISTS pos.bakery_orders (
  order_id text PRIMARY KEY,
  seq bigserial,
  order_no text,
  customer_id text NOT NULL REFERENCES pos.customers(source_id),
  service_date date NOT NULL,
  fulfillment text NOT NULL CHECK (fulfillment IN ('pickup', 'delivery')),
  slot_label text NOT NULL,
  recipient_name text NOT NULL,
  recipient_phone text,
  delivery_address text,
  note text,
  subtotal bigint NOT NULL CHECK (subtotal > 0),
  delivery_fee bigint NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  total bigint NOT NULL CHECK (total > 0),
  loyang int NOT NULL CHECK (loyang > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'preparing', 'ready', 'completed', 'expired', 'cancelled')),
  payment_method text NOT NULL DEFAULT 'mayar' CHECK (payment_method IN ('mayar', 'wallet')),
  invoice_id text,
  invoice_url text,
  transaction_id text UNIQUE,
  idempotency_key text NOT NULL UNIQUE,
  reserved_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  preparing_at timestamptz,
  ready_at timestamptz,
  completed_at timestamptz,
  updated_by text
);
CREATE INDEX IF NOT EXISTS idx_bakery_orders_date_status ON pos.bakery_orders(service_date, status);
CREATE INDEX IF NOT EXISTS idx_bakery_orders_customer ON pos.bakery_orders(customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pos.bakery_order_items (
  order_id text NOT NULL REFERENCES pos.bakery_orders(order_id) ON DELETE CASCADE,
  product_id text NOT NULL REFERENCES pos.bakery_products(product_id),
  name text NOT NULL,
  category text NOT NULL,
  unit_price bigint NOT NULL,
  qty int NOT NULL CHECK (qty > 0),
  PRIMARY KEY (order_id, product_id)
);

CREATE TABLE IF NOT EXISTS pos.bakery_outbox (
  outbox_id bigserial PRIMARY KEY,
  event_type text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_bakery_outbox_due ON pos.bakery_outbox(status, next_attempt_at);

ALTER TABLE pos.bakery_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.bakery_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.bakery_date_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.bakery_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.bakery_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.bakery_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pos.bakery_settings, pos.bakery_products, pos.bakery_date_rules, pos.bakery_orders, pos.bakery_order_items, pos.bakery_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON pos.bakery_settings, pos.bakery_products, pos.bakery_date_rules, pos.bakery_orders, pos.bakery_order_items, pos.bakery_outbox TO service_role;
GRANT USAGE, SELECT ON SEQUENCE pos.bakery_orders_seq_seq, pos.bakery_outbox_outbox_id_seq TO service_role;

-- ───────────────────────────── kapasitas ─────────────────────────────
CREATE OR REPLACE FUNCTION pos.bakery_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date $$;

CREATE OR REPLACE FUNCTION pos.bakery_quota(p_date date) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT CASE WHEN coalesce(r.is_closed, false) THEN 0 ELSE coalesce(r.quota_override, s.default_quota) END
  FROM pos.bakery_settings s LEFT JOIN pos.bakery_date_rules r ON r.service_date = p_date WHERE s.id = 1
$$;

-- Loyang yang sudah dipakai: pesanan lunas atau pesanan menunggu bayar yang masih ditahan.
CREATE OR REPLACE FUNCTION pos.bakery_committed(p_date date, p_exclude text DEFAULT NULL) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT coalesce(sum(loyang), 0)::int FROM pos.bakery_orders
  WHERE service_date = p_date AND order_id IS DISTINCT FROM p_exclude
    AND (status IN ('paid', 'preparing', 'ready', 'completed') OR (status = 'pending' AND reserved_until > now()))
$$;

CREATE OR REPLACE FUNCTION pos.bakery_order_json(p_order_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT jsonb_build_object(
    'orderId', o.order_id, 'orderNo', o.order_no, 'status', o.status, 'serviceDate', o.service_date, 'fulfillment', o.fulfillment,
    'slot', o.slot_label, 'recipientName', o.recipient_name, 'recipientPhone', o.recipient_phone, 'address', o.delivery_address, 'note', o.note,
    'subtotal', o.subtotal, 'deliveryFee', o.delivery_fee, 'total', o.total, 'loyang', o.loyang, 'paymentMethod', o.payment_method,
    'invoiceUrl', o.invoice_url, 'reservedUntil', o.reserved_until, 'createdAt', o.created_at, 'paidAt', o.paid_at,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('productId', i.product_id, 'name', i.name, 'category', i.category, 'unitPrice', i.unit_price, 'qty', i.qty) ORDER BY i.name)
                       FROM pos.bakery_order_items i WHERE i.order_id = o.order_id), '[]'::jsonb))
  FROM pos.bakery_orders o WHERE o.order_id = p_order_id
$$;

-- ───────────────────────────── overview (pelanggan) ─────────────────────────────
CREATE OR REPLACE FUNCTION pos.bakery_overview(p_customer_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_s pos.bakery_settings; v_today date := pos.bakery_today(); v_days jsonb; v_products jsonb; v_mine jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO v_s FROM pos.bakery_settings WHERE id = 1;
  IF NOT v_s.enabled THEN RETURN jsonb_build_object('enabled', false); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('date', d::date, 'quota', q, 'used', u, 'closed', coalesce(r.is_closed, false), 'reason', r.reason) ORDER BY d), '[]'::jsonb)
  INTO v_days
  FROM generate_series(v_today + v_s.min_lead_days, v_today + v_s.max_ahead_days, interval '1 day') d
  LEFT JOIN pos.bakery_date_rules r ON r.service_date = d::date
  CROSS JOIN LATERAL (SELECT pos.bakery_quota(d::date) AS q, pos.bakery_committed(d::date) AS u) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object('productId', product_id, 'category', category, 'name', name, 'sizeLabel', size_label, 'pieces', pieces, 'price', price) ORDER BY sort_order), '[]'::jsonb)
  INTO v_products FROM pos.bakery_products WHERE is_available;
  IF p_customer_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(pos.bakery_order_json(order_id) ORDER BY created_at DESC), '[]'::jsonb) INTO v_mine
    FROM (SELECT order_id, created_at FROM pos.bakery_orders WHERE customer_id = p_customer_id AND status NOT IN ('pending', 'expired', 'cancelled') ORDER BY created_at DESC LIMIT 20) m;
  END IF;
  RETURN jsonb_build_object('enabled', true, 'today', v_today, 'minLeadDays', v_s.min_lead_days, 'maxAheadDays', v_s.max_ahead_days, 'courierFee', v_s.courier_fee,
    'slots', to_jsonb(v_s.slots), 'holdMinutes', v_s.hold_minutes, 'days', v_days, 'products', v_products, 'mine', v_mine);
END $$;

-- ───────────────────────────── buat pesanan ─────────────────────────────
CREATE OR REPLACE FUNCTION pos.bakery_create_order(
  p_customer_id text, p_service_date date, p_items jsonb, p_fulfillment text, p_slot text,
  p_recipient_name text, p_recipient_phone text, p_address text, p_note text, p_payment_method text, p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE
  v_s pos.bakery_settings; v_today date := pos.bakery_today(); v_existing pos.bakery_orders; v_item jsonb; v_prod pos.bakery_products;
  v_qty int; v_total_qty int := 0; v_subtotal bigint := 0; v_fee bigint := 0; v_quota int; v_used int; v_order_id text := 'djb_' || replace(gen_random_uuid()::text, '-', '');
  v_rule pos.bakery_date_rules; v_seq bigint; v_phone text := nullif(regexp_replace(coalesce(p_recipient_phone, ''), '[^0-9+]', '', 'g'), '');
BEGIN
  IF coalesce(btrim(p_idempotency_key), '') = '' THEN RAISE EXCEPTION 'idempotency_key wajib diisi'; END IF;
  SELECT * INTO v_existing FROM pos.bakery_orders WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.customer_id <> p_customer_id THEN RAISE EXCEPTION 'Kunci pesanan sudah dipakai'; END IF;
    RETURN pos.bakery_order_json(v_existing.order_id);
  END IF;
  SELECT * INTO v_s FROM pos.bakery_settings WHERE id = 1;
  IF NOT v_s.enabled THEN RAISE EXCEPTION 'Djuni Bakery sedang tidak menerima pesanan'; END IF;
  IF p_service_date IS NULL OR p_service_date < v_today + v_s.min_lead_days OR p_service_date > v_today + v_s.max_ahead_days THEN
    RAISE EXCEPTION 'Tanggal pesanan harus H-% sampai % hari ke depan', v_s.min_lead_days, v_s.max_ahead_days;
  END IF;
  IF p_fulfillment NOT IN ('pickup', 'delivery') THEN RAISE EXCEPTION 'Jenis pengambilan tidak valid'; END IF;
  IF NOT (p_slot = ANY (v_s.slots)) THEN RAISE EXCEPTION 'Jam tidak tersedia'; END IF;
  IF p_payment_method NOT IN ('mayar', 'wallet') THEN RAISE EXCEPTION 'Metode pembayaran tidak valid'; END IF;
  IF coalesce(btrim(p_recipient_name), '') = '' THEN RAISE EXCEPTION 'Nama wajib diisi'; END IF;
  IF p_fulfillment = 'delivery' THEN
    IF coalesce(btrim(p_address), '') = '' OR v_phone IS NULL OR length(v_phone) < 9 THEN RAISE EXCEPTION 'Nama, nomor WhatsApp, dan alamat pengantaran wajib diisi'; END IF;
    v_fee := v_s.courier_fee;
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Pilih minimal 1 loyang'; END IF;

  -- Kunci per tanggal supaya dua pelanggan tidak berebut kuota yang sama.
  PERFORM pg_advisory_xact_lock(hashtext('bakery:' || p_service_date::text));
  SELECT * INTO v_rule FROM pos.bakery_date_rules WHERE service_date = p_service_date;
  IF FOUND AND v_rule.is_closed THEN RAISE EXCEPTION 'Tanggal ini libur%', CASE WHEN v_rule.reason IS NOT NULL THEN ' (' || v_rule.reason || ')' ELSE '' END; END IF;

  -- Pesanan menunggu bayar milik pelanggan yang sama di tanggal ini dilepas supaya tidak memblokir dirinya sendiri.
  UPDATE pos.bakery_orders SET status = 'cancelled', updated_by = 'replaced' WHERE customer_id = p_customer_id AND service_date = p_service_date AND status = 'pending';

  INSERT INTO pos.bakery_orders (order_id, customer_id, service_date, fulfillment, slot_label, recipient_name, recipient_phone, delivery_address, note,
    subtotal, delivery_fee, total, loyang, payment_method, idempotency_key, reserved_until)
  VALUES (v_order_id, p_customer_id, p_service_date, p_fulfillment, p_slot, btrim(p_recipient_name), v_phone, nullif(btrim(p_address), ''), nullif(left(btrim(coalesce(p_note, '')), 300), ''),
    1, v_fee, 1 + v_fee, 1, p_payment_method, p_idempotency_key, now() + make_interval(mins => v_s.hold_minutes))
  RETURNING seq INTO v_seq;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_item ->> 'qty')::int;
    IF v_qty IS NULL OR v_qty < 1 OR v_qty > 100 THEN RAISE EXCEPTION 'Jumlah loyang tidak valid'; END IF;
    SELECT * INTO v_prod FROM pos.bakery_products WHERE product_id = v_item ->> 'productId';
    IF NOT FOUND OR NOT v_prod.is_available THEN RAISE EXCEPTION 'Produk tidak tersedia'; END IF;
    INSERT INTO pos.bakery_order_items (order_id, product_id, name, category, unit_price, qty)
    VALUES (v_order_id, v_prod.product_id, v_prod.name, v_prod.category, v_prod.price, v_qty)
    ON CONFLICT (order_id, product_id) DO UPDATE SET qty = pos.bakery_order_items.qty + excluded.qty;
    v_total_qty := v_total_qty + v_qty;
    v_subtotal := v_subtotal + v_prod.price * v_qty;
  END LOOP;

  v_quota := pos.bakery_quota(p_service_date);
  v_used := pos.bakery_committed(p_service_date, v_order_id);
  IF v_used + v_total_qty > v_quota THEN
    RAISE EXCEPTION 'Kuota tanggal ini tersisa % loyang', greatest(0, v_quota - v_used);
  END IF;
  UPDATE pos.bakery_orders SET subtotal = v_subtotal, total = v_subtotal + v_fee, loyang = v_total_qty,
    order_no = 'DJB-' || to_char(p_service_date, 'DDMM') || '-' || lpad(v_seq::text, 4, '0') WHERE order_id = v_order_id;
  RETURN pos.bakery_order_json(v_order_id);
END $$;

CREATE OR REPLACE FUNCTION pos.bakery_attach_invoice(p_order_id text, p_invoice_id text, p_transaction_id text, p_invoice_url text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pos, public AS $$
  UPDATE pos.bakery_orders SET invoice_id = p_invoice_id, transaction_id = nullif(p_transaction_id, ''), invoice_url = p_invoice_url
  WHERE order_id = p_order_id AND status = 'pending'
$$;

CREATE OR REPLACE FUNCTION pos.bakery_order_status(p_order_id text, p_customer_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT coalesce((SELECT pos.bakery_order_json(order_id) FROM pos.bakery_orders WHERE order_id = p_order_id AND customer_id = p_customer_id), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION pos.bakery_cancel_pending(p_order_id text, p_customer_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_n int;
BEGIN
  UPDATE pos.bakery_orders SET status = 'cancelled', updated_by = 'customer' WHERE order_id = p_order_id AND customer_id = p_customer_id AND status = 'pending';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('cancelled', v_n > 0);
END $$;

-- ───────────────────────────── settle (idempoten) ─────────────────────────────
CREATE OR REPLACE FUNCTION pos.bakery_settle_order(p_order_id text, p_transaction_id text, p_provider_amount bigint, p_method text DEFAULT 'mayar', p_paid_at timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE
  v_o pos.bakery_orders; v_now_ms double precision := extract(epoch FROM now()) * 1000; v_quota int; v_used int; v_items jsonb; v_customer pos.customers;
BEGIN
  SELECT * INTO v_o FROM pos.bakery_orders WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pesanan tidak ditemukan'; END IF;
  IF v_o.status IN ('paid', 'preparing', 'ready', 'completed') THEN RETURN jsonb_build_object('ok', true, 'dedup', true, 'status', v_o.status); END IF;
  IF v_o.status = 'cancelled' AND v_o.updated_by = 'replaced' AND p_method = 'mayar' THEN
    -- Pembayaran masuk untuk pesanan yang tergantikan: tetap diterima, uang tidak boleh hilang.
    NULL;
  ELSIF v_o.status = 'cancelled' THEN
    RAISE EXCEPTION 'Pesanan sudah dibatalkan';
  END IF;
  IF p_provider_amount IS NULL OR p_provider_amount <> v_o.total THEN RAISE EXCEPTION 'Nominal pembayaran tidak sesuai'; END IF;
  IF EXISTS (SELECT 1 FROM pos.bakery_orders WHERE transaction_id = p_transaction_id AND order_id <> p_order_id) THEN RAISE EXCEPTION 'Transaksi sudah dipakai'; END IF;

  UPDATE pos.bakery_orders SET status = 'paid', transaction_id = p_transaction_id, payment_method = p_method, paid_at = p_paid_at WHERE order_id = p_order_id;
  SELECT * INTO v_customer FROM pos.customers WHERE source_id = v_o.customer_id;
  v_quota := pos.bakery_quota(v_o.service_date);
  v_used := pos.bakery_committed(v_o.service_date);
  SELECT jsonb_agg(jsonb_build_object('name', name, 'qty', qty) ORDER BY name) INTO v_items FROM pos.bakery_order_items WHERE order_id = p_order_id;

  INSERT INTO pos.financial_transactions (source_id, tx_type, amount, category, description, tx_date, payment_method, status, metadata, creation_time, raw)
  VALUES ('fin_djb_' || p_order_id, 'income', v_o.total, 'Penjualan Djuni Bakery',
          'Djuni Bakery ' || v_o.order_no || ' · ' || v_o.loyang || ' loyang · ' || to_char(v_o.service_date, 'DD/MM/YYYY'), v_now_ms, p_method, 'completed',
          jsonb_build_object('kind', 'djuni_bakery', 'orderId', p_order_id, 'orderNo', v_o.order_no, 'loyang', v_o.loyang),
          v_now_ms, jsonb_build_object('kind', 'djuni_bakery_settlement', 'orderId', p_order_id))
  ON CONFLICT (source_id) DO NOTHING;

  INSERT INTO public.pos_notifications (notification_type, priority, title, message, source, target_user_id, dedupe_key, action_type, action_payload, source_app, source_module, entity_type, entity_id)
  VALUES ('djuni_bakery_paid', 'normal', 'Pesanan Djuni Bakery diterima',
          v_o.loyang || ' loyang untuk ' || to_char(v_o.service_date, 'DD/MM/YYYY') || ' sudah dibayar. Kami kabari saat pesananmu siap.',
          'djuni_bakery', v_o.customer_id, 'djb_paid_' || p_order_id, 'open_djuni_bakery', jsonb_build_object('orderId', p_order_id),
          'customer', 'djuni_bakery', 'djuni_bakery_order', p_order_id)
  ON CONFLICT (dedupe_key) DO NOTHING;
  INSERT INTO public.pos_notifications (notification_type, priority, title, message, source, target_role, dedupe_key, action_type, action_payload, source_app, source_module, entity_type, entity_id)
  VALUES ('djuni_bakery_admin', 'normal', 'Djuni Bakery: pesanan baru',
          v_o.order_no || ' · ' || v_o.loyang || ' loyang · ' || to_char(v_o.service_date, 'DD/MM/YYYY') || ' · Rp' || v_o.total,
          'djuni_bakery', 'admin', 'djb_admin_' || p_order_id, 'open_djuni_bakery', jsonb_build_object('orderId', p_order_id),
          'customer', 'djuni_bakery', 'djuni_bakery_order', p_order_id)
  ON CONFLICT (dedupe_key) DO NOTHING;

  INSERT INTO pos.bakery_outbox (event_type, dedupe_key, payload)
  VALUES ('order_paid', 'order_paid:' || p_order_id, jsonb_build_object(
    'orderId', p_order_id, 'orderNo', v_o.order_no, 'serviceDate', v_o.service_date, 'fulfillment', v_o.fulfillment, 'slot', v_o.slot_label,
    'customerName', coalesce(v_customer.name, v_o.recipient_name), 'recipientName', v_o.recipient_name, 'recipientPhone', v_o.recipient_phone, 'address', v_o.delivery_address,
    'items', coalesce(v_items, '[]'::jsonb), 'loyang', v_o.loyang, 'subtotal', v_o.subtotal, 'deliveryFee', v_o.delivery_fee, 'total', v_o.total,
    'paymentMethod', p_method, 'note', v_o.note, 'usedAfter', v_used, 'quota', v_quota))
  ON CONFLICT (dedupe_key) DO NOTHING;
  IF v_used >= v_quota THEN
    INSERT INTO pos.bakery_outbox (event_type, dedupe_key, payload)
    VALUES ('quota_full', 'quota_full:' || v_o.service_date, jsonb_build_object('serviceDate', v_o.service_date, 'used', v_used, 'quota', v_quota))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('ok', true, 'dedup', false, 'status', 'paid', 'orderNo', v_o.order_no);
END $$;

-- ───────────────────────────── operasional (admin + karyawan) ─────────────────────────────
CREATE OR REPLACE FUNCTION pos.bakery_ops_orders(p_from date, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_to date := coalesce(p_to, p_from); v_orders jsonb; v_totals jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(o ORDER BY (o ->> 'serviceDate'), (o ->> 'slot'), (o ->> 'orderNo')), '[]'::jsonb) INTO v_orders
  FROM (SELECT pos.bakery_order_json(b.order_id) || jsonb_build_object('customerName', coalesce(c.name, b.recipient_name)) AS o
        FROM pos.bakery_orders b LEFT JOIN pos.customers c ON c.source_id = b.customer_id
        WHERE b.service_date BETWEEN p_from AND v_to AND b.status IN ('paid', 'preparing', 'ready', 'completed', 'cancelled')) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'category', category, 'qty', q) ORDER BY name), '[]'::jsonb) INTO v_totals
  FROM (SELECT i.name, i.category, sum(i.qty)::int AS q FROM pos.bakery_order_items i JOIN pos.bakery_orders b USING (order_id)
        WHERE b.service_date BETWEEN p_from AND v_to AND b.status IN ('paid', 'preparing', 'ready', 'completed') GROUP BY i.name, i.category) t;
  RETURN jsonb_build_object('orders', v_orders, 'totals', v_totals, 'quota', CASE WHEN p_to IS NULL OR p_to = p_from THEN pos.bakery_quota(p_from) ELSE NULL END,
    'used', CASE WHEN p_to IS NULL OR p_to = p_from THEN pos.bakery_committed(p_from) ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION pos.bakery_ops_advance(p_order_id text, p_to text, p_by text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_o pos.bakery_orders; v_ok boolean;
BEGIN
  SELECT * INTO v_o FROM pos.bakery_orders WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pesanan tidak ditemukan'; END IF;
  v_ok := (v_o.status = 'paid' AND p_to = 'preparing') OR (v_o.status = 'preparing' AND p_to = 'ready') OR (v_o.status = 'ready' AND p_to = 'completed')
       OR (v_o.status IN ('paid', 'preparing', 'ready') AND p_to = 'cancelled');
  IF NOT v_ok THEN RAISE EXCEPTION 'Perubahan status % ke % tidak diizinkan', v_o.status, p_to; END IF;
  UPDATE pos.bakery_orders SET status = p_to, updated_by = left(coalesce(p_by, 'staff'), 80),
    preparing_at = CASE WHEN p_to = 'preparing' THEN now() ELSE preparing_at END, ready_at = CASE WHEN p_to = 'ready' THEN now() ELSE ready_at END,
    completed_at = CASE WHEN p_to = 'completed' THEN now() ELSE completed_at END WHERE order_id = p_order_id;
  IF p_to IN ('ready', 'completed') THEN
    INSERT INTO public.pos_notifications (notification_type, priority, title, message, source, target_user_id, dedupe_key, action_type, action_payload, source_app, source_module, entity_type, entity_id)
    VALUES ('djuni_bakery_' || p_to, 'normal',
            CASE WHEN p_to = 'ready' THEN CASE WHEN v_o.fulfillment = 'pickup' THEN 'Pesanan Djuni Bakery siap diambil' ELSE 'Pesanan Djuni Bakery siap dikirim' END ELSE 'Pesanan Djuni Bakery selesai' END,
            v_o.order_no || ' · ' || to_char(v_o.service_date, 'DD/MM/YYYY') || ' · ' || v_o.slot_label,
            'djuni_bakery', v_o.customer_id, 'djb_' || p_to || '_' || p_order_id, 'open_djuni_bakery', jsonb_build_object('orderId', p_order_id),
            'customer', 'djuni_bakery', 'djuni_bakery_order', p_order_id)
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  IF p_to = 'cancelled' THEN
    INSERT INTO pos.bakery_outbox (event_type, dedupe_key, payload)
    VALUES ('order_cancelled', 'order_cancelled:' || p_order_id, jsonb_build_object('orderNo', v_o.order_no, 'serviceDate', v_o.service_date, 'loyang', v_o.loyang, 'total', v_o.total, 'by', coalesce(p_by, 'staff')))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN pos.bakery_order_json(p_order_id);
END $$;

-- ───────────────────────────── outbox + tick ─────────────────────────────
CREATE OR REPLACE FUNCTION pos.bakery_outbox_claim(p_limit int DEFAULT 20) RETURNS SETOF pos.bakery_outbox
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT outbox_id FROM pos.bakery_outbox WHERE status = 'pending' AND next_attempt_at <= now() AND attempts < 8
    ORDER BY outbox_id LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  UPDATE pos.bakery_outbox o SET attempts = o.attempts + 1, next_attempt_at = now() + make_interval(mins => least(60, power(2, o.attempts)::int))
  FROM due WHERE o.outbox_id = due.outbox_id RETURNING o.*;
END $$;

CREATE OR REPLACE FUNCTION pos.bakery_outbox_ack(p_outbox_id bigint, p_ok boolean, p_error text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pos, public AS $$
  UPDATE pos.bakery_outbox SET status = CASE WHEN p_ok THEN 'sent' WHEN attempts >= 8 THEN 'failed' ELSE 'pending' END,
    sent_at = CASE WHEN p_ok THEN now() ELSE sent_at END, last_error = CASE WHEN p_ok THEN NULL ELSE left(p_error, 300) END
  WHERE outbox_id = p_outbox_id
$$;

CREATE OR REPLACE FUNCTION pos.bakery_pending_payments() RETURNS TABLE(order_id text, invoice_id text, transaction_id text, total bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT o.order_id, o.invoice_id, o.transaction_id, o.total FROM pos.bakery_orders o
  WHERE o.status IN ('pending', 'expired', 'cancelled') AND o.payment_method = 'mayar' AND o.invoice_id IS NOT NULL AND o.created_at > now() - interval '3 days'
  ORDER BY o.created_at LIMIT 100
$$;

CREATE OR REPLACE FUNCTION pos.bakery_production_event(p_date date, p_kind text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_items jsonb; v_orders int; v_loyang int;
BEGIN
  SELECT count(*), coalesce(sum(loyang), 0) INTO v_orders, v_loyang FROM pos.bakery_orders WHERE service_date = p_date AND status IN ('paid', 'preparing', 'ready', 'completed');
  IF v_orders = 0 THEN RETURN; END IF;
  SELECT jsonb_agg(jsonb_build_object('name', name, 'qty', q) ORDER BY name) INTO v_items
  FROM (SELECT i.name, sum(i.qty)::int AS q FROM pos.bakery_order_items i JOIN pos.bakery_orders b USING (order_id)
        WHERE b.service_date = p_date AND b.status IN ('paid', 'preparing', 'ready', 'completed') GROUP BY i.name) t;
  INSERT INTO pos.bakery_outbox (event_type, dedupe_key, payload)
  VALUES (p_kind, p_kind || ':' || p_date, jsonb_build_object('serviceDate', p_date, 'orders', v_orders, 'loyang', v_loyang, 'items', v_items, 'quota', pos.bakery_quota(p_date)))
  ON CONFLICT (dedupe_key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION pos.bakery_tick() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_today date := pos.bakery_today(); v_hour int := extract(hour FROM now() AT TIME ZONE 'Asia/Jakarta')::int; v_expired int;
BEGIN
  IF NOT (SELECT enabled FROM pos.bakery_settings WHERE id = 1) THEN RETURN jsonb_build_object('enabled', false); END IF;
  UPDATE pos.bakery_orders SET status = 'expired' WHERE status = 'pending' AND reserved_until <= now() - interval '1 day';
  GET DIAGNOSTICS v_expired = ROW_COUNT;
  -- 15.00 WIB: daftar produksi untuk besok. 07.00 WIB: pengingat produksi hari ini.
  IF v_hour >= 15 THEN PERFORM pos.bakery_production_event(v_today + 1, 'daily_production'); END IF;
  IF v_hour >= 7 THEN PERFORM pos.bakery_production_event(v_today, 'today_production'); END IF;
  RETURN jsonb_build_object('enabled', true, 'expired', v_expired);
END $$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'bakery_today()', 'bakery_quota(date)', 'bakery_committed(date,text)', 'bakery_order_json(text)', 'bakery_overview(text)',
    'bakery_create_order(text,date,jsonb,text,text,text,text,text,text,text,text)', 'bakery_attach_invoice(text,text,text,text)',
    'bakery_order_status(text,text)', 'bakery_cancel_pending(text,text)', 'bakery_settle_order(text,text,bigint,text,timestamptz)',
    'bakery_ops_orders(date,date)', 'bakery_ops_advance(text,text,text)', 'bakery_outbox_claim(int)', 'bakery_outbox_ack(bigint,boolean,text)',
    'bakery_pending_payments()', 'bakery_production_event(date,text)', 'bakery_tick()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION pos.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION pos.%s TO service_role', f);
  END LOOP;
END $grants$;

-- ───────────────────────────── cron ─────────────────────────────
DO $cron$
DECLARE v_job bigint;
BEGIN
  FOR v_job IN SELECT jobid FROM cron.job WHERE jobname IN ('bakery-tick', 'bakery-drain') LOOP
    PERFORM cron.unschedule(v_job);
  END LOOP;
  PERFORM cron.schedule('bakery-tick', '*/5 * * * *', $job$select pos.bakery_tick();$job$);
  PERFORM cron.schedule('bakery-drain', '* * * * *', $job$
    select net.http_post(
      url := 'http://kong:8000/functions/v1/bakery-preorder',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-bakery-cron', (select cron_token from pos.bakery_settings where id = 1)),
      body := '{"action":"drain"}'::jsonb)
    where exists (select 1 from pos.bakery_outbox where status = 'pending' and next_attempt_at <= now())
      and (select enabled from pos.bakery_settings where id = 1);
  $job$);
END $cron$;
