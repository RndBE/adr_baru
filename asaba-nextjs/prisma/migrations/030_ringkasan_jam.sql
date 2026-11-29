-- Ringkasan per jam ke grup WhatsApp hasil penembakan.
--
-- Diminta 29 Nov 2026: tiap jam, hitung berapa running yang bacaan tiap prisma
-- di atas ambang Waspada, dan kirim ke grup "Summary Hasil Penembakan (ADR)"
-- (WHATSAPP_TO_PENEMBAKAN) bila ada. Lihat src/lib/ringkasan-jam.ts.
--
-- Satu baris per (site, jam). Pelaksananya dipanggil cron tiap menit; baris
-- ini yang memastikan satu jam hanya diproses sekali — INSERT IGNORE pada
-- kunci unik lebih dulu, baru dihitung dan dikirim.
--
-- Dijalankan dengan tangan seperti migrasi lain (bukan Prisma Migrate).

CREATE TABLE IF NOT EXISTS ringkasan_jam (
  id             INT          NOT NULL AUTO_INCREMENT,
  site           VARCHAR(50)  NOT NULL,
  -- Awal jam yang diringkas, jam dinding WIB.
  jam            DATETIME     NOT NULL,
  jumlah_running INT          NOT NULL DEFAULT 0,
  -- Jumlah prisma yang sedikitnya sekali di atas ambang Waspada.
  jumlah_prisma  INT          NOT NULL DEFAULT 0,
  -- 'diproses', 'dikirim', 'tidak-perlu' (semua di bawah ambang), 'gagal'.
  hasil          VARCHAR(20)  NOT NULL DEFAULT 'diproses',
  galat          VARCHAR(255) NULL,
  dibuat         DATETIME     NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY ringkasan_jam_site_jam (site, jam)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
