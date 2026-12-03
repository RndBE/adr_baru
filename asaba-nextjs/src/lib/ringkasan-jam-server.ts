/**
 * Pelaksana ringkasan per jam — sisi basis data dan WhatsApp.
 *
 * Dipanggil cron server tiap menit lewat POST /api/jadwal-running/ringkasan-jam.
 * Untuk tiap site aktif yang punya grup ringkasan (WHATSAPP_TO_PENEMBAKAN),
 * jam yang baru lewat diproses sekali: penandanya baris ringkasan_jam (migrasi
 * 030) yang diklaim dengan INSERT IGNORE sebelum apa pun dihitung, jadi dua
 * panggilan cron yang berdekatan tidak mengirim dua kali.
 *
 * Hitungannya mengikuti evaluasi-siklus.ts: pergeseran tiap bacaan terhadap
 * acuan yang berlaku (acuan baru pembaruan arah bidik, selain itu R0),
 * bacaan tak wajar dibuang, dan ambang Waspada prisma = ambang site +
 * toleransi alat. Aturan teks dan hitungannya di ringkasan-jam.ts.
 */
import { prisma } from "@/lib/prisma";
import { getSite } from "@/lib/sites";
import { acuanBerlaku } from "@/lib/acuan-prisma";
import { bacaR0Prisma } from "@/lib/r0-prisma";
import { type BarisRts, pergeseranMm } from "@/lib/pergeseran";
import { batasTakWajarMm } from "@/lib/peredam";
import { ambangDenganToleransi, toleransiMm } from "@/lib/akurasi-rts";
import { type StatusLabel, asStatusLabel, statusPergeseran } from "@/lib/ambang";
import { nfloat } from "@/lib/coordinates";
import { nomorSlot } from "@/lib/step-record";
import { labelPrisma } from "@/lib/label-prisma";
import { sekarangDb, teksWaktuDb } from "@/lib/kejadian-alarm";
import { kirimTeksWhatsapp, tujuanWhatsapp } from "@/lib/kirim-peringatan";
import {
  type BacaanRunning,
  type TransisiTingkat,
  jumlahAlarm,
  rekapAlarmJam,
  susunRingkasanAlarmJam,
  susunRingkasanTanpaRunning,
  tingkatAwalMundur,
} from "@/lib/ringkasan-jam";
import { bacaNonaktif } from "@/lib/prisma-nonaktif";
import { nonaktifPada } from "@/lib/aturan-prisma-nonaktif";

/**
 * Jendela pemrosesan sesudah jam berakhir, menit. Running terakhir jam itu
 * (mis. 13:51) baru selesai beberapa menit kemudian, jadi tunggu dulu; dan
 * jam yang sudah lama lewat (server mati) tidak dikirim terlambat.
 */
const MENIT_MULAI = 8;
const MENIT_AKHIR = 40;

export interface HasilRingkasanJam {
  site: string;
  jam: string;
  hasil: "dikirim" | "tidak-perlu" | "gagal";
  jumlahRunning: number;
  jumlahPrisma: number;
  galat?: string;
}

type BarisSesi = BarisRts & { id: number | bigint; sensor1: string };

/** Ringkas jam yang baru lewat untuk semua site aktif yang punya grup ringkasan. */
export async function jalankanRingkasanJam(sekarang: Date = sekarangDb()): Promise<HasilRingkasanJam[]> {
  const akhir = new Date(sekarang.getTime());
  akhir.setUTCMinutes(0, 0, 0);
  const lewatMenit = (sekarang.getTime() - akhir.getTime()) / 60000;
  if (lewatMenit < MENIT_MULAI || lewatMenit >= MENIT_AKHIR) return [];
  const mulai = new Date(akhir.getTime() - 3600_000);
  const jamMulai = teksWaktuDb(mulai) as string;
  const jamAkhir = teksWaktuDb(akhir) as string;

  const site = await prisma.site.findMany({ where: { aktif: true }, select: { slug: true } });
  const hasil: HasilRingkasanJam[] = [];
  for (const { slug } of site) {
    if (tujuanWhatsapp(slug, "geotek").length === 0) continue;

    // Klaim jam ini. 0 baris = sudah diproses panggilan sebelumnya.
    const klaim = await prisma.$executeRaw`
      INSERT IGNORE INTO ringkasan_jam (site, jam, hasil, dibuat)
      VALUES (${slug}, ${jamMulai}, 'diproses', ${teksWaktuDb(sekarang)})
    `;
    if (klaim === 0) continue;

    let h: HasilRingkasanJam;
    try {
      h = await ringkasSatuSite(slug, jamMulai, jamAkhir);
    } catch (e) {
      h = {
        site: slug,
        jam: jamMulai,
        hasil: "gagal",
        jumlahRunning: 0,
        jumlahPrisma: 0,
        galat: (e instanceof Error ? e.message : String(e)).slice(0, 250),
      };
    }
    await prisma.$executeRaw`
      UPDATE ringkasan_jam
      SET hasil = ${h.hasil}, jumlah_running = ${h.jumlahRunning}, jumlah_prisma = ${h.jumlahPrisma},
          galat = ${h.galat ?? null}
      WHERE site = ${slug} AND jam = ${jamMulai}
    `;
    hasil.push(h);
  }
  return hasil;
}

/** Satu running dalam rentang: bacaan tiap prisma yang dinilai (nonaktif dibuang). */
export interface RunningRentang {
  idLog: string;
  waktu: string;
  bacaan: BacaanRunning[];
}

/**
 * Bacaan seluruh running site dalam [mulai, akhir), dengan aturan hitung yang
 * sama dengan evaluasi-siklus.ts. Dipakai ringkasan per jam dan laporan
 * terjadwal (laporan-wa-server.ts). Null bila site belum punya sesi R0.
 */
export async function bacaRunningRentang(site: string, mulai: string, akhir: string) {
  const cfg = await getSite(site);
  const r0 = await prisma.logKontrol.findFirst({ where: { site, r0: 1 }, select: { id_log: true, datetime: true } });
  if (!r0) return null;

  const [sesi, prismaSite, barisR0] = await Promise.all([
    prisma.$queryRaw<Array<{ id_log: string; waktu: string }>>`
      SELECT id_log, DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS waktu FROM log_kontrol
      WHERE site = ${site} AND datetime >= ${mulai} AND datetime < ${akhir}
      ORDER BY datetime ASC
    `,
    prisma.$queryRaw<Array<{ id_prisma: string; nama_prisma: string | null }>>`
      SELECT id_prisma, nama_prisma FROM t_prisma WHERE site = ${site}
    `,
    prisma.$queryRaw<BarisSesi[]>`
      SELECT id, sensor1, sensor7, sensor8, sensor9, sensor10
      FROM rts WHERE id_kontrol = ${r0.id_log} ORDER BY id ASC
    `,
  ]);

  const urutan = prismaSite
    .map((p) => p.id_prisma)
    .sort((a, b) => (nomorSlot(a) ?? Infinity) - (nomorSlot(b) ?? Infinity) || a.localeCompare(b));
  const nama = new Map(prismaSite.map((p) => [p.id_prisma, p.nama_prisma]));

  // Acuan R0: tembakan PERTAMA tiap prisma di sesi R0, sama dengan evaluasi-siklus.ts.
  const acuanR0 = new Map<string, BarisRts>();
  for (const b of barisR0) if (b.sensor1 && !acuanR0.has(b.sensor1)) acuanR0.set(b.sensor1, b);
  // R0 per prisma menggantikannya (aturan-r0-prisma.ts).
  const r0Prisma = await bacaR0Prisma(site);
  for (const r of r0Prisma) acuanR0.set(r.idPrisma, r.baris);

  const ambang = cfg.thresholds;
  const batasTakWajar = batasTakWajarMm(ambang);

  // Prisma yang dinonaktifkan sementara pada waktu running itu tidak dihitung.
  const daftarNonaktif = await bacaNonaktif(site, mulai, akhir);

  const running: RunningRentang[] = [];
  for (const { id_log: idLog, waktu: waktuSesi } of sesi) {
    const nonaktifSesi = nonaktifPada(daftarNonaktif, waktuSesi);
    const [baris, acuanBaru] = await Promise.all([
      prisma.$queryRaw<BarisSesi[]>`
        SELECT id, sensor1, sensor7, sensor8, sensor9, sensor10
        FROM rts WHERE id_kontrol = ${idLog} ORDER BY id ASC
      `,
      acuanBerlaku(site, idLog),
    ]);
    // Tembakan TERAKHIR tiap prisma di running ini — percobaan ulang menimpa yang gagal.
    const sekarang = new Map<string, BarisRts>();
    for (const b of baris) if (b.sensor1 && b.sensor1 !== "0") sekarang.set(b.sensor1, b);
    if (sekarang.size === 0) continue;

    running.push({
      idLog,
      waktu: waktuSesi,
      bacaan: urutan.filter((idPrisma) => !nonaktifSesi.has(idPrisma)).map((idPrisma) => {
        const ini = sekarang.get(idPrisma);
        const baru = acuanBaru.get(idPrisma);
        const acuan = baru?.baris ?? acuanR0.get(idPrisma);
        const jarakM = nfloat(ini?.sensor7) || nfloat(acuan?.sensor7);
        const ambangPrisma = ambangDenganToleransi(ambang, toleransiMm(jarakM, cfg.akurasiRts));
        const mentah = pergeseranMm(ini, acuan, cfg.rotation);
        const mm = mentah !== null && mentah <= batasTakWajar ? mentah : null;
        return {
          idPrisma,
          mm,
          tingkat: mm === null ? null : statusPergeseran(mm, ambangPrisma),
          batasWaspadaMm: ambangPrisma.geser.normalMax,
          acuan: baru ? `baru ${baru.waktuTembakan}` : "R0",
          ditembak: ini !== undefined,
        };
      }),
    });
  }
  return { cfg, r0, r0Prisma, urutan, nama, running };
}

/**
 * Tingkat alarm resmi tiap prisma: di awal jam, dan perubahan dalam [mulai, akhir).
 *
 * Tingkat awal dihitung MUNDUR dari status sekarang (status_prisma), lewat
 * perubahan yang dicatat sejak `mulai` (tingkatAwalMundur). Bukan maju dari
 * catatan perubahan terakhir sebelum `mulai`: mengganti R0 menghapus
 * status_prisma tanpa mencatat apa pun, jadi catatan lama bisa basi. Kasus
 * 1 Des 2026: DF6 (P7) tertulis "6 siaga dari 6 running" karena catatan
 * terakhirnya Siaga dari uji coba 17 September, padahal statusnya Normal.
 */
async function bacaTingkatResmi(site: string, mulai: string, akhir: string) {
  const [sekarang, baris] = await Promise.all([
    prisma.statusPrisma.findMany({ where: { site }, select: { id_prisma: true, tingkat: true } }),
    prisma.$queryRaw<Array<{ id_prisma: string; id_log: string; dari: string; ke: string; waktu_sesi: string }>>`
      SELECT lp.id_prisma, lp.id_log, lp.dari, lp.ke, DATE_FORMAT(l.datetime, '%Y-%m-%d %H:%i:%s') AS waktu_sesi
      FROM log_peringatan lp JOIN log_kontrol l ON l.id_log = lp.id_log
      WHERE lp.site = ${site} AND l.datetime >= ${mulai}
      ORDER BY lp.id ASC
    `,
  ]);
  const petaSekarang = new Map<string, StatusLabel>();
  for (const s of sekarang) petaSekarang.set(s.id_prisma, asStatusLabel(s.tingkat) ?? "Normal");
  const sah = baris.flatMap((b) => {
    const dari = asStatusLabel(b.dari);
    const ke = asStatusLabel(b.ke);
    return dari && ke ? [{ idPrisma: b.id_prisma, idLog: b.id_log, dari, ke, waktuSesi: b.waktu_sesi }] : [];
  });
  const awal = tingkatAwalMundur(petaSekarang, sah);
  const transisi: TransisiTingkat[] = sah
    .filter((b) => b.waktuSesi < akhir)
    .map((b) => ({ idPrisma: b.idPrisma, idLog: b.idLog, ke: b.ke }));
  return { awal, transisi };
}

export async function ringkasSatuSite(site: string, jamMulai: string, jamAkhir: string): Promise<HasilRingkasanJam> {
  const kosong = (galat?: string): HasilRingkasanJam => ({
    site, jam: jamMulai, hasil: "tidak-perlu", jumlahRunning: 0, jumlahPrisma: 0, galat,
  });

  const data = await bacaRunningRentang(site, jamMulai, jamAkhir);
  if (!data) return kosong("tidak ada sesi R0");
  const { cfg, urutan, nama } = data;
  if (urutan.length === 0) return kosong();
  const running = data.running;

  // Dikirim tiap jam (3 Des 2026), termasuk jam tanpa running dan jam yang semua aman.
  let teks: string;
  let jumlahPrisma = 0;
  if (running.length === 0) {
    teks = susunRingkasanTanpaRunning({ namaSite: cfg.nama, jamMulai });
  } else {
    // Semua prisma ditulis; yang nonaktif sepanjang jam disebut "nonaktif".
    const { awal, transisi } = await bacaTingkatResmi(site, jamMulai, jamAkhir);
    const rekap = rekapAlarmJam(running, urutan, awal, transisi);
    jumlahPrisma = rekap.filter((r) => jumlahAlarm(r) > 0 || r.pulih.length > 0).length;
    teks = susunRingkasanAlarmJam({
      namaSite: cfg.nama,
      jamMulai,
      jumlahRunning: running.length,
      rekap,
      konfirmasiSesi: cfg.konfirmasiSesi,
      konfirmasiPulihSesi: cfg.konfirmasiPulihSesi,
      label: (id) => labelPrisma(id, nama.get(id)),
    });
  }

  const kirim = await kirimTeksWhatsapp(site, teks, "geotek", { cadanganEws: false });
  return kirim.ok
    ? { site, jam: jamMulai, hasil: "dikirim", jumlahRunning: running.length, jumlahPrisma }
    : { site, jam: jamMulai, hasil: "gagal", jumlahRunning: running.length, jumlahPrisma, galat: kirim.galat.slice(0, 250) };
}
