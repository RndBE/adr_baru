-- R0 per prisma (diminta 30 Nov 2026).
--
-- Sebelumnya titik nol pergeseran hanya satu untuk seluruh site: tembakan tiap
-- prisma di sesi bertanda log_kontrol.r0 = 1. Prisma yang gagal ditembak di
-- sesi itu, atau ditambahkan sesudahnya, tidak punya titik nol sama sekali.
--
-- Baris di sini menggantikan R0 site untuk SATU prisma, untuk SELURUH riwayat
-- prisma itu (sama perilakunya dengan R0 site, hanya untuk satu prisma):
-- tembakan `id_rts` jadi titik nolnya. Beda dengan acuan_prisma (migrasi 025,
-- Perbarui arah bidik) yang hanya berlaku untuk sesi SESUDAH tembakannya.
--
-- Yang berlaku: baris dengan dicabut IS NULL, paling banyak satu per prisma
-- (dijaga kode, src/lib/r0-prisma.ts). Baris lama tidak dihapus, hanya diberi
-- `dicabut`, supaya jejak siapa mengganti apa tetap ada. Mengganti R0 site
-- mencabut semua R0 prisma site itu.
--
-- Semua kolom waktu jam dinding WIB. Dijalankan dengan tangan seperti migrasi
-- lain (bukan Prisma Migrate).

CREATE TABLE IF NOT EXISTS r0_prisma (
  id INT NOT NULL AUTO_INCREMENT,
  site VARCHAR(50) NOT NULL,
  id_prisma VARCHAR(20) NOT NULL,
  -- rts.id tembakan yang jadi titik nol, dan sesinya (log_kontrol.id_log).
  id_rts INT NOT NULL,
  id_log VARCHAR(20) NOT NULL,
  -- Pergeseran tembakan itu terhadap titik nol sebelumnya: yang dibuang.
  geser_dibuang_mm DOUBLE NULL,
  alasan VARCHAR(255) NULL,
  ditetapkan DATETIME NOT NULL,
  oleh VARCHAR(100) NULL,
  dicabut DATETIME NULL,
  dicabut_oleh VARCHAR(100) NULL,
  PRIMARY KEY (id),
  KEY r0_prisma_site_idx (site, id_prisma),
  KEY r0_prisma_log_idx (id_log)
);
