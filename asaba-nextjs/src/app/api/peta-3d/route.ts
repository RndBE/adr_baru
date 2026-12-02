import { NextRequest, NextResponse } from "next/server";
import type { Peta3dVersi } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { gagal, namaOperator } from "@/lib/api-kejadian";
import { LEVEL_ADMIN, levelAkun, tolakBukanAdmin } from "@/lib/akses-admin";
import { ekstensiSah, tokenSah, type LaporanOlah, type StatusVersi, type VersiPeta3d } from "@/lib/aturan-peta-3d";
import { mulaiProses, prismaPratinjau, statusTampil } from "@/lib/peta-3d-server";

export const dynamic = "force-dynamic";

const teks = (d: Date | null) => (d ? d.toISOString().slice(0, 19).replace("T", " ") : null);

function keRingkas(v: Peta3dVersi): VersiPeta3d {
  let laporan: LaporanOlah | null = null;
  try {
    laporan = v.laporan ? (JSON.parse(v.laporan) as LaporanOlah) : null;
  } catch {
    laporan = null;
  }
  const status = statusTampil(v) as StatusVersi;
  return {
    id: v.id,
    site: v.site,
    status,
    dibuat: teks(v.dibuat) ?? "",
    dibuatOleh: v.dibuat_oleh,
    dipasang: teks(v.dipasang),
    dipasangOleh: v.dipasang_oleh,
    sumberOrtofoto: v.sumber_ortofoto,
    sumberKontur: v.sumber_kontur,
    url: v.basemap_url,
    nodataUrl: v.basemap_nodata_url,
    kotak:
      v.basemap_min_e !== null && v.basemap_max_e !== null && v.basemap_min_n !== null && v.basemap_max_n !== null
        ? { minE: v.basemap_min_e, maxE: v.basemap_max_e, minN: v.basemap_min_n, maxN: v.basemap_max_n }
        : null,
    demUrl: v.basemap_dem_url,
    demMinZ: v.basemap_dem_min_z,
    demMaxZ: v.basemap_dem_max_z,
    laporan,
    galat: status === "gagal" && !v.galat ? "Pengolahan terputus (server dimulai ulang). Unggah ulang." : v.galat,
  };
}

/**
 * GET /api/peta-3d?site=<slug>
 * Versi peta 3D site ini (terbaru dulu, tanpa yang dibatalkan), posisi prisma
 * untuk pratinjau, dan apakah akun ini boleh mengubahnya.
 */
export async function GET(req: NextRequest) {
  try {
    const site = req.nextUrl.searchParams.get("site")?.trim();
    if (!site) return gagal(400, "Pilih site");
    const [versi, prismaTitik, level] = await Promise.all([
      prisma.peta3dVersi.findMany({
        where: { site, NOT: { status: "dibatalkan" } },
        orderBy: { id: "desc" },
        take: 30,
      }),
      prismaPratinjau(site),
      levelAkun(),
    ]);
    return NextResponse.json(
      { success: true, data: { versi: versi.map(keRingkas), prisma: prismaTitik, bolehUbah: level === LEVEL_ADMIN } },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[GET /api/peta-3d]", error);
    return gagal(500, "Gagal membaca peta 3D");
  }
}

/**
 * POST /api/peta-3d
 * Body: { site, ortofoto?: { token, nama }, kontur?: { token, nama } }
 * Olah unggahan (sudah lengkap lewat /api/peta-3d/unggah) jadi versi draf.
 * Hasilnya dipantau lewat GET; berjalan di latar karena DEM butuh beberapa detik.
 */
export async function POST(req: NextRequest) {
  try {
    const ditolak = await tolakBukanAdmin("Hanya akun admin yang boleh mengganti peta 3D");
    if (ditolak) return ditolak;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const site = typeof body.site === "string" ? body.site.trim() : "";
    const cfg = site ? await prisma.site.findUnique({ where: { slug: site }, select: { slug: true } }) : null;
    if (!cfg) return gagal(404, "Site tidak ditemukan");

    const baca = (k: "ortofoto" | "kontur") => {
      const v = body[k] as { token?: unknown; nama?: unknown } | undefined | null;
      if (!v) return null;
      const nama = typeof v.nama === "string" ? v.nama.trim() : "";
      if (!tokenSah(v.token) || !nama || !ekstensiSah(k, nama)) {
        throw new Error(k === "ortofoto" ? "Ortofoto harus berkas .ecw" : "Kontur harus berkas .dxf");
      }
      return { token: v.token, nama };
    };
    let ortofoto, kontur;
    try {
      ortofoto = baca("ortofoto");
      kontur = baca("kontur");
    } catch (e) {
      return gagal(400, e instanceof Error ? e.message : "Isian tidak sah");
    }
    if (!ortofoto && !kontur) return gagal(400, "Unggah ortofoto (.ecw), kontur (.dxf), atau keduanya");
    const sedang = await prisma.peta3dVersi.findFirst({ where: { site, status: "proses" }, orderBy: { id: "desc" } });
    if (sedang && statusTampil(sedang) === "proses") return gagal(409, "Masih ada unggahan yang sedang diolah untuk site ini");

    const id = await mulaiProses({ site, oleh: await namaOperator(), ortofoto, kontur });
    console.log(`[peta-3d] versi #${id} ${site}: diolah (${[ortofoto && `ECW ${ortofoto.nama}`, kontur && `DXF ${kontur.nama}`].filter(Boolean).join(", ")})`);
    return NextResponse.json({ success: true, id });
  } catch (error) {
    console.error("[POST /api/peta-3d]", error);
    return gagal(500, "Gagal memulai pengolahan");
  }
}
