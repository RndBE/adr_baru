/**
 * Tingkat alarm RESMI tiap prisma pada suatu saat — yang dipakai alarm,
 * sirene, dan WhatsApp (konfirmasi N running, lihat aturan-konfirmasi-sesi.ts),
 * bukan bacaan satu running dibandingkan ambang.
 *
 * Diminta 1 Des 2026: Dashboard dan titik prisma Analisa Gabungan menampilkan
 * status ini. Bacaan sesaat di atas ambang tetap terlihat di Hasil Pengukuran.
 *
 * Dihitung MUNDUR dari status_prisma (keadaan sekarang) lewat log_peringatan:
 * tingkat sebuah prisma pada saat T = `dari` perubahan pertamanya pada sesi
 * sesudah T, atau tingkatnya sekarang bila sejak T tidak berubah. Sama dengan
 * ringkasan per jam (tingkatAwalMundur) — menghitung maju dari catatan lama
 * pernah menyebut DF6 Siaga dari catatan 17 Sep yang basi.
 */
import { prisma } from "@/lib/prisma";
import { type StatusLabel, asStatusLabel } from "@/lib/ambang";
import { tingkatAwalMundur } from "@/lib/ringkasan-jam";

/**
 * Tingkat resmi tiap prisma site sesudah sesi pada `waktu` dinilai
 * ("YYYY-MM-DD HH:MM:SS", jam sesi seperti log_kontrol.datetime). Perubahan
 * dari sesi itu sendiri ikut berlaku. Prisma yang belum pernah dinilai tidak
 * ada di peta (artinya Normal).
 */
export async function statusResmiPada(site: string, waktu: string): Promise<Map<string, StatusLabel>> {
  const [sekarang, sesudah] = await Promise.all([
    prisma.statusPrisma.findMany({ where: { site }, select: { id_prisma: true, tingkat: true } }),
    prisma.$queryRaw<Array<{ id_prisma: string; dari: string }>>`
      SELECT lp.id_prisma, lp.dari
      FROM log_peringatan lp JOIN log_kontrol l ON l.id_log = lp.id_log
      WHERE lp.site = ${site} AND l.datetime > ${waktu}
      ORDER BY l.datetime ASC, lp.id ASC
    `,
  ]);
  const peta = new Map<string, StatusLabel>();
  for (const s of sekarang) peta.set(s.id_prisma, asStatusLabel(s.tingkat) ?? "Normal");
  const perubahan = sesudah.flatMap((b) => {
    const dari = asStatusLabel(b.dari);
    return dari ? [{ idPrisma: b.id_prisma, dari }] : [];
  });
  return tingkatAwalMundur(peta, perubahan);
}
