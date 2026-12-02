import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { bacaId, gagal, namaOperator } from "@/lib/api-kejadian";
import { tolakBukanAdmin } from "@/lib/akses-admin";
import { bolehBatal, bolehPasang } from "@/lib/aturan-peta-3d";
import { hapusBerkasVersi, pasangVersi, statusTampil } from "@/lib/peta-3d-server";

/**
 * POST /api/peta-3d/[id]
 * Body: { aksi: "pasang" | "batal" }
 *   pasang — draf atau arsip menjadi peta site (t_site.basemap_*); yang
 *            terpasang sebelumnya jadi arsip. Mengembalikan versi lama = pasang.
 *   batal  — buang draf (atau olahan gagal) beserta berkasnya.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ditolak = await tolakBukanAdmin("Hanya akun admin yang boleh mengganti peta 3D");
    if (ditolak) return ditolak;
    const id = bacaId((await params).id);
    if (!id) return gagal(400, "Id versi tidak sah");
    const body = (await req.json().catch(() => ({}))) as { aksi?: unknown };
    const v = await prisma.peta3dVersi.findUnique({ where: { id } });
    if (!v) return gagal(404, "Versi tidak ditemukan");
    const status = statusTampil(v);
    const oleh = await namaOperator();

    if (body.aksi === "pasang") {
      if (!bolehPasang(status)) return gagal(409, `Versi berstatus ${status} tidak bisa dipasang`);
      if (!v.basemap_url || v.basemap_min_e === null) return gagal(409, "Versi ini tidak punya ortofoto");
      await pasangVersi(v, oleh);
      console.log(`[peta-3d] versi #${id} ${v.site} dipasang oleh ${oleh}`);
      return NextResponse.json({ success: true });
    }
    if (body.aksi === "batal") {
      if (!bolehBatal(status)) return gagal(409, `Versi berstatus ${status} tidak bisa dibuang`);
      await hapusBerkasVersi(v.site, v.id);
      await prisma.peta3dVersi.update({ where: { id }, data: { status: "dibatalkan" } });
      console.log(`[peta-3d] versi #${id} ${v.site} dibuang oleh ${oleh}`);
      return NextResponse.json({ success: true });
    }
    return gagal(400, "Aksi tidak dikenal");
  } catch (error) {
    console.error("[POST /api/peta-3d/[id]]", error);
    return gagal(500, "Gagal memproses versi peta");
  }
}
