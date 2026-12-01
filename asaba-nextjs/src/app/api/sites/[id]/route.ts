import { NextRequest, NextResponse, after } from "next/server";
import { namaOperator } from "@/lib/api-kejadian";
import { bedaSetelanSite } from "@/lib/laporan-wa";
import { kabarkanSetelan } from "@/lib/laporan-wa-server";
import { prisma } from "@/lib/prisma";
import { invalidateSiteCache } from "@/lib/sites";
import { normalizeBody, validate } from "@/lib/site-validation";
import { KOLOM_AKURASI, KOLOM_AMBANG } from "@/lib/ambang-kolom";

// GET /api/sites/[id]
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const data = await prisma.site.findUnique({ where: { id: parseInt(id) } });
    if (!data)
      return NextResponse.json({ success: false, error: "Tidak ditemukan" }, { status: 404 });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("[GET /api/sites/[id]]", error);
    return NextResponse.json({ success: false, error: "Gagal mengambil data" }, { status: 500 });
  }
}

// PUT /api/sites/[id]
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const idNum = parseInt(id);
    const body = (await req.json()) as Record<string, unknown>;

    const lama = await prisma.site.findUnique({ where: { id: idNum } });
    if (!lama)
      return NextResponse.json({ success: false, error: "Tidak ditemukan" }, { status: 404 });

    // Ambang dan akurasi RTS yang TIDAK dikirim diisi nilai lamanya. Form Data
    // Site mengirim semuanya, tapi pemanggil lain belum tentu — dan tanpa ini
    // normalizeBody() memasang bawaan 50/100/200 mm dan 2" · 2 mm + 2 ppm,
    // diam-diam mengubah kapan site itu memicu peringatan.
    for (const k of [
      ...KOLOM_AMBANG,
      ...KOLOM_AKURASI,
      "konfirmasi_pulih_sesi",
      "masa_tenang_menit",
      "siaga_awas_langsung",
      "pengingat_awas_menit",
      "pengingat_siaga_menit",
      "gangguan_menit",
      "kabar_gagal_siklus",
      "jam_ringkasan_geotek",
      "jam_laporan_harian",
      "batas_baterai_v",
    ] as const) {
      if (!(k in body)) body[k] = lama[k];
    }

    const data = normalizeBody(body);
    const err = validate(data);
    if (err) return NextResponse.json({ success: false, error: err }, { status: 400 });

    // Slug adalah kunci yang menghubungkan ke log_kontrol.site. Mengubahnya akan
    // memutus seluruh riwayat pengukuran site ini, jadi tolak kalau sudah ada data.
    if (data.slug !== lama.slug) {
      const [{ n }] = await prisma.$queryRaw<Array<{ n: bigint }>>`
        SELECT COUNT(*) AS n FROM log_kontrol WHERE site = ${lama.slug}
      `;
      if (Number(n) > 0) {
        return NextResponse.json(
          {
            success: false,
            error:
              `Slug tidak bisa diubah: sudah ada ${Number(n)} data pengukuran ` +
              `yang memakai "${lama.slug}". Mengubahnya akan memutus riwayat site ini.`,
          },
          { status: 409 }
        );
      }
      const bentrok = await prisma.site.findUnique({ where: { slug: data.slug } });
      if (bentrok)
        return NextResponse.json(
          { success: false, error: `Slug "${data.slug}" sudah dipakai` },
          { status: 409 }
        );
    }

    // Tanpa foreign key, site bisa menunjuk logger yang tidak ada — dan seluruh
    // perintahnya akan dikirim ke topik MQTT yang tidak didengar siapa pun,
    // tanpa satu pun pesan galat.
    if (data.id_logger) {
      const adaLogger = await prisma.logger.findFirst({ where: { id_logger: data.id_logger } });
      if (!adaLogger)
        return NextResponse.json(
          { success: false, error: `Logger "${data.id_logger}" tidak terdaftar di master data` },
          { status: 400 }
        );
    }

    if (data.id_logger_ews) {
      const adaEws = await prisma.logger.findFirst({ where: { id_logger: data.id_logger_ews } });
      if (!adaEws)
        return NextResponse.json(
          { success: false, error: `EWS: logger "${data.id_logger_ews}" tidak terdaftar di master data` },
          { status: 400 }
        );
    }

    const updated = await prisma.site.update({ where: { id: idNum }, data });
    invalidateSiteCache();

    // Perubahan setelan dikabarkan ke grup Geotek + Teknis (laporan-wa.ts):
    // ambang, aturan alarm, jadwal laporan, logger. Nama pengubah dibaca
    // sekarang, selagi sesi permintaannya masih ada.
    const apa = bedaSetelanSite(lama as unknown as Record<string, unknown>, updated as unknown as Record<string, unknown>);
    if (apa.length > 0) {
      const oleh = await namaOperator();
      after(() => kabarkanSetelan(updated.slug, apa, oleh));
    }
    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    console.error("[PUT /api/sites/[id]]", error);
    return NextResponse.json({ success: false, error: "Gagal mengupdate site" }, { status: 500 });
  }
}

// DELETE /api/sites/[id]
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const idNum = parseInt(id);

    const site = await prisma.site.findUnique({ where: { id: idNum } });
    if (!site)
      return NextResponse.json({ success: false, error: "Tidak ditemukan" }, { status: 404 });

    // Site yang masih punya data pengukuran tidak boleh dihapus — barisnya akan
    // jatuh ke fallback dan status bahayanya dihitung dengan ambang yang salah.
    // Arahkan ke nonaktifkan saja.
    const [{ n }] = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT COUNT(*) AS n FROM log_kontrol WHERE site = ${site.slug}
    `;
    if (Number(n) > 0) {
      return NextResponse.json(
        {
          success: false,
          error:
            `Site "${site.nama}" masih punya ${Number(n)} data pengukuran dan tidak bisa dihapus. ` +
            `Nonaktifkan saja agar riwayatnya tetap bisa dibaca dengan ambang yang benar.`,
        },
        { status: 409 }
      );
    }

    await prisma.site.delete({ where: { id: idNum } });
    invalidateSiteCache();
    return NextResponse.json({ success: true, message: "Site berhasil dihapus" });
  } catch (error) {
    console.error("[DELETE /api/sites/[id]]", error);
    return NextResponse.json({ success: false, error: "Gagal menghapus site" }, { status: 500 });
  }
}
