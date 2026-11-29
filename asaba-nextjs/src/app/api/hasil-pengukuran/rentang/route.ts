import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSite } from "@/lib/sites";
import { cariAcuanR0 } from "@/lib/log-kontrol";
import { nomorSlot } from "@/lib/step-record";
import { hasilTembakan, type BarisTembakan, type HasilTembakan } from "@/lib/hasil-tembakan";

/**
 * GET /api/hasil-pengukuran/rentang?site=…&dari=YYYY-MM-DD HH:MM:SS&sampai=…
 *
 * Catatan ukur SEMUA running satu site dalam rentang waktu — bahan Unduh Excel
 * rentang tanggal di halaman Hasil Pengukuran. Satu running sama dengan satu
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
  temp_tembak: HasilTembakan;
}

export interface SesiRentang {
  id_log: string;
  /** Jam dinding running, "YYYY-MM-DD HH:MM:SS". */
  waktu: string;
  rows: BarisRentang[];
}

export async function GET(request: NextRequest) {
  try {
    const q = request.nextUrl.searchParams;
    const site = (q.get("site") ?? "").trim();
    const dari = (q.get("dari") ?? "").trim();
    const sampai = (q.get("sampai") ?? "").trim();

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

    const dasar = {
      site: { slug: siteConfig.slug, nama: siteConfig.nama },
      dari,
      sampai,
    };
    const idR0 = await cariAcuanR0(site);
    if (sesi.length === 0 || !idR0) {
      return NextResponse.json({ success: true, data: { ...dasar, sesi: [] } });
    }

    // Prisma site ini, urut nomor slot (P1, P2, …, P10).
    const prismaSite = (
      await prisma.$queryRaw<Array<{ id_prisma: string; nama_prisma: string | null }>>`
        SELECT id_prisma, nama_prisma FROM t_prisma WHERE site = ${site}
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

    const acuanBaru = await bacaAcuanBaru(site);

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
      for (const p of prismaSite) {
        const sekarang = tembakan.get(p.id_prisma);
        const acuan = acuanUntuk(acuanBaru, p.id_prisma, s.waktu) ?? r0.get(p.id_prisma);
        if (!sekarang || !acuan) continue;
        rows.push({
          id_prisma: p.id_prisma,
          nama_prisma: String(sekarang.sensor3 || p.nama_prisma || ""),
          waktu: sekarang.waktu,
          temp_tembak: hasilTembakan(sekarang, acuan, siteConfig.rotation),
        });
      }
      if (rows.length > 0) hasil.push({ id_log: s.id_log, waktu: s.waktu, rows });
    }

    return NextResponse.json({ success: true, data: { ...dasar, sesi: hasil } });
  } catch (error) {
    console.error("[GET /api/hasil-pengukuran/rentang]", error);
    return galat("Gagal mengambil data rentang", 500);
  }
}

function galat(pesan: string, status: number) {
  return NextResponse.json({ success: false, error: pesan }, { status });
}

interface AcuanTercatat {
  id: number;
  idPrisma: string;
  /** Jam dinding sesi tempat acuan itu ditembak. */
  waktuSesi: string;
  baris: BarisRts;
}

/**
 * Seluruh acuan baru site ini (pembaruan arah bidik, migrasi 025). Kosong bila
 * tabelnya belum ada — perhitungan kembali ke R0, sama dengan acuanBerlaku().
 */
async function bacaAcuanBaru(site: string): Promise<AcuanTercatat[]> {
  try {
    const baris = await prisma.$queryRaw<Array<BarisRts & { id_acuan: number; id_prisma: string; waktu_sesi: string }>>`
      SELECT a.id AS id_acuan, a.id_prisma,
             DATE_FORMAT(la.datetime, '%Y-%m-%d %H:%i:%s') AS waktu_sesi,
             r.id, r.id_kontrol, r.sensor1, r.sensor3, r.sensor5, r.sensor6, r.sensor7,
             r.sensor8, r.sensor9, r.sensor10,
             DATE_FORMAT(r.waktu, '%Y-%m-%d %H:%i:%s') AS waktu
      FROM acuan_prisma a
      JOIN rts r ON r.id = a.id_rts
      JOIN log_kontrol la ON la.id_log = a.id_log
      WHERE a.site = ${site}
    `;
    return baris.map((b) => ({
      id: Number(b.id_acuan),
      idPrisma: b.id_prisma,
      waktuSesi: b.waktu_sesi,
      baris: b,
    }));
  } catch (e) {
    console.error(`[hasil-pengukuran/rentang] ${site}: acuan baru tidak terbaca, dihitung terhadap R0:`, e instanceof Error ? e.message : e);
    return [];
  }
}

/**
 * Acuan baru yang berlaku untuk prisma ini pada running bertanggal `waktuSesi`:
 * yang sesinya lebih awal dari running itu, dan di antara itu yang terbaru
 * (id terbesar) — aturan acuanBerlaku() + acuanTerbaru().
 */
function acuanUntuk(daftar: AcuanTercatat[], idPrisma: string, waktuSesi: string): BarisRts | undefined {
  let pilih: AcuanTercatat | undefined;
  for (const a of daftar) {
    if (a.idPrisma !== idPrisma || !(a.waktuSesi < waktuSesi)) continue;
    if (!pilih || a.id > pilih.id) pilih = a;
  }
  return pilih?.baris;
}
