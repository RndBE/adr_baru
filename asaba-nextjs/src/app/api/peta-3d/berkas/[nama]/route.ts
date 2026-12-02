import { NextRequest, NextResponse } from "next/server";
import { gagal } from "@/lib/api-kejadian";
import { namaBerkasSah } from "@/lib/aturan-peta-3d";
import { bacaBerkas } from "@/lib/peta-3d-server";

/**
 * GET /api/peta-3d/berkas/<site>-v<id>-<ortofoto.jpg|topeng.png|dem.png>
 * Aset peta 3D hasil unggahan. Namanya memuat nomor versi dan tidak pernah
 * ditimpa, jadi boleh disimpan peramban selamanya.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ nama: string }> }) {
  const nama = (await params).nama;
  if (!namaBerkasSah(nama)) return gagal(404, "Berkas tidak ditemukan");
  const isi = await bacaBerkas(nama);
  if (!isi) return gagal(404, "Berkas tidak ditemukan");
  return new NextResponse(new Uint8Array(isi), {
    headers: {
      "Content-Type": nama.endsWith(".jpg") ? "image/jpeg" : "image/png",
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
