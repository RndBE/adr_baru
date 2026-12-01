"use client";

import { useState } from "react";

/**
 * Zoom grafik lewat penggeser rentang (Brush recharts) di bawah grafik —
 * diminta 1 Des 2026. Dipakai Riwayat pergeseran (halaman detail prisma) dan
 * Analisa Gabungan.
 *
 * `kunci` mewakili datanya: begitu kunci berganti (rentang, prisma, atau
 * tampilan lain), zoom kembali penuh tanpa efek — zoom lama hanya berlaku
 * untuk kunci tempat ia dibuat.
 */
export function useZoomGrafik(panjang: number, kunci: string) {
  const [zoom, setZoom] = useState<{ kunci: string; awal: number; akhir: number } | null>(null);
  const ujung = Math.max(0, panjang - 1);
  const berlaku = zoom && zoom.kunci === kunci ? zoom : null;
  const awal = berlaku ? Math.min(Math.max(0, berlaku.awal), ujung) : 0;
  const akhir = berlaku ? Math.min(Math.max(awal, berlaku.akhir), ujung) : ujung;
  const aktif = berlaku !== null && (awal > 0 || akhir < ujung);

  return {
    /** Indeks titik pertama dan terakhir yang tampil. */
    awal,
    akhir,
    /** True bila grafik sedang diperbesar. */
    aktif,
    /** Penggeser hanya berguna bila titiknya cukup. */
    bisa: panjang > 3,
    onChange: (r: { startIndex?: number; endIndex?: number }) => {
      const s = r.startIndex ?? 0;
      const e = r.endIndex ?? ujung;
      setZoom(s <= 0 && e >= ujung ? null : { kunci, awal: s, akhir: e });
    },
    reset: () => setZoom(null),
  };
}
