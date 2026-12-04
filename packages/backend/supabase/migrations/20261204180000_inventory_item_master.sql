-- Master bahan terintegrasi: brand, koreksi nama, satuan hitung bebas (dus/karton/pcs/kg dst),
-- konversi kemasan (1 dus = N pcs). Semua app membaca RPC yang sama sehingga otomatis sinkron.
-- Tidak mengubah kolom satuan/konversi resep di pos.inventory.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE pos.inventory_manual_stock DROP CONSTRAINT IF EXISTS inventory_manual_stock_unit_check;
ALTER TABLE pos.inventory_manual_stock ADD CONSTRAINT inventory_manual_stock_unit_check
  CHECK (unit = ANY (ARRAY['pcs', 'pack', 'botol', 'kotak', 'dus', 'karton', 'kg', 'gram', 'liter', 'ml', 'kaleng', 'pouch', 'sachet', 'ikat', 'buah', 'butir', 'galon', 'karung', 'tray', 'box']));

DO $do$
DECLARE r record; d text;
BEGIN
  FOR r IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname IN ('manual_stock_save', 'manual_stock_create') LOOP
    d := pg_get_functiondef(r.oid);
    d := replace(d, $q$'pcs', 'pack', 'botol', 'kotak')$q$, $q$'pcs', 'pack', 'botol', 'kotak', 'dus', 'karton', 'kg', 'gram', 'liter', 'ml', 'kaleng', 'pouch', 'sachet', 'ikat', 'buah', 'butir', 'galon', 'karung', 'tray', 'box')$q$);
    d := replace(d, 'Satuan stok harus pcs, pack, botol, atau kotak', 'Satuan stok tidak dikenal');
    EXECUTE d;
  END LOOP;
END
$do$;

ALTER TABLE pos.inventory_sku ADD COLUMN IF NOT EXISTS count_pack_unit text;
ALTER TABLE pos.inventory_sku ADD COLUMN IF NOT EXISTS count_pack_size integer CHECK (count_pack_size IS NULL OR count_pack_size > 1);

-- Bawa isi kemasan lama yang tidak ambigu saja (faktor bulat, tanpa pengali ganda).
UPDATE pos.inventory_sku k
   SET count_pack_unit = lower(btrim(i.preferred_purchase_unit)), count_pack_size = i.content_to_base_factor::int
  FROM pos.inventory i
 WHERE i.source_id = k.inventory_source_id AND k.count_pack_unit IS NULL
   AND lower(btrim(COALESCE(i.preferred_purchase_unit, ''))) IN ('dus', 'karton', 'pack', 'box', 'karung', 'tray')
   AND COALESCE(i.pack_net_quantity, 1) = 1
   AND i.content_to_base_factor > 1 AND i.content_to_base_factor < 100000
   AND i.content_to_base_factor = floor(i.content_to_base_factor);

ALTER TABLE pos.inventory_catalog_update_log DROP CONSTRAINT IF EXISTS inventory_catalog_update_log_action_check;
ALTER TABLE pos.inventory_catalog_update_log ADD CONSTRAINT inventory_catalog_update_log_action_check
  CHECK (action = ANY (ARRAY['alias_added','material_created','alias_unchanged','brand_row_created','brand_group_set','alias_moved','material_deleted','material_updated']));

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
          'brand', NULLIF(btrim(i.default_brand_name), ''),
          'packUnit', k.count_pack_unit,
          'packSize', k.count_pack_size,
          'mode', COALESCE(m.mode, 'availability'),
          'status', COALESCE(m.status, 'unknown'),
          'level', m.level,
          'quantity', CASE WHEN COALESCE(m.mode, 'availability') = 'count' THEN m.quantity ELSE NULL END,
          'unit', COALESCE(
            NULLIF(btrim(m.unit), ''),
            CASE
              WHEN lower(btrim(COALESCE(i.operational_unit, i.display_unit, i.unit, ''))) IN ('pcs', 'pack', 'botol', 'kotak', 'dus', 'karton', 'kg', 'gram', 'liter', 'ml', 'kaleng', 'pouch', 'sachet', 'ikat', 'buah', 'butir', 'galon', 'karung', 'tray', 'box')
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
      LEFT JOIN pos.inventory_sku k ON k.inventory_source_id = i.source_id
      WHERE NOT EXISTS (SELECT 1 FROM pos.inventory_archive a WHERE a.inventory_source_id = i.source_id)
    ), '[]'::jsonb)
  );
$function$;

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
        'brand', NULLIF(btrim(i.default_brand_name), ''),
        'group', o.area,
        'mode', COALESCE(m.mode, 'availability'),
        'status', COALESCE(m.status, 'unknown'),
        'quantity', CASE WHEN COALESCE(m.mode, 'availability') = 'count' THEN m.quantity ELSE NULL END,
        'unit', COALESCE(
          NULLIF(btrim(m.unit), ''),
          CASE
            WHEN lower(btrim(COALESCE(i.operational_unit, i.display_unit, i.unit, ''))) IN ('pcs', 'pack', 'botol', 'kotak', 'dus', 'karton', 'kg', 'gram', 'liter', 'ml', 'kaleng', 'pouch', 'sachet', 'ikat', 'buah', 'butir', 'galon', 'karung', 'tray', 'box')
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

CREATE OR REPLACE FUNCTION public.stockist_overview()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
  SELECT jsonb_build_object(
    'categories', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name) ORDER BY c.sort_order) FROM pos.inventory_stock_categories c), '[]'::jsonb),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'inventoryId', i.source_id, 'name', i.ingredient_name, 'brand', NULLIF(btrim(i.default_brand_name), ''), 'packUnit', k.count_pack_unit, 'packCount', k.count_pack_size, 'sku', k.sku, 'categoryCode', k.category_code,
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

-- Koreksi bahan: nama, brand, satuan hitung, isi kemasan, dan jumlah (opsional).
-- Kunci yang tidak dikirim tidak diubah.
CREATE OR REPLACE FUNCTION public.inventory_item_update(p_input jsonb, p_actor_id text, p_actor_name text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id text := NULLIF(btrim(COALESCE(p_input->>'inventoryId', '')), '');
  v_actor text := COALESCE(NULLIF(btrim(COALESCE(p_actor_name, '')), ''), 'Petugas');
  i pos.inventory%ROWTYPE;
  m pos.inventory_manual_stock%ROWTYPE;
  v_has boolean;
  v_name text; v_brand text; v_unit text; v_old_unit text; v_pack_unit text; v_pack int; v_qty int;
  v_save jsonb;
BEGIN
  IF v_id IS NULL THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Bahan belum dipilih'; END IF;
  SELECT * INTO i FROM pos.inventory WHERE source_id = v_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Bahan tidak ditemukan'; END IF;
  SELECT * INTO m FROM pos.inventory_manual_stock WHERE inventory_source_id = v_id;
  v_has := FOUND;

  v_name := CASE WHEN p_input ? 'name' THEN btrim(regexp_replace(COALESCE(p_input->>'name', ''), '\s+', ' ', 'g')) ELSE i.ingredient_name END;
  v_brand := CASE WHEN p_input ? 'brand' THEN NULLIF(btrim(COALESCE(p_input->>'brand', '')), '') ELSE i.default_brand_name END;
  IF p_input ? 'name' AND (char_length(v_name) < 2 OR char_length(v_name) > 120) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Nama bahan 2 sampai 120 huruf';
  END IF;
  IF char_length(COALESCE(v_brand, '')) > 60 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Nama brand maksimal 60 huruf';
  END IF;

  IF v_name IS DISTINCT FROM i.ingredient_name OR v_brand IS DISTINCT FROM i.default_brand_name THEN
    IF EXISTS (SELECT 1 FROM pos.inventory o
                WHERE o.source_id <> v_id
                  AND lower(btrim(o.ingredient_name)) = lower(v_name)
                  AND lower(btrim(COALESCE(o.default_brand_name, ''))) = lower(COALESCE(v_brand, ''))
                  AND NOT EXISTS (SELECT 1 FROM pos.inventory_archive a WHERE a.inventory_source_id = o.source_id)) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Sudah ada bahan dengan nama dan brand yang sama';
    END IF;
    PERFORM set_config('yumi.allow_inventory_catalog_write', 'on', true);
    UPDATE pos.inventory x
       SET ingredient_name = v_name,
           default_brand_name = v_brand,
           aliases = CASE WHEN v_name IS DISTINCT FROM i.ingredient_name THEN (
             SELECT jsonb_agg(DISTINCT a) FROM jsonb_array_elements_text(
               CASE WHEN jsonb_typeof(x.aliases) = 'array' THEN x.aliases ELSE '[]'::jsonb END
               || jsonb_build_array(i.ingredient_name, v_name)) a
           ) ELSE x.aliases END
     WHERE x.source_id = v_id;
    PERFORM set_config('yumi.allow_inventory_catalog_write', 'off', true);
  END IF;

  PERFORM pos.assign_missing_inventory_skus();

  IF p_input ? 'packSize' OR p_input ? 'packUnit' THEN
    v_pack_unit := lower(NULLIF(btrim(COALESCE(p_input->>'packUnit', '')), ''));
    v_pack := CASE WHEN COALESCE(p_input->>'packSize', '') ~ '^\d{1,6}$' THEN (p_input->>'packSize')::int END;
    IF v_pack_unit IS NOT NULL AND (v_pack IS NULL OR v_pack < 2) THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Isi kemasan harus angka bulat minimal 2';
    END IF;
    UPDATE pos.inventory_sku SET count_pack_unit = v_pack_unit, count_pack_size = CASE WHEN v_pack_unit IS NULL THEN NULL ELSE v_pack END, updated_at = now()
     WHERE inventory_source_id = v_id;
  END IF;

  v_old_unit := CASE WHEN v_has THEN m.unit END;
  v_unit := lower(NULLIF(btrim(COALESCE(p_input->>'unit', '')), ''));
  IF p_input ? 'quantity' AND jsonb_typeof(p_input->'quantity') = 'number' THEN
    IF (p_input->>'quantity') !~ '^\d{1,9}$' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Jumlah harus bilangan bulat nol atau lebih';
    END IF;
    v_qty := (p_input->>'quantity')::int;
  END IF;
  IF v_qty IS NOT NULL OR (v_unit IS NOT NULL AND v_unit IS DISTINCT FROM v_old_unit) THEN
    v_save := jsonb_build_object(
      'inventoryId', v_id,
      'unit', COALESCE(v_unit, v_old_unit, 'pcs'),
      'mode', CASE WHEN v_qty IS NOT NULL THEN 'count' WHEN v_has THEN m.mode ELSE 'availability' END,
      'status', CASE WHEN v_has THEN m.status ELSE 'unknown' END,
      'quantity', COALESCE(v_qty, CASE WHEN v_has THEN m.quantity END),
      'note', 'Koreksi data bahan');
    PERFORM public.manual_stock_save(v_save, p_actor_id, v_actor);
    IF v_unit IS NOT NULL THEN
      UPDATE pos.inventory_sku SET stock_unit = v_unit, updated_at = now() WHERE inventory_source_id = v_id;
    END IF;
  END IF;

  INSERT INTO pos.inventory_catalog_update_log (inventory_source_id, ingredient_name, action, detail, source)
  VALUES (v_id, v_name, 'material_updated',
          jsonb_build_object('by', v_actor, 'before', jsonb_build_object('name', i.ingredient_name, 'brand', i.default_brand_name, 'unit', v_old_unit, 'quantity', CASE WHEN v_has THEN m.quantity END), 'input', p_input),
          'inventory-item-update');
  RETURN jsonb_build_object('inventoryId', v_id, 'name', v_name, 'brand', v_brand);
END;
$function$;
REVOKE ALL ON FUNCTION public.inventory_item_update(jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_item_update(jsonb, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
