import { NextRequest, NextResponse } from "next/server";
import { kunciApiCocok } from "@/lib/kunci-api";
import { jalankanRingkasanJam } from "@/lib/ringkasan-jam-server";

export const dynamic = "force-dynamic";

/**
 * POST /api/jadwal-running/ringkasan-jam
 *
 * Ringkasan per jam ke grup WhatsApp hasil penembakan (src/lib/ringkasan-jam.ts).
 * Dipanggil cron server tiap menit sesudah /api/jadwal-running/senyap-malam,
 * dengan kunci yang sama (header `X-API-Key` = env `JADWAL_RUNNING_KEY`). Jam
 * yang baru lewat diproses sekali, antara menit ke-8 dan ke-40 jam berikutnya;
 * panggilan lain langsung kembali dengan `diproses: []`.
 */
export async function POST(req: NextRequest) {
  const kunci = process.env.JADWAL_RUNNING_KEY?.trim();
  if (!kunci) {
    return NextResponse.json({ success: false, error: "Pelaksana jadwal belum dikonfigurasi" }, { status: 503 });
  }
  if (!kunciApiCocok(req.headers.get("x-api-key"), kunci)) {
    return NextResponse.json({ success: false, error: "Kunci API salah" }, { status: 401 });
  }
  try {
    const diproses = await jalankanRingkasanJam();
    for (const h of diproses) {
      console.log(
        `[ringkasan-jam] ${h.site} ${h.jam}: ${h.hasil}, ${h.jumlahRunning} running, ` +
          `${h.jumlahPrisma} prisma di atas ambang${h.galat ? ` — ${h.galat}` : ""}`
      );
    }
    return NextResponse.json({ success: true, diproses });
  } catch (error) {
    console.error("[POST /api/jadwal-running/ringkasan-jam]", error);
    return NextResponse.json({ success: false, error: "Gagal menjalankan ringkasan per jam" }, { status: 500 });
  }
}
