import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSite } from "@/lib/sites";
import { cariAcuanR0 } from "@/lib/log-kontrol";
import { nomorSlot } from "@/lib/step-record";
import { hasilTembakan, type BarisTembakan, type HasilTembakan } from "@/lib/hasil-tembakan";
import { bacaAcuanSite } from "@/lib/acuan-prisma";
import { bacaR0Prisma } from "@/lib/r0-prisma";
import { acuanUntuk } from "@/lib/aturan-acuan";
import { nfloat } from "@/lib/coordinates";
import { toleransiMm } from "@/lib/akurasi-rts";
import { cekOrientasiBs } from "@/lib/orientasi-bs";
import { bacaSudut, sudutKosong } from "@/lib/koreksi-azimut";
import { bacaKonturLaporan } from "@/lib/peta-3d-server";

/**
 * GET /api/hasil-pengukuran/rentang?site=…&dari=YYYY-MM-DD HH:MM:SS&sampai=…
 *
 * Catatan ukur SEMUA running satu site dalam rentang waktu — bahan Unduh Excel
 * rentang tanggal dan laporan PDF di halaman Hasil Pengukuran (laporan PDF
 * juga memakai jenis prisma, toleransi, cek orientasi BS, ambang site, acuan
 * R0 dan interval jadwal yang ikut di respons ini). `&kontur=1` menambahkan
 * garis kontur relief Peta 3D di sekitar prisma (kontur-garis.ts) untuk denah
 * laporan PDF; Excel tidak memintanya. Satu running sama dengan satu
 * `data_pengukuran` /api/deformasi (kolom `temp_tembak` yang sama), tetapi
 * diambil sekaligus: memanggil /api/deformasi per running berarti ratusan
 * permintaan, masing-masing puluhan kueri.
 *
 * Acuan tiap prisma mengikuti /api/deformasi: acuan baru dari pembaruan arah
 * bidik (acuan_prisma) yang ditetapkan SEBELUM running itu, selain itu
 * tembakan pertama prisma di sesi R0. Tembakan sesi: baris pertama prisma itu.
 */

/** Batas rentang. 31 hari ≈ 4.500 running × 10 prisma — masih wajar untuk satu berkas. */
const MAKS_HARI = 31;
const MAKS_SESI = 6000;
const POTONGAN_IN = 500;

const POLA_WAKTU = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

type BarisRts = BarisTembakan & {
  id: number | bigint;
  id_kontrol?: string;
  sensor1: string | null;
  sensor3?: string | null;
  waktu: string | null;
};

const KOLOM_RTS = Prisma.sql`id, id_kontrol, sensor1, sensor3, sensor5, sensor6, sensor7, sensor8, sensor9, sensor10,
  DATE_FORMAT(waktu, '%Y-%m-%d %H:%i:%s') AS waktu`;

export interface BarisRentang {
  id_prisma: string;
  nama_prisma: string;
  waktu: string | null;
  /** "bs" = backsight (titik acuan), "fs" = prisma pantau. */
  jenis: string;
  /**
   * Toleransi alat prisma ini (mm), ditambahkan ke ambang pergeseran site —
   * sama dengan /api/deformasi dan penilaian alarm.
   */
  toleransi_mm: number;
  temp_tembak: HasilTembakan;
}

/** Cek orientasi alat dari backsight, sesi ini vs acuannya (orientasi-bs.ts). */
export interface OrientasiSesi {
  perBs: Array<{ nama: string; dZMili: number }>;
  dZMili: number | null;
  /** Ada BS yang melewati ambang — pergeseran sesi ini belum bisa dipercaya. */
  lewat: boolean;
  sepakat: boolean | null;
}

export interface SesiRentang {
  id_log: string;
  /** Jam dinding running, "YYYY-MM-DD HH:MM:SS". */
  waktu: string;
  rows: BarisRentang[];
  /** Null bila site tidak punya backsight yang terbaca di sesi ini dan acuannya. */
  orientasi: OrientasiSesi | null;
}

/** Tembakan dengan sudut dan jarak sah — syarat dipakai cek orientasi BS. */
function tembakanSah(b: BarisRts): boolean {
  const sd = Number(String(b.sensor7 ?? "").replace(",", "."));
  return !sudutKosong(b.sensor5) && Number.isFinite(sd) && sd > 0;
}

export async function GET(request: NextRequest) {
  try {
    const q = request.nextUrl.searchParams;
    const site = (q.get("site") ?? "").trim();
    const dari = (q.get("dari") ?? "").trim();
    const sampai = (q.get("sampai") ?? "").trim();
    const mintaKontur = q.get("kontur") === "1";

    if (!site) return galat("site wajib diisi", 400);
    if (!POLA_WAKTU.test(dari) || !POLA_WAKTU.test(sampai)) {
      return galat("dari dan sampai harus berbentuk YYYY-MM-DD HH:MM:SS", 400);
    }
    // Jam dinding dibandingkan sebagai UTC di kedua sisi — selisihnya saja yang dipakai.
    const lama = (Date.parse(`${sampai.replace(" ", "T")}Z`) - Date.parse(`${dari.replace(" ", "T")}Z`)) / 86400000;
    if (!Number.isFinite(lama) || lama < 0) return galat("dari harus lebih awal dari sampai", 400);
    if (lama > MAKS_HARI) return galat(`Rentang paling lama ${MAKS_HARI} hari`, 400);

    const siteConfig = await getSite(site);

    const sesi = await prisma.$queryRaw<Array<{ id_log: string; waktu: string }>>`
      SELECT id_log, DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS waktu
      FROM log_kontrol
      WHERE site = ${site} AND datetime BETWEEN ${dari} AND ${sampai}
      ORDER BY datetime ASC
      LIMIT ${MAKS_SESI + 1}
    `;
    if (sesi.length > MAKS_SESI) {
      return galat(`Lebih dari ${MAKS_SESI} running pada rentang ini — persempit rentangnya`, 400);
    }

    const faktor = siteConfig.koreksiAzimut?.faktorDerajat ?? 0.9;
    const idR0 = await cariAcuanR0(site);
    // Bahan laporan PDF: ambang, akurasi alat, acuan R0 dan interval jadwal.
    const [r0Log] = idR0
      ? await prisma.$queryRaw<Array<{ waktu: string }>>`
          SELECT DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS waktu FROM log_kontrol WHERE id_log = ${idR0} LIMIT 1
        `
      : [];
    const [jadwal] = await prisma.$queryRaw<Array<{ track_every: number | null; track_mode: string | null }>>`
      SELECT track_every, track_mode FROM config_adr WHERE site = ${site} LIMIT 1
    `;
    const menit = Number(jadwal?.track_every ?? 0);
    const dasar = {
      site: {
        slug: siteConfig.slug,
        nama: siteConfig.nama,
        ambang: siteConfig.thresholds,
        akurasi: siteConfig.akurasiRts,
        utm: siteConfig.utm,
        rts: siteConfig.rts,
        satuan_sudut: faktor === 0.9 ? "gon" : "°",
        /** Ortofoto (dan relief) Peta 3D untuk denah laporan PDF; null bila site belum punya. */
        basemap: siteConfig.basemap
          ? {
              url: siteConfig.basemap.url,
              nodataUrl: siteConfig.basemap.nodataUrl,
              minE: siteConfig.basemap.minE,
              maxE: siteConfig.basemap.maxE,
              minN: siteConfig.basemap.minN,
              maxN: siteConfig.basemap.maxN,
              // Relief Peta 3D untuk tampak miring bertekstur; null bila versi terpasang tanpa kontur.
              demUrl: siteConfig.basemap.demUrl,
              demMinZ: siteConfig.basemap.demMinZ,
              demMaxZ: siteConfig.basemap.demMaxZ,
            }
          : null,
      },
      dari,
      sampai,
      r0: idR0 ? { id_log: idR0, waktu: r0Log?.waktu ?? null } : null,
      /** Interval jadwal AutoTracking (menit); null bila mode istirahat atau mati. */
      interval_menit: (jadwal?.track_mode ?? "jam") === "jam" && menit > 0 ? menit : null,
    };
    if (sesi.length === 0 || !idR0) {
      return NextResponse.json({ success: true, data: { ...dasar, sesi: [] } });
    }

    // Prisma site ini, urut nomor slot (P1, P2, …, P10).
    const prismaSite = (
      await prisma.$queryRaw<Array<{ id_prisma: string; nama_prisma: string | null; jenis: string | null }>>`
        SELECT id_prisma, nama_prisma, jenis FROM t_prisma WHERE site = ${site}
      `
    ).sort(
      (a, b) =>
        (nomorSlot(a.id_prisma) ?? Infinity) - (nomorSlot(b.id_prisma) ?? Infinity) ||
        a.id_prisma.localeCompare(b.id_prisma)
    );

    // Acuan bawaan: tembakan PERTAMA tiap prisma di sesi R0 (sama dengan /api/deformasi).
    const r0 = new Map<string, BarisRts>();
    for (const b of await prisma.$queryRaw<BarisRts[]>`
      SELECT ${KOLOM_RTS} FROM rts WHERE id_kontrol = ${idR0} ORDER BY waktu ASC, id ASC
    `) {
      const id = String(b.sensor1 ?? "");
      if (id && !r0.has(id)) r0.set(id, b);
    }
    // R0 per prisma menggantikannya (aturan-r0-prisma.ts).
    for (const r of await bacaR0Prisma(site)) r0.set(r.idPrisma, r.baris);

    const acuanBaru = await bacaAcuanSite(site);

    // Tembakan semua running, sekali jalan per potongan.
    const perSesi = new Map<string, Map<string, BarisRts>>();
    const idSesi = sesi.map((s) => s.id_log);
    for (let i = 0; i < idSesi.length; i += POTONGAN_IN) {
      const potong = idSesi.slice(i, i + POTONGAN_IN);
      const baris = await prisma.$queryRaw<BarisRts[]>`
        SELECT ${KOLOM_RTS} FROM rts
        WHERE id_kontrol IN (${Prisma.join(potong)})
        ORDER BY id ASC
      `;
      for (const b of baris) {
        const idLog = String(b.id_kontrol ?? "");
        const idPrisma = String(b.sensor1 ?? "");
        if (!idLog || !idPrisma) continue;
        let peta = perSesi.get(idLog);
        if (!peta) perSesi.set(idLog, (peta = new Map()));
        if (!peta.has(idPrisma)) peta.set(idPrisma, b);
      }
    }

    const hasil: SesiRentang[] = [];
    for (const s of sesi) {
      const tembakan = perSesi.get(s.id_log);
      if (!tembakan) continue;
      const rows: BarisRentang[] = [];
      const haBsAcuan = new Map<string, number>();
      const haBsSesi = new Map<string, number>();
      const namaBs = new Map<string, string>();
      for (const p of prismaSite) {
        const sekarang = tembakan.get(p.id_prisma);
        const acuan = acuanUntuk(acuanBaru, p.id_prisma, s.waktu)?.baris ?? r0.get(p.id_prisma);
        if (!sekarang || !acuan) continue;
        const jenis = p.jenis === "bs" ? "bs" : "fs";
        const nama = String(sekarang.sensor3 || p.nama_prisma || "");
        if (jenis === "bs" && tembakanSah(sekarang) && tembakanSah(acuan)) {
          haBsAcuan.set(p.id_prisma, bacaSudut(acuan.sensor5) as number);
          haBsSesi.set(p.id_prisma, bacaSudut(sekarang.sensor5) as number);
          namaBs.set(p.id_prisma, nama || p.id_prisma);
        }
        rows.push({
          id_prisma: p.id_prisma,
          nama_prisma: nama,
          waktu: sekarang.waktu,
          jenis,
          toleransi_mm: toleransiMm(nfloat(sekarang.sensor7) || nfloat(acuan.sensor7), siteConfig.akurasiRts),
          temp_tembak: hasilTembakan(sekarang, acuan, siteConfig.rotation),
        });
      }
      const cek = haBsAcuan.size > 0 ? cekOrientasiBs(haBsAcuan, haBsSesi, faktor) : null;
      const orientasi: OrientasiSesi | null = cek
        ? {
            perBs: cek.perBs.map((b) => ({ nama: namaBs.get(b.id) ?? b.id, dZMili: b.dZMili })),
            dZMili: cek.dZMili,
            lewat: cek.lewat,
            sepakat: cek.sepakat,
          }
        : null;
      if (rows.length > 0) hasil.push({ id_log: s.id_log, waktu: s.waktu, rows, orientasi });
    }

    const kontur = mintaKontur ? await bacaKonturLaporan(siteConfig.basemap, areaDenah(hasil, siteConfig.rts)) : null;
    return NextResponse.json({ success: true, data: { ...dasar, sesi: hasil, kontur } });
  } catch (error) {
    console.error("[GET /api/hasil-pengukuran/rentang]", error);
    return galat("Gagal mengambil data rentang", 500);
  }
}

/**
 * Area denah laporan: pusat kotak prisma pantau + RTS, ± 0,75 × bentangnya —
 * sedikit lebih luas dari bingkai tampak atas di pdf-laporan-pemantauan.ts
 * (± 0,67 bentang), yang memotong sisanya.
 */
function areaDenah(sesi: SesiRentang[], rts: { E: number; N: number } | null) {
  let minE = rts?.E ?? Infinity, maxE = rts?.E ?? -Infinity;
  let minN = rts?.N ?? Infinity, maxN = rts?.N ?? -Infinity;
  for (const s of sesi) {
    for (const r of s.rows) {
      const t = r.temp_tembak;
      if (r.jenis !== "fs" || !t.tertembak || !(t.E1 > 0) || !(t.N1 > 0)) continue;
      minE = Math.min(minE, t.E1);
      maxE = Math.max(maxE, t.E1);
      minN = Math.min(minN, t.N1);
      maxN = Math.max(maxN, t.N1);
    }
  }
  if (!(maxE >= minE)) return { minE: 0, maxE: 0, minN: 0, maxN: 0 };
  const jari = 0.75 * Math.max(maxE - minE, maxN - minN, 10);
  const cE = (minE + maxE) / 2, cN = (minN + maxN) / 2;
  return { minE: cE - jari, maxE: cE + jari, minN: cN - jari, maxN: cN + jari };
}

function galat(pesan: string, status: number) {
  return NextResponse.json({ success: false, error: pesan }, { status });
}
