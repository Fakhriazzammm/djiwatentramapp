-- Djuni Bakery: checkout tamu (tanpa akun) dengan data pemesan lengkap.
-- Tamu: customer_id NULL, dikenali lewat guest_token_hash (sha256 token acak di browser), hanya bayar QRIS (Mayar).
-- Semua pesanan menyimpan email pemesan, nama, dan nomor WhatsApp; alamat wajib untuk pengantaran.

ALTER TABLE pos.bakery_orders ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE pos.bakery_orders ADD COLUMN IF NOT EXISTS customer_email text;
ALTER TABLE pos.bakery_orders ADD COLUMN IF NOT EXISTS guest_token_hash text;
CREATE INDEX IF NOT EXISTS idx_bakery_orders_guest ON pos.bakery_orders(guest_token_hash) WHERE guest_token_hash IS NOT NULL;
UPDATE pos.bakery_orders b SET customer_email = lower(c.email) FROM pos.customers c WHERE c.source_id = b.customer_id AND b.customer_email IS NULL;
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bakery_orders_identity_check') THEN
    ALTER TABLE pos.bakery_orders ADD CONSTRAINT bakery_orders_identity_check CHECK (customer_id IS NOT NULL OR guest_token_hash IS NOT NULL);
  END IF;
END $c$;

DROP FUNCTION IF EXISTS pos.bakery_create_order(text,date,jsonb,text,text,text,text,text,text,text,text);

CREATE OR REPLACE FUNCTION pos.bakery_order_json(p_order_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT jsonb_build_object(
    'orderId', o.order_id, 'orderNo', o.order_no, 'status', o.status, 'serviceDate', o.service_date, 'fulfillment', o.fulfillment,
    'slot', o.slot_label, 'recipientName', o.recipient_name, 'recipientPhone', o.recipient_phone, 'address', o.delivery_address, 'note', o.note, 'customerEmail', o.customer_email, 'isGuest', o.customer_id IS NULL,
    'subtotal', o.subtotal, 'deliveryFee', o.delivery_fee, 'total', o.total, 'loyang', o.loyang, 'paymentMethod', o.payment_method,
    'invoiceUrl', o.invoice_url, 'reservedUntil', o.reserved_until, 'createdAt', o.created_at, 'paidAt', o.paid_at,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('productId', i.product_id, 'name', i.name, 'category', i.category, 'unitPrice', i.unit_price, 'qty', i.qty) ORDER BY i.name)
                       FROM pos.bakery_order_items i WHERE i.order_id = o.order_id), '[]'::jsonb))
  FROM pos.bakery_orders o WHERE o.order_id = p_order_id
$$;

CREATE OR REPLACE FUNCTION pos.bakery_create_order(
  p_customer_id text, p_service_date date, p_items jsonb, p_fulfillment text, p_slot text,
  p_recipient_name text, p_recipient_phone text, p_address text, p_note text, p_payment_method text, p_idempotency_key text,
  p_customer_email text DEFAULT NULL, p_guest_token_hash text DEFAULT NULL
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
    IF v_existing.customer_id IS DISTINCT FROM p_customer_id OR v_existing.guest_token_hash IS DISTINCT FROM p_guest_token_hash THEN RAISE EXCEPTION 'Kunci pesanan sudah dipakai'; END IF;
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
  IF p_customer_id IS NULL AND coalesce(p_guest_token_hash, '') = '' THEN RAISE EXCEPTION 'Identitas pemesan wajib diisi'; END IF;
  IF p_customer_id IS NULL AND p_payment_method <> 'mayar' THEN RAISE EXCEPTION 'Tamu hanya dapat membayar dengan QRIS'; END IF;
  IF coalesce(btrim(p_customer_email), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Email pemesan wajib diisi dengan benar'; END IF;
  IF v_phone IS NULL OR length(regexp_replace(v_phone, '\D', '', 'g')) < 9 THEN RAISE EXCEPTION 'Nomor WhatsApp wajib diisi dengan benar'; END IF;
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
  UPDATE pos.bakery_orders SET status = 'cancelled', updated_by = 'replaced' WHERE p_customer_id IS NOT NULL AND customer_id = p_customer_id AND service_date = p_service_date AND status = 'pending';

  INSERT INTO pos.bakery_orders (order_id, customer_id, service_date, fulfillment, slot_label, recipient_name, recipient_phone, delivery_address, note,
    subtotal, delivery_fee, total, loyang, payment_method, idempotency_key, reserved_until, customer_email, guest_token_hash)
  VALUES (v_order_id, p_customer_id, p_service_date, p_fulfillment, p_slot, btrim(p_recipient_name), v_phone, nullif(btrim(p_address), ''), nullif(left(btrim(coalesce(p_note, '')), 300), ''),
    1, v_fee, 1 + v_fee, 1, p_payment_method, p_idempotency_key, now() + make_interval(mins => v_s.hold_minutes), lower(btrim(p_customer_email)), nullif(p_guest_token_hash, ''))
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

  IF v_o.customer_id IS NOT NULL THEN
  INSERT INTO public.pos_notifications (notification_type, priority, title, message, source, target_user_id, dedupe_key, action_type, action_payload, source_app, source_module, entity_type, entity_id)
  VALUES ('djuni_bakery_paid', 'normal', 'Pesanan Djuni Bakery diterima',
          v_o.loyang || ' loyang untuk ' || to_char(v_o.service_date, 'DD/MM/YYYY') || ' sudah dibayar. Kami kabari saat pesananmu siap.',
          'djuni_bakery', v_o.customer_id, 'djb_paid_' || p_order_id, 'open_djuni_bakery', jsonb_build_object('orderId', p_order_id),
          'customer', 'djuni_bakery', 'djuni_bakery_order', p_order_id)
  ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  INSERT INTO public.pos_notifications (notification_type, priority, title, message, source, target_role, dedupe_key, action_type, action_payload, source_app, source_module, entity_type, entity_id)
  VALUES ('djuni_bakery_admin', 'normal', 'Djuni Bakery: pesanan baru',
          v_o.order_no || ' · ' || v_o.loyang || ' loyang · ' || to_char(v_o.service_date, 'DD/MM/YYYY') || ' · Rp' || v_o.total,
          'djuni_bakery', 'admin', 'djb_admin_' || p_order_id, 'open_djuni_bakery', jsonb_build_object('orderId', p_order_id),
          'customer', 'djuni_bakery', 'djuni_bakery_order', p_order_id)
  ON CONFLICT (dedupe_key) DO NOTHING;

  INSERT INTO pos.bakery_outbox (event_type, dedupe_key, payload)
  VALUES ('order_paid', 'order_paid:' || p_order_id, jsonb_build_object(
    'orderId', p_order_id, 'orderNo', v_o.order_no, 'serviceDate', v_o.service_date, 'fulfillment', v_o.fulfillment, 'slot', v_o.slot_label,
    'customerName', coalesce(v_customer.name, v_o.recipient_name), 'customerEmail', coalesce(v_o.customer_email, v_customer.email), 'isGuest', v_o.customer_id IS NULL, 'recipientName', v_o.recipient_name, 'recipientPhone', v_o.recipient_phone, 'address', v_o.delivery_address,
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

CREATE OR REPLACE FUNCTION pos.bakery_ops_orders(p_from date, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_to date := coalesce(p_to, p_from); v_orders jsonb; v_totals jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(o ORDER BY (o ->> 'serviceDate'), (o ->> 'slot'), (o ->> 'orderNo')), '[]'::jsonb) INTO v_orders
  FROM (SELECT pos.bakery_order_json(b.order_id) || jsonb_build_object('customerName', coalesce(c.name, b.recipient_name), 'customerEmail', coalesce(b.customer_email, c.email)) AS o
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
  IF p_to IN ('ready', 'completed') AND v_o.customer_id IS NOT NULL THEN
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

CREATE OR REPLACE FUNCTION pos.bakery_guest_order_status(p_order_id text, p_token_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pos, public AS $$
  SELECT coalesce((SELECT pos.bakery_order_json(order_id) FROM pos.bakery_orders
    WHERE order_id = p_order_id AND guest_token_hash IS NOT NULL AND guest_token_hash = p_token_hash), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION pos.bakery_guest_cancel_pending(p_order_id text, p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_n int;
BEGIN
  UPDATE pos.bakery_orders SET status = 'cancelled', updated_by = 'guest'
  WHERE order_id = p_order_id AND guest_token_hash IS NOT NULL AND guest_token_hash = p_token_hash AND status = 'pending';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('cancelled', v_n > 0);
END $$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'bakery_order_json(text)', 'bakery_create_order(text,date,jsonb,text,text,text,text,text,text,text,text,text,text)',
    'bakery_settle_order(text,text,bigint,text,timestamptz)', 'bakery_ops_orders(date,date)', 'bakery_ops_advance(text,text,text)',
    'bakery_guest_order_status(text,text)', 'bakery_guest_cancel_pending(text,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION pos.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION pos.%s TO service_role', f);
  END LOOP;
END $grants$;
