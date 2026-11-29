/**
 * Pemberitahuan WhatsApp tahap 2 — aturan murni.
 *
 * Dari dokumen "Permintaan website: pembagian grup WhatsApp EWS" (29 Nov 2026):
 *
 *   - Pengingat "Belum dikonfirmasi": alarm Awas diingatkan tiap 15 menit,
 *     Siaga tiap 30 menit, sampai dikonfirmasi. Waspada tidak diulang.
 *     Hanya ke grup EWS.
 *   - "Pemantauan terganggu": tidak ada data dari logger selama 30 menit.
 *     Satu pesan saat gangguan, satu lagi saat data kembali. Ke grup EWS,
 *     Geotek, dan Teknis — kalau logger mati, alarm tidak mungkin terkirim,
 *     dan grup yang sepi bisa disangka aman.
 *
 * Semua angka bisa diubah per site (t_site, migrasi 033) karena nilainya masih
 * akan disepakati dengan tim geotek. Siaga/Awas langsung ada di
 * aturan-konfirmasi-sesi.ts.
 */
import type { StatusLabel } from "@/lib/ambang";
import { fmtWaktuPendek } from "@/lib/aturan-kejadian";

export const SIAGA_AWAS_LANGSUNG_BAWAAN = true;
export const PENGINGAT_AWAS_BAWAAN = 15;
export const PENGINGAT_SIAGA_BAWAAN = 30;
/** Nilai yang diisikan form saat pemantauan gangguan dinyalakan. */
export const GANGGUAN_MENIT_BAWAAN = 30;

export const PENGINGAT_MIN = 5;
export const PENGINGAT_MAKS = 240;
export const GANGGUAN_MIN = 5;
export const GANGGUAN_MAKS = 1440;

/** 0 = mati; selain itu PENGINGAT_MIN–PENGINGAT_MAKS menit. */
export function validasiPengingat(menit: number, nama: string): string | null {
  if (!Number.isInteger(menit) || menit < 0 || menit > PENGINGAT_MAKS || (menit > 0 && menit < PENGINGAT_MIN)) {
    return `Pengingat ${nama} harus 0 (mati) atau ${PENGINGAT_MIN}–${PENGINGAT_MAKS} menit`;
  }
  return null;
}

/** null/0 = mati; selain itu GANGGUAN_MIN–GANGGUAN_MAKS menit. */
export function validasiGangguan(menit: number | null): string | null {
  if (menit === null || menit === 0) return null;
  if (!Number.isInteger(menit) || menit < GANGGUAN_MIN || menit > GANGGUAN_MAKS) {
    return `Pemantauan terganggu harus kosong (mati) atau ${GANGGUAN_MIN}–${GANGGUAN_MAKS} menit`;
  }
  return null;
}

export interface SetelanPengingat {
  awasMenit: number;
  siagaMenit: number;
}

/** Selang pengingat untuk tingkat ini, menit; null = tidak diingatkan. */
export function selangPengingat(tingkat: StatusLabel, p: SetelanPengingat): number | null {
  const m = tingkat === "Awas" ? p.awasMenit : tingkat === "Siaga" ? p.siagaMenit : 0;
  return m > 0 ? m : null;
}

/**
 * Kejadian ini perlu diingatkan sekarang.
 *
 * Diingatkan sampai dikonfirmasi, juga saat bunyinya dimatikan jam malam —
 * alarmnya tetap belum ditangani. Yang tidak diingatkan: kejadian yang lahir
 * dalam masa tenang (`lahirTenang`), karena itu ulangan kejadian yang baru
 * saja dikonfirmasi. Hitungan mulai dari bunyi terakhir menyala, lalu dari
 * pengingat terakhir.
 */
export function perluPengingat(
  k: {
    aktif: boolean;
    dikonfirmasi: boolean;
    lahirTenang: boolean;
    tingkat: StatusLabel;
    sejakMs: number;
    pengingatTerakhirMs: number | null;
  },
  p: SetelanPengingat,
  sekarangMs: number
): boolean {
  if (!k.aktif || k.dikonfirmasi || k.lahirTenang) return false;
  const selang = selangPengingat(k.tingkat, p);
  if (selang === null) return false;
  const dasar = Math.max(k.sejakMs, k.pengingatTerakhirMs ?? -Infinity);
  return sekarangMs - dasar >= selang * 60_000;
}

/** "45 menit", "1 jam 5 menit", "3 jam". */
export function teksDurasi(ms: number): string {
  const menit = Math.max(0, Math.round(ms / 60_000));
  if (menit < 60) return `${menit} menit`;
  const jam = Math.floor(menit / 60);
  const sisa = menit % 60;
  return sisa === 0 ? `${jam} jam` : `${jam} jam ${sisa} menit`;
}

/** "16:09" bila sehari dengan `acuan`, selain itu "28 Nov 16:09". */
function jamAtauTanggal(w: string, acuan: string): string {
  return w.slice(0, 10) === acuan.slice(0, 10) ? w.slice(11, 16) : fmtWaktuPendek(w);
}

/** Pengingat alarm yang belum dikonfirmasi (grup EWS). Waktu = "YYYY-MM-DD HH:mm:ss". */
export function teksPengingat(o: {
  namaSite: string;
  waktu: string;
  tingkat: StatusLabel;
  /** Label prisma puncak, mis. "DF1 (P1)"; null bila tidak diketahui. */
  label: string | null;
  nilaiMm: number | null;
  sejak: string;
  lamaMs: number;
}): string {
  const apa = [o.label, o.nilaiMm !== null && Number.isFinite(o.nilaiMm) ? `(${Math.round(o.nilaiMm)} mm)` : null]
    .filter(Boolean)
    .join(" ");
  return [
    `*[Belum dikonfirmasi] ${o.namaSite} · ${fmtWaktuPendek(o.waktu)}*`,
    `Alarm ${o.tingkat.toUpperCase()}${apa ? ` ${apa}` : ""} sejak ${jamAtauTanggal(o.sejak, o.waktu)} belum dikonfirmasi (${teksDurasi(o.lamaMs)}).`,
  ].join("\n");
}

export type LangkahGangguan = "buka" | "pulih" | "tetap";

/**
 * Keputusan pemantauan satu logger pada satu putaran cron.
 *
 * Gangguan dibuka bila data terakhir sudah lebih tua dari `menit`. Gangguan
 * yang terbuka pulih begitu ada data yang lebih baru dari data terakhir saat
 * gangguan dibuka — juga bila pemantauannya sudah dimatikan, supaya catatannya
 * tertutup dan kabar pulihnya tetap berangkat. Jam logger yang mendahului jam
 * server (selisih negatif) dibaca sebagai data baru.
 */
export function langkahGangguan(o: {
  dataTerakhirMs: number;
  sekarangMs: number;
  menit: number | null;
  terbuka: { dataTerakhirMs: number } | null;
}): LangkahGangguan {
  if (o.terbuka) return o.dataTerakhirMs > o.terbuka.dataTerakhirMs ? "pulih" : "tetap";
  if (!o.menit || o.menit <= 0) return "tetap";
  return o.sekarangMs - o.dataTerakhirMs >= o.menit * 60_000 ? "buka" : "tetap";
}

export function teksGangguan(o: {
  namaSite: string;
  waktu: string;
  idLogger: string;
  dataTerakhir: string;
  lamaMs: number;
}): string {
  return [
    `*[Pemantauan terganggu] ${o.namaSite} · ${fmtWaktuPendek(o.waktu)}*`,
    `Tidak ada data dari logger ${o.idLogger} sejak ${jamAtauTanggal(o.dataTerakhir, o.waktu)} (${teksDurasi(o.lamaMs)}).`,
    "Selama gangguan, peringatan otomatis TIDAK dapat dikirim.",
  ].join("\n");
}

export function teksGangguanPulih(o: {
  namaSite: string;
  waktu: string;
  idLogger: string;
  /** Data terakhir sebelum gangguan. */
  dataTerakhir: string;
  /** Data pertama yang masuk lagi. */
  dataBaru: string;
  lamaMs: number;
}): string {
  return [
    `*[Pemantauan pulih] ${o.namaSite} · ${fmtWaktuPendek(o.waktu)}*`,
    `Data dari logger ${o.idLogger} masuk lagi pukul ${jamAtauTanggal(o.dataBaru, o.waktu)}. ` +
      `Terputus ${teksDurasi(o.lamaMs)} (sejak ${jamAtauTanggal(o.dataTerakhir, o.waktu)}).`,
  ].join("\n");
}
