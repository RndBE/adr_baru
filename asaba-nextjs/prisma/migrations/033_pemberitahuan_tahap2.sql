-- Pemberitahuan WhatsApp tahap 2.
--
-- Dokumen "Permintaan website: pembagian grup WhatsApp EWS" (29 Nov 2026):
--   - Naik ke Siaga/Awas langsung di siklus itu, tanpa menunggu konfirmasi
--     beberapa sesi (Waspada tetap menunggu). Lihat aturan-konfirmasi-sesi.ts.
--   - Pengingat alarm yang belum dikonfirmasi: Awas tiap 15 menit, Siaga tiap
--     30 menit. 0 = mati.
--   - Pemantauan terganggu: tidak ada data dari logger selama N menit. NULL =
--     mati; kolam_bpp dinyalakan 30 menit.
-- Lihat src/lib/aturan-pemberitahuan.ts.
--
-- Dijalankan dengan tangan seperti migrasi lain (bukan Prisma Migrate).

ALTER TABLE t_site
  ADD COLUMN siaga_awas_langsung   TINYINT(1) NOT NULL DEFAULT 1  AFTER masa_tenang_menit,
  ADD COLUMN pengingat_awas_menit  INT        NOT NULL DEFAULT 15 AFTER siaga_awas_langsung,
  ADD COLUMN pengingat_siaga_menit INT        NOT NULL DEFAULT 30 AFTER pengingat_awas_menit,
  ADD COLUMN gangguan_menit        INT        NULL     DEFAULT NULL AFTER pengingat_siaga_menit;

UPDATE t_site SET gangguan_menit = 30 WHERE slug = 'kolam_bpp';

-- Pengingat terakhir yang dikirim untuk kejadian ini (jam dinding WIB).
ALTER TABLE kejadian_alarm
  ADD COLUMN pengingat_terakhir DATETIME NULL AFTER berbunyi_sejak;

CREATE TABLE IF NOT EXISTS gangguan_pemantauan (
  id            INT          NOT NULL AUTO_INCREMENT,
  site          VARCHAR(50)  NOT NULL,
  id_logger     VARCHAR(15)  NOT NULL,
  -- Data terakhir yang masuk sebelum gangguan (temp_rts.waktu, jam logger).
  data_terakhir DATETIME     NOT NULL,
  -- Saat gangguan terdeteksi (jam dinding WIB server).
  mulai         DATETIME     NOT NULL,
  -- Hasil kiriman kabar gangguan, untuk ditelusuri.
  kabar         VARCHAR(255) NULL,
  -- Data pertama yang masuk lagi. NULL = gangguan masih berlangsung.
  pulih         DATETIME     NULL,
  kabar_pulih   VARCHAR(255) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY gangguan_pemantauan_site_data (site, data_terakhir),
  KEY gangguan_pemantauan_site_pulih (site, pulih)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
