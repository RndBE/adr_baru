import { NextRequest, NextResponse } from "next/server";
import { statusPrismaDasbor } from "@/lib/status-prisma-dasbor";

export const dynamic = "force-dynamic";

/**
 * GET ?site=&id_log= → kondisi tiap prisma untuk panel Dashboard: tingkat
 * alarm resmi sesudah running id_log (bawaan: running terakhir) dan tembakan
 * sah terakhir yang menentukannya. Lihat @/lib/status-prisma-dasbor.
 */
export async function GET(req: NextRequest) {
  try {
    const site = req.nextUrl.searchParams.get("site")?.trim() ?? "";
    const idLog = req.nextUrl.searchParams.get("id_log")?.trim() || null;
    if (!site) return NextResponse.json({ success: false, error: "site wajib diisi" }, { status: 400 });
    const data = await statusPrismaDasbor(site, idLog);
    return NextResponse.json({ success: true, data });
  } catch (e) {
    console.error("[status-prisma]", e);
    return NextResponse.json({ success: false, error: "Gagal membaca status prisma" }, { status: 500 });
  }
}
