-- Prisma dinonaktifkan sementara dari website.
--
-- Diminta 29 Nov 2026: prisma yang tertutup kegiatan (alat berat, timbunan,
-- orang) atau sedang dirawat tetap ditembak RTS — firmware belum bisa
-- melewati slot — tetapi hasilnya tidak boleh memicu alarm, sirene, atau
-- WhatsApp. Selama rentang [mulai, sampai) — atau sampai diakhiri lebih cepat —
-- prisma itu diabaikan penilaian siklus. Datanya tetap tersimpan di rts.
-- Lihat src/lib/prisma-nonaktif.ts.
--
-- Dijalankan dengan tangan seperti migrasi lain (bukan Prisma Migrate).

CREATE TABLE IF NOT EXISTS prisma_nonaktif (
  id            INT          NOT NULL AUTO_INCREMENT,
  site          VARCHAR(50)  NOT NULL,
  id_prisma     VARCHAR(20)  NOT NULL,
  -- Jam dinding WIB, sama dengan kolom waktu lain.
  mulai         DATETIME     NOT NULL,
  sampai        DATETIME     NOT NULL,
  alasan        VARCHAR(200) NOT NULL,
  oleh          VARCHAR(100) NULL,
  -- Diaktifkan lagi sebelum `sampai`.
  diakhiri      DATETIME     NULL,
  diakhiri_oleh VARCHAR(100) NULL,
  PRIMARY KEY (id),
  KEY prisma_nonaktif_site_idx (site, id_prisma, mulai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
