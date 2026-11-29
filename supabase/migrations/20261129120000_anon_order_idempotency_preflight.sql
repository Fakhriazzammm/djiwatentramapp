-- Checkout tamu (role anon) melakukan preflight
--   SELECT source_id FROM pos.orders WHERE idempotency_key = ...
-- sebelum INSERT. Sejak RLS hardening anon hanya punya INSERT, sehingga
-- preflight gagal "permission denied for table orders" (42501). Bundle
-- customer yang masih ter-cache (service worker/PWA) melempar error itu dan
-- checkout gagal sebelum INSERT.
--
-- Beri anon SELECT hanya pada dua kolom yang dipakai preflight, dengan RLS
-- yang tidak mengembalikan baris apa pun. Hasilnya preflight selalu kosong
-- (tanpa membocorkan data pesanan) dan INSERT tetap jadi jalur otoritatif.

GRANT SELECT (source_id, idempotency_key) ON pos.orders TO anon;

DROP POLICY IF EXISTS anon_orders_idempotency_preflight_empty ON pos.orders;
CREATE POLICY anon_orders_idempotency_preflight_empty
  ON pos.orders
  FOR SELECT
  TO anon
  USING (false);
