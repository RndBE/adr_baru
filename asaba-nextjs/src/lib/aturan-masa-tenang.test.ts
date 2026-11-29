/**
 * Masa tenang sirene sesudah kejadian yang sudah dikonfirmasi.
 * Jalankan: npx tsx src/lib/aturan-masa-tenang.test.ts
 *
 * Kasus 29 Nov 2026: DF5 (P4) kejadian #17 13.35 dikonfirmasi 13.36, pulih
 * 13.45; naik lagi 14.05 (#18) — sirene menyala lagi untuk hal yang sama.
 */
import { masaTenang, validasiMasaTenang, type KejadianSebelumnya } from "./aturan-masa-tenang";

let gagal = 0;
function cek(judul: string, dapat: unknown, harus: unknown) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harus);
  if (!ok) gagal++;
  console.log(`${ok ? "ok  " : "GAGAL"} ${judul}${ok ? "" : `\n      dapat ${JSON.stringify(dapat)}\n      harus ${JSON.stringify(harus)}`}`);
}

const ms = (w: string) => Date.parse(`${w.replace(" ", "T")}Z`);
const k17: KejadianSebelumnya = {
  id: 17,
  pulih: "2026-11-29 13:45:21",
  pulihMs: ms("2026-11-29 13:45:21"),
  dikonfirmasi: true,
  tingkatPuncak: "Waspada",
  nilaiPuncakMm: 32.6,
  prismaMemicu: ["P4"],
};
const dasar = {
  sebelumnya: k17,
  sekarangMs: ms("2026-11-29 14:05:23"),
  menit: 180,
  tingkat: "Waspada" as const,
  prismaNaik: ["P4"],
  puncak: { idPrisma: "P4", nilaiMm: 36.1 },
  batasPuncakMm: 28.4,
  label: (id: string) => (id === "P4" ? "DF5 (P4)" : id),
};

const h = masaTenang(dasar);
cek("#18: tenang", h.tenang, true);
cek("#18: alasan menyebut prisma dan kejadian", h.tenang && h.alasan, "masa tenang 180 menit — DF5 (P4) sudah dikonfirmasi pada kejadian #17 (pulih 29 Nov 13:45)");

cek("masa tenang 0 = mati", masaTenang({ ...dasar, menit: 0 }).tenang, false);
cek("lewat masa tenang", masaTenang({ ...dasar, sekarangMs: ms("2026-11-29 16:50:00") }).tenang, false);
cek("kejadian sebelumnya tidak dikonfirmasi", masaTenang({ ...dasar, sebelumnya: { ...k17, dikonfirmasi: false } }).tenang, false);
cek("tidak ada kejadian sebelumnya", masaTenang({ ...dasar, sebelumnya: null }).tenang, false);
cek("tingkat lebih tinggi (Siaga)", masaTenang({ ...dasar, tingkat: "Siaga" }).tenang, false);
cek("prisma lain ikut naik", masaTenang({ ...dasar, prismaNaik: ["P4", "P8"] }).tenang, false);
cek("melewati puncak + ambang (32,6 + 28,4 = 61)", masaTenang({ ...dasar, puncak: { idPrisma: "P4", nilaiMm: 61.5 } }).tenang, false);
cek("tepat di batas masih tenang", masaTenang({ ...dasar, puncak: { idPrisma: "P4", nilaiMm: 61 } }).tenang, true);
cek("sebab disebutkan", (() => { const r = masaTenang({ ...dasar, prismaNaik: ["P4", "P8"] }); return !r.tenang && r.sebab; })(), "prisma lain ikut naik: P8");

cek("validasi: 180 lolos", validasiMasaTenang(180), null);
cek("validasi: 0 lolos (mati)", validasiMasaTenang(0), null);
cek("validasi: negatif ditolak", validasiMasaTenang(-5) !== null, true);
cek("validasi: pecahan ditolak", validasiMasaTenang(1.5) !== null, true);

console.log(gagal === 0 ? "\nSEMUA LULUS" : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
