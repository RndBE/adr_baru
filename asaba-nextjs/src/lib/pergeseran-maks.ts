/**
 * Pergeseran terbesar dari seluruh data sejak R0 — kartu Ringkasan Dashboard.
 *
 * Diminta 1 Des 2026: "Pergeseran terbesar dari R0" berisi nilai terbesar dari
 * SEMUA tembakan sejak R0, bukan dari running terakhir saja.
 *
 * Aturan hitungnya sama dengan alarm (evaluasi-siklus.ts) dan Analisa
 * Gabungan: titik nol tiap prisma = R0 sendiri, atau tembakan pertamanya di
 * sesi R0 site; running sesudah Perbarui arah bidik diukur terhadap acuan
 * barunya. Tembakan gagal (N/E/Z nol), bacaan tak wajar (batasTakWajarMm),
 * dan tembakan saat prisma dinonaktifkan sementara tidak dihitung.
 */
import { prisma } from "@/lib/prisma";
import { getSite } from "@/lib/sites";
import { bacaAcuanSite } from "@/lib/acuan-prisma";
import { acuanUntuk } from "@/lib/aturan-acuan";
import { bacaR0Prisma } from "@/lib/r0-prisma";
import { type BarisRts, pergeseranMm } from "@/lib/pergeseran";
import { batasTakWajarMm } from "@/lib/peredam";
import { bacaNonaktif } from "@/lib/prisma-nonaktif";
import { nonaktifPada } from "@/lib/aturan-prisma-nonaktif";

export interface PergeseranMaks {
  idPrisma: string;
  nama: string;
  mm: number;
  /** Waktu tembakan, "YYYY-MM-DD HH:mm:ss". */
  waktu: string;
  idLog: string;
}

type Baris = BarisRts & { id_kontrol: string; t: string; ws: string };

/** Null bila site belum punya sesi R0. `maks` null bila belum ada tembakan sah. */
export async function pergeseranMaksSejakR0(
  site: string
): Promise<{ waktuR0: string; maks: PergeseranMaks | null } | null> {
  const cfg = await getSite(site);
  const [r0] = await prisma.$queryRaw<Array<{ id_log: string; waktu: string }>>`
    SELECT id_log, DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS waktu
    FROM log_kontrol WHERE site = ${site} AND r0 = 1 ORDER BY datetime DESC LIMIT 1
  `;
  if (!r0) return null;

  const [prismaSite, barisR0, r0Prisma, acuanBaru, nonaktif, baris] = await Promise.all([
    prisma.$queryRaw<Array<{ id_prisma: string; nama_prisma: string | null }>>`
      SELECT id_prisma, nama_prisma FROM t_prisma WHERE site = ${site}
    `,
    prisma.$queryRaw<Array<BarisRts>>`
      SELECT sensor1, sensor7, sensor8, sensor9, sensor10 FROM rts WHERE id_kontrol = ${r0.id_log} ORDER BY id ASC
    `,
    bacaR0Prisma(site),
    bacaAcuanSite(site),
    bacaNonaktif(site, r0.waktu, "9999-12-31 23:59:59"),
    // Tembakan sah tiap running site ini sejak R0. Sesi R0 sendiri ikut (nol).
    prisma.$queryRaw<Baris[]>`
      SELECT r.sensor1, r.sensor7, r.sensor8, r.sensor9, r.sensor10, r.id_kontrol,
             DATE_FORMAT(r.waktu, '%Y-%m-%d %H:%i:%s') AS t,
             DATE_FORMAT(s.datetime, '%Y-%m-%d %H:%i:%s') AS ws
      FROM rts r JOIN log_kontrol s ON s.id_log = r.id_kontrol
      WHERE s.site = ${site} AND s.datetime >= ${r0.waktu}
        AND r.sensor1 IS NOT NULL AND r.sensor1 <> '0'
        AND NOT (r.sensor8+0 = 0 AND r.sensor9+0 = 0 AND r.sensor10+0 = 0)
    `,
  ]);

  const terdaftar = new Map(prismaSite.map((p) => [p.id_prisma, p.nama_prisma || p.id_prisma]));
  // Tembakan PERTAMA tiap prisma di sesi R0, sama dengan evaluasi-siklus.ts.
  const acuanR0 = new Map<string, BarisRts>();
  for (const b of barisR0) if (b.sensor1 && !acuanR0.has(b.sensor1)) acuanR0.set(b.sensor1, b);
  for (const r of r0Prisma) acuanR0.set(r.idPrisma, r.baris);

  const batas = batasTakWajarMm(cfg.thresholds);
  let maks: PergeseranMaks | null = null;
  for (const b of baris) {
    const nama = terdaftar.get(b.sensor1);
    if (!nama) continue;
    if (nonaktifPada(nonaktif, b.ws).has(b.sensor1)) continue;
    const acuan = acuanUntuk(acuanBaru, b.sensor1, b.ws)?.baris ?? acuanR0.get(b.sensor1);
    const mm = pergeseranMm(b, acuan, cfg.rotation);
    if (mm === null || mm > batas) continue;
    if (!maks || mm > maks.mm) maks = { idPrisma: b.sensor1, nama, mm, waktu: b.t, idLog: b.id_kontrol };
  }
  return { waktuR0: r0.waktu, maks };
}
