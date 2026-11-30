/**
 * Pesan WhatsApp tahap 3 — sisi basis data. Teks dan aturannya di laporan-wa.ts.
 *
 * Laporan terjadwal (ringkasan geotek, kesehatan alat, ringkasan harian)
 * dijalankan cron tiap menit lewat POST /api/jadwal-running/pemberitahuan.
 * Tiap jadwal diklaim sekali di tabel laporan_wa (migrasi 034) dengan INSERT
 * IGNORE sebelum dihitung, jadi dua putaran cron tidak mengirim dua kali.
 */
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { namaOperator } from "@/lib/api-kejadian";
import { getSite } from "@/lib/sites";
import { asStatusLabel } from "@/lib/ambang";
import { tingkatSite } from "@/lib/ews";
import { labelPrisma } from "@/lib/label-prisma";
import { sekarangDb, teksWaktuDb } from "@/lib/kejadian-alarm";
import { fmtWaktuPendek } from "@/lib/aturan-kejadian";
import { teksR0Prisma } from "@/lib/aturan-r0-prisma";
import { nonaktifPadaSite } from "@/lib/prisma-nonaktif";
import { bacaRunningRentang, type RunningRentang } from "@/lib/ringkasan-jam-server";
import { GRUP_GEOTEK_TEKNIS, kirimKabar, tujuanWhatsapp, type GrupWa } from "@/lib/kirim-peringatan";
import {
  awalRentang,
  laporanJatuhTempo,
  masalahPerangkat,
  persenData,
  teksKesehatanAlat,
  teksPerubahanSetelan,
  teksRingkasanGeotek,
  teksRingkasanHarian,
  trenPergeseran,
  type BarisGeotek,
  type DataAlat,
  type KejadianRingkas,
  type Rentang,
} from "@/lib/laporan-wa";

export type JenisLaporan = "geotek" | "kesehatan" | "harian";
const GRUP_LAPORAN: Record<JenisLaporan, GrupWa> = { geotek: "geotek", kesehatan: "teknis", harian: "office" };

export type LaporanSiap = { site: string; jenis: JenisLaporan; periode: string; grup: GrupWa; teks: string };

const n = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const rentang = (a: unknown, b: unknown): Rentang => {
  const x = n(a);
  const y = n(b);
  return x === null || y === null ? null : [x, y];
};

function persenBerhasil(running: readonly RunningRentang[]): number | null {
  let semua = 0;
  let sah = 0;
  for (const r of running) for (const b of r.bacaan) {
    // Prisma yang tidak ditembak (running terpotong) bukan tembakan gagal.
    if (b.ditembak === false) continue;
    semua++;
    if (b.mm !== null) sah++;
  }
  return semua === 0 ? null : (100 * sah) / semua;
}

const msDinding = (w: string) => Date.parse(`${w.replace(" ", "T")}Z`);

/**
 * Kecepatan dihitung dari tren 24 jam terakhir, bukan hanya rentang laporan:
 * pergeseran prisma naik-turun siang–malam (suhu, pembiasan), dan tren 12 jam
 * memperbesar pola harian itu jadi puluhan mm/hari. Satu hari penuh saling
 * meniadakan.
 */
const RENTANG_LAJU_MS = 24 * 3600_000;
const MIN_HARI_LAJU = 20 / 24;

/** Ringkasan geoteknik untuk [mulai, akhir). */
export async function susunRingkasanGeotek(site: string, mulai: string, akhir: string): Promise<string | null> {
  const awalLaju = teksWaktuDb(new Date(Math.min(msDinding(mulai), msDinding(akhir) - RENTANG_LAJU_MS))) as string;
  const data = await bacaRunningRentang(site, awalLaju, akhir);
  if (!data) return null;
  const { cfg, r0, urutan, nama } = data;
  const running = data.running.filter((r) => r.waktu >= mulai);
  const label = (id: string) => labelPrisma(id, nama.get(id));

  const status = new Map(
    (await prisma.statusPrisma.findMany({ where: { site }, select: { id_prisma: true, tingkat: true } })).map((s) => [
      s.id_prisma,
      asStatusLabel(s.tingkat) ?? "Normal",
    ])
  );

  const bacaanPrisma = (daftar: readonly RunningRentang[], id: string) =>
    daftar.flatMap((r) => {
      const b = r.bacaan.find((x) => x.idPrisma === id && x.ditembak !== false);
      return b ? [{ waktu: r.waktu, ...b }] : [];
    });
  // Hanya bacaan terhadap acuan yang SAMA dengan bacaan terakhir: sesudah arah
  // bidik diperbarui, angka sebelum dan sesudahnya diukur dari titik nol berbeda.
  const titik = (b: ReadonlyArray<{ waktu: string; mm: number | null; acuan?: string }>) => {
    const sah = b.filter((x) => x.mm !== null);
    const acuanAkhir = sah[sah.length - 1]?.acuan;
    return sah.filter((x) => x.acuan === acuanAkhir).map((x) => ({ ms: msDinding(x.waktu), mm: x.mm as number }));
  };

  const prisma_: BarisGeotek[] = urutan.map((id) => {
    const milik = bacaanPrisma(running, id);
    const sah = milik.filter((b) => b.mm !== null);
    const terakhir = sah[sah.length - 1];
    const trenRentang = trenPergeseran(titik(milik));
    // Kecepatan hanya dari bacaan yang mencakup hampir sehari penuh; kurang
    // dari itu pola siang–malam masih terbawa (DF5 sesudah acuan baru 16:48).
    const trenLaju = trenPergeseran(titik(bacaanPrisma(data.running, id)), MIN_HARI_LAJU);
    return {
      label: label(id),
      mmAkhir: terakhir?.mm ?? null,
      deltaMm: trenRentang?.deltaMm ?? null,
      lajuMmHari: trenLaju?.lajuMmHari ?? null,
      status: status.get(id) ?? "Normal",
      batasWaspadaMm: (terakhir ?? milik[milik.length - 1])?.batasWaspadaMm ?? null,
      running: milik.length,
      // Prisma yang tidak pernah dinilai sepanjang rentang padahal ada running: nonaktif.
      nonaktif: running.length > 0 && !running.some((r) => r.bacaan.some((x) => x.idPrisma === id)),
    };
  });

  const kejadian = await prisma.kejadianAlarm.findMany({
    where: { site, mulai: { lt: new Date(msDinding(akhir)) }, OR: [{ pulih: null }, { pulih: { gte: new Date(msDinding(mulai)) } }] },
    orderBy: { mulai: "asc" },
  });
  const kejadianRingkas: KejadianRingkas[] = kejadian.map((k) => ({
    tingkat: k.tingkat_puncak,
    label: k.prisma_puncak ? label(k.prisma_puncak) : null,
    mulai: teksWaktuDb(k.mulai) ?? "",
    pulih: teksWaktuDb(k.pulih),
    hasil: k.hasil,
    penyebab: k.penyebab,
  }));

  return teksRingkasanGeotek({
    namaSite: cfg.nama,
    mulai,
    akhir,
    jumlahRunning: running.length,
    persenBerhasil: persenBerhasil(running),
    prisma: prisma_,
    kejadian: kejadianRingkas,
    acuanR0: r0 ? `sesi ${r0.id_log} · sejak ${fmtWaktuPendek(teksWaktuDb(r0.datetime))}` : null,
    r0Prisma: teksR0Prisma(
      data.r0Prisma.filter((r) => urutan.includes(r.idPrisma)),
      Object.fromEntries(nama)
    ),
  });
}

/** Data kesehatan logger dari laporan menitnya (rts sensor17–25) dalam [mulai, akhir). */
export async function bacaDataAlat(idLogger: string, mulai: string, akhir: string): Promise<DataAlat> {
  // Nilai 0 = medan yang tidak dikirim (buildSensorPayload mengisinya "0"),
  // bukan bacaan sungguhan: dibuang dari min/max.
  const [r] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT
      COUNT(DISTINCT DATE_FORMAT(waktu, '%Y%m%d%H%i')) AS menit,
      MIN(NULLIF(sensor21, 0)) AS bmin, MAX(NULLIF(sensor21, 0)) AS bmax,
      MIN(NULLIF(sensor23, 0)) AS pmin, MAX(NULLIF(sensor23, 0)) AS pmax,
      MIN(NULLIF(sensor22, 0)) AS tmin, MAX(NULLIF(sensor22, 0)) AS tmax,
      MIN(NULLIF(sensor20, 0)) AS hmin, MAX(NULLIF(sensor20, 0)) AS hmax,
      MIN(NULLIF(sensor19, 0)) AS rmin, MAX(NULLIF(sensor19, 0)) AS rmax,
      COUNT(DISTINCT CASE WHEN sensor21 > 0 AND sensor17 <> 1 THEN DATE_FORMAT(waktu, '%Y%m%d%H%i') END) AS sd,
      MIN(NULLIF(sensor24, 0)) AS xmin, MAX(NULLIF(sensor24, 0)) AS xmax,
      MIN(NULLIF(sensor25, 0)) AS ymin, MAX(NULLIF(sensor25, 0)) AS ymax
    FROM rts
    WHERE code_logger = ${idLogger} AND waktu >= ${mulai} AND waktu < ${akhir}
  `;
  const rmin = n(r?.rmin);
  const rmax = n(r?.rmax);
  return {
    idLogger,
    menitData: n(r?.menit) ?? 0,
    menitRentang: Math.round((msDinding(akhir) - msDinding(mulai)) / 60_000),
    baterai: rentang(r?.bmin, r?.bmax),
    powerRts: rentang(r?.pmin, r?.pmax),
    suhu: rentang(r?.tmin, r?.tmax),
    kelembapan: rentang(r?.hmin, r?.hmax),
    restart: rmin === null || rmax === null ? null : Math.max(0, rmax - rmin),
    sdBukanSatu: n(r?.sd) ?? 0,
    tiltX: rentang(r?.xmin, r?.xmax),
    tiltY: rentang(r?.ymin, r?.ymax),
  };
}

/** Kesehatan alat (Teknis) dan ringkasan harian (Office) untuk [mulai, akhir). */
export async function susunLaporanHarian(site: string, mulai: string, akhir: string) {
  const cfg = await getSite(site);
  if (!cfg.idLogger) return null;
  const [alat, data] = await Promise.all([bacaDataAlat(cfg.idLogger, mulai, akhir), bacaRunningRentang(site, mulai, akhir)]);
  const running = data?.running ?? [];
  const nama = data?.nama ?? new Map<string, string | null>();

  const berhasil = (data?.urutan ?? []).map((id) => {
    const milik = running.flatMap((r) => r.bacaan.filter((b) => b.idPrisma === id && b.ditembak !== false));
    return {
      label: labelPrisma(id, nama.get(id)),
      persen: milik.length === 0 ? null : (100 * milik.filter((b) => b.mm !== null).length) / milik.length,
    };
  });

  const [status, nonaktif, kejadianBaru, verif] = await Promise.all([
    prisma.statusPrisma.findMany({ where: { site }, select: { id_prisma: true, tingkat: true } }),
    nonaktifPadaSite(site, akhir),
    prisma.kejadianAlarm.count({ where: { site, mulai: { gte: new Date(msDinding(mulai)), lt: new Date(msDinding(akhir)) } } }),
    prisma.kejadianAlarm.groupBy({
      by: ["hasil"],
      where: { site, diverifikasi: { gte: new Date(msDinding(mulai)), lt: new Date(msDinding(akhir)) } },
      _count: { _all: true },
    }),
  ]);
  const terdaftar = new Set(data?.urutan ?? []);
  const tingkat = tingkatSite(
    status.filter((s) => terdaftar.has(s.id_prisma) && !nonaktif.has(s.id_prisma)).map((s) => asStatusLabel(s.tingkat) ?? "Normal")
  );
  const hitung = (h: string) => verif.find((v) => v.hasil === h)?._count._all ?? 0;

  return {
    kesehatan: teksKesehatanAlat({ namaSite: cfg.nama, mulai, akhir, alat, berhasil }),
    harian: teksRingkasanHarian({
      namaSite: cfg.nama,
      akhir,
      tingkatSite: tingkat,
      jumlahRunning: running.length,
      persenBerhasil: persenBerhasil(running),
      persenData: persenData(alat),
      kejadianBaru,
      verifikasiBenar: hitung("benar"),
      verifikasiPalsu: hitung("palsu"),
      masalah: masalahPerangkat(alat, cfg.batasBateraiV),
    }),
  };
}

async function klaim(site: string, jenis: JenisLaporan, periode: string, sekarang: string): Promise<boolean> {
  const n = await prisma.$executeRaw`
    INSERT IGNORE INTO laporan_wa (site, jenis, periode, hasil, dibuat)
    VALUES (${site}, ${jenis}, ${periode}, 'diproses', ${sekarang})
  `;
  return n > 0;
}

/** Catat hasil kiriman laporan. Tidak pernah melempar. */
export async function catatLaporan(l: { site: string; jenis: JenisLaporan; periode: string }, hasil: string): Promise<void> {
  try {
    await prisma.$executeRaw`
      UPDATE laporan_wa SET hasil = ${hasil.slice(0, 250)}
      WHERE site = ${l.site} AND jenis = ${l.jenis} AND periode = ${l.periode}
    `;
  } catch (e) {
    console.error(`[laporan-wa] ${l.site} ${l.jenis} ${l.periode}: hasil tidak tercatat:`, e instanceof Error ? e.message : e);
  }
}

/**
 * Laporan terjadwal yang jatuh tempo sekarang, sudah diklaim dan disusun.
 * Pengirimannya diserahkan ke pemanggil (di dalam after()).
 */
export async function jalankanLaporanTerjadwal(sekarang: Date = sekarangDb()): Promise<LaporanSiap[]> {
  const kini = teksWaktuDb(sekarang) as string;
  const hasil: LaporanSiap[] = [];
  const sites = await prisma.site.findMany({ where: { aktif: true }, select: { slug: true } });

  for (const { slug } of sites) {
    try {
      const cfg = await getSite(slug);
      const ada = (g: GrupWa) => tujuanWhatsapp(slug, g).length > 0;

      for (const periode of laporanJatuhTempo(kini, cfg.jamRingkasanGeotek)) {
        if (!ada("geotek") || !(await klaim(slug, "geotek", periode, kini))) continue;
        const teks = await susunRingkasanGeotek(slug, awalRentang(periode, cfg.jamRingkasanGeotek), periode);
        if (teks) hasil.push({ site: slug, jenis: "geotek", periode, grup: GRUP_LAPORAN.geotek, teks });
        else await catatLaporan({ site: slug, jenis: "geotek", periode }, "tidak ada sesi R0");
      }

      for (const periode of laporanJatuhTempo(kini, cfg.jamLaporanHarian)) {
        const kesehatan = ada("teknis") && (await klaim(slug, "kesehatan", periode, kini));
        const harian = ada("office") && (await klaim(slug, "harian", periode, kini));
        if (!kesehatan && !harian) continue;
        const laporan = await susunLaporanHarian(slug, awalRentang(periode, cfg.jamLaporanHarian), periode);
        if (!laporan) {
          if (kesehatan) await catatLaporan({ site: slug, jenis: "kesehatan", periode }, "site tanpa logger");
          if (harian) await catatLaporan({ site: slug, jenis: "harian", periode }, "site tanpa logger");
          continue;
        }
        if (kesehatan) hasil.push({ site: slug, jenis: "kesehatan", periode, grup: GRUP_LAPORAN.kesehatan, teks: laporan.kesehatan });
        if (harian) hasil.push({ site: slug, jenis: "harian", periode, grup: GRUP_LAPORAN.harian, teks: laporan.harian });
      }
    } catch (e) {
      console.error(`[laporan-wa] ${slug}: gagal (diabaikan):`, e instanceof Error ? e.message : e);
    }
  }
  return hasil;
}

/**
 * Dipanggil route yang mengubah setelan: nama pengubah dibaca sekarang (selagi
 * sesi permintaannya ada), kabarnya dikirim sesudah respons. Tidak pernah melempar.
 */
export async function jadwalkanKabarSetelan(site: string | null | undefined, apa: readonly string[]): Promise<void> {
  if (!site || apa.length === 0) return;
  try {
    const oleh = await namaOperator();
    after(() => kabarkanSetelan(site, apa, oleh));
  } catch (e) {
    console.error(`[setelan] ${site}: kabar tidak dijadwalkan (diabaikan):`, e instanceof Error ? e.message : e);
  }
}

/**
 * Kabar perubahan setelan ke grup Geotek + Teknis. `apa` kosong = tidak ada
 * yang dikirim. Tidak pernah melempar; hasilnya untuk log.
 */
export async function kabarkanSetelan(site: string, apa: readonly string[], oleh: string): Promise<string | null> {
  try {
    if (apa.length === 0) return null;
    const cfg = await getSite(site);
    const teks = teksPerubahanSetelan({ namaSite: cfg.nama, waktu: teksWaktuDb(sekarangDb()) ?? "", oleh, apa });
    if (!teks) return null;
    const hasil = await kirimKabar(site, teks, GRUP_GEOTEK_TEKNIS);
    console.log(`[setelan] ${site} (${oleh}): ${apa.join("; ")} — kabar: ${hasil}`);
    return hasil;
  } catch (e) {
    console.error(`[setelan] ${site}: kabar gagal (diabaikan):`, e instanceof Error ? e.message : e);
    return null;
  }
}
