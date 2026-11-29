import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";


/**
 * GET /api/log-kontrol
 * Ambil riwayat running dari log_kontrol beserta data prisma per sesi.
 * Setara dengan query log_kontrol di Adr::kontrol() CI3.
 *
 * Query params:
 * - limit: jumlah log (default 10, max 100)
 * - site: filter berdasarkan site (optional)
 * - with_prisma: "true"  sertakan data prisma per log (default true)
 * - r0: "1" hanya sesi yang ditandai acuan R0 (butuh site). Halaman yang
 *   menampilkan tanggal R0 dulu mencarinya di daftar sesi terbaru, dan sesi
 *   R0 cepat tergeser keluar daftar itu saat running berjalan tiap 10 menit.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const limit = Math.min(parseInt(searchParams.get("limit") || "10"), 100);
    const site = searchParams.get("site");
    const withPrisma = searchParams.get("with_prisma") !== "false";
    const hanyaR0 = searchParams.get("r0") === "1";

    // Query log_kontrol
    let logs: Array<Record<string, unknown>> = [];
    if (hanyaR0) {
      logs = site
        ? await prisma.$queryRaw<Array<Record<string, unknown>>>`
            SELECT id_log, id_logger, datetime, site, r0, prisma, dipicu
            FROM log_kontrol
            WHERE site = ${site} AND r0 = 1
            ORDER BY datetime DESC
            LIMIT ${limit}
          `
        : [];
    } else if (site) {
      logs = await prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT id_log, id_logger, datetime, site, r0, prisma, dipicu
        FROM log_kontrol
        WHERE site = ${site}
        ORDER BY datetime DESC
        LIMIT ${limit}
      `;
    } else {
      logs = await prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT id_log, id_logger, datetime, site, r0, prisma, dipicu
        FROM log_kontrol
        ORDER BY datetime DESC
        LIMIT ${limit}
      `;
    }

    // Sertakan data prisma per sesi jika diminta
    let result = logs;
    if (withPrisma && logs.length > 0) {
      result = await Promise.all(
        logs.map(async (lg) => {
          const idLog = lg.id_log as string;
          // Hanya baris yang benar-benar berisi pembacaan prisma.
          // Selain hasil tembakan, tabel `rts` juga memuat baris heartbeat
          // dengan sensor1 = '0' — jumlahnya bisa ratusan kali lipat (sesi
          // 101109: 1183 baris heartbeat vs 10 prisma sungguhan), sehingga
          // ikut terhitung membuat "Prisma Count" jadi ngawur.
          //
          // sensor8/9/10 = N, E, Z target (PROTOKOL_MQTT_ADR bagian F). Alias
          // di SELECT ini sempat terbalik, sehingga N dan E tertukar.
          const rtsData = await prisma.$queryRaw<Array<Record<string, unknown>>>`
            SELECT sensor1 as id_prisma, sensor8 as N, sensor9 as E, sensor10 as Z,
              sensor3 as nama_prisma, waktu
            FROM rts
            WHERE id_kontrol = ${idLog}
              AND sensor1 <> ''
              AND sensor1 <> '0'
          `;

          const data_kirim = (rtsData as Array<Record<string, unknown>>).map((v) => ({
            id_prisma: v.id_prisma,
            nama_prisma: v.nama_prisma,
            E: v.E,
            N: v.N,
            Z: v.Z,
            waktu: v.waktu,
            status:
              v.E !== 0 && v.N !== 0 && v.Z !== 0
                ? "Success"
                : "Failed",
          }));

          // Hitung prisma yang BERBEDA, bukan jumlah baris: satu prisma bisa
          // ditembak lebih dari sekali dalam satu sesi.
          const prismaUnik = new Set(data_kirim.map((d) => String(d.id_prisma)));
          const sukses = new Set(
            data_kirim.filter((d) => d.status === "Success").map((d) => String(d.id_prisma))
          );

          return {
            ...lg,
            data_kirim,
            prisma_count: prismaUnik.size,
            success_count: sukses.size,
          };
        })
      );
    }

    return NextResponse.json({
      success: true,
      data: result,
      total: result.length,
    });
  } catch (error) {
    console.error("[GET /api/log-kontrol]", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch log kontrol" },
      { status: 500 }
    );
  }
}
