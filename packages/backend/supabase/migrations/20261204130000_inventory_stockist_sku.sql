-- Format stok baru (SKU + kategori stockist) dari struk belanja November 2026.
-- ADITIF & idempoten. Tidak mengubah kolom/view/trigger pos.inventory yang ada,
-- tidak menyentuh quantity, resep, riwayat stok, atau mode stok manual.
-- Hanya: tabel kategori + tabel SKU (metadata), view baca, RPC baca, RPC tulis
-- (service_role), dan menambah bahan baru yang belum ada di katalog (qty 0).
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
SELECT set_config('yumi.allow_manual_material_create', 'on', true);
SELECT set_config('yumi.allow_inventory_catalog_write', 'on', true);

CREATE TABLE IF NOT EXISTS pos.inventory_stock_categories (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z]{3}$'),
  name text NOT NULL UNIQUE,
  sort_order int NOT NULL
);
INSERT INTO pos.inventory_stock_categories (code, name, sort_order) VALUES
  ('DGN','Daging & Ayam',1),
  ('TLR','Telur & Olahan Nabati',2),
  ('SYR','Sayur & Buah',3),
  ('FRZ','Frozen',4),
  ('BMB','Bumbu & Rempah',5),
  ('POK','Bahan Pokok',6),
  ('MNY','Minyak & Lemak',7),
  ('SAU','Saus & Kecap',8),
  ('SSU','Susu & Krim',9),
  ('KPI','Kopi & Teh',10),
  ('MNM','Sirup & Minuman',11),
  ('KMS','Kemasan',12),
  ('BRS','Kebersihan',13),
  ('OPR','Operasional',14)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS pos.inventory_sku (
  inventory_source_id text PRIMARY KEY REFERENCES pos.inventory(source_id) ON DELETE CASCADE,
  sku text NOT NULL UNIQUE CHECK (sku ~ '^[A-Z]{3}-[0-9]{3,}$'),
  category_code text NOT NULL REFERENCES pos.inventory_stock_categories(code),
  stock_unit text,
  purchase_unit text,
  purchase_pack_size numeric CHECK (purchase_pack_size IS NULL OR purchase_pack_size > 0),
  last_buy_price numeric CHECK (last_buy_price IS NULL OR last_buy_price >= 0),
  main_supplier text,
  avg_weekly numeric,
  min_stock integer CHECK (min_stock IS NULL OR min_stock >= 0),
  verification text NOT NULL DEFAULT 'BELUM' CHECK (verification IN ('OK','CEK','BELUM')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE pos.inventory_stock_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.inventory_sku ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inventory_stock_categories_read ON pos.inventory_stock_categories;
CREATE POLICY inventory_stock_categories_read ON pos.inventory_stock_categories FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS inventory_sku_read ON pos.inventory_sku;
CREATE POLICY inventory_sku_read ON pos.inventory_sku FOR SELECT TO anon, authenticated USING (true);
GRANT SELECT ON pos.inventory_stock_categories, pos.inventory_sku TO anon, authenticated;
GRANT ALL ON pos.inventory_stock_categories, pos.inventory_sku TO service_role;

-- Penetapan SKU otomatis: [KODE KATEGORI]-[urut 3 digit], hanya untuk bahan yang belum punya SKU.
CREATE OR REPLACE FUNCTION pos.assign_missing_inventory_skus()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pos','public','pg_catalog'
AS $$
DECLARE r record; n int := 0; nxt int; v_code text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('pos.inventory_sku'));
  FOR r IN
    SELECT i.source_id, i.ingredient_name, i.category
    FROM pos.inventory i LEFT JOIN pos.inventory_sku s ON s.inventory_source_id = i.source_id
    WHERE s.inventory_source_id IS NULL ORDER BY lower(i.ingredient_name), i.source_id
  LOOP
    v_code := CASE r.category WHEN 'bar' THEN 'MNM' WHEN 'packaging' THEN 'KMS' WHEN 'cleaning' THEN 'BRS' WHEN 'other' THEN 'OPR' ELSE 'BMB' END;
    SELECT COALESCE(max(substr(sku,5)::int),0)+1 INTO nxt FROM pos.inventory_sku WHERE category_code = v_code;
    INSERT INTO pos.inventory_sku (inventory_source_id, sku, category_code) VALUES (r.source_id, v_code||'-'||lpad(nxt::text,3,'0'), v_code);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION pos.assign_missing_inventory_skus() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pos.assign_missing_inventory_skus() TO service_role;

-- Seed (nama, kategori, sat.stok, sat.beli, isi, harga, supplier, avg/mgg, verifikasi, catatan, baru?, area)
CREATE TEMP TABLE _sku_seed (
  name text, cat_name text, stock_unit text, purchase_unit text, pack numeric, price numeric,
  supplier text, avg_weekly numeric, verification text, note text, is_new boolean, area text
) ON COMMIT DROP;
INSERT INTO _sku_seed VALUES
  ('Sendok Garpu','Kemasan','pack','pack',1.0,4500.0,'Toko Merpati',1.46,'OK','Excel: Sendok Garpu / Spork.',false,'other'),
  ('Lemon Tea Max Tea','Kopi & Teh','pak','pak',1.0,44500.0,'Toko Merpati',0.73,'OK','Excel: Lemon Tea Max Tea.',false,'bar'),
  ('Matcha Powder','Kopi & Teh','kg','pack 1kg',1.0,242000.0,'Toko Merpati',0.98,'OK','Excel: Matcha Powder Dripp 1kg.',false,'bar'),
  ('Baterai ABC','Operasional','pack','pack',1.0,5000.0,'-',0.24,'OK','Excel: Baterai.',false,'other'),
  ('Ubi Cilembu','Sayur & Buah','buah','buah',1.0,4867.0,'-',25.61,'OK','Excel: Ubi Cilembu. 15 buah per beli (~Rp4-5rb/buah).',false,'kitchen'),
  ('Selada (Ibu Teti Pasar)','Sayur & Buah','ikat','ikat',1.0,3667.0,'Toko Azam',11.46,'OK','Excel: Selada. Hanya baris harga <Rp10rb/ikat dihitung.',false,'kitchen'),
  ('Jeruk Limau','Sayur & Buah','kg','kg',1.0,48000.0,'Toko Azam',0.18,'OK','Excel: Jeruk Limau.',false,'kitchen'),
  ('Cabe Domba','Sayur & Buah','kg','kg',1.0,72000.0,'Toko Azam',0.12,'CEK','Excel: Cabe Domba. 1 baris nota satuan/qty tidak jelas.',false,'kitchen'),
  ('Kemangi Segar','Sayur & Buah','ikat','ikat',1.0,2000.0,'Toko Azam',5.85,'OK','Excel: Kemangi Segar. Rp2.000 per ikat.',false,'kitchen'),
  ('Timun','Sayur & Buah','kg','kg',1.0,10000.0,'Toko Azam',3.66,'OK','Excel: Timun. Harga Rp10-14rb -> diasumsikan per kg.',false,'kitchen'),
  ('Gula Pasir Putih','Bahan Pokok','kg','kg',1.0,20000.0,'Toko Azam',1.71,'OK','Excel: Gula Pasir. Harga Rp20rb = per kg.',false,'kitchen'),
  ('Gula Aren','Bahan Pokok','kg','kg',1.0,50000.0,'Toko Azam',0.73,'OK','Excel: Gula Aren. Rp50-70rb/kg.',false,'kitchen'),
  ('Freshmilk Greenfield','Susu & Krim','liter','karton',12.0,250000.0,'Toko Merpati',17.56,'CEK','Excel: Susu UHT Greenfield (karton). Nota tulis Fn/FM GF/BF/EF/EP semua Rp250rb/karton. Isi 12 L = asumsi, VERIFIKASI.',false,'bar'),
  ('Sunquick Lemon','Sirup & Minuman','botol','botol',1.0,34000.0,'Toko Merpati',0.73,'OK','Excel: Sunquick Lemon. Nota "Sq lemon".',false,'bar'),
  ('Sprite','Sirup & Minuman','botol','botol',1.0,9500.0,'Toko Merpati',0.49,'OK','Excel: Sprite 1L.',false,'bar'),
  ('Telur Ayam','Telur & Olahan Nabati','butir','butir',1.0,57000.0,'-',14.88,'OK','Excel: Telur Ayam. Nota: 30 butir per beli.',false,'kitchen'),
  ('Sapi Cincang 200gr','Daging & Ayam','gram','pack 200g',200.0,30000.0,'Kedai Fresh Mama Ina',1951.22,'OK','Excel: Sapi Cincang 200g.',false,'kitchen'),
  ('Ayam Cincang','Daging & Ayam','gram','pack 200g',200.0,14800.0,'Kedai Fresh Mama Ina',1951.22,'OK','Excel: Ayam Cincang 200g.',false,'kitchen'),
  ('Bernardi Horeca Sosis','Daging & Ayam','kg','pack 1kg',1.0,73000.0,'Frozen.ind Dokar',1.46,'OK','Excel: Sosis Sapi Bernardi Horeca 1kg.',false,'kitchen'),
  ('Mix Vegetable','Frozen','kg','pack 1kg',1.0,60000.0,'Frozen.ind Dokar',0.73,'OK','Excel: Mixed Vegetables Golden Farm 1kg.',false,'kitchen'),
  ('Ekonomi Pencuci Piring','Kebersihan','pouch','pouch',1.0,3050.0,'Yogya Mitra Batik',0.73,'OK','Excel: Ekonomi Pencuci Piring 1500ml.',false,'cleaning'),
  ('Bawang Putih Bubuk Desaku 100g','Bumbu & Rempah','pcs','pcs',1.0,47600.0,'Yogya Mitra Batik',1.95,'CEK','Excel: Bawang Putih Bubuk Desaku 100g. Qty dihitung dari total/Rp23.800. 2 baris nota satuan/qty tidak jelas.',false,'kitchen'),
  ('Thyme','Bumbu & Rempah','pcs','pcs',1.0,11500.0,'Yogya Mitra Batik',0.24,'OK','Excel: Thyme YOA 24g.',false,'kitchen'),
  ('Multi Tisu','Kebersihan','pack','pack',1.0,51900.0,'Yogya Mitra Batik',1.22,'OK','Excel: Multi Tisu 1000g.',false,'cleaning'),
  ('Kecap Asin ABC','Saus & Kecap','botol','botol 131ml',1.0,23800.0,'Yogya Mitra Batik',1.71,'OK','Excel: Kecap Asin ABC 131ml.',false,'kitchen'),
  ('Roti Tawar Gandum','Bahan Pokok','pcs','pcs',1.0,16500.0,'Yogya Mitra Batik',1.71,'OK','Excel: Roti Tawar Gandum.',false,'kitchen'),
  ('Bakso','Daging & Ayam','pack','pack',1.0,6000.0,'-',1.22,'OK','Excel: Bakso. Satuan nota tidak jelas (pack/kantong).',false,'kitchen'),
  ('Kulit Pangsit (Cap Jempol)','Telur & Olahan Nabati','pack','pack',1.0,6000.0,'-',1.46,'OK','Excel: Kulit Pangsit.',false,'kitchen'),
  ('Bawang Putih','Sayur & Buah','kg','kg',1.0,40000.0,'-',1.71,'OK','Excel: Bawang Putih. Harga Rp34-40rb/kg -> qty nota = kg.',false,'kitchen'),
  ('Bawang Merah','Sayur & Buah','kg','kg',1.0,34000.0,'-',0.24,'OK','Excel: Bawang Merah.',false,'kitchen'),
  ('Kemiri','Bumbu & Rempah','kg','kg',1.0,52000.0,'-',0.12,'OK','Excel: Kemiri (Muncang).',false,'kitchen'),
  ('Cabe Keriting Merah','Sayur & Buah','kg','kg',1.0,80000.0,'-',0.06,'OK','Excel: Cabe Merah Keriting.',false,'kitchen'),
  ('Ebi (500gr)','Daging & Ayam','gram','ons (100g)',100.0,10000.0,'-',48.78,'OK','Excel: Ebi.',false,'kitchen'),
  ('Kentang','Sayur & Buah','kg','pack 2,5kg',2.5,79000.0,'Toko Merpati',4.27,'OK','Excel: Kentang (pack 2,5kg).',false,'kitchen'),
  ('Kecap Anggur','Saus & Kecap','botol','botol',1.0,20800.0,'Toko Merpati',2.2,'OK','Excel: Kecap Anggur.',false,'kitchen'),
  ('Margarin Simas 200g','Minyak & Lemak','pack','pack 200g',1.0,12500.0,'Toko Merpati',2.93,'OK','Excel: Margarin Simas 200g. Nota tulis Simas/Cimas/Smas (harga sama Rp12.500).',false,'kitchen'),
  ('Kecap Ikan Djoe Hoa 620ml','Saus & Kecap','botol','botol',1.0,59000.0,'Toko Merpati',0.73,'OK','Excel: Kecap Ikan Dju Ho. Nota "Juho" = Dju Ho.',false,'kitchen'),
  ('Minyak Goreng','Minyak & Lemak','liter','liter',1.0,42000.0,'Toko Merpati',1.46,'OK','Excel: Minyak Goreng (merk tidak tercatat). Baris Rp42rb/2L dianggap pouch 2L (qty x2).',false,'kitchen'),
  ('Bikin Yamin','Bumbu & Rempah','pcs','pcs',1.0,30000.0,'-',0.73,'OK','Excel: Bikin Yamin (bumbu).',false,'kitchen'),
  ('Minyak Goreng Rose Brand 2L','Minyak & Lemak','liter','pouch 2L',2.0,42950.0,'Yogya Mitra Batik',1.95,'OK','Excel: Minyak Goreng Rose Brand 2L.',false,'kitchen'),
  ('C1000 Apple','Sirup & Minuman','botol','botol',1.0,10425.0,'Yogya Mitra Batik',2.2,'OK','Excel: You C1000 Apple 140ml.',false,'bar'),
  ('Schweppes Soda','Sirup & Minuman','kaleng','kaleng',1.0,6100.0,'Yogya Mitra Batik',1.95,'OK','Excel: Schweppes Soda Water 250ml.',false,'bar'),
  ('Cleo','Sirup & Minuman','dus','dus',1.0,40000.0,'-',0.73,'OK','Excel: Air Mineral Cleo. Nota: CLEO 500 Rp40rb (ukuran/isi tidak jelas).',false,'bar'),
  ('Sirup Green Apple Top 100','Sirup & Minuman','botol','botol',1.0,105000.0,'Toko Merpati',0.49,'OK','Excel: Sirup Green Apple (Top 100 / Tofico).',false,'bar'),
  ('Minyak Wijen','Minyak & Lemak','botol','botol',1.0,41000.0,'Toko Merpati',0.73,'OK','Excel: Minyak Wijen.',false,'kitchen'),
  ('Barbeque Sauce','Saus & Kecap','botol','botol',1.0,34000.0,'Toko Merpati',1.46,'OK','Excel: Saus BBQ Del Monte.',false,'kitchen'),
  ('Beras','Bahan Pokok','kg','kg',1.0,15000.0,'Toko Beras Padasuk',14.63,'OK','Excel: Beras. Varian: DT, IR, S13 (Padasuk/Pulen). Nota "13 SXB" dibaca S13.',false,'kitchen'),
  ('Saus Sambel (Del Monte)','Saus & Kecap','botol','botol',1.0,23700.0,'Toko Merpati',0.49,'OK','Excel: Saus Sambal Extra Hot Del Monte (botol).',false,'kitchen'),
  ('Gas 3 Kg','Operasional','tabung','tabung/kaleng',1.0,20000.0,'-',0.98,'OK','Excel: Gas (portable / 3kg). Nota tulis "Gas / Gas Portebel", Rp20rb per unit.',false,'other'),
  ('Lifebuoy Pencuci Piring','Kebersihan','pouch','pouch',1.0,19400.0,'Yogya Mitra Batik',0.49,'OK','Excel: Lifebuoy Pencuci Piring 1500ml.',false,'cleaning'),
  ('SKM Carnation','Susu & Krim','kaleng','kaleng',1.0,28000.0,'-',1.46,'OK','Excel: SKM Carnation 1kg.',false,'bar'),
  ('Coklat Powder','Kopi & Teh','kg','pack 1kg',1.0,152000.0,'Toko Merpati',0.49,'OK','Excel: Coklat Powder Dripp 1kg.',false,'bar'),
  ('Panir Mix','Bahan Pokok','kg','kg',1.0,28000.0,'Toko Merpati',0.73,'OK','Excel: Tepung Roti / Panir Mix.',false,'kitchen'),
  ('Frisianflag Coconut Delight','Susu & Krim','karton','karton',1.0,223000.0,'Toko Merpati',0.49,'OK','Excel: Susu Kelapa Frisian Flag Coconut Delight. Rp223rb/karton.',false,'bar'),
  ('Cabe Rawit','Sayur & Buah','kg','kg',1.0,6000.0,'Toko Azam',0.13,'OK','Excel: Cabe Rawit (Cengek).',false,'kitchen'),
  ('Peach Tea Max Tea','Kopi & Teh','pak','pak',1.0,50000.0,'-',0.24,'OK','Excel: Peach Tea Max Tea. Nota "Paket peach tea".',false,'bar'),
  ('Cling','Kebersihan','pcs','pcs',1.0,800.0,'Yogya Mitra Batik',0.49,'OK','Excel: Cling Pembersih Kaca 400ml.',false,'cleaning'),
  ('Lada Hitam Bubuk','Bumbu & Rempah','pcs','pcs',1.0,61950.0,'Yogya Mitra Batik',0.24,'OK','Excel: Lada Hitam Bubuk YOA 35g.',false,'kitchen'),
  ('Arabica Beans','Kopi & Teh','kg','kg',1.0,265000.0,'Snack Pandanwangi',0.98,'OK','Excel: Kopi Arabika Kintamani Bali (beans).',false,'bar'),
  ('Bawang Daun','Sayur & Buah','kg','kg',1.0,23000.0,'Toko Azam',0.98,'OK','Excel: Bawang Daun. Satuan nota campur (kg/ikat).',false,'kitchen'),
  ('Tepung Jagung','Bahan Pokok','kg','kg',1.0,20000.0,'Toko Azam',0.3,'OK','Excel: Maizena.',false,'kitchen'),
  ('Saus Tomat (Del Monte)','Saus & Kecap','botol','botol',1.0,17200.0,'Toko Merpati',0.24,'OK','Excel: Saus Tomat Del Monte.',false,'kitchen'),
  ('Kecap Inggris Asia Harum','Saus & Kecap','botol','botol',1.0,68000.0,'Toko Merpati',0.49,'OK','Excel: Kecap Inggris Harum Sedap.',false,'kitchen'),
  ('Apple Juice','Sirup & Minuman','pcs','pcs',1.0,29000.0,'Toko Merpati',0.73,'OK','Excel: Jus Apel Jungle.',false,'bar'),
  ('Saus Tiram Panda','Saus & Kecap','botol','botol',1.0,53000.0,'Toko Merpati',0.49,'OK','Excel: Saus Tiram Panda (botol).',false,'kitchen'),
  ('Bawang Goreng','Bumbu & Rempah','pack','pack',1.0,54000.0,'Toko Azam',0.49,'OK','Excel: Bawang Goreng. Rp54rb per pack (ukuran tidak tercatat).',false,'kitchen'),
  ('Cabe Kering','Bumbu & Rempah','kg','kg',1.0,70000.0,'Toko Azam',0.24,'OK','Excel: Cabe Kering.',false,'kitchen'),
  ('Bawang Bombai','Sayur & Buah','kg','kg',1.0,34000.0,'Toko Azam',0.3,'OK','Excel: Bawang Bombay.',false,'kitchen'),
  ('Angkak','Bumbu & Rempah','kg','kg',1.0,90000.0,'-',0.24,'OK','Excel: Angkak.',false,'kitchen'),
  ('Tongcai','Bumbu & Rempah','pack','pack 250g',1.0,8000.0,'-',0.73,'OK','Excel: Tongcai 250g.',false,'kitchen'),
  ('Minyak Goreng VIPCO 2L','Minyak & Lemak','liter','pouch 2L',2.0,42950.0,'Yogya Mitra Batik',1.46,'OK','Excel: Minyak Goreng VIPCO 2L.',false,'kitchen'),
  ('Margarine (Filma)','Minyak & Lemak','pack','pack 200g',1.0,6000.0,'Yogya Mitra Batik',2.2,'OK','Excel: Margarin Filma 200g.',false,'kitchen'),
  ('Butter','Minyak & Lemak','pack','pack 200g',1.0,58250.0,'Yogya Mitra Batik',0.24,'OK','Excel: Butter Orchid Unsalted 200g.',false,'kitchen'),
  ('Kecap Manis','Saus & Kecap','botol','botol',1.0,18500.0,'Toko Merpati',0.0,'CEK','Excel: Kecap Manis (Bango). Satuan nota "g" tidak jelas. 2 baris nota satuan/qty tidak jelas.',false,'kitchen'),
  ('Kentang Shoestring','Frozen','kg','pack 2kg',2.0,65000.0,'Frozen.ind Dokar',1.46,'OK','Excel: Kentang Shoestring Idaho 2kg.',false,'kitchen'),
  ('Telor Omega (Happy Egg)','Telur & Olahan Nabati','butir','butir',1.0,1900.0,'-',21.95,'OK','Excel: Telur Omega (Happy Egg). Nota: 30 butir per beli.',false,'kitchen'),
  ('Beans Robusta','Kopi & Teh','kg','kg',1.0,162500.0,'Disura Tentram',0.49,'OK','Excel: Kopi Robusta Temanggung (beans).',false,'bar'),
  ('Sosis (Salam)','Daging & Ayam','pack','pack',1.0,29500.0,'Frozen.ind Dokar',1.22,'OK','Excel: Sosis Bakar Salam 550g (isi 13).',false,'kitchen'),
  ('Kaldu Jamur','Bumbu & Rempah','pack','pack',1.0,35000.0,'Toko Kelontong',0.49,'OK','Excel: Kaldu Jamur.',false,'kitchen'),
  ('Kayu Manis','Bumbu & Rempah','pack','pack',1.0,25000.0,'Toko Kelontong',0.24,'OK','Excel: Kayu Manis Batang.',false,'kitchen'),
  ('Tempe','Telur & Olahan Nabati','pack','pack',1.0,18000.0,'Toko Kelontong',0.0,'CEK','Excel: Tempe. Satuan/qty tidak jelas di nota (Rp18.000). 1 baris nota satuan/qty tidak jelas.',false,'kitchen'),
  ('Oregano','Bumbu & Rempah','pcs','pcs',1.0,34900.0,'Yogya Mitra Batik',0.24,'OK','Excel: Oregano YOA 20g. Hanya baris Rp34.900 (baris Rp4.600 = noise OCR).',false,'kitchen'),
  ('Vanili Bubuk (Koepoe)','Bumbu & Rempah','pcs','pcs',1.0,NULL,'Yogya Mitra Batik',0.0,'CEK','Excel: Vanili Bubuk Koepoe. Nota harga Rp0. 1 baris nota satuan/qty tidak jelas.',false,'kitchen'),
  ('Kerupuk','Bahan Pokok','kg','kg',1.0,26000.0,'-',0.24,'OK','Excel: Kerupuk Oren.',false,'kitchen'),
  ('Es Batu','Sirup & Minuman','kg','kg',1.0,30000.0,'T-Ice',0.0,'CEK','Excel: Es Batu Kristal. Qty 0,5 satuan tidak jelas. 1 baris nota satuan/qty tidak jelas.',false,'bar'),
  ('Garam','Bahan Pokok','pack','pack',1.0,6000.0,'-',0.0,'CEK','Excel: Garam. Satuan di nota "g" tidak masuk akal (Rp6.000). 1 baris nota satuan/qty tidak jelas.',false,'kitchen'),
  ('Gold Label (jenis perlu konfirmasi)','Kopi & Teh','pack','pack',1.0,58500.0,'Toko Merpati',4.39,'OK','Tulisan nota "Gold label/Rich Gold" Rp58.500, belum terverifikasi produknya.',true,'bar'),
  ('Trash Bag 80x120','Kemasan','pack','pack',1.0,22500.0,'Toko Merpati',0.24,'OK',NULL,true,'packaging'),
  ('Kertas Thermal Silver','Operasional','pack','pack',1.0,27000.0,'Toko Merpati',0.98,'OK',NULL,true,'other'),
  ('Ayam Potong Kang Ayam (kode nota BLP/ELP/BYP)','Daging & Ayam','kg','kg',1.0,43000.0,'Kang Ayam Parahyangan',24.39,'CEK','Tulisan nota "Blp. gram/Elp/Byp 115-120gr" tidak terbaca jelas. Qty diasumsikan kg. KONFIRMASI potongan (paha/dada/filet).',true,'kitchen'),
  ('Paper Bowl 500ml','Kemasan','pack','pack',1.0,15000.0,'Toko Merpati',0.98,'OK',NULL,true,'packaging'),
  ('Tutup Paper Bowl 500ml','Kemasan','pack','pack',1.0,8500.0,'Toko Merpati',0.98,'OK',NULL,true,'packaging'),
  ('Air Mineral (Aminis, merk perlu konfirmasi)','Sirup & Minuman','dus','dus',1.0,23000.0,'-',0.24,'OK',NULL,true,'bar'),
  ('Saus Sambal Extra Hot Del Monte (sachet)','Saus & Kecap','pack','pack',1.0,7000.0,'Toko Merpati',2.2,'OK',NULL,true,'kitchen'),
  ('Wrapping','Kemasan','pcs','roll',1.0,16500.0,'Toko Merpati',0.49,'OK',NULL,true,'packaging'),
  ('SOS Karbol Pine 700ml','Kebersihan','botol','botol',1.0,3945.0,'Yogya Mitra Batik',0.24,'OK',NULL,true,'cleaning'),
  ('Sikat Toilet','Kebersihan','pcs','pcs',1.0,9300.0,'Yogya Mitra Batik',0.49,'OK',NULL,true,'cleaning'),
  ('Lime','Sayur & Buah','kg','kg',1.0,40000.0,'Toko Azam',0.12,'OK',NULL,true,'kitchen'),
  ('Kresek Idola 15 (pack 100 lembar)','Kemasan','pack','pack',1.0,14000.0,'Toko Merpati',0.49,'OK',NULL,true,'packaging'),
  ('SOS Pembersih Lantai Lemon 1400ml','Kebersihan','botol','botol',1.0,19900.0,'Yogya Mitra Batik',0.24,'OK',NULL,true,'cleaning'),
  ('Saus Tiram Panda (kaleng)','Saus & Kecap','kaleng','kaleng',1.0,116500.0,'Toko Merpati',1.46,'OK',NULL,true,'kitchen'),
  ('Stella Pengharum 42g','Kebersihan','pcs','pcs',1.0,13100.0,'Yogya Mitra Batik',0.98,'OK',NULL,true,'cleaning'),
  ('Scotch-Brite Spons','Kebersihan','pcs','pcs',1.0,21900.0,'Yogya Mitra Batik',0.24,'OK',NULL,true,'cleaning'),
  ('Lem Tikus','Kebersihan','pcs','pcs',1.0,18000.0,'Indomaret',0.49,'OK',NULL,true,'cleaning'),
  ('Tahu','Telur & Olahan Nabati','pack','pack',1.0,28200.0,'Toko Kelontong',0.0,'CEK','Satuan/qty tidak jelas di nota (Rp28.200). 1 baris nota satuan/qty tidak jelas.',true,'kitchen'),
  ('Jamur Portobello','Sayur & Buah','pack','pack',1.0,30000.0,'Toko Kelontong',0.0,'CEK','Satuan tidak jelas. 1 baris nota satuan/qty tidak jelas.',true,'kitchen'),
  ('Sawi','Sayur & Buah','kg','kg',1.0,24800.0,'Toko Kelontong',0.0,'CEK','Rp24.800 tidak jelas qty/satuan. 1 baris nota satuan/qty tidak jelas.',true,'kitchen'),
  ('Kopi Arabika Argopuro FW 1kg (beans)','Kopi & Teh','kg','pack 1kg',1.0,275000.0,'-',0.24,'OK','Nota Rp285rb vs total Rp275rb.',true,'bar'),
  ('Pembersih Lantai Supersol Sereh 1,4L','Kebersihan','botol','botol',1.0,22950.0,'Yogya Mitra Batik',0.24,'OK',NULL,true,'cleaning'),
  ('Kayu Manis Bubuk Koepoe 35g','Bumbu & Rempah','pcs','pcs',1.0,23800.0,'Yogya Mitra Batik',0.49,'OK',NULL,true,'kitchen'),
  ('Trash Bag 90','Kemasan','pack','pack',1.0,22500.0,'Toko Merpati',0.24,'OK',NULL,true,'packaging'),
  ('Kanebo Sintetis','Kebersihan','pcs','pcs',1.0,20500.0,'Supermarket Plaza',0.24,'OK',NULL,true,'cleaning'),
  ('Sarung Tangan Karet Oranye','Kebersihan','pcs','pcs',1.0,24500.0,'Supermarket Plaza',0.98,'OK',NULL,true,'cleaning'),
  ('Porstex Kraft','Kemasan','pcs','pcs',1.0,21000.0,'Supermarket Plaza',0.24,'OK',NULL,true,'packaging'),
  ('Sarung Tangan Nitrile Black M/L','Kebersihan','box','box',1.0,75000.0,'Apotek Prima Mitra',0.24,'OK',NULL,true,'cleaning'),
  ('Air','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Air Galon','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Air Mineral','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Ayam Giling','Daging & Ayam',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Basil','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Basil Leaves','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Baso Sapi','Daging & Ayam',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Bawang Putih Bubuk (YOA)','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Beans Arabika Flores Bajawa FW','Kopi & Teh',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Bento Tupai 4 Sekat','Kemasan',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Big Cola','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Biji Wijen','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Botol 1 Liter','Kemasan',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Bumbu Kunci Mas','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Cabe Besar','Sayur & Buah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Caisim','Sayur & Buah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Cireng','Telur & Olahan Nabati',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Cream','Susu & Krim',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Cumi','Daging & Ayam',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Cup 12 PET','Kemasan',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Daging Ayam','Daging & Ayam',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Dark Soy Sauce','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Daun Surawung','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Delmonte Saus Cabe','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('French Fries Shoestring 2,5 Kg','Frozen',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Freshmilk Cimory 950ml','Susu & Krim',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Freshmilk Diamond','Susu & Krim',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Garlic Powder (Koepoe)','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Gula Pasir GKP 1kg','Bahan Pokok',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Gula Pasir Gula Vit 1kg','Bahan Pokok',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Gula Pasir Raja Gula 1kg','Bahan Pokok',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Hoisin Sauce','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Kamper Pedas (YOA)','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Kecap Ikan','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Kecap Inggis','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Kecap Inggris SNW 600ml','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Keju Cheddar Kraft 170g','Bahan Pokok',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Keju Mozarella 250g','Bahan Pokok',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Kemangi Instant','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Kikil Sapi','Daging & Ayam',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Kresek Piala 1 Cup','Kemasan',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Kresek Piala Uk 28 Putih','Kemasan',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Kulit Ayam','Daging & Ayam',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Lada Bubuk','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Le Mineral','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Mangandri','Operasional',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Mayonaise','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Mayones Maestro 1L','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Merica','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Micin','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Minyak Bawang Putih','Minyak & Lemak',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Minyak Bimoli','Minyak & Lemak',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Minyak Goreng Kunci Mas 2L','Minyak & Lemak',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Minyak Goreng Minyak Kita 2L','Minyak & Lemak',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Minyak Goreng Sania 2L','Minyak & Lemak',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Minyak Rizki','Minyak & Lemak',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Minyak Sunco','Minyak & Lemak',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Minyak Tropical 1L','Minyak & Lemak',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Nasi Ayam Chasiu Sauce','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Nasi Ayam Mentega Sauce','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Nasi Ayam Rempah Kemangi Sauce','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Nasi Goreng Sauce','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Nasi putih','Operasional',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Nasi Telor Omega Pontianak Sauce','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Ngohion','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Ongkir','Operasional',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Oyster Sauce (Lee Kum Kee)','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Paha Filet','Daging & Ayam',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Palm Sugar','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Paperbowl 650ml','Kemasan',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Paprika Powder','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Pasta Perisa Vanilla','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Patty Hamburg','Daging & Ayam',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Pelastik Piala','Kemasan',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Pisang','Sayur & Buah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Pulpy Orange','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Robusta Beans','Kopi & Teh',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Roko Mang Andre','Operasional',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Rosemary','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Roti (Bread Co)','Bahan Pokok',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Sampah','Operasional',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Sapi Cincang','Daging & Ayam',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Saus Inggris 620ML','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Saus Mustard (Maestro)','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Saus Tiram (Mahsuri)','Saus & Kecap',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Sedotan Steril Tekuk Hitam','Kemasan',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Sereh','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Single Origin Mango','Kopi & Teh',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Single Origin Strawberry','Kopi & Teh',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Sirup Elder','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Sirup Green Apple','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Sirup Green Apple Tofico','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Sirup Peach','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Soda Water Schweppes','Sirup & Minuman',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Soklin Lantai','Kebersihan',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Susu Coconut','Susu & Krim',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Susu Kental Manis','Susu & Krim',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Tepung Terigu','Bahan Pokok',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Tulang','Daging & Ayam',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Tutup Cup','Kemasan',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL),
  ('Yamin Base','Bumbu & Rempah',NULL,NULL,NULL,NULL,NULL,NULL,'BELUM',NULL,false,NULL);

-- 1) Tambah bahan baru (qty 0) hanya jika belum ada nama yang sama.
INSERT INTO pos.inventory (source_id, ingredient_name, unit, quantity, low_stock_threshold, display_unit, category, unit_status, creation_time, raw)
SELECT 'inv_sku_' || substr(md5(lower(btrim(s.name))), 1, 24), s.name, 'pcs', 0, 0, s.purchase_unit,
       COALESCE(s.area,'kitchen'), 'AMBIGUOUS', extract(epoch FROM now()) * 1000,
       jsonb_build_object('source','struk-november-2026-stockist','note',s.note)
FROM _sku_seed s
WHERE s.is_new AND NOT EXISTS (SELECT 1 FROM pos.inventory i WHERE lower(btrim(i.ingredient_name)) = lower(btrim(s.name)))
ON CONFLICT (source_id) DO NOTHING;

-- 2) Pasang kategori + data master (hanya baris yang belum punya SKU; tidak menimpa edit manual).
CREATE TEMP TABLE _sku_order ON COMMIT DROP AS
SELECT i.source_id, c.code, s.stock_unit, s.purchase_unit, s.pack, s.price, s.supplier, s.avg_weekly, s.verification, s.note,
       row_number() OVER (PARTITION BY c.code ORDER BY lower(i.ingredient_name), i.source_id) AS rn
FROM _sku_seed s
JOIN pos.inventory_stock_categories c ON c.name = s.cat_name
JOIN LATERAL (SELECT * FROM pos.inventory x WHERE lower(btrim(x.ingredient_name)) = lower(btrim(s.name)) ORDER BY x.source_id LIMIT 1) i ON true
WHERE NOT EXISTS (SELECT 1 FROM pos.inventory_sku k WHERE k.inventory_source_id = i.source_id);

INSERT INTO pos.inventory_sku (inventory_source_id, sku, category_code, stock_unit, purchase_unit, purchase_pack_size, last_buy_price, main_supplier, avg_weekly, verification, note)
SELECT o.source_id,
       o.code || '-' || lpad((o.rn + COALESCE((SELECT max(substr(k.sku,5)::int) FROM pos.inventory_sku k WHERE k.category_code = o.code),0))::text, 3, '0'),
       o.code, o.stock_unit, o.purchase_unit, o.pack, o.price, o.supplier, o.avg_weekly, o.verification, o.note
FROM _sku_order o
ON CONFLICT (inventory_source_id) DO NOTHING;

-- 3) Bahan lain yang tidak ada di seed (mis. dibuat setelah migrasi ini disusun) tetap dapat SKU.
SELECT pos.assign_missing_inventory_skus();

INSERT INTO pos.inventory_catalog_update_log (inventory_source_id, ingredient_name, action, detail)
SELECT i.source_id, i.ingredient_name, 'material_created', jsonb_build_object('source','stockist-sku-2026-12')
FROM pos.inventory i WHERE i.source_id LIKE 'inv_sku_%'
  AND NOT EXISTS (SELECT 1 FROM pos.inventory_catalog_update_log l WHERE l.inventory_source_id = i.source_id AND l.action = 'material_created');

-- Pembacaan untuk app (pola sama dengan manual_stock_snapshot; anon boleh baca).
CREATE OR REPLACE VIEW public.pos_inventory_stock_categories AS
  SELECT code, name, sort_order FROM pos.inventory_stock_categories;
GRANT SELECT ON public.pos_inventory_stock_categories TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.stockist_overview()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pos','public','pg_catalog'
AS $$
  SELECT jsonb_build_object(
    'categories', COALESCE((SELECT jsonb_agg(jsonb_build_object('code',c.code,'name',c.name) ORDER BY c.sort_order) FROM pos.inventory_stock_categories c),'[]'::jsonb),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'inventoryId', i.source_id, 'name', i.ingredient_name, 'sku', k.sku, 'categoryCode', k.category_code,
        'area', i.category, 'stockUnit', k.stock_unit, 'purchaseUnit', k.purchase_unit, 'packSize', k.purchase_pack_size,
        'lastBuyPrice', k.last_buy_price, 'pricePerStockUnit', CASE WHEN k.purchase_pack_size > 0 THEN round(k.last_buy_price / k.purchase_pack_size, 2) END,
        'supplier', k.main_supplier, 'avgWeekly', k.avg_weekly, 'minStock', k.min_stock,
        'verification', k.verification, 'note', k.note,
        'mode', COALESCE(m.mode,'availability'), 'status', COALESCE(m.status,'unknown'),
        'quantity', CASE WHEN COALESCE(m.mode,'availability') = 'count' THEN m.quantity END,
        'unit', COALESCE(NULLIF(btrim(m.unit),''),'pcs'), 'updatedAt', m.updated_at,
        'needsOrder', (COALESCE(m.status,'unknown') = 'out')
          OR (COALESCE(m.mode,'availability') = 'count' AND k.min_stock IS NOT NULL AND m.quantity IS NOT NULL AND m.quantity <= k.min_stock)
      ) ORDER BY c.sort_order, k.sku)
      FROM pos.inventory i
      JOIN pos.inventory_sku k ON k.inventory_source_id = i.source_id
      JOIN pos.inventory_stock_categories c ON c.code = k.category_code
      LEFT JOIN pos.inventory_manual_stock m ON m.inventory_source_id = i.source_id
    ),'[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.stockist_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.stockist_overview() TO anon, authenticated, service_role;

-- Tulis metadata (hanya service_role; dipanggil edge function admin-protected-read, izin inventory:manage).
CREATE OR REPLACE FUNCTION public.stockist_update_meta(p_input jsonb, p_actor_name text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pos','public','pg_catalog'
AS $$
DECLARE v_id text := NULLIF(btrim(COALESCE(p_input->>'inventoryId','')),''); v_cat text := NULLIF(btrim(COALESCE(p_input->>'categoryCode','')),'');
        v_min int; v_row pos.inventory_sku%ROWTYPE;
BEGIN
  IF v_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Bahan belum dipilih'; END IF;
  IF p_input ? 'minStock' AND p_input->>'minStock' IS NOT NULL AND btrim(p_input->>'minStock') <> '' THEN
    IF p_input->>'minStock' !~ '^[0-9]{1,6}$' THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Stok minimum harus bilangan bulat >= 0'; END IF;
    v_min := (p_input->>'minStock')::int;
  END IF;
  IF v_cat IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos.inventory_stock_categories WHERE code = v_cat) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Kategori tidak dikenal';
  END IF;
  UPDATE pos.inventory_sku SET
    min_stock = CASE WHEN p_input ? 'minStock' THEN v_min ELSE min_stock END,
    category_code = COALESCE(v_cat, category_code),
    verification = CASE WHEN p_input->>'verification' IN ('OK','CEK','BELUM') THEN p_input->>'verification' ELSE verification END,
    note = CASE WHEN p_input ? 'note' THEN left(NULLIF(btrim(p_input->>'note'),''),500) ELSE note END,
    updated_at = now()
  WHERE inventory_source_id = v_id RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='SKU bahan tidak ditemukan'; END IF;
  RETURN jsonb_build_object('inventoryId', v_row.inventory_source_id, 'sku', v_row.sku, 'categoryCode', v_row.category_code, 'minStock', v_row.min_stock);
END $$;
REVOKE ALL ON FUNCTION public.stockist_update_meta(jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stockist_update_meta(jsonb, text) TO service_role;
COMMIT;
