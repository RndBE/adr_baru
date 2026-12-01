/**
 * Kondisi tiap prisma untuk panel Dashboard: tingkat alarm resmi dan tembakan
 * sah terakhir yang menentukannya (konfirmasi N running, lihat
 * aturan-konfirmasi-sesi.ts).
 *
 * Diminta 1 Des 2026: panel Dashboard tidak lagi menampilkan hasil satu
 * running (itu ada di Hasil Pengukuran), tapi kondisi status berdasarkan tiga
 * tembakan beruntun — yang memicu alarm dan WhatsApp.
 */
import { prisma } from "@/lib/prisma";
import { type StatusLabel, asStatusLabel } from "@/lib/ambang";
import { bacaRunningRentang } from "@/lib/ringkasan-jam-server";
import { statusResmiPada } from "@/lib/status-resmi";
import { nonaktifPadaSite } from "@/lib/prisma-nonaktif";
import { teksSingkatNonaktif } from "@/lib/aturan-prisma-nonaktif";

/** Jendela running yang dibaca mundur dari sesi terpilih untuk mencari N tembakan sah. */
const JENDELA_JAM = 3;

export interface TembakanDasbor {
  idLog: string;
  waktu: string;
  mm: number;
  /** Tingkat tembakan ini sendiri dibandingkan ambang prisma (bukan tingkat resmi). */
  tingkat: StatusLabel | null;
}

export interface StatusPrismaDasbor {
  idPrisma: string;
  nama: string;
  /** Tingkat alarm resmi sesudah sesi terpilih dinilai. */
  status: StatusLabel;
  /** Waktu sesi saat tingkat itu mulai berlaku, sejak R0; null = belum pernah berubah. */
  sejak: string | null;
  /** N tembakan sah terakhir sampai sesi terpilih, lama ke baru. */
  tembakan: TembakanDasbor[];
  /** Ambang Waspada prisma ini (ambang site + toleransi alat), mm. */
  batasWaspadaMm: number | null;
  /** Teks singkat bila dinonaktifkan sementara pada waktu sesi itu. */
  nonaktif: string | null;
}

export interface HasilStatusDasbor {
  idLog: string;
  waktu: string;
  konfirmasiNaik: number;
  konfirmasiPulih: number;
  prisma: StatusPrismaDasbor[];
}

const geser = (waktu: string, jam: number) =>
  new Date(Date.parse(`${waktu.replace(" ", "T")}Z`) + jam * 3_600_000).toISOString().slice(0, 19).replace("T", " ");

/** Null bila site belum punya sesi, sesi tidak ditemukan, atau belum ada R0. */
export async function statusPrismaDasbor(site: string, idLog: string | null): Promise<HasilStatusDasbor | null> {
  const [sesi] = idLog
    ? await prisma.$queryRaw<Array<{ id_log: string; waktu: string }>>`
        SELECT id_log, DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS waktu
        FROM log_kontrol WHERE id_log = ${idLog} AND site = ${site} LIMIT 1
      `
    : await prisma.$queryRaw<Array<{ id_log: string; waktu: string }>>`
        SELECT id_log, DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS waktu
        FROM log_kontrol WHERE site = ${site} ORDER BY datetime DESC LIMIT 1
      `;
  if (!sesi) return null;

  const data = await bacaRunningRentang(site, geser(sesi.waktu, -JENDELA_JAM), geser(sesi.waktu, 1 / 3600));
  if (!data) return null;
  const { cfg, urutan, nama, running } = data;
  // DATETIME dibaca Prisma sebagai UTC: toISOString() = jam dinding apa adanya.
  const waktuR0 = data.r0.datetime.toISOString().slice(0, 19).replace("T", " ");

  const [resmi, perubahan, nonaktif] = await Promise.all([
    statusResmiPada(site, sesi.waktu),
    prisma.$queryRaw<Array<{ id_prisma: string; ke: string; waktu: string }>>`
      SELECT lp.id_prisma, lp.ke, DATE_FORMAT(l.datetime, '%Y-%m-%d %H:%i:%s') AS waktu
      FROM log_peringatan lp JOIN log_kontrol l ON l.id_log = lp.id_log
      WHERE lp.site = ${site} AND l.datetime <= ${sesi.waktu} AND l.datetime >= ${waktuR0}
      ORDER BY l.datetime DESC, lp.id DESC
    `,
    nonaktifPadaSite(site, sesi.waktu),
  ]);

  const n = Math.max(cfg.konfirmasiSesi, cfg.konfirmasiPulihSesi);
  const prismaHasil = urutan.map((idPrisma): StatusPrismaDasbor => {
    const tembakan: TembakanDasbor[] = [];
    let batasWaspadaMm: number | null = null;
    for (let i = running.length - 1; i >= 0 && tembakan.length < n; i--) {
      const b = running[i].bacaan.find((x) => x.idPrisma === idPrisma);
      if (!b) continue;
      batasWaspadaMm ??= b.batasWaspadaMm;
      if (b.mm !== null) tembakan.unshift({ idLog: running[i].idLog, waktu: running[i].waktu, mm: b.mm, tingkat: b.tingkat });
    }
    const status = resmi.get(idPrisma) ?? "Normal";
    const masuk = perubahan.find((p) => p.id_prisma === idPrisma && asStatusLabel(p.ke) === status);
    const mati = nonaktif.get(idPrisma);
    return {
      idPrisma,
      nama: nama.get(idPrisma) || idPrisma,
      status,
      sejak: masuk?.waktu ?? null,
      tembakan,
      batasWaspadaMm,
      nonaktif: mati ? teksSingkatNonaktif(mati) : null,
    };
  });

  return {
    idLog: sesi.id_log,
    waktu: sesi.waktu,
    konfirmasiNaik: cfg.konfirmasiSesi,
    konfirmasiPulih: cfg.konfirmasiPulihSesi,
    prisma: prismaHasil,
  };
}
