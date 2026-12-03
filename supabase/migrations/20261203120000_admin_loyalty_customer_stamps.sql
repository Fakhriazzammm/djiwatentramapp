-- Ringkasan kartu stempel per pelanggan untuk halaman Pelanggan di admin.
-- Tabel pos.loyalty_* sengaja tertutup untuk anon/authenticated; admin membacanya
-- lewat RPC admin-allowlist (admin-protected-read) dengan izin customers:manage.

CREATE OR REPLACE FUNCTION public.admin_loyalty_customer_stamps()
RETURNS TABLE (
  customer_id text,
  stamps_total integer,
  stamps_on_card integer,
  stamps_per_card integer,
  cards_completed integer,
  rewards_available integer,
  rewards_used integer,
  last_stamp_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pos', 'public', 'pg_catalog'
AS $$
  WITH cfg AS (
    SELECT COALESCE((SELECT s.stamps_per_card FROM pos.loyalty_settings s WHERE s.id = 1), 10)::int AS per_card
  ),
  stamps AS (
    SELECT st.customer_id AS cid, count(*)::int AS total, max(st.created_at) AS last_at
    FROM pos.loyalty_stamps st
    GROUP BY st.customer_id
  ),
  rewards AS (
    SELECT r.customer_id AS cid,
      count(*) FILTER (WHERE r.status = 'available' AND r.expires_at > now())::int AS available,
      count(*) FILTER (WHERE r.status = 'used')::int AS used
    FROM pos.loyalty_rewards r
    GROUP BY r.customer_id
  )
  SELECT
    stamps.cid,
    stamps.total,
    (stamps.total % cfg.per_card)::int,
    cfg.per_card,
    (stamps.total / cfg.per_card)::int,
    COALESCE(rewards.available, 0),
    COALESCE(rewards.used, 0),
    stamps.last_at
  FROM stamps
  CROSS JOIN cfg
  LEFT JOIN rewards ON rewards.cid = stamps.cid
  ORDER BY stamps.total DESC, stamps.last_at DESC NULLS LAST;
$$;

REVOKE ALL ON FUNCTION public.admin_loyalty_customer_stamps() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_loyalty_customer_stamps() TO service_role;
