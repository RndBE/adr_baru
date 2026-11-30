-- Pesan WhatsApp tahap 3.
--
-- Dokumen "Permintaan website: pembagian grup WhatsApp EWS" (29 Nov 2026):
--   - Tembakan gagal per running ke grup Teknis (bisa dimatikan).
--   - Ringkasan geoteknik ke grup Geotek, bawaan 06:00 dan 18:00.
--   - Kesehatan alat (Teknis) dan ringkasan harian (Office), bawaan 07:00.
--   - Batas baterai rendah untuk ringkasan harian, bawaan 11,8 V.
-- Jam kosong = laporan itu mati. Lihat src/lib/laporan-wa.ts.
--
-- Dijalankan dengan tangan seperti migrasi lain (bukan Prisma Migrate).

ALTER TABLE t_site
  ADD COLUMN kabar_gagal_siklus   TINYINT(1)   NOT NULL DEFAULT 1             AFTER gangguan_menit,
  ADD COLUMN jam_ringkasan_geotek VARCHAR(40)  NOT NULL DEFAULT '06:00,18:00' AFTER kabar_gagal_siklus,
  ADD COLUMN jam_laporan_harian   VARCHAR(40)  NOT NULL DEFAULT '07:00'       AFTER jam_ringkasan_geotek,
  ADD COLUMN batas_baterai_v      DECIMAL(4,1) NOT NULL DEFAULT 11.8          AFTER jam_laporan_harian;

-- Satu baris per laporan terjadwal yang sudah diproses: kunci klaim supaya
-- tiap jadwal dikirim sekali, sekaligus catatan hasilnya.
CREATE TABLE IF NOT EXISTS laporan_wa (
  id      INT          NOT NULL AUTO_INCREMENT,
  site    VARCHAR(50)  NOT NULL,
  -- geotek | kesehatan | harian
  jenis   VARCHAR(20)  NOT NULL,
  -- Jam jadwal (jam dinding WIB), mis. 2026-11-30 06:00:00.
  periode DATETIME     NOT NULL,
  hasil   VARCHAR(255) NOT NULL DEFAULT 'diproses',
  dibuat  DATETIME     NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY laporan_wa_site_jenis_periode (site, jenis, periode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
