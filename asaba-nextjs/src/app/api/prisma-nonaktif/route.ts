import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSite } from "@/lib/sites";
import { asStatusLabel } from "@/lib/ambang";
import { tingkatSite } from "@/lib/ews";
import { labelPrisma } from "@/lib/label-prisma";
import { GRUP_GEOTEK_TEKNIS, kirimKabar } from "@/lib/kirim-peringatan";
import { gagal, namaOperator, tolakAksesKejadian } from "@/lib/api-kejadian";
import { sekarangDb, sinkronEws, teksWaktuDb } from "@/lib/kejadian-alarm";
import { nonaktifPadaSite, riwayatNonaktif } from "@/lib/prisma-nonaktif";
import { teksDiaktifkan, teksDinonaktifkan, validasiNonaktif } from "@/lib/aturan-prisma-nonaktif";

export const dynamic = "force-dynamic";

/**
 * Prisma dinonaktifkan sementara (src/lib/aturan-prisma-nonaktif.ts).
 *
 * GET    ?site=&id_prisma=                        → { aktif, riwayat }
 * POST   { site, id_prisma, menit, alasan, kode_akses } → nonaktifkan
 * DELETE { id, kode_akses }                       → aktifkan lagi sebelum waktunya
 *
 * Dijaga kode akses seperti konfirmasi alarm (akun geotech memakai login
 * pribadinya): menonaktifkan prisma berarti prisma itu tidak dipantau.
 */
export async function GET(req: NextRequest) {
  const site = req.nextUrl.searchParams.get("site")?.trim() ?? "";
  const idPrisma = req.nextUrl.searchParams.get("id_prisma")?.trim() || null;
  if (!site) return gagal(400, "site wajib diisi");
  const kini = teksWaktuDb(sekarangDb()) as string;
  const aktifSemua = await nonaktifPadaSite(site, kini);
  return NextResponse.json({
    success: true,
    data: {
      aktif: idPrisma ? aktifSemua.get(idPrisma) ?? null : [...aktifSemua.values()],
      riwayat: await riwayatNonaktif(site, idPrisma),
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const ditolak = await tolakAksesKejadian(body.kode_akses);
    if (ditolak) return ditolak;

    const site = String(body.site ?? "").trim();
    const idPrisma = String(body.id_prisma ?? "").trim();
    const menit = Number(body.menit);
    const alasan = String(body.alasan ?? "").trim();
    if (!site || !idPrisma) return gagal(400, "site dan id_prisma wajib diisi");
    const galat = validasiNonaktif({ menit, alasan });
    if (galat) return gagal(400, galat);

    const target = await prisma.prismaTarget.findFirst({
      where: { site, id_prisma: idPrisma },
      select: { nama_prisma: true },
    });
    if (!target) return gagal(404, `Prisma ${idPrisma} tidak terdaftar di site ini`);

    const oleh = await namaOperator();
    const mulai = sekarangDb();
    const sampai = new Date(mulai.getTime() + menit * 60_000);

    // Yang masih berlaku untuk prisma ini diakhiri sekarang (perpanjangan =
    // catatan baru), supaya riwayatnya tetap utuh.
    await prisma.prismaNonaktif.updateMany({
      where: { site, id_prisma: idPrisma, diakhiri: null, sampai: { gt: mulai } },
      data: { diakhiri: mulai, diakhiri_oleh: oleh },
    });
    const baru = await prisma.prismaNonaktif.create({
      data: { site, id_prisma: idPrisma, mulai, sampai, alasan, oleh },
    });

    // Status prisma dimulai dari awal: saat aktif lagi, ia dinilai seperti
    // prisma yang baru dipasang — tidak membawa calon, hitungan gagal, atau
    // tingkat lama yang tidak lagi diketahui benar-tidaknya.
    await prisma.statusPrisma.updateMany({
      where: { site, id_prisma: idPrisma },
      data: { tingkat: "Normal", tingkat_calon: null, hitung_calon: 0, gagal_beruntun: 0 },
    });

    // Sirene mengikuti tingkat site TANPA prisma ini, langsung — tidak
    // menunggu siklus berikutnya.
    const cfg = await getSite(site);
    const ews = await sinkronEws(site, cfg.idLoggerEws, await tingkatSiteKini(site));

    const label = labelPrisma(idPrisma, target.nama_prisma);
    const teks = teksDinonaktifkan({
      namaSite: cfg.nama,
      label,
      sampai: teksWaktuDb(sampai) as string,
      alasan,
      oleh,
    });
    console.log(`[prisma-nonaktif] ${site} ${idPrisma}: dinonaktifkan oleh ${oleh} s.d. ${teksWaktuDb(sampai)} (${alasan}), ews=${ews}`);
    after(async () => {
      console.log(`[prisma-nonaktif] ${site} ${idPrisma} kabar: ${await kirimKabar(site, teks, GRUP_GEOTEK_TEKNIS)}`);
    });
    return NextResponse.json({ success: true, data: { id: baru.id, sampai: teksWaktuDb(sampai), ews } });
  } catch (e) {
    console.error("[POST /api/prisma-nonaktif]", e);
    return gagal(500, "Gagal menonaktifkan prisma");
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const ditolak = await tolakAksesKejadian(body.kode_akses);
    if (ditolak) return ditolak;
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return gagal(400, "id tidak sah");

    const n = await prisma.prismaNonaktif.findUnique({ where: { id } });
    if (!n) return gagal(404, "Catatan nonaktif tidak ditemukan");
    const kini = sekarangDb();
    if (n.diakhiri || n.sampai.getTime() <= kini.getTime()) return gagal(409, "Prisma ini sudah aktif lagi");

    const oleh = await namaOperator();
    await prisma.prismaNonaktif.update({ where: { id }, data: { diakhiri: kini, diakhiri_oleh: oleh } });
    await prisma.statusPrisma.updateMany({
      where: { site: n.site, id_prisma: n.id_prisma },
      data: { tingkat_calon: null, hitung_calon: 0, gagal_beruntun: 0 },
    });

    const [cfg, target] = await Promise.all([
      getSite(n.site),
      prisma.prismaTarget.findFirst({ where: { site: n.site, id_prisma: n.id_prisma }, select: { nama_prisma: true } }),
    ]);
    const teks = teksDiaktifkan({ namaSite: cfg.nama, label: labelPrisma(n.id_prisma, target?.nama_prisma), oleh });
    console.log(`[prisma-nonaktif] ${n.site} ${n.id_prisma}: diaktifkan lagi oleh ${oleh}`);
    after(async () => {
      console.log(`[prisma-nonaktif] ${n.site} ${n.id_prisma} kabar: ${await kirimKabar(n.site, teks, GRUP_GEOTEK_TEKNIS)}`);
    });
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[DELETE /api/prisma-nonaktif]", e);
    return gagal(500, "Gagal mengaktifkan prisma");
  }
}

/** Tingkat site dari status_prisma, tanpa prisma yang sedang nonaktif. */
async function tingkatSiteKini(site: string) {
  const [status, terdaftar, nonaktif] = await Promise.all([
    prisma.statusPrisma.findMany({ where: { site }, select: { id_prisma: true, tingkat: true } }),
    prisma.prismaTarget.findMany({ where: { site }, select: { id_prisma: true } }),
    nonaktifPadaSite(site, teksWaktuDb(sekarangDb()) as string),
  ]);
  const ada = new Set(terdaftar.map((p) => p.id_prisma));
  return tingkatSite(
    status
      .filter((s) => ada.has(s.id_prisma) && !nonaktif.has(s.id_prisma))
      .map((s) => asStatusLabel(s.tingkat) ?? "Normal")
  );
}
