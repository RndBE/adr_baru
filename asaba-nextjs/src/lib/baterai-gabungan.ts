/**
 * Grafik baterai di halaman Analisa Gabungan (diminta 3 Des 2026).
 *
 * Sumbernya laporan kesehatan logger di tabel rts: sensor21 = tegangan baterai
 * logger (V), sensor23 = daya RTS (V). Nilai 0 berarti medan itu tidak dikirim
 * (buildSensorPayload mengisinya "0"), bukan baterai kosong, jadi dibuang dari
 * rata-rata, min, dan maks — aturan yang sama dengan laporan kesehatan WA
 * (laporan-wa-server.ts bacaDataAlat).
 *
 * Bagian murni (tanpa DB) ada di sini supaya bisa dikunci tes.
 */
import type { IntervalRapat } from "./interval-gabungan";

/**
 * Rentang bacaan baterai yang sah untuk sistem 12 V. Di bawahnya baterai
 * terlepas atau tidak tersambung (logger hidup dari sumber lain): 31 Okt dan
 * 28 Nov 2026 15:18–15:31 terbaca 0,5–1 V lalu kembali 11,6 V. Di atasnya
 * galat (data uji lama berisi 98 V). Bacaan di luar rentang tidak digambar dan
 * tidak ikut terendah/rata-rata — satu titik 1 V menekan sumbu grafik sampai
 * naik-turun 11–12 V tidak terlihat — tapi jumlah menitnya dilaporkan.
 */
export const BATERAI_SAH_MIN_V = 5;
export const BATERAI_SAH_MAKS_V = 20;

/**
 * Ember waktu per interval. "Data mentah" di sini per MENIT, bukan per detik:
 * logger melapor sekali semenit, dan baris per prisma pada menit yang sama
 * membawa angka baterai yang sama — per detik hanya menggandakan titik.
 */
export const FORMAT_EMBER_BATERAI: Record<IntervalRapat, string> = {
  mentah: "%Y-%m-%d %H:%i:00",
  jam: "%Y-%m-%d %H:00:00",
  hari: "%Y-%m-%d 00:00:00",
};

/** Lebar satu ember dalam milidetik. */
export const LEBAR_EMBER_MS: Record<IntervalRapat, number> = {
  mentah: 60_000,
  jam: 3_600_000,
  hari: 86_400_000,
};

/** Satu ember dari API. Angka null = tidak ada bacaan sah di ember itu. */
export type EmberBaterai = {
  /** "YYYY-MM-DD HH:MM:SS" jam dinding WIB. */
  t: string;
  /** Baterai logger: rata-rata, terendah, tertinggi (V). */
  b: number | null;
  bmin: number | null;
  bmax: number | null;
  /** Daya RTS: rata-rata, terendah, tertinggi (V). */
  p: number | null;
  pmin: number | null;
  pmax: number | null;
  /** Jumlah baris rts di ember ini. */
  n: number;
};

export type RingkasBaterai = {
  /** Menit yang punya laporan baterai di rentang ini. */
  menit: number;
  /** Menit yang baterainya di bawah batas (bacaan sah saja). */
  menitBawah: number;
  /** Menit yang bacaan baterainya di luar rentang sah (terlepas / galat). */
  menitTakSah: number;
  rata: number | null;
  min: { v: number; t: string } | null;
  maks: { v: number; t: string } | null;
  terakhir: { t: string; b: number | null; p: number | null } | null;
};

export type HasilBaterai = {
  interval: IntervalRapat;
  idLogger: string | null;
  batasV: number;
  baris: EmberBaterai[];
  ringkas: RingkasBaterai;
  terpotong: boolean;
};

/** Titik grafik: ts = milidetik stempel dinding (dibaca sebagai UTC, lihat keMs). */
export type TitikBaterai = {
  ts: number;
  b: number | null;
  p: number | null;
  /** [terendah, tertinggi] baterai, untuk pita min–maks. */
  pita: [number, number] | null;
  bmin: number | null;
  bmax: number | null;
  pmin: number | null;
  pmax: number | null;
};

/** Angka dari DB (Decimal/float/string) jadi number berpresisi 2, atau null. */
export function angkaV(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  if (!Number.isFinite(x) || x <= 0) return null;
  return Math.round(x * 100) / 100;
}

function msDinding(t: string): number {
  return Date.parse(`${t.replace(" ", "T")}Z`);
}

/**
 * Ember API jadi titik grafik. Ember yang hilang lebih dari dua kali lebarnya
 * (logger mati, data tidak masuk) diberi satu titik kosong supaya garisnya
 * PUTUS di sana — garis yang menyambung melewati lubang terbaca sebagai
 * "baterai stabil" padahal artinya "tidak ada laporan".
 */
export function titikGrafikBaterai(baris: readonly EmberBaterai[], interval: IntervalRapat): TitikBaterai[] {
  const lebar = LEBAR_EMBER_MS[interval];
  const hasil: TitikBaterai[] = [];
  let sebelum: number | null = null;
  for (const e of baris) {
    const ts = msDinding(e.t);
    if (!Number.isFinite(ts)) continue;
    if (sebelum !== null && ts - sebelum > 2 * lebar) {
      hasil.push({ ts: sebelum + lebar, b: null, p: null, pita: null, bmin: null, bmax: null, pmin: null, pmax: null });
    }
    hasil.push({
      ts,
      b: e.b,
      p: e.p,
      pita: e.bmin !== null && e.bmax !== null ? [e.bmin, e.bmax] : null,
      bmin: e.bmin,
      bmax: e.bmax,
      pmin: e.pmin,
      pmax: e.pmax,
    });
    sebelum = ts;
  }
  return hasil;
}
