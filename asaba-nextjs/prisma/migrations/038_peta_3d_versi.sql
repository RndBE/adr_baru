-- Versi peta Visualisasi 3D (ortofoto + relief) yang diunggah admin dari web.
--
-- Diminta 2 Des 2026: user mengganti ortofoto (ECW) dan kontur (DXF) sendiri
-- lewat Master Data → Peta 3D, tanpa deploy. Aset hasil olahan disimpan di luar
-- folder aplikasi (PETA_3D_DIR, lihat src/lib/peta-3d-server.ts) dan dilayani
-- lewat /api/peta-3d/berkas/<nama>; yang dipakai penampil tetap kolom
-- t_site.basemap_* (migrasi 014 dan 017) — kolom itu diisi saat "Pasang".
--
-- status:
--   proses      sedang diolah
--   draf        siap dipratinjau, belum dipasang
--   terpasang   yang sekarang dipakai t_site (paling banyak satu per site)
--   arsip       pernah terpasang, bisa dikembalikan
--   gagal       olahan gagal (lihat `galat`)
--   dibatalkan  draf yang dibuang; berkasnya sudah dihapus
--
-- Semua waktu jam dinding WIB. Dijalankan dengan tangan seperti migrasi lain.

CREATE TABLE IF NOT EXISTS peta_3d_versi (
  id INT NOT NULL AUTO_INCREMENT,
  site VARCHAR(50) NOT NULL,
  status VARCHAR(12) NOT NULL,
  dibuat DATETIME NOT NULL,
  dibuat_oleh VARCHAR(100) NULL,
  dipasang DATETIME NULL,
  dipasang_oleh VARCHAR(100) NULL,
  sumber_ortofoto VARCHAR(255) NULL,
  sumber_kontur VARCHAR(255) NULL,
  basemap_url VARCHAR(255) NULL,
  basemap_nodata_url VARCHAR(255) NULL,
  basemap_min_e DOUBLE NULL,
  basemap_max_e DOUBLE NULL,
  basemap_min_n DOUBLE NULL,
  basemap_max_n DOUBLE NULL,
  basemap_dem_url VARCHAR(255) NULL,
  basemap_dem_min_z DOUBLE NULL,
  basemap_dem_max_z DOUBLE NULL,
  laporan TEXT NULL,
  galat VARCHAR(500) NULL,
  PRIMARY KEY (id),
  KEY peta_3d_versi_site_idx (site, id)
);

-- Versi pertama tiap site = peta yang sekarang terpasang (aset lama di
-- public/basemap), supaya bisa dikembalikan sesudah diganti.
INSERT INTO peta_3d_versi (
  site, status, dibuat, dibuat_oleh, dipasang, dipasang_oleh, sumber_ortofoto, sumber_kontur,
  basemap_url, basemap_nodata_url, basemap_min_e, basemap_max_e, basemap_min_n, basemap_max_n,
  basemap_dem_url, basemap_dem_min_z, basemap_dem_max_z
)
SELECT s.slug, 'terpasang', NOW(), 'migrasi 038', NOW(), 'migrasi 038',
       'aset awal (public/basemap)', IF(s.basemap_dem_url IS NULL, NULL, 'aset awal (public/basemap)'),
       s.basemap_url, s.basemap_nodata_url, s.basemap_min_e, s.basemap_max_e, s.basemap_min_n, s.basemap_max_n,
       s.basemap_dem_url, s.basemap_dem_min_z, s.basemap_dem_max_z
FROM t_site s
WHERE s.basemap_url IS NOT NULL
  -- CONVERT: tabel baru bisa ber-collation lain dari t_site (MySQL 8 lokal vs
  -- MariaDB produksi); keduanya diseragamkan ke collation bawaan utf8mb4.
  AND NOT EXISTS (
    SELECT 1 FROM peta_3d_versi v WHERE CONVERT(v.site USING utf8mb4) = CONVERT(s.slug USING utf8mb4)
  );
