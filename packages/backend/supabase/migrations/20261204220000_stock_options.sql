-- Opsi dropdown brand & satuan yang bisa ditambah dan diedit dari aplikasi.
BEGIN;
CREATE TABLE IF NOT EXISTS pos.stock_options (
  kind text NOT NULL CHECK (kind IN ('brand', 'unit')),
  value text NOT NULL,
  builtin boolean NOT NULL DEFAULT false,
  PRIMARY KEY (kind, value)
);
ALTER TABLE pos.stock_options ENABLE ROW LEVEL SECURITY;
INSERT INTO pos.stock_options (kind, value, builtin)
SELECT 'unit', u, true FROM unnest(ARRAY['pcs','pack','botol','kotak','dus','karton','kg','gram','liter','ml','kaleng','pouch','sachet','ikat','buah','butir','galon','karung','tray','box']) u
ON CONFLICT DO NOTHING;

-- Daftar satuan yang dikunci di fungsi lama diganti dengan isi tabel.
ALTER TABLE pos.inventory_manual_stock DROP CONSTRAINT IF EXISTS inventory_manual_stock_unit_check;
DO $g$
DECLARE r record; d text; n text;
BEGIN
  FOR r IN SELECT p.oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
            WHERE (s.nspname, p.proname) IN (('public','manual_stock_save'), ('public','manual_stock_snapshot'), ('public','manual_stock_create'), ('public','shift_opname_items'), ('pos','receipt_material'))
  LOOP
    d := pg_get_functiondef(r.oid);
    n := regexp_replace(d, '\(''pcs'',\s*''pack''[^()]*''box''\)', '(SELECT so.value FROM pos.stock_options so WHERE so.kind = ''unit'')', 'g');
    IF n = d AND d !~ 'stock_options' THEN RAISE EXCEPTION 'daftar satuan tidak ditemukan di %', r.oid::regprocedure; END IF;
    EXECUTE n;
  END LOOP;
END $g$;

CREATE OR REPLACE FUNCTION public.stock_options() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog' AS $f$
  WITH live AS (
    SELECT i.source_id, NULLIF(btrim(i.default_brand_name), '') AS brand, m.unit, k.stock_unit, k.count_pack_unit
      FROM pos.inventory i
      LEFT JOIN pos.inventory_manual_stock m ON m.inventory_source_id = i.source_id
      LEFT JOIN pos.inventory_sku k ON k.inventory_source_id = i.source_id
     WHERE NOT EXISTS (SELECT 1 FROM pos.inventory_archive a WHERE a.inventory_source_id = i.source_id)
  ), brands AS (
    SELECT v, sum(c)::int AS c FROM (
      SELECT brand AS v, count(*) AS c FROM live WHERE brand IS NOT NULL GROUP BY brand
      UNION ALL SELECT value, 0 FROM pos.stock_options WHERE kind = 'brand') x GROUP BY v
  )
  SELECT jsonb_build_object(
    'brands', COALESCE((SELECT jsonb_agg(jsonb_build_object('value', v, 'count', c, 'builtin', false) ORDER BY lower(v)) FROM brands), '[]'::jsonb),
    'units', (SELECT jsonb_agg(jsonb_build_object('value', o.value, 'builtin', o.builtin,
                'count', (SELECT count(*) FROM live l WHERE o.value IN (l.unit, l.stock_unit, l.count_pack_unit))) ORDER BY o.builtin DESC, o.value)
              FROM pos.stock_options o WHERE o.kind = 'unit'));
$f$;

-- p_old NULL = tambah; p_new kosong = hapus (hanya yang tidak dipakai); keduanya = ganti nama.
CREATE OR REPLACE FUNCTION public.stock_option_save(p_kind text, p_old text, p_new text, p_actor_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pos', 'public', 'pg_catalog' AS $f$
DECLARE
  v_old text := NULLIF(btrim(COALESCE(p_old, '')), '');
  v_new text := NULLIF(btrim(regexp_replace(COALESCE(p_new, ''), '\s+', ' ', 'g')), '');
  v_used int;
BEGIN
  IF p_kind NOT IN ('brand', 'unit') OR (v_old IS NULL AND v_new IS NULL) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Pilihan tidak valid'; END IF;
  IF p_kind = 'unit' THEN
    v_new := lower(v_new);
    IF v_new IS NOT NULL AND v_new !~ '^[a-z][a-z0-9]{0,9}$' THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Satuan: satu kata, huruf atau angka, maksimal 10'; END IF;
    IF v_old IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos.stock_options WHERE kind = 'unit' AND value = v_old AND NOT builtin) THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Satuan bawaan tidak bisa diubah';
    END IF;
    SELECT count(*) INTO v_used FROM (
      SELECT inventory_source_id FROM pos.inventory_manual_stock WHERE unit = v_old
      UNION SELECT inventory_source_id FROM pos.inventory_sku WHERE v_old IN (stock_unit, count_pack_unit)) x;
  ELSE
    IF char_length(COALESCE(v_new, '')) > 60 THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Nama brand maksimal 60 huruf'; END IF;
    SELECT count(*) INTO v_used FROM pos.inventory WHERE btrim(default_brand_name) = v_old;
  END IF;
  IF v_new IS NOT NULL AND v_new IS DISTINCT FROM v_old AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(public.stock_options()->(p_kind || 's')) o
       WHERE lower(o->>'value') = lower(v_new) AND lower(o->>'value') IS DISTINCT FROM lower(v_old)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Pilihan itu sudah ada';
  END IF;

  IF v_new IS NULL THEN
    IF v_used > 0 THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Masih dipakai ' || v_used || ' bahan'; END IF;
    DELETE FROM pos.stock_options WHERE kind = p_kind AND value = v_old AND NOT builtin;
  ELSIF v_old IS NULL THEN
    INSERT INTO pos.stock_options (kind, value) VALUES (p_kind, v_new) ON CONFLICT DO NOTHING;
  ELSE
    IF p_kind = 'brand' THEN
      IF EXISTS (SELECT 1 FROM pos.inventory a JOIN pos.inventory b ON a.source_id <> b.source_id AND lower(btrim(a.ingredient_name)) = lower(btrim(b.ingredient_name))
                  WHERE btrim(a.default_brand_name) = v_old AND lower(btrim(b.default_brand_name)) = lower(v_new)) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Akan ada dua bahan dengan nama dan brand sama';
      END IF;
      PERFORM set_config('yumi.allow_inventory_catalog_write', 'on', true);
      UPDATE pos.inventory SET default_brand_name = v_new WHERE btrim(default_brand_name) = v_old;
      PERFORM set_config('yumi.allow_inventory_catalog_write', 'off', true);
      DELETE FROM pos.stock_options WHERE kind = 'brand' AND value = v_old;
      INSERT INTO pos.stock_options (kind, value) VALUES ('brand', v_new) ON CONFLICT DO NOTHING;
    ELSE
      UPDATE pos.stock_options SET value = v_new WHERE kind = 'unit' AND value = v_old;
      UPDATE pos.inventory_manual_stock SET unit = v_new WHERE unit = v_old;
      UPDATE pos.inventory_sku SET stock_unit = CASE WHEN stock_unit = v_old THEN v_new ELSE stock_unit END,
             count_pack_unit = CASE WHEN count_pack_unit = v_old THEN v_new ELSE count_pack_unit END, updated_at = now()
       WHERE v_old IN (stock_unit, count_pack_unit);
    END IF;
    INSERT INTO pos.inventory_catalog_update_log (inventory_source_id, ingredient_name, action, detail, source)
    VALUES ('-', v_new, 'material_updated', jsonb_build_object('by', p_actor_name, 'option', p_kind, 'from', v_old, 'to', v_new, 'affected', v_used), 'stock-option');
  END IF;
  RETURN public.stock_options();
END;
$f$;
REVOKE ALL ON FUNCTION public.stock_options() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.stock_options() TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.stock_option_save(text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stock_option_save(text,text,text,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
