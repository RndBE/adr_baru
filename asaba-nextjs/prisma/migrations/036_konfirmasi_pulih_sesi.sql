-- Konfirmasi pulih terpisah dari konfirmasi naik.
--
-- Permintaan lapangan 1 Des 2026: alarm Waspada baru berbunyi sesudah 3 running
-- beruntun di atas ambang, tapi pulih cukup 2 running beruntun di bawah ambang.
-- Sampai migrasi ini satu angka (konfirmasi_sesi) dipakai untuk keduanya.
-- Lihat src/lib/aturan-konfirmasi-sesi.ts (pemicuKonfirmasi, nilaiTurun).
--
-- Dijalankan dengan tangan seperti migrasi lain (bukan Prisma Migrate).

ALTER TABLE t_site
  ADD COLUMN konfirmasi_pulih_sesi INT NOT NULL DEFAULT 2 AFTER konfirmasi_sesi;

-- Perilaku site lain tidak berubah: pulih memakai angka yang sama dengan naik.
UPDATE t_site SET konfirmasi_pulih_sesi = konfirmasi_sesi;

-- Kolam BPP 1-4: naik 3 running, pulih 2 running.
UPDATE t_site SET konfirmasi_sesi = 3, konfirmasi_pulih_sesi = 2 WHERE slug = 'kolam_bpp';
