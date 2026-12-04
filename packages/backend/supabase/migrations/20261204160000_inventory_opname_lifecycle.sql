-- Opname & siklus hidup bahan (format stockist): level "Dikit", arsip, pulihkan, hapus permanen,
-- simpan massal dari halaman Hitung, dan daftar kandidat pembersihan.
-- ADITIF & idempoten. Tidak mengubah kolom/view/trigger pos.inventory yang ada dan tidak
-- menyentuh quantity, resep, atau riwayat stok. RPC tulis hanya untuk service_role.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- 1) Arsip bahan: bahan hilang dari opname/belanja/daftar stok, tetapi masih bisa dipulihkan.
CREATE TABLE IF NOT EXISTS pos.inventory_archive (
  inventory_source_id text PRIMARY KEY REFERENCES pos.inventory(source_id) ON DELETE CASCADE,
  reason text,
  archived_by_name text,
  archived_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE pos.inventory_archive ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inventory_archive_read ON pos.inventory_archive;
CREATE POLICY inventory_archive_read ON pos.inventory_archive FOR SELECT TO anon, authenticated USING (true);
GRANT SELECT ON pos.inventory_archive TO anon, authenticated;
GRANT ALL ON pos.inventory_archive TO service_role;

-- 2) Level stok (full/low/out). Terpisah dari status POS agar alur kasir tidak berubah.
ALTER TABLE pos.inventory_manual_stock ADD COLUMN IF NOT EXISTS level text;
DO $$ BEGIN
  ALTER TABLE pos.inventory_manual_stock
    ADD CONSTRAINT inventory_manual_stock_level_check CHECK (level IS NULL OR level IN ('full', 'low', 'out'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2b) Perluas nilai action log katalog untuk jejak hapus permanen (aditif: hanya menambah nilai yang sah).
DO $$ BEGIN
  ALTER TABLE pos.inventory_catalog_update_log DROP CONSTRAINT IF EXISTS inventory_catalog_update_log_action_check;
  ALTER TABLE pos.inventory_catalog_update_log ADD CONSTRAINT inventory_catalog_update_log_action_check
    CHECK (action = ANY (ARRAY['alias_added','material_created','alias_unchanged','brand_row_created','brand_group_set','alias_moved','material_deleted']));
END $$;

-- 3) Bahan yang dipakai resep (pos.recipes + pos.base_recipes, ingredients = [{amount, inventoryId}]).
CREATE OR REPLACE FUNCTION pos.inventory_recipe_usage()
RETURNS TABLE(inventory_source_id text, uses integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
  WITH refs AS (
    SELECT btrim(e->>'inventoryId') AS id
      FROM pos.recipes r, jsonb_array_elements(COALESCE(r.ingredients, '[]'::jsonb)) e
    UNION ALL
    SELECT btrim(e->>'inventoryId')
      FROM pos.base_recipes b, jsonb_array_elements(COALESCE(b.ingredients, '[]'::jsonb)) e
  )
  SELECT id, count(*)::int FROM refs WHERE id IS NOT NULL AND id <> '' GROUP BY id;
$function$;
REVOKE ALL ON FUNCTION pos.inventory_recipe_usage() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pos.inventory_recipe_usage() TO service_role;

-- 4) Nama ternormalisasi untuk deteksi bahan kembar (huruf kecil, tanpa isi kurung, tanpa tanda baca).
CREATE OR REPLACE FUNCTION pos.inventory_norm_name(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $function$
  SELECT btrim(regexp_replace(regexp_replace(lower(COALESCE(p, '')), '\([^)]*\)', '', 'g'), '[^a-z0-9]+', ' ', 'g'));
$function$;
REVOKE ALL ON FUNCTION pos.inventory_norm_name(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pos.inventory_norm_name(text) TO service_role;

-- 5) Snapshot stok manual: sembunyikan bahan yang diarsipkan dan sertakan level.
CREATE OR REPLACE FUNCTION public.manual_stock_snapshot()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
  SELECT jsonb_build_object(
    'mode', pos.current_inventory_stock_mode(),
    'items', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'inventoryId', i.source_id,
          'name', i.ingredient_name,
          'mode', COALESCE(m.mode, 'availability'),
          'status', COALESCE(m.status, 'unknown'),
          'level', m.level,
          'quantity', CASE WHEN COALESCE(m.mode, 'availability') = 'count' THEN m.quantity ELSE NULL END,
          'unit', COALESCE(
            NULLIF(btrim(m.unit), ''),
            CASE
              WHEN lower(btrim(COALESCE(i.operational_unit, i.display_unit, i.unit, ''))) IN ('pcs', 'pack', 'botol', 'kotak')
              THEN lower(btrim(COALESCE(i.operational_unit, i.display_unit, i.unit, '')))
              ELSE 'pcs'
            END
          ),
          'updatedAt', m.updated_at,
          'updatedBy', m.updated_by_name
        )
        ORDER BY
          CASE COALESCE(m.status, 'unknown')
            WHEN 'out' THEN 0
            WHEN 'unknown' THEN 1
            ELSE 2
          END,
          lower(i.ingredient_name),
          i.source_id
      )
      FROM pos.inventory i
      LEFT JOIN pos.inventory_manual_stock m ON m.inventory_source_id = i.source_id
      WHERE NOT EXISTS (SELECT 1 FROM pos.inventory_archive a WHERE a.inventory_source_id = i.source_id)
    ), '[]'::jsonb)
  );
$function$;

-- 6) Opname tutup shift kasir: bahan terarsip tidak ikut ditanyakan.
CREATE OR REPLACE FUNCTION public.shift_opname_items()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'inventoryId', i.source_id,
        'name', btrim(i.ingredient_name),
        'group', o.area,
        'mode', COALESCE(m.mode, 'availability'),
        'status', COALESCE(m.status, 'unknown'),
        'quantity', CASE WHEN COALESCE(m.mode, 'availability') = 'count' THEN m.quantity ELSE NULL END,
        'unit', COALESCE(
          NULLIF(btrim(m.unit), ''),
          CASE
            WHEN lower(btrim(COALESCE(i.operational_unit, i.display_unit, i.unit, ''))) IN ('pcs', 'pack', 'botol', 'kotak')
            THEN lower(btrim(COALESCE(i.operational_unit, i.display_unit, i.unit, '')))
            ELSE 'pcs'
          END
        ),
        'updatedAt', m.updated_at
      )
      ORDER BY CASE o.area WHEN 'bar' THEN 0 ELSE 1 END, lower(btrim(i.ingredient_name)), i.source_id
    )
    FROM pos.shift_opname_materials o
    JOIN pos.inventory i ON i.source_id = o.inventory_source_id
    LEFT JOIN pos.inventory_manual_stock m ON m.inventory_source_id = i.source_id
    WHERE NOT EXISTS (SELECT 1 FROM pos.inventory_archive a WHERE a.inventory_source_id = i.source_id)
  ), '[]'::jsonb);
$function$;

-- 7) Simpan massal dari halaman Hitung (satu panggilan untuk banyak bahan) + level "Dikit".
CREATE OR REPLACE FUNCTION public.manual_stock_batch_save(p_items jsonb, p_actor_id text, p_actor_name text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
DECLARE
  e jsonb;
  v_id text;
  v_level text;
  v_saved int := 0;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Data opname tidak valid';
  END IF;
  IF jsonb_array_length(p_items) > 400 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Maksimal 400 bahan per pengiriman';
  END IF;
  FOR e IN SELECT jsonb_array_elements(p_items) LOOP
    v_id := NULLIF(btrim(COALESCE(e->>'inventoryId', '')), '');
    IF v_id IS NULL THEN CONTINUE; END IF;
    PERFORM public.manual_stock_save(e, p_actor_id, p_actor_name);
    v_level := NULLIF(btrim(COALESCE(e->>'level', '')), '');
    IF v_level IN ('full', 'low', 'out') THEN
      UPDATE pos.inventory_manual_stock
         SET level = v_level,
             updated_at = floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint
       WHERE inventory_source_id = v_id;
    END IF;
    v_saved := v_saved + 1;
  END LOOP;
  RETURN jsonb_build_object('saved', v_saved);
END;
$function$;
REVOKE ALL ON FUNCTION public.manual_stock_batch_save(jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manual_stock_batch_save(jsonb, text, text) TO service_role;

-- 8) Arsipkan / pulihkan bahan.
CREATE OR REPLACE FUNCTION public.inventory_archive_set(p_ids jsonb, p_reason text, p_actor_name text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id text;
  v_name text;
  v_uses int;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_actor text := COALESCE(NULLIF(btrim(COALESCE(p_actor_name, '')), ''), 'Petugas');
  v_done int := 0;
  v_locked int := 0;
BEGIN
  IF p_ids IS NULL OR jsonb_typeof(p_ids) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Daftar bahan tidak valid';
  END IF;
  IF jsonb_array_length(p_ids) > 200 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Maksimal 200 bahan per tindakan';
  END IF;
  FOR v_id IN SELECT btrim(value) FROM jsonb_array_elements_text(p_ids) WHERE btrim(value) <> '' LOOP
    SELECT i.ingredient_name INTO v_name FROM pos.inventory i WHERE i.source_id = v_id;
    IF v_name IS NULL THEN CONTINUE; END IF;
    SELECT COALESCE(u.uses, 0) INTO v_uses FROM pos.inventory_recipe_usage() u WHERE u.inventory_source_id = v_id;
    IF COALESCE(v_uses, 0) > 0 THEN
      v_locked := v_locked + 1;
      CONTINUE;
    END IF;
    INSERT INTO pos.inventory_archive (inventory_source_id, reason, archived_by_name)
    VALUES (v_id, v_reason, v_actor)
    ON CONFLICT (inventory_source_id) DO UPDATE SET reason = EXCLUDED.reason, archived_by_name = EXCLUDED.archived_by_name, archived_at = now();
    v_done := v_done + 1;
  END LOOP;
  RETURN jsonb_build_object('archived', v_done, 'locked', v_locked);
END;
$function$;
REVOKE ALL ON FUNCTION public.inventory_archive_set(jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_archive_set(jsonb, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.inventory_archive_restore(p_ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id text;
  v_done int := 0;
BEGIN
  IF p_ids IS NULL OR jsonb_typeof(p_ids) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Daftar bahan tidak valid';
  END IF;
  IF jsonb_array_length(p_ids) > 200 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Maksimal 200 bahan per tindakan';
  END IF;
  FOR v_id IN SELECT btrim(value) FROM jsonb_array_elements_text(p_ids) WHERE btrim(value) <> '' LOOP
    DELETE FROM pos.inventory_archive WHERE inventory_source_id = v_id;
    IF FOUND THEN v_done := v_done + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('restored', v_done);
END;
$function$;
REVOKE ALL ON FUNCTION public.inventory_archive_restore(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_archive_restore(jsonb) TO service_role;

-- 9) Hapus permanen. Hanya boleh untuk bahan yang diarsipkan dan tidak dipakai resep mana pun.
CREATE OR REPLACE FUNCTION public.inventory_delete_permanent(p_id text, p_actor_name text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id text := NULLIF(btrim(COALESCE(p_id, '')), '');
  v_name text;
  v_uses int;
  v_archived boolean;
BEGIN
  IF v_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Bahan belum dipilih';
  END IF;
  SELECT i.ingredient_name INTO v_name FROM pos.inventory i WHERE i.source_id = v_id;
  IF v_name IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Bahan tidak ditemukan';
  END IF;
  SELECT COALESCE(u.uses, 0) INTO v_uses FROM pos.inventory_recipe_usage() u WHERE u.inventory_source_id = v_id;
  IF COALESCE(v_uses, 0) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Bahan masih dipakai %s resep. Ganti dulu di resep.', v_uses);
  END IF;
  SELECT EXISTS (SELECT 1 FROM pos.inventory_archive a WHERE a.inventory_source_id = v_id) INTO v_archived;
  IF NOT v_archived THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Arsipkan bahan dulu sebelum menghapus permanen.';
  END IF;
  -- Buka kunci katalog hanya untuk transaksi ini (guard mode stok manual).
  PERFORM set_config('yumi.allow_inventory_catalog_write', 'on', true);
  DELETE FROM pos.inventory WHERE source_id = v_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Bahan tidak ditemukan saat dihapus';
  END IF;
  INSERT INTO pos.inventory_catalog_update_log (inventory_source_id, ingredient_name, action, detail, source)
  VALUES (v_id, v_name, 'material_deleted', jsonb_build_object('by', NULLIF(btrim(COALESCE(p_actor_name, '')), '')), 'manager-opname');
  RETURN jsonb_build_object('deleted', v_id, 'name', v_name);
END;
$function$;
REVOKE ALL ON FUNCTION public.inventory_delete_permanent(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_delete_permanent(text, text) TO service_role;

-- 10) Kandidat pembersihan: tak ada di struk, mungkin kembar, dan arsip. Semua dengan jumlah pemakaian resep.
CREATE OR REPLACE FUNCTION public.inventory_cleanup_candidates()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
  WITH usage AS (
    SELECT u.inventory_source_id, sum(u.uses)::int AS uses FROM pos.inventory_recipe_usage() u GROUP BY 1
  ),
  base AS (
    SELECT i.source_id, i.ingredient_name AS name,
           COALESCE(k.sku, '') AS sku,
           COALESCE(k.category_code, '') AS category_code,
           COALESCE(k.verification, 'BELUM') AS verification,
           COALESCE(u.uses, 0) AS uses,
           (a.inventory_source_id IS NOT NULL) AS archived
      FROM pos.inventory i
      LEFT JOIN pos.inventory_sku k ON k.inventory_source_id = i.source_id
      LEFT JOIN usage u ON u.inventory_source_id = i.source_id
      LEFT JOIN pos.inventory_archive a ON a.inventory_source_id = i.source_id
  )
  SELECT jsonb_build_object(
    'noReceipt', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', source_id, 'name', name, 'sku', sku, 'categoryCode', category_code, 'uses', uses) ORDER BY name)
        FROM base WHERE NOT archived AND verification = 'BELUM'
    ), '[]'::jsonb),
    'twins', COALESCE((
      SELECT jsonb_agg(pair ORDER BY pair->0->>'name')
        FROM (
          SELECT jsonb_build_array(
                   jsonb_build_object('id', a.source_id, 'name', a.name, 'sku', a.sku, 'categoryCode', a.category_code, 'uses', a.uses),
                   jsonb_build_object('id', b.source_id, 'name', b.name, 'sku', b.sku, 'categoryCode', b.category_code, 'uses', b.uses)
                 ) AS pair
            FROM base a
            JOIN base b ON a.source_id < b.source_id
             AND NOT a.archived AND NOT b.archived
             AND (
               pos.inventory_norm_name(a.name) = pos.inventory_norm_name(b.name)
               OR pos.inventory_norm_name(a.name) LIKE pos.inventory_norm_name(b.name) || ' %'
               OR pos.inventory_norm_name(b.name) LIKE pos.inventory_norm_name(a.name) || ' %'
             )
        ) t
    ), '[]'::jsonb),
    'archived', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', b.source_id, 'name', b.name, 'sku', b.sku, 'categoryCode', b.category_code, 'uses', b.uses, 'reason', ar.reason, 'by', ar.archived_by_name, 'at', ar.archived_at) ORDER BY ar.archived_at DESC)
        FROM base b JOIN pos.inventory_archive ar ON ar.inventory_source_id = b.source_id
    ), '[]'::jsonb)
  );
$function$;
REVOKE ALL ON FUNCTION public.inventory_cleanup_candidates() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.inventory_cleanup_candidates() TO anon, authenticated, service_role;

-- 11) Stok Master: sembunyikan bahan yang diarsipkan.
CREATE OR REPLACE FUNCTION public.stockist_overview()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
  SELECT jsonb_build_object(
    'categories', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name) ORDER BY c.sort_order) FROM pos.inventory_stock_categories c), '[]'::jsonb),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'inventoryId', i.source_id, 'name', i.ingredient_name, 'sku', k.sku, 'categoryCode', k.category_code,
        'area', i.category, 'stockUnit', k.stock_unit, 'purchaseUnit', k.purchase_unit, 'packSize', k.purchase_pack_size,
        'lastBuyPrice', k.last_buy_price, 'pricePerStockUnit', CASE WHEN k.purchase_pack_size > 0 THEN round(k.last_buy_price / k.purchase_pack_size, 2) END,
        'supplier', k.main_supplier, 'avgWeekly', k.avg_weekly, 'minStock', k.min_stock,
        'verification', k.verification, 'note', k.note,
        'mode', COALESCE(m.mode, 'availability'), 'status', COALESCE(m.status, 'unknown'),
        'quantity', CASE WHEN COALESCE(m.mode, 'availability') = 'count' THEN m.quantity END,
        'unit', COALESCE(NULLIF(btrim(m.unit), ''), 'pcs'), 'updatedAt', m.updated_at,
        'needsOrder', (COALESCE(m.status, 'unknown') = 'out')
          OR (COALESCE(m.mode, 'availability') = 'count' AND k.min_stock IS NOT NULL AND m.quantity IS NOT NULL AND m.quantity <= k.min_stock)
      ) ORDER BY c.sort_order, k.sku)
      FROM pos.inventory i
      JOIN pos.inventory_sku k ON k.inventory_source_id = i.source_id
      JOIN pos.inventory_stock_categories c ON c.code = k.category_code
      LEFT JOIN pos.inventory_manual_stock m ON m.inventory_source_id = i.source_id
      WHERE NOT EXISTS (SELECT 1 FROM pos.inventory_archive a WHERE a.inventory_source_id = i.source_id)
    ), '[]'::jsonb));
$function$;

COMMIT;
