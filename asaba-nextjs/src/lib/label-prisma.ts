/**
 * Label prisma untuk pesan peringatan: nama dari Prism Config beserta nomor
 * slot RTS-nya, mis. "DF5 (P4)".
 *
 * Pesan dulu hanya menyebut slot (P4), sedangkan website menampilkan nama
 * (DF5). Slot dan nama tidak berkaitan — sesudah slot 11/12 dipindah ke 5/6
 * pada 28 Nov 2026, P4 = DF5, P5 = DF4, P6 = DF7 — jadi pembaca WhatsApp bisa
 * mengira prisma yang lain. Slot tetap disebut karena itulah yang dipakai RTS
 * dan log. Nama kosong atau sama dengan slot: slot saja.
 */
export function labelPrisma(idPrisma: string, nama?: string | null): string {
  const n = (nama ?? "").trim();
  return n && n !== idPrisma ? `${n} (${idPrisma})` : idPrisma;
}

/** Peta slot → nama, dari baris t_prisma. */
export function petaNamaPrisma(
  baris: ReadonlyArray<{ id_prisma: string; nama_prisma?: string | null }>
): Record<string, string | null> {
  return Object.fromEntries(baris.map((p) => [p.id_prisma, p.nama_prisma ?? null]));
}
