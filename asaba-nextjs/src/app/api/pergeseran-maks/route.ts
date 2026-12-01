import { NextRequest, NextResponse } from "next/server";
import { pergeseranMaksSejakR0 } from "@/lib/pergeseran-maks";

export const dynamic = "force-dynamic";

/**
 * GET ?site= → pergeseran terbesar dari seluruh tembakan sah sejak R0 site
 * (kartu Ringkasan Dashboard). Lihat @/lib/pergeseran-maks.
 */
export async function GET(req: NextRequest) {
  try {
    const site = req.nextUrl.searchParams.get("site")?.trim() ?? "";
    if (!site) return NextResponse.json({ success: false, error: "site wajib diisi" }, { status: 400 });
    return NextResponse.json({ success: true, data: await pergeseranMaksSejakR0(site) });
  } catch (e) {
    console.error("[pergeseran-maks]", e);
    return NextResponse.json({ success: false, error: "Gagal membaca pergeseran terbesar" }, { status: 500 });
  }
}
