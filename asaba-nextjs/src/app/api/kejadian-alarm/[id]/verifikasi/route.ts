import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { asStatusLabel } from "@/lib/ambang";
import { getSite } from "@/lib/sites";
import { labelPrisma } from "@/lib/label-prisma";
import { bolehVerifikasi } from "@/lib/aturan-kejadian";
import { teksVerifikasiPrisma, validasiVerifikasiPrisma } from "@/lib/aturan-verifikasi-prisma";
import { namaPrismaSite, sekarangDb, teksWaktuDb } from "@/lib/kejadian-alarm";
import { simpanVerifikasiPrisma, terlibatKejadian } from "@/lib/verifikasi-prisma-server";
import { GRUP_TINDAK_LANJUT, kirimKabar } from "@/lib/kirim-peringatan";
import { bacaId, gagal, namaOperator, tolakAksesKejadian } from "@/lib/api-kejadian";

/**
 * POST /api/kejadian-alarm/[id]/verifikasi
 * Body: { kode_akses, prisma: [{ id_prisma, hasil: "benar" | "palsu", penyebab? }], catatan }
 *
 * Hasil cek lapangan PER PRISMA (migrasi 037, diminta 2 Des 2026): satu
 * kejadian bisa memuat prisma yang benar bergeser dan prisma yang palsu.
 * Boleh sebagian — prisma yang belum diisi tetap "belum diverifikasi" — dan
 * boleh diulang untuk membetulkan; yang terakhir berlaku. Satu catatan untuk
 * semua prisma yang disimpan bersamaan. Tiap simpan dikabarkan ke WhatsApp.
 *
 * Bentuk lama { hasil, penyebab?, catatan } diterapkan ke semua prisma yang
 * terlibat (halaman yang masih terbuka sejak sebelum pembaruan).
 *
 * Boleh setelah dikonfirmasi, atau setelah kejadiannya pulih sendiri.
 * Verifikasi tidak mengubah perhitungan apa pun. Pergeseran yang BENAR tetap
 * berstatus sampai arah bidik prismanya diperbarui (acuan baru prisma, lihat
 * aturan-acuan.ts), R0 diganti, atau ambangnya diubah.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = bacaId((await params).id);
    if (!id) return gagal(400, "Id kejadian tidak sah");

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const ditolak = await tolakAksesKejadian(body.kode_akses);
    if (ditolak) return ditolak;

    const k = await prisma.kejadianAlarm.findUnique({ where: { id } });
    if (!k) return gagal(404, "Kejadian tidak ditemukan");
    if (!bolehVerifikasi({ aktif: k.pulih === null, dikonfirmasi: k.dikonfirmasi !== null })) {
      return gagal(409, "Konfirmasi alarm dulu — sirenenya masih berbunyi");
    }

    const terlibat = (await terlibatKejadian(k)).map((t) => t.idPrisma);
    const isi = validasiVerifikasiPrisma(body, terlibat);
    if (!isi.ok) return gagal(400, isi.galat);

    const oleh = await namaOperator();
    const waktu = sekarangDb();
    const { belum } = await simpanVerifikasiPrisma({
      k,
      terlibat,
      pilihan: isi.prisma,
      catatan: isi.catatan,
      oleh,
      waktu,
    });
    console.log(
      `[kejadian] #${id} ${k.site}: diverifikasi ${isi.prisma.map((p) => `${p.idPrisma} ${p.hasil}`).join(", ")} oleh ${oleh}` +
        (belum.length ? ` — belum: ${belum.join(", ")}` : " — semua prisma terverifikasi")
    );

    const [cfg, nama] = await Promise.all([getSite(k.site), namaPrismaSite([k.site])]);
    const label = (idPrisma: string) => labelPrisma(idPrisma, nama.get(`${k.site}\u0000${idPrisma}`));
    const teks = teksVerifikasiPrisma({
      namaSite: cfg.nama,
      tingkatPuncak: asStatusLabel(k.tingkat_puncak) ?? "Normal",
      mulai: teksWaktuDb(k.mulai) ?? "",
      disimpan: isi.prisma.map((p) => ({ label: label(p.idPrisma), hasil: p.hasil, penyebab: p.penyebab })),
      belum: belum.map(label),
      catatan: isi.catatan,
      oleh,
      waktu: teksWaktuDb(waktu) ?? "",
    });
    // Kejadian Awas juga sampai ke grup Office: di sana Awas dikabarkan, dan
    // hasil verifikasinya harus menyusul ke tempat yang sama.
    const grup = asStatusLabel(k.tingkat_puncak) === "Awas" ? [...GRUP_TINDAK_LANJUT, "office" as const] : GRUP_TINDAK_LANJUT;
    after(async () => {
      console.log(`[kejadian] #${id} kabar verifikasi: ${await kirimKabar(k.site, teks, grup)}`);
    });

    return NextResponse.json({ success: true, belum: belum.length });
  } catch (error) {
    console.error("[POST /api/kejadian-alarm/[id]/verifikasi]", error);
    return gagal(500, "Gagal menyimpan verifikasi");
  }
}
