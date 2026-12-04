-- Antrean "item struk → stok": dipakai bersama bot Telegram finance dan Aplikasi Manager.
-- Prinsip: tidak menebak. Cocok otomatis hanya bila nama persis sama atau sudah pernah dikonfirmasi.
-- Stok hanya berubah setelah ada orang yang menekan konfirmasi.
BEGIN;

-- Baris lama (queued_at NULL) tidak masuk antrean: barangnya sudah terpakai.
ALTER TABLE pos.expense_inventory_links ADD COLUMN IF NOT EXISTS queued_at timestamptz;
ALTER TABLE pos.expense_inventory_links ALTER COLUMN queued_at SET DEFAULT now();
ALTER TABLE pos.expense_inventory_links ADD COLUMN IF NOT EXISTS review jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS expense_inventory_links_queue_idx ON pos.expense_inventory_links (queued_at DESC) WHERE queued_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS pos.receipt_item_aliases (
  alias_norm text PRIMARY KEY,
  inventory_source_id text NOT NULL,
  raw_name text NOT NULL,
  confirmed_by text,
  confirmed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE pos.receipt_item_aliases ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION pos.receipt_norm(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT btrim(regexp_replace(lower(COALESCE(p, '')), '[^a-z0-9]+', ' ', 'g'));
$f$;

CREATE OR REPLACE FUNCTION pos.receipt_unit(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE u WHEN 'btl' THEN 'botol' WHEN 'gr' THEN 'gram' WHEN 'g' THEN 'gram' WHEN 'l' THEN 'liter' WHEN 'ltr' THEN 'liter'
    WHEN 'bks' THEN 'pack' WHEN 'bungkus' THEN 'pack' WHEN 'pak' THEN 'pack' WHEN 'sct' THEN 'sachet' WHEN 'klg' THEN 'kaleng'
    WHEN 'ctn' THEN 'karton' WHEN 'pc' THEN 'pcs' WHEN 'biji' THEN 'buah' WHEN 'kilo' THEN 'kg' ELSE u END
  FROM (SELECT NULLIF(lower(btrim(COALESCE(p, ''))), '') AS u) x;
$f$;

-- Kemiripan dua huruf (Dice). Hanya untuk mengurutkan pilihan, tidak pernah untuk memutuskan.
CREATE OR REPLACE FUNCTION pos.receipt_similarity(a text, b text) RETURNS numeric LANGUAGE sql IMMUTABLE AS $f$
  WITH x AS (SELECT DISTINCT substr(a, g, 2) AS t FROM generate_series(1, greatest(length(a) - 1, 0)) g),
       y AS (SELECT DISTINCT substr(b, g, 2) AS t FROM generate_series(1, greatest(length(b) - 1, 0)) g)
  SELECT COALESCE(2.0 * (SELECT count(*) FROM x JOIN y USING (t)) / NULLIF((SELECT count(*) FROM x) + (SELECT count(*) FROM y), 0), 0);
$f$;

CREATE OR REPLACE FUNCTION pos.receipt_material(p_id text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pos', 'public', 'pg_catalog' AS $f$
  SELECT jsonb_build_object(
    'inventoryId', i.source_id, 'name', i.ingredient_name, 'brand', NULLIF(btrim(i.default_brand_name), ''),
    'sku', k.sku, 'packUnit', k.count_pack_unit, 'packSize', k.count_pack_size,
    'mode', COALESCE(m.mode, 'availability'), 'status', COALESCE(m.status, 'unknown'),
    'quantity', CASE WHEN m.mode = 'count' THEN m.quantity END,
    'unit', COALESCE(NULLIF(btrim(m.unit), ''),
       CASE WHEN lower(btrim(COALESCE(i.operational_unit, i.display_unit, i.unit, ''))) IN ('pcs','pack','botol','kotak','dus','karton','kg','gram','liter','ml','kaleng','pouch','sachet','ikat','buah','butir','galon','karung','tray','box')
            THEN lower(btrim(COALESCE(i.operational_unit, i.display_unit, i.unit, ''))) ELSE 'pcs' END),
    'updatedAt', m.updated_at, 'updatedBy', m.updated_by_name)
  FROM pos.inventory i
  LEFT JOIN pos.inventory_manual_stock m ON m.inventory_source_id = i.source_id
  LEFT JOIN pos.inventory_sku k ON k.inventory_source_id = i.source_id
  WHERE i.source_id = p_id AND NOT EXISTS (SELECT 1 FROM pos.inventory_archive a WHERE a.inventory_source_id = i.source_id);
$f$;

-- Pilihan bahan untuk sebuah teks. sure = satu-satunya yang namanya persis / alias terkonfirmasi.
CREATE OR REPLACE FUNCTION public.receipt_stock_match(p_text text, p_limit int DEFAULT 4) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog' AS $f$
DECLARE
  v text := pos.receipt_norm(p_text);
  v_sure text;
  v_n int;
  v_options jsonb;
BEGIN
  IF v = '' THEN RETURN jsonb_build_object('sure', NULL, 'options', '[]'::jsonb); END IF;
  SELECT a.inventory_source_id INTO v_sure FROM pos.receipt_item_aliases a
   WHERE a.alias_norm = v AND NOT EXISTS (SELECT 1 FROM pos.inventory_archive r WHERE r.inventory_source_id = a.inventory_source_id)
     AND EXISTS (SELECT 1 FROM pos.inventory i WHERE i.source_id = a.inventory_source_id);
  IF v_sure IS NULL THEN
    SELECT count(*), min(i.source_id) INTO v_n, v_sure FROM pos.inventory i
     WHERE NOT EXISTS (SELECT 1 FROM pos.inventory_archive r WHERE r.inventory_source_id = i.source_id)
       AND v IN (pos.receipt_norm(i.ingredient_name), pos.receipt_norm(i.ingredient_name || ' ' || COALESCE(i.default_brand_name, '')));
    IF v_n <> 1 THEN v_sure := NULL; END IF;
  END IF;

  WITH base AS (
    SELECT i.source_id, pos.receipt_norm(i.ingredient_name) AS n,
           pos.receipt_norm(i.ingredient_name || ' ' || COALESCE(i.default_brand_name, '') || ' ' ||
             COALESCE((SELECT string_agg(x, ' ') FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(i.aliases) = 'array' THEN i.aliases ELSE '[]'::jsonb END) x), '')) AS hay
      FROM pos.inventory i
     WHERE NOT EXISTS (SELECT 1 FROM pos.inventory_archive r WHERE r.inventory_source_id = i.source_id)
  ), scored AS (
    SELECT b.source_id, b.n,
      greatest(
        pos.receipt_similarity(v, b.n),
        COALESCE((SELECT avg(CASE WHEN position(' ' || t || ' ' IN ' ' || b.hay || ' ') > 0 THEN 1.0
                                  WHEN length(t) >= 4 AND position(t IN b.hay) > 0 THEN 0.7 ELSE 0 END)
                    FROM unnest(string_to_array(v, ' ')) t WHERE length(t) >= 3), 0)
      ) AS score
    FROM base b
  ), top AS (
    SELECT source_id, n, score FROM scored WHERE score >= 0.4 OR source_id = v_sure
     ORDER BY (source_id = v_sure) DESC NULLS LAST, score DESC, n LIMIT greatest(1, least(p_limit, 20))
  )
  SELECT COALESCE(jsonb_agg(pos.receipt_material(source_id) ORDER BY (source_id = v_sure) DESC NULLS LAST, score DESC, n), '[]'::jsonb)
    INTO v_options FROM top;
  RETURN jsonb_build_object('sure', v_sure, 'options', v_options);
END;
$f$;

CREATE OR REPLACE FUNCTION public.receipt_stock_item(p_link_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog' AS $f$
DECLARE
  l pos.expense_inventory_links%ROWTYPE;
  v_match jsonb; v_sel text; v_mat jsonb; v_unit text; v_add int; v_base int; v_raw text; v_runit text;
BEGIN
  SELECT * INTO l FROM pos.expense_inventory_links WHERE source_id = p_link_id AND queued_at IS NOT NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_raw := COALESCE(l.review->>'name', l.raw_name);
  v_match := public.receipt_stock_match(v_raw);
  v_sel := CASE WHEN l.status = 'confirmed' THEN l.inventory_source_id ELSE COALESCE(l.review->>'pick', v_match->>'sure') END;
  v_mat := pos.receipt_material(v_sel);
  v_runit := pos.receipt_unit(COALESCE(l.review->>'unit', l.unit));
  IF v_mat IS NOT NULL THEN
    v_unit := v_mat->>'unit';
    IF l.review ? 'add' THEN
      v_add := (l.review->>'add')::int;
    ELSIF l.quantity IS NOT NULL AND l.quantity > 0 AND l.quantity = trunc(l.quantity) THEN
      IF v_runit = v_unit THEN v_add := l.quantity::int;
      ELSIF v_runit = (v_mat->>'packUnit') AND (v_mat->>'packSize') IS NOT NULL THEN v_add := l.quantity::int * (v_mat->>'packSize')::int;
      END IF;
    END IF;
    v_base := CASE WHEN v_mat->>'quantity' IS NOT NULL THEN (v_mat->>'quantity')::int WHEN v_mat->>'status' = 'out' THEN 0 END;
  END IF;
  RETURN jsonb_build_object(
    'linkId', l.source_id, 'txId', l.financial_transaction_source_id, 'rawName', v_raw, 'receiptName', l.raw_name,
    'quantity', l.quantity, 'unit', v_runit, 'price', l.price, 'lineTotal', l.line_total, 'status', l.status,
    'merchant', (SELECT d.merchant_name FROM pos.expense_receipt_documents d WHERE d.financial_transaction_source_id = l.financial_transaction_source_id),
    'queuedAt', floor(extract(epoch FROM l.queued_at) * 1000)::bigint,
    'sure', v_match->>'sure', 'picked', l.review->>'pick', 'material', v_mat, 'options', v_match->'options',
    'add', v_add, 'base', v_base, 'result', l.review->'result', 'reviewedBy', l.reviewed_by);
END;
$f$;

CREATE OR REPLACE FUNCTION public.receipt_stock_queue(p_tx_id text DEFAULT NULL, p_limit int DEFAULT 20) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog' AS $f$
  WITH q AS (
    SELECT source_id, status, queued_at, expense_item_key FROM pos.expense_inventory_links
     WHERE queued_at IS NOT NULL
       AND CASE WHEN p_tx_id IS NULL THEN status = 'pending' ELSE financial_transaction_source_id = p_tx_id END
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM q),
    'pending', (SELECT count(*) FROM q WHERE status = 'pending'),
    'items', COALESCE((SELECT jsonb_agg(public.receipt_stock_item(s.source_id) ORDER BY s.queued_at DESC, length(s.expense_item_key), s.expense_item_key)
                         FROM (SELECT * FROM q ORDER BY queued_at DESC, length(expense_item_key), expense_item_key LIMIT greatest(1, least(p_limit, 60))) s), '[]'::jsonb));
$f$;

CREATE OR REPLACE FUNCTION public.receipt_stock_is_lead(p_user_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog' AS $f$
  SELECT EXISTS (SELECT 1 FROM public.yumi_users u JOIN public.yumi_roles r ON r.source_id = u.role_source_id
                  WHERE u.source_id = p_user_id AND u.is_active
                    AND lower(btrim(r.name)) IN ('owner', 'admin', 'manager', 'supervisor', 'supervisor / purchasing'));
$f$;

CREATE OR REPLACE FUNCTION public.receipt_stock_action(
  p_link_id text, p_action text, p_input jsonb, p_actor_id text, p_actor_name text, p_lead boolean DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog' AS $f$
DECLARE
  l pos.expense_inventory_links%ROWTYPE;
  v_lead boolean := COALESCE(p_lead, public.receipt_stock_is_lead(p_actor_id));
  v_actor text := COALESCE(NULLIF(btrim(COALESCE(p_actor_name, '')), ''), 'Petugas');
  v_in jsonb := COALESCE(p_input, '{}'::jsonb);
  v_item jsonb; v_mat jsonb; v_id text; v_name text; v_brand text; v_unit text; v_saved jsonb; v_save jsonb;
  v_total int; v_before jsonb; v_undo jsonb; v_alias text; v_prev_alias jsonb; v_price numeric; v_now bigint;
BEGIN
  IF NULLIF(btrim(COALESCE(p_actor_id, '')), '') IS NULL THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Identitas petugas wajib ada'; END IF;
  SELECT * INTO l FROM pos.expense_inventory_links WHERE source_id = p_link_id AND queued_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Item struk tidak ditemukan'; END IF;
  v_now := floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint;
  IF p_action IN ('pick', 'rename', 'new_material', 'edit_material') AND NOT v_lead THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Hanya Supervisor atau Manager';
  END IF;
  IF p_action <> 'undo' AND l.status <> 'pending' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Item ini sudah diproses';
  END IF;

  IF p_action = 'pick' THEN
    IF pos.receipt_material(v_in->>'inventoryId') IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Bahan tidak ditemukan atau sudah diarsipkan'; END IF;
    UPDATE pos.expense_inventory_links SET review = (review - 'add') || jsonb_build_object('pick', v_in->>'inventoryId'), updated_at = now() WHERE source_id = p_link_id;

  ELSIF p_action = 'qty' THEN
    IF COALESCE(v_in->>'add', '') !~ '^\d{1,6}$' OR (v_in->>'add')::int < 1 THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Jumlah masuk harus angka bulat minimal 1'; END IF;
    UPDATE pos.expense_inventory_links SET review = review || jsonb_build_object('add', (v_in->>'add')::int), updated_at = now() WHERE source_id = p_link_id;

  ELSIF p_action = 'rename' THEN
    v_name := btrim(COALESCE(v_in->>'name', ''));
    IF char_length(v_name) < 2 OR char_length(v_name) > 120 THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Nama item 2 sampai 120 huruf'; END IF;
    UPDATE pos.expense_inventory_links SET review = (review - 'pick' - 'add') || jsonb_build_object('name', v_name), updated_at = now() WHERE source_id = p_link_id;

  ELSIF p_action = 'edit_material' THEN
    v_item := public.receipt_stock_item(p_link_id);
    IF v_item->'material' IS NULL OR jsonb_typeof(v_item->'material') <> 'object' THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Pilih bahan dulu'; END IF;
    v_id := v_item->'material'->>'inventoryId';
    PERFORM public.inventory_item_update(v_in || jsonb_build_object('inventoryId', v_id), p_actor_id, v_actor);
    UPDATE pos.expense_inventory_links SET review = (review - 'add') || jsonb_build_object('pick', v_id), updated_at = now() WHERE source_id = p_link_id;

  ELSIF p_action = 'new_material' THEN
    v_name := btrim(regexp_replace(COALESCE(v_in->>'name', ''), '\s+', ' ', 'g'));
    v_brand := NULLIF(btrim(COALESCE(v_in->>'brand', '')), '');
    v_unit := pos.receipt_unit(v_in->>'unit');
    IF char_length(v_name) < 2 THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Nama bahan minimal 2 huruf'; END IF;
    IF v_brand IS NOT NULL AND EXISTS (SELECT 1 FROM pos.inventory i WHERE lower(btrim(i.ingredient_name)) = lower(v_name)) THEN
      v_name := v_name || ' (' || v_brand || ')';
    END IF;
    v_saved := public.manual_stock_create(v_name, v_unit, p_actor_id, v_actor);
    v_id := v_saved->>'inventoryId';
    PERFORM public.inventory_item_update(jsonb_build_object('inventoryId', v_id, 'brand', COALESCE(v_brand, '')), p_actor_id, v_actor);
    UPDATE pos.expense_inventory_links SET review = (review - 'add') || jsonb_build_object('pick', v_id), updated_at = now() WHERE source_id = p_link_id;

  ELSIF p_action = 'confirm' THEN
    v_item := public.receipt_stock_item(p_link_id);
    v_mat := v_item->'material';
    IF v_mat IS NULL OR jsonb_typeof(v_mat) <> 'object' THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Pilih bahan dulu'; END IF;
    v_id := v_mat->>'inventoryId';
    -- Kunci stok bahan supaya dua konfirmasi bersamaan tidak saling menimpa.
    PERFORM 1 FROM pos.inventory WHERE source_id = v_id FOR UPDATE;
    v_item := public.receipt_stock_item(p_link_id);
    v_mat := v_item->'material';
    v_before := (SELECT jsonb_build_object('mode', mode, 'status', status, 'quantity', quantity, 'unit', unit) FROM pos.inventory_manual_stock WHERE inventory_source_id = v_id);
    v_save := jsonb_build_object('inventoryId', v_id, 'unit', v_mat->>'unit', 'note', left('Struk: ' || l.raw_name, 500));
    IF v_in ? 'total' THEN
      IF COALESCE(v_in->>'total', '') !~ '^\d{1,7}$' THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Sisa total harus angka bulat'; END IF;
      v_total := (v_in->>'total')::int;
      v_save := v_save || jsonb_build_object('mode', 'count', 'quantity', v_total);
    ELSIF COALESCE((v_in->>'markOnly')::boolean, false) THEN
      IF v_mat->>'quantity' IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Bahan ini dihitung angka, isi jumlahnya'; END IF;
      v_save := v_save || jsonb_build_object('mode', 'availability', 'status', 'available');
    ELSE
      IF v_item->>'add' IS NULL THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Jumlah masuk belum jelas, isi dulu'; END IF;
      IF v_item->>'base' IS NULL THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Sisa sebelumnya belum diketahui, isi sisa total'; END IF;
      v_total := (v_item->>'base')::int + (v_item->>'add')::int;
      v_save := v_save || jsonb_build_object('mode', 'count', 'quantity', v_total);
    END IF;
    v_saved := public.manual_stock_save(v_save, p_actor_id, v_actor);

    v_undo := jsonb_build_object('before', v_before, 'updatedAt', v_saved->'updatedAt', 'inventoryId', v_id);
    -- Belajar hanya dari pilihan yang dibuat Supervisor/Manager.
    IF l.review ? 'pick' THEN
      v_alias := pos.receipt_norm(COALESCE(l.review->>'name', l.raw_name));
      IF v_alias <> '' THEN
        v_prev_alias := (SELECT to_jsonb(a) FROM pos.receipt_item_aliases a WHERE a.alias_norm = v_alias);
        INSERT INTO pos.receipt_item_aliases (alias_norm, inventory_source_id, raw_name, confirmed_by)
        VALUES (v_alias, v_id, l.raw_name, v_actor)
        ON CONFLICT (alias_norm) DO UPDATE SET inventory_source_id = EXCLUDED.inventory_source_id, confirmed_by = EXCLUDED.confirmed_by, confirmed_at = now();
        v_undo := v_undo || jsonb_build_object('alias', v_alias, 'prevAlias', v_prev_alias);
      END IF;
    END IF;
    -- Harga beli terakhir diperbarui hanya bila satuan struk sama persis dengan satuan beli.
    IF COALESCE(l.price, 0) > 0 THEN
      SELECT last_buy_price INTO v_price FROM pos.inventory_sku
       WHERE inventory_source_id = v_id AND pos.receipt_unit(purchase_unit) = pos.receipt_unit(COALESCE(l.review->>'unit', l.unit));
      IF FOUND THEN
        UPDATE pos.inventory_sku SET last_buy_price = l.price, updated_at = now() WHERE inventory_source_id = v_id;
        v_undo := v_undo || jsonb_build_object('priceSet', true, 'prevPrice', v_price);
      END IF;
    END IF;
    UPDATE pos.expense_inventory_links
       SET status = 'confirmed', inventory_source_id = v_id, match_method = CASE WHEN review ? 'pick' THEN 'manual' ELSE 'exact' END,
           reviewed_by = v_actor, reviewed_at = v_now,
           review = review || jsonb_build_object('undo', v_undo, 'byId', p_actor_id,
             'result', jsonb_build_object('quantity', v_saved->'quantity', 'unit', v_saved->'unit', 'before', v_before->'quantity', 'name', v_saved->'name')),
           updated_at = now()
     WHERE source_id = p_link_id;

  ELSIF p_action = 'ignore' THEN
    UPDATE pos.expense_inventory_links SET status = 'ignored', reviewed_by = v_actor, reviewed_at = v_now,
           review = review || jsonb_build_object('byId', p_actor_id), updated_at = now() WHERE source_id = p_link_id;

  ELSIF p_action = 'undo' THEN
    IF l.status NOT IN ('confirmed', 'ignored') THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Tidak ada yang bisa diurungkan'; END IF;
    IF NOT v_lead AND l.review->>'byId' IS DISTINCT FROM p_actor_id THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Hanya yang memproses, Supervisor, atau Manager'; END IF;
    IF l.status = 'confirmed' THEN
      v_undo := l.review->'undo';
      v_id := v_undo->>'inventoryId';
      v_before := v_undo->'before';
      IF NOT EXISTS (SELECT 1 FROM pos.inventory_manual_stock WHERE inventory_source_id = v_id AND updated_at = (v_undo->>'updatedAt')::bigint) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Stok sudah diubah lagi setelah ini. Koreksi lewat hitung stok.';
      END IF;
      IF v_before IS NULL OR jsonb_typeof(v_before) <> 'object' THEN
        v_save := jsonb_build_object('inventoryId', v_id, 'mode', 'availability', 'status', 'unknown');
      ELSE
        v_save := v_before || jsonb_build_object('inventoryId', v_id);
      END IF;
      PERFORM public.manual_stock_save(v_save || jsonb_build_object('note', 'Urungkan struk'), p_actor_id, v_actor);
      IF v_undo ? 'alias' THEN
        IF jsonb_typeof(v_undo->'prevAlias') = 'object' THEN
          UPDATE pos.receipt_item_aliases SET inventory_source_id = v_undo->'prevAlias'->>'inventory_source_id' WHERE alias_norm = v_undo->>'alias';
        ELSE
          DELETE FROM pos.receipt_item_aliases WHERE alias_norm = v_undo->>'alias';
        END IF;
      END IF;
      IF v_undo ? 'priceSet' THEN UPDATE pos.inventory_sku SET last_buy_price = (v_undo->>'prevPrice')::numeric WHERE inventory_source_id = v_id; END IF;
    END IF;
    UPDATE pos.expense_inventory_links SET status = 'pending', inventory_source_id = NULL, reviewed_by = NULL, reviewed_at = NULL,
           review = review - 'undo' - 'result' - 'byId', updated_at = now() WHERE source_id = p_link_id;
  ELSE
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Aksi tidak dikenal';
  END IF;
  RETURN public.receipt_stock_item(p_link_id);
END;
$f$;

-- Koreksi nama toko pada transaksi, dokumen struk, dan salinan Pengeluaran Manager.
CREATE OR REPLACE FUNCTION public.receipt_set_merchant(p_tx_id text, p_merchant text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog' AS $f$
DECLARE v text := btrim(COALESCE(p_merchant, ''));
BEGIN
  IF char_length(v) < 2 OR char_length(v) > 120 THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Nama toko 2 sampai 120 huruf'; END IF;
  UPDATE pos.financial_transactions SET merchant = v WHERE source_id = p_tx_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Transaksi tidak ditemukan'; END IF;
  UPDATE pos.expense_receipt_documents SET merchant_name = v WHERE financial_transaction_source_id = p_tx_id;
  UPDATE public.mgr_expense_drafts SET merchant = v WHERE finance_source_id = p_tx_id;
  RETURN jsonb_build_object('merchant', v);
END;
$f$;

CREATE OR REPLACE FUNCTION public.receipt_stock_overview() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog' AS $f$
  SELECT jsonb_build_object(
    'pending', (SELECT count(*) FROM pos.expense_inventory_links WHERE queued_at IS NOT NULL AND status = 'pending'),
    'out', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', i.ingredient_name, 'brand', NULLIF(btrim(i.default_brand_name), '')) ORDER BY i.ingredient_name)
              FROM pos.inventory i JOIN pos.inventory_manual_stock m ON m.inventory_source_id = i.source_id
             WHERE m.status = 'out' AND NOT EXISTS (SELECT 1 FROM pos.inventory_archive a WHERE a.inventory_source_id = i.source_id)), '[]'::jsonb));
$f$;

DO $g$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY[
    'public.receipt_stock_match(text,int)', 'public.receipt_stock_item(text)', 'public.receipt_stock_queue(text,int)',
    'public.receipt_stock_is_lead(text)', 'public.receipt_stock_action(text,text,jsonb,text,text,boolean)',
    'public.receipt_set_merchant(text,text)', 'public.receipt_stock_overview()']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', s);
  END LOOP;
END $g$;

NOTIFY pgrst, 'reload schema';
COMMIT;
