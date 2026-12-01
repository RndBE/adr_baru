import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { gagal, namaOperator, tolakKodeAkses } from "@/lib/api-kejadian";
import { bacaR0Prisma, gantiR0Prisma, petaR0Prisma, type HasilGantiR0 } from "@/lib/r0-prisma";
import { bacaAcuanSite } from "@/lib/acuan-prisma";
import { acuanTerbaru } from "@/lib/aturan-acuan";
import { barisGantiR0Prisma, rapikanAlasan } from "@/lib/aturan-r0-prisma";
import { kabarkanSetelan } from "@/lib/laporan-wa-server";

export const dynamic = "force-dynamic";

/**
 * R0 per prisma (src/lib/aturan-r0-prisma.ts).
 *
 * GET    ?site=                                          → R0 site, R0 tiap prisma, dan acuan
 *                                                          arah bidik terbaru tiap prisma
 * POST   { site, id_prisma, id_log, alasan?, kode_akses } → tembakan prisma itu di
 *                                                          running id_log jadi titik nolnya
 * DELETE { site, id_prisma, kode_akses }                 → kembali ke R0 site
 *
 * Dijaga kode akses seperti mengganti R0 site (PATCH /api/log-kontrol/[id_log]).
 * Akun geotech dan viewer ditolak proxy.ts sebelum sampai sini (akses-level.ts).
 */
export async function GET(req: NextRequest) {
  try {
    const site = req.nextUrl.searchParams.get("site")?.trim() ?? "";
    if (!site) return gagal(400, "site wajib diisi");
    const [r0Site, daftar, r0Prisma, acuanArah] = await Promise.all([
      prisma.$queryRaw<Array<{ id_log: string; waktu: string }>>`
        SELECT id_log, DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS waktu
        FROM log_kontrol WHERE site = ${site} AND r0 = 1 LIMIT 1
      `,
      prisma.$queryRaw<Array<{ id_prisma: string; nama_prisma: string | null }>>`
        SELECT id_prisma, nama_prisma FROM t_prisma WHERE site = ${site}
      `,
      bacaR0Prisma(site),
      bacaAcuanSite(site),
    ]);
    const peta = petaR0Prisma(r0Prisma);
    // Acuan arah bidik yang terbaru = yang berlaku untuk running sekarang (aturan-acuan.ts).
    const arah = acuanTerbaru(acuanArah);
    const nomor = (id: string) => Number(id.replace(/\D/g, "")) || Infinity;
    return NextResponse.json({
      success: true,
      data: {
        r0_site: r0Site[0] ?? null,
        prisma: daftar
          .sort((a, b) => nomor(a.id_prisma) - nomor(b.id_prisma) || a.id_prisma.localeCompare(b.id_prisma))
          .map((p) => {
            const r = peta.get(p.id_prisma);
            const a = arah.get(p.id_prisma);
            return {
              id_prisma: p.id_prisma,
              nama_prisma: p.nama_prisma,
              r0: r
                ? {
                    id_log: r.idLog,
                    waktu: r.waktuSesi,
                    ditetapkan: r.ditetapkan,
                    oleh: r.oleh,
                    alasan: r.alasan,
                    geser_dibuang_mm: r.geserDibuangMm,
                  }
                : null,
              acuan_arah: a
                ? {
                    id_log: a.baris.id_kontrol,
                    waktu: a.waktuTembakan,
                    waktu_sesi: a.waktuSesi,
                    ditetapkan: a.ditetapkan,
                    oleh: a.oleh,
                    geser_diterima_mm: a.geserDiterimaMm,
                  }
                : null,
            };
          }),
      },
    });
  } catch (error) {
    console.error("[GET /api/r0-prisma]", error);
    return gagal(500, "Gagal membaca R0 prisma");
  }
}

async function ganti(req: NextRequest, cabut: boolean) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ditolak = await tolakKodeAkses(body.kode_akses);
  if (ditolak) return ditolak;

  const site = String(body.site ?? "").trim();
  const idPrisma = String(body.id_prisma ?? "").trim();
  const idLog = cabut ? null : String(body.id_log ?? "").trim();
  if (!site || !idPrisma) return gagal(400, "site dan id_prisma wajib diisi");
  if (idLog === "") return gagal(400, "Pilih running yang tembakannya jadi R0 prisma ini");

  const oleh = await namaOperator();
  const hasil: HasilGantiR0 = await gantiR0Prisma({ site, idPrisma, idLog, alasan: rapikanAlasan(body.alasan), oleh });
  if (!hasil.ok) return gagal(hasil.status, hasil.error);
  if (!hasil.berubah) return NextResponse.json({ success: true, data: { berubah: false } });

  const { ganti: isi, idLogPeringatan } = hasil;
  after(async () => {
    const kabar = await kabarkanSetelan(site, [barisGantiR0Prisma(isi)], oleh);
    if (idLogPeringatan !== null) {
      const ok = kabar !== null && /=ok\b/.test(kabar);
      await prisma.logPeringatan
        .update({
          where: { id: idLogPeringatan },
          data: { terkirim: ok, galat: (ok ? "R0 prisma diganti" : `R0 prisma diganti: ${kabar ?? "tidak terkirim"}`).slice(0, 255) },
        })
        .catch(() => undefined);
    }
  });
  return NextResponse.json({
    success: true,
    data: { berubah: true, dari: isi.dari, ke: isi.ke, nilai_lama_mm: isi.nilaiLamaMm, nilai_baru_mm: isi.nilaiBaruMm },
  });
}

export async function POST(req: NextRequest) {
  try {
    return await ganti(req, false);
  } catch (error) {
    console.error("[POST /api/r0-prisma]", error);
    return gagal(500, "Gagal menetapkan R0 prisma");
  }
}

export async function DELETE(req: NextRequest) {
  try {
    return await ganti(req, true);
  } catch (error) {
    console.error("[DELETE /api/r0-prisma]", error);
    return gagal(500, "Gagal mengembalikan prisma ke R0 site");
  }
}
