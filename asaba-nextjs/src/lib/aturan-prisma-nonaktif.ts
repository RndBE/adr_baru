/**
 * Prisma dinonaktifkan sementara — aturan murni (teruji di
 * aturan-prisma-nonaktif.test.ts).
 *
 * Diminta 29 Nov 2026: prisma yang tertutup kegiatan atau sedang dirawat tetap
 * ditembak RTS (firmware belum bisa melewati slot), tetapi selama dinonaktifkan
 * hasilnya diabaikan: tidak naik tingkat, tidak menyalakan sirene, tidak ke
 * WhatsApp (termasuk "gagal ditembak"), dan tidak masuk ringkasan per jam.
 * Datanya tetap tersimpan. Batas waktunya wajib — prisma yang lupa diaktifkan
 * lagi berarti prisma yang tidak dipantau tanpa ada yang sadar.
 */
import { fmtWaktuPendek } from "@/lib/aturan-kejadian";

/** Lama nonaktif paling panjang, menit (24 jam). */
export const NONAKTIF_MAKS_MENIT = 24 * 60;
export const ALASAN_MIN = 3;
export const ALASAN_MAKS = 200;

/** Satu catatan nonaktif. Waktu "YYYY-MM-DD HH:mm:ss" jam dinding. */
export interface Nonaktif {
  id: number;
  idPrisma: string;
  mulai: string;
  sampai: string;
  alasan: string;
  oleh: string | null;
  diakhiri: string | null;
  diakhiriOleh: string | null;
}

/** Jam dinding → ms, dibaca seolah UTC (hanya untuk membandingkan sesama jam dinding). */
export function msDinding(w: string): number {
  return Date.parse(`${w.replace(" ", "T").slice(0, 19)}Z`);
}

/** Akhir efektif: diakhiri lebih cepat, atau batas waktunya. */
export function akhirNonaktif(n: Pick<Nonaktif, "sampai" | "diakhiri">): string {
  return n.diakhiri && msDinding(n.diakhiri) < msDinding(n.sampai) ? n.diakhiri : n.sampai;
}

/** Nonaktif pada waktu `w` (jam dinding): mulai ≤ w < akhir. */
export function berlakuPada(n: Pick<Nonaktif, "mulai" | "sampai" | "diakhiri">, w: string): boolean {
  const t = msDinding(w);
  return msDinding(n.mulai) <= t && t < msDinding(akhirNonaktif(n));
}

/** Catatan yang berlaku untuk tiap prisma pada waktu `w`; yang terbaru bila tumpang-tindih. */
export function nonaktifPada<T extends Nonaktif>(daftar: readonly T[], w: string): Map<string, T> {
  const hasil = new Map<string, T>();
  for (const n of daftar) {
    if (!berlakuPada(n, w)) continue;
    const lama = hasil.get(n.idPrisma);
    if (!lama || n.id > lama.id) hasil.set(n.idPrisma, n);
  }
  return hasil;
}

/** Validasi permintaan menonaktifkan. Null = lolos. */
export function validasiNonaktif(o: { menit: number; alasan: string }): string | null {
  if (!Number.isInteger(o.menit) || o.menit < 1 || o.menit > NONAKTIF_MAKS_MENIT) {
    return `Lama nonaktif harus 1 menit sampai ${NONAKTIF_MAKS_MENIT / 60} jam`;
  }
  const a = o.alasan.trim();
  if (a.length < ALASAN_MIN) return "Alasan wajib diisi";
  if (a.length > ALASAN_MAKS) return `Alasan paling panjang ${ALASAN_MAKS} karakter`;
  return null;
}

/** "nonaktif s.d. 29 Nov 12:00" — untuk daftar prisma di pesan dan tabel. */
export function teksSingkatNonaktif(n: Pick<Nonaktif, "sampai" | "diakhiri">): string {
  return `nonaktif s.d. ${fmtWaktuPendek(akhirNonaktif(n))}`;
}

/** Kabar WhatsApp saat prisma dinonaktifkan. */
export function teksDinonaktifkan(o: { namaSite: string; label: string; sampai: string; alasan: string; oleh: string }): string {
  return [
    `*[Prisma nonaktif] ${o.namaSite}*`,
    `${o.label} dinonaktifkan oleh ${o.oleh} sampai ${fmtWaktuPendek(o.sampai)}: ${o.alasan}.`,
    "RTS tetap menembaknya, tetapi selama itu prisma ini tidak memicu alarm, sirene, atau pesan. Otomatis aktif lagi pada waktunya.",
  ].join("\n");
}

/** Kabar WhatsApp saat prisma diaktifkan lagi sebelum waktunya. */
export function teksDiaktifkan(o: { namaSite: string; label: string; oleh: string }): string {
  return [`*[Prisma aktif] ${o.namaSite}*`, `${o.label} dipantau lagi (diaktifkan oleh ${o.oleh}).`].join("\n");
}
