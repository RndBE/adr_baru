/**
 * Prisma dinonaktifkan sementara — sisi basis data. Aturannya di
 * aturan-prisma-nonaktif.ts.
 *
 * Setiap fungsi baca di sini tidak pernah melempar: tabel yang belum ada
 * (migrasi 032 belum dijalankan) atau kueri yang gagal berarti "tidak ada
 * prisma nonaktif" — semua prisma dinilai seperti biasa. Lebih baik alarm yang
 * tidak perlu daripada prisma yang diam-diam tidak dipantau.
 */
import { prisma } from "@/lib/prisma";
import { nonaktifPada, type Nonaktif } from "@/lib/aturan-prisma-nonaktif";

/** Date jam dinding (medan UTC = jam dinding) → "YYYY-MM-DD HH:mm:ss". */
const teks = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 19).replace("T", " ") : null);

function keNonaktif(b: {
  id: number;
  id_prisma: string;
  mulai: Date;
  sampai: Date;
  alasan: string;
  oleh: string | null;
  diakhiri: Date | null;
  diakhiri_oleh: string | null;
}): Nonaktif {
  return {
    id: b.id,
    idPrisma: b.id_prisma,
    mulai: teks(b.mulai) as string,
    sampai: teks(b.sampai) as string,
    alasan: b.alasan,
    oleh: b.oleh,
    diakhiri: teks(b.diakhiri),
    diakhiriOleh: b.diakhiri_oleh,
  };
}

/** Catatan nonaktif site ini yang menyentuh rentang [dari, sampai] (jam dinding). */
export async function bacaNonaktif(site: string, dari: string, sampai: string): Promise<Nonaktif[]> {
  try {
    const baris = await prisma.prismaNonaktif.findMany({
      where: {
        site,
        mulai: { lte: new Date(`${sampai.replace(" ", "T")}Z`) },
        sampai: { gte: new Date(`${dari.replace(" ", "T")}Z`) },
      },
      orderBy: { id: "asc" },
    });
    return baris.map(keNonaktif);
  } catch (e) {
    console.error(`[prisma-nonaktif] ${site}: tidak terbaca, semua prisma dinilai:`, e instanceof Error ? e.message : e);
    return [];
  }
}

/** Prisma site ini yang nonaktif pada waktu `w` (jam dinding), per slot. */
export async function nonaktifPadaSite(site: string, w: string): Promise<Map<string, Nonaktif>> {
  return nonaktifPada(await bacaNonaktif(site, w, w), w);
}

/** Riwayat terbaru site ini (untuk halaman detail prisma). */
export async function riwayatNonaktif(site: string, idPrisma: string | null, ambil = 10): Promise<Nonaktif[]> {
  try {
    const baris = await prisma.prismaNonaktif.findMany({
      where: { site, ...(idPrisma ? { id_prisma: idPrisma } : {}) },
      orderBy: { id: "desc" },
      take: ambil,
    });
    return baris.map(keNonaktif);
  } catch {
    return [];
  }
}
