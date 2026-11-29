/**
 * Satu baris "Hasil Pengukuran": tembakan sesi dibandingkan dengan tembakan
 * acuannya.
 *
 * Rumusnya sama dengan blok per prisma di /api/deformasi — yang dipakai
 * tabel Catatan ukur dan Unduh Excel satu running — supaya berkas Excel
 * rentang tanggal berisi angka yang sama persis dengan berkas per running.
 * sensor8 = EASTING, sensor9 = NORTHING (lihat catatan panjang di
 * /api/deformasi).
 *
 * Satu perbedaan yang disengaja: sah/tidaknya bacaan dinilai dari koordinat
 * MENTAH, sebelum koreksi rotasi. Merotasi (0, 0) menghasilkan koordinat
 * bukan nol, sehingga pada site berotasi bacaan gagal akan terbaca sah dan
 * menghasilkan pergeseran raksasa yang palsu.
 *
 * Murni — tanpa Prisma — supaya bisa diuji langsung.
 */
import { arah8ID, fmt, nfloat, rotateEN, type RotationParams } from "@/lib/coordinates";

/** Kolom `rts` yang dipakai. */
export interface BarisTembakan {
  sensor5?: unknown; // HA
  sensor6?: unknown; // VA
  sensor7?: unknown; // jarak miring
  sensor8?: unknown; // E
  sensor9?: unknown; // N
  sensor10?: unknown; // Z
}

/** Bentuknya sama dengan `temp_tembak` dari /api/deformasi. */
export interface HasilTembakan {
  E0: number;
  N0: number;
  Z0: number;
  HA0: string;
  VA0: string;
  SD0: string;
  E1: number;
  N1: number;
  Z1: number;
  HA1: string;
  VA1: string;
  SD1: string;
  DE: string;
  DN: string;
  DZ: string;
  linear: number;
  arah_pergeseran: string;
  tertembak: boolean;
  acuan_sah: boolean;
}

const teks = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

export function hasilTembakan(
  sekarang: BarisTembakan,
  acuan: BarisTembakan,
  rotasi: RotationParams | null
): HasilTembakan {
  let E1 = nfloat(sekarang.sensor8);
  let N1 = nfloat(sekarang.sensor9);
  const Z1 = nfloat(sekarang.sensor10);
  let E0 = nfloat(acuan.sensor8);
  let N0 = nfloat(acuan.sensor9);
  const Z0 = nfloat(acuan.sensor10);

  const sah1 = E1 !== 0 || N1 !== 0 || Z1 !== 0;
  const sah0 = E0 !== 0 || N0 !== 0 || Z0 !== 0;

  if (rotasi) {
    [E1, N1] = rotateEN(E1, N1, rotasi);
    [E0, N0] = rotateEN(E0, N0, rotasi);
  }

  let DE = 0;
  let DN = 0;
  let DZ = 0;
  let linear = 0;
  let arah = "-";
  if (sah1 && sah0) {
    DE = E1 - E0;
    DN = N1 - N0;
    DZ = Z1 - Z0;
    linear = Math.sqrt(DE * DE + DN * DN + DZ * DZ);
    if (Math.hypot(DE, DN) > 0) {
      const a = arah8ID(DE, DN);
      arah = `${a.bearing.toFixed(2)} (${a.arah_id})`;
    }
  }

  return {
    E0,
    N0,
    Z0,
    HA0: teks(acuan.sensor5),
    VA0: teks(acuan.sensor6),
    SD0: teks(acuan.sensor7),
    E1,
    N1,
    Z1,
    HA1: teks(sekarang.sensor5),
    VA1: teks(sekarang.sensor6),
    SD1: teks(sekarang.sensor7),
    DE: fmt(DE, 6),
    DN: fmt(DN, 6),
    DZ: fmt(DZ, 6),
    linear,
    arah_pergeseran: arah,
    tertembak: sah1,
    acuan_sah: sah0,
  };
}
