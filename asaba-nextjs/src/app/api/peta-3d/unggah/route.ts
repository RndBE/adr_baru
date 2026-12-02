import { NextRequest, NextResponse } from "next/server";
import { gagal } from "@/lib/api-kejadian";
import { tolakBukanAdmin } from "@/lib/akses-admin";
import { UKURAN_POTONGAN, tokenSah, type JenisUnggahan } from "@/lib/aturan-peta-3d";
import { simpanPotongan } from "@/lib/peta-3d-server";

/**
 * POST /api/peta-3d/unggah?token=<uuid>&jenis=ortofoto|kontur&offset=<byte>
 * Badan: satu potongan berkas mentah (application/octet-stream), paling besar
 * UKURAN_POTONGAN. Dipotong supaya ECW ratusan MB tidak terbentur batas badan
 * permintaan proxy Next (10 MB) dan nginx (128 MB).
 */
export async function POST(req: NextRequest) {
  try {
    const ditolak = await tolakBukanAdmin("Hanya akun admin yang boleh mengganti peta 3D");
    if (ditolak) return ditolak;
    const q = req.nextUrl.searchParams;
    const token = q.get("token");
    const jenis = q.get("jenis");
    const offset = Number(q.get("offset"));
    if (!tokenSah(token)) return gagal(400, "Token unggahan tidak sah");
    if (jenis !== "ortofoto" && jenis !== "kontur") return gagal(400, "Jenis unggahan tidak dikenal");
    if (!Number.isInteger(offset) || offset < 0) return gagal(400, "Offset tidak sah");
    const data = Buffer.from(await req.arrayBuffer());
    if (data.length === 0 || data.length > UKURAN_POTONGAN) return gagal(400, "Ukuran potongan tidak sah");
    const diterima = await simpanPotongan(token, jenis as JenisUnggahan, offset, data);
    return NextResponse.json({ success: true, diterima });
  } catch (error) {
    const pesan = error instanceof Error ? error.message : "Gagal menyimpan potongan";
    console.error("[POST /api/peta-3d/unggah]", pesan);
    return gagal(409, pesan);
  }
}
