-- Verifikasi lapangan per prisma.
--
-- Satu kejadian alarm site bisa memuat prisma yang bergeser sungguhan dan
-- prisma yang palsu: kejadian kolam_bpp 1 Des 2026 00:01 memuat tujuh prisma,
-- sebagian benar, sebagian palsu. Sebelumnya hanya ada satu hasil (kolom
-- `hasil` di kejadian_alarm) untuk semuanya. Diminta 2 Des 2026.
--
-- Satu baris = hasil cek satu prisma dalam satu kejadian. Baris yang berlaku
-- adalah yang `batal` NULL, paling banyak satu per (kejadian, prisma):
--   - diubah lewat "Ubah verifikasi": baris lama batal = waktu ubah,
--     alasan_batal = 'diubah', lalu baris baru ditulis;
--   - prisma itu naik/bergeser lagi sesudah konfirmasi: batal = waktu siklus,
--     alasan_batal = 'naik' — prisma itu saja yang harus dicek ulang.
--
-- Kolom diverifikasi/diverifikasi_oleh/hasil/penyebab di kejadian_alarm tetap
-- ada dan sekarang menjadi RINGKASAN: terisi bila semua prisma yang terlibat
-- sudah diverifikasi (hasil = benar bila ada satu yang benar). Kejadian lama
-- yang tidak punya baris di sini tetap memakai kolom itu apa adanya.
--
-- Semua waktu jam dinding WIB. Dijalankan dengan tangan seperti migrasi lain
-- (bukan Prisma Migrate). Lihat src/lib/aturan-verifikasi-prisma.ts.

CREATE TABLE IF NOT EXISTS verifikasi_prisma (
  id INT NOT NULL AUTO_INCREMENT,
  id_kejadian INT NOT NULL,
  site VARCHAR(50) NOT NULL,
  id_prisma VARCHAR(20) NOT NULL,
  hasil VARCHAR(10) NOT NULL,
  penyebab VARCHAR(50) NULL,
  catatan TEXT NULL,
  diverifikasi DATETIME NOT NULL,
  diverifikasi_oleh VARCHAR(100) NULL,
  batal DATETIME NULL,
  alasan_batal VARCHAR(20) NULL,
  PRIMARY KEY (id),
  KEY verifikasi_prisma_kejadian_idx (id_kejadian, id_prisma)
);
