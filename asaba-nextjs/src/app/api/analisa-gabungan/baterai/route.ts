import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSite } from "@/lib/sites";
import { bacaInterval, resolusiInterval } from "@/lib/interval-gabungan";
import {
  angkaV,
  BATERAI_SAH_MAKS_V,
  BATERAI_SAH_MIN_V,
  FORMAT_EMBER_BATERAI,
  type EmberBaterai,
  type HasilBaterai,
  type RingkasBaterai,
} from "@/lib/baterai-gabungan";

/**
 * GET /api/analisa-gabungan/baterai
 *
 * Tegangan baterai logger (rts sensor21) dan daya RTS (sensor23) satu site pada
 * rentang waktu yang sama dengan Analisa Gabungan, dirapatkan per menit / jam /
 * hari. Diminta 3 Des 2026: grafik baterai di halaman Analisa Gabungan.
 *
 * Query params sama dengan /api/analisa-gabungan: site, dari, sampai, interval.
 */

const BATAS_BARIS = 20000;
const MAKS_HARI = 366;
const WAKTU = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

const gagal = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status });

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const site = searchParams.get("site");
    const dari = searchParams.get("dari");
    const sampai = searchParams.get("sampai");
    const pilihan = bacaInterval(searchParams.get("interval"));
    if (pilihan === null) return gagal("interval harus auto, mentah, jam, atau hari");
    if (!site || !dari || !sampai) return gagal("Parameter site, dari, dan sampai wajib diisi");
    if (!WAKTU.test(dari) || !WAKTU.test(sampai)) return gagal("dari/sampai harus berbentuk YYYY-MM-DD HH:MM:SS");
    if (dari >= sampai) return gagal("dari harus lebih awal dari sampai");
    const rentangHari =
      (Date.parse(`${sampai.replace(" ", "T")}Z`) - Date.parse(`${dari.replace(" ", "T")}Z`)) / 86400000;
    if (rentangHari > MAKS_HARI) return gagal(`Rentang maksimal ${MAKS_HARI} hari`);

    const siteConfig = await getSite(site);
    const rapat = resolusiInterval(pilihan, rentangHari);
    const batasV = siteConfig.batasBateraiV;
    const idLogger = siteConfig.idLogger;

    const kosong: RingkasBaterai = { menit: 0, menitBawah: 0, menitTakSah: 0, rata: null, min: null, maks: null, terakhir: null };
    if (!idLogger) {
      const data: HasilBaterai = { interval: rapat, idLogger: null, batasV, baris: [], ringkas: kosong, terpotong: false };
      return NextResponse.json({ success: true, data });
    }

    // Format ember diinterpolasi (DATE_FORMAT butuh literal); kuncinya sudah
    // disempitkan bacaInterval() jadi salah satu dari tiga nilai tetap.
    const fmt = FORMAT_EMBER_BATERAI[rapat];
    // Baterai sah = dalam BATERAI_SAH_MIN_V..BATERAI_SAH_MAKS_V; di luarnya
    // terlepas atau galat (lihat baterai-gabungan.ts). Angka tetap, bukan dari
    // permintaan.
    const kondisiSah = `sensor21 BETWEEN ${BATERAI_SAH_MIN_V} AND ${BATERAI_SAH_MAKS_V}`;
    const sah = `CASE WHEN ${kondisiSah} THEN sensor21 END`;
    const baris = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT DATE_FORMAT(waktu, '${fmt}') AS t,
              COUNT(*) AS n,
              AVG(${sah}) AS b, MIN(${sah}) AS bmin, MAX(${sah}) AS bmax,
              AVG(NULLIF(sensor23, 0)) AS p, MIN(NULLIF(sensor23, 0)) AS pmin, MAX(NULLIF(sensor23, 0)) AS pmax
       FROM rts
       WHERE code_logger = ? AND waktu >= ? AND waktu <= ? AND (sensor21 > 0 OR sensor23 > 0)
       GROUP BY t
       ORDER BY t ASC
       LIMIT ${BATAS_BARIS}`,
      idLogger,
      dari,
      sampai
    );

    // Ringkasan dihitung dari seluruh baris, bukan dari ember: rata-rata per
    // jam menyembunyikan titik terendah, dan "berapa menit di bawah batas"
    // tidak bisa dihitung dari ember per jam.
    const [r] = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT
         COUNT(DISTINCT CASE WHEN sensor21 > 0 THEN DATE_FORMAT(waktu, '%Y%m%d%H%i') END) AS menit,
         COUNT(DISTINCT CASE WHEN ${kondisiSah} AND ROUND(sensor21, 2) < ? THEN DATE_FORMAT(waktu, '%Y%m%d%H%i') END) AS bawah,
         COUNT(DISTINCT CASE WHEN sensor21 > 0 AND NOT (${kondisiSah}) THEN DATE_FORMAT(waktu, '%Y%m%d%H%i') END) AS taksah,
         AVG(${sah}) AS rata
       FROM rts
       WHERE code_logger = ? AND waktu >= ? AND waktu <= ?`,
      batasV,
      idLogger,
      dari,
      sampai
    );
    // Terendah/tertinggi dari bacaan sah; "terakhir" apa adanya (baterai yang
    // baru saja terlepas harus terlihat di sana).
    const ujung = async (urut: "ASC" | "DESC", kolom: "sensor21" | "waktu") =>
      (
        await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT DATE_FORMAT(waktu, '%Y-%m-%d %H:%i:%s') AS t, sensor21 AS b, sensor23 AS p
           FROM rts
           WHERE code_logger = ? AND waktu >= ? AND waktu <= ? AND ${kolom === "waktu" ? "sensor21 > 0" : kondisiSah}
           ORDER BY ${kolom} ${urut}, waktu DESC
           LIMIT 1`,
          idLogger,
          dari,
          sampai
        )
      )[0];
    const [terendah, tertinggi, terakhir] = await Promise.all([
      ujung("ASC", "sensor21"),
      ujung("DESC", "sensor21"),
      ujung("DESC", "waktu"),
    ]);
    const titik = (x: Record<string, unknown> | undefined) => {
      const v = angkaV(x?.b);
      return x && v !== null ? { v, t: String(x.t) } : null;
    };

    const ember: EmberBaterai[] = baris.map((x) => ({
      t: String(x.t),
      b: angkaV(x.b),
      bmin: angkaV(x.bmin),
      bmax: angkaV(x.bmax),
      p: angkaV(x.p),
      pmin: angkaV(x.pmin),
      pmax: angkaV(x.pmax),
      n: Number(x.n) || 0,
    }));

    const data: HasilBaterai = {
      interval: rapat,
      idLogger,
      batasV,
      baris: ember,
      ringkas: {
        menit: Number(r?.menit) || 0,
        menitBawah: Number(r?.bawah) || 0,
        menitTakSah: Number(r?.taksah) || 0,
        rata: angkaV(r?.rata),
        min: titik(terendah),
        maks: titik(tertinggi),
        terakhir: terakhir
          ? { t: String(terakhir.t), b: angkaV(terakhir.b), p: angkaV(terakhir.p) }
          : null,
      },
      terpotong: baris.length >= BATAS_BARIS,
    };
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("[GET /api/analisa-gabungan/baterai]", error);
    return gagal("Gagal memuat data baterai", 500);
  }
}
