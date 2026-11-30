import { NextRequest, NextResponse, after } from "next/server";
import { kunciApiCocok } from "@/lib/kunci-api";
import { GRUP_EWS, GRUP_GANGGUAN, kirimKabar, kirimTeksWhatsapp } from "@/lib/kirim-peringatan";
import { catatKabarGangguan, jalankanPantauGangguan, jalankanPengingat } from "@/lib/pemberitahuan-server";
import { catatLaporan, jalankanLaporanTerjadwal } from "@/lib/laporan-wa-server";

export const dynamic = "force-dynamic";

/**
 * POST /api/jadwal-running/pemberitahuan
 *
 * Pemberitahuan WhatsApp tahap 2 (src/lib/aturan-pemberitahuan.ts): pengingat
 * alarm Siaga/Awas yang belum dikonfirmasi (grup EWS) dan pemantauan terganggu
 * (grup EWS, Geotek, Teknis). Dipanggil cron server tiap menit dengan kunci
 * yang sama seperti /api/jadwal-running/senyap-malam: header `X-API-Key` = env
 * `JADWAL_RUNNING_KEY`.
 *
 * Juga laporan terjadwal tahap 3 (src/lib/laporan-wa.ts): ringkasan geotek
 * (Geotek), kesehatan alat (Teknis), ringkasan harian (Office).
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
    const [pengingat, gangguan, laporan] = await Promise.all([
      jalankanPengingat(),
      jalankanPantauGangguan(),
      jalankanLaporanTerjadwal(),
    ]);
    if (pengingat.length > 0 || gangguan.length > 0 || laporan.length > 0) {
      after(async () => {
        for (const p of pengingat) {
          console.log(`[pemberitahuan] #${p.id} pengingat kabar: ${await kirimKabar(p.site, p.teks, GRUP_EWS)}`);
        }
        for (const g of gangguan) {
          const kabar = await kirimKabar(g.site, g.teks, GRUP_GANGGUAN);
          console.log(`[pemberitahuan] gangguan #${g.id} ${g.jenis} kabar: ${kabar}`);
          await catatKabarGangguan(g, kabar);
        }
        for (const l of laporan) {
          // Laporan bukan alarm: tidak jatuh ke grup EWS bila grupnya belum disetel.
          const h = await kirimTeksWhatsapp(l.site, l.teks, l.grup, { cadanganEws: false });
          const hasil = h.ok ? "dikirim" : `gagal: ${h.galat}`;
          console.log(`[laporan-wa] ${l.site} ${l.jenis} ${l.periode}: ${hasil}`);
          await catatLaporan(l, hasil);
        }
      });
    }
    return NextResponse.json({
      success: true,
      pengingat: pengingat.map((p) => ({ id: p.id, site: p.site })),
      gangguan: gangguan.map((g) => ({ id: g.id, site: g.site, jenis: g.jenis })),
      laporan: laporan.map((l) => ({ site: l.site, jenis: l.jenis, periode: l.periode })),
    });
  } catch (error) {
    console.error("[POST /api/jadwal-running/pemberitahuan]", error);
    return NextResponse.json({ success: false, error: "Gagal menjalankan pemberitahuan" }, { status: 500 });
  }
}
