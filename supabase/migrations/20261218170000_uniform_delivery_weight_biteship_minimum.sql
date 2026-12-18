-- Samakan berat delivery semua produk ke berat standar Biteship.
--
-- Tool cek ongkir Biteship memakai 1000 gram (1 kg) sebagai berat standar/minimal,
-- dan seluruh produk katalog ini memang di bawah 1 kg. Menyeragamkan berat ke 1000 gram
-- membuat tarif kurir konsisten dan tidak bergantung pada estimasi berat per produk.
update pos.products
set delivery_weight_grams = 1000,
    delivery_weight_source = 'biteship_minimum_1000g';
