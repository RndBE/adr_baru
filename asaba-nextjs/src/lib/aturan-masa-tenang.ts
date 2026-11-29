/**
 * Masa tenang sirene sesudah kejadian yang sudah dikonfirmasi — aturan murni
 * (teruji di aturan-masa-tenang.test.ts).
 *
 * Diminta 29 Nov 2026 di uji Kolam BPP. DF5 (1,1 km dari alat) naik-turun di
 * sekitar ambang Waspadanya: kejadian #16 12.05, #17 13.35, #18 14.05 — tiap
 * kali turun sebentar ke Normal kejadiannya ditutup, dan begitu naik lagi
 * dianggap kejadian BARU: sirene, lampu, dan suara website menyala lagi, dan
 * operator mengonfirmasi hal yang sama berulang kali.
 *
 * Aturannya: kejadian baru dibuka tanpa bunyi bila
 *   - kejadian sebelumnya di site ini sudah DIKONFIRMASI dan pulih belum lebih
 *     dari `menit` yang lalu,
 *   - tingkatnya tidak lebih tinggi dari puncak kejadian sebelumnya,
 *   - semua prisma yang sekarang di atas Normal ikut memicu kejadian
 *     sebelumnya, dan
 *   - pergeseran puncaknya tidak melewati puncak sebelumnya lebih dari ambang
 *     Waspada prisma itu (sama dengan aturan "bergeser lagi").
 *
 * Kejadiannya tetap dibuka, tetap tampil, tetap dikirim ke WhatsApp, dan tetap
 * menunggu konfirmasi — hanya bunyinya yang tidak dinyalakan (kolom
 * dibungkam, sama dengan senyap otomatis). Bunyi menyala lagi bila tingkatnya
 * naik, prisma lain ikut naik, atau prisma bergeser lagi (bunyikanLagiBilaMemburuk).
 */
import { type StatusLabel, indeksStatus } from "@/lib/ambang";
import { fmtWaktuPendek } from "@/lib/aturan-kejadian";

/** Menit; 0 = masa tenang mati (perilaku lama). */
export const MASA_TENANG_BAWAAN = 180;
export const MASA_TENANG_MAKS = 1440;

export function validasiMasaTenang(menit: number): string | null {
  if (!Number.isInteger(menit) || menit < 0 || menit > MASA_TENANG_MAKS) {
    return `Masa tenang sirene harus bilangan bulat 0–${MASA_TENANG_MAKS} menit`;
  }
  return null;
}

export interface KejadianSebelumnya {
  id: number;
  /** Jam dinding pulih, "YYYY-MM-DD HH:mm:ss"; null = belum pulih. */
  pulih: string | null;
  pulihMs: number | null;
  dikonfirmasi: boolean;
  tingkatPuncak: StatusLabel;
  nilaiPuncakMm: number | null;
  /** Prisma yang sempat di atas Normal selama kejadian itu. */
  prismaMemicu: readonly string[];
}

export type HasilMasaTenang = { tenang: true; alasan: string } | { tenang: false; sebab: string };

export function masaTenang(o: {
  sebelumnya: KejadianSebelumnya | null;
  sekarangMs: number;
  menit: number;
  tingkat: StatusLabel;
  /** Prisma yang sekarang di atas Normal. */
  prismaNaik: readonly string[];
  puncak: { idPrisma: string; nilaiMm: number | null } | null;
  /** Ambang Waspada prisma puncak (plus toleransi), mm — batas "bergeser lagi". */
  batasPuncakMm?: number;
  /** Label tampilan prisma, mis. "DF5 (P4)". */
  label?: (idPrisma: string) => string;
}): HasilMasaTenang {
  const s = o.sebelumnya;
  if (o.menit <= 0) return { tenang: false, sebab: "masa tenang mati" };
  if (!s || s.pulihMs === null) return { tenang: false, sebab: "tidak ada kejadian sebelumnya yang sudah pulih" };
  if (!s.dikonfirmasi) return { tenang: false, sebab: `kejadian #${s.id} tidak dikonfirmasi` };
  const lewat = o.sekarangMs - s.pulihMs;
  if (lewat < 0 || lewat > o.menit * 60_000) return { tenang: false, sebab: `lewat ${o.menit} menit sejak kejadian #${s.id} pulih` };
  if (indeksStatus(o.tingkat) > indeksStatus(s.tingkatPuncak)) {
    return { tenang: false, sebab: `${o.tingkat} lebih tinggi dari puncak kejadian #${s.id} (${s.tingkatPuncak})` };
  }
  const memicu = new Set(s.prismaMemicu);
  const baru = o.prismaNaik.filter((p) => !memicu.has(p));
  if (baru.length > 0) return { tenang: false, sebab: `prisma lain ikut naik: ${baru.join(", ")}` };
  if (o.puncak?.nilaiMm != null && s.nilaiPuncakMm !== null) {
    const batas = s.nilaiPuncakMm + (o.batasPuncakMm ?? 0);
    if (o.puncak.nilaiMm > batas) {
      return { tenang: false, sebab: `${Math.round(o.puncak.nilaiMm)} mm melewati puncak kejadian #${s.id} + ambang (${Math.round(batas)} mm)` };
    }
  }

  const label = o.label ?? ((id: string) => id);
  const prisma = o.prismaNaik.map(label).join(", ") || "prisma yang sama";
  return {
    tenang: true,
    alasan:
      `masa tenang ${o.menit} menit — ${prisma} sudah dikonfirmasi pada kejadian #${s.id}` +
      (s.pulih ? ` (pulih ${fmtWaktuPendek(s.pulih)})` : ""),
  };
}

/** Baris catatan kejadian yang dibuka tanpa bunyi. */
export function barisCatatanMasaTenang(waktu: string, alasan: string): string {
  return (
    `[${fmtWaktuPendek(waktu)}] Sirene tidak dinyalakan: ${alasan}. ` +
    `Bunyi menyala bila tingkatnya naik, prisma lain ikut naik, atau prisma bergeser lagi. Alarm belum dikonfirmasi.`
  );
}
