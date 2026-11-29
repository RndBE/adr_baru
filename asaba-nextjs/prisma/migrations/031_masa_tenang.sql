-- Masa tenang sirene sesudah kejadian yang sudah dikonfirmasi.
--
-- Diminta 29 Nov 2026 di uji Kolam BPP: DF5 naik-turun di sekitar ambang
-- Waspadanya, dan tiap kali naik lagi sesudah sempat pulih, sirene, lampu, dan
-- suara website menyala lagi untuk hal yang sudah dikonfirmasi. Dalam masa
-- tenang ini, kejadian baru dengan prisma yang sama dan tingkat yang tidak lebih
-- tinggi dibuka tanpa bunyi (tetap tampil, tetap ke WhatsApp, tetap menunggu
-- konfirmasi). Lihat src/lib/aturan-masa-tenang.ts.
--
-- 0 = mati (perilaku sebelumnya). Bawaan 180 menit.
--
-- Dijalankan dengan tangan seperti migrasi lain (bukan Prisma Migrate).

ALTER TABLE t_site
  ADD COLUMN masa_tenang_menit INT NOT NULL DEFAULT 180 AFTER senyap_malam_menit;
