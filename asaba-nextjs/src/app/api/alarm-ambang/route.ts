import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { labelPrisma } from "@/lib/label-prisma";
import { TINGKAT_ALARM, type PrismaAlarm, type TingkatAlarm } from "@/lib/alarm-ambang";
import { JENDELA_LENCANA_MS, type KejadianRingkas } from "@/lib/aturan-kejadian";
import { waktuDateLokal } from "@/components/monitoring/format";
import { ringkasKejadian, sekarangDb, teksWaktuDb } from "@/lib/kejadian-alarm";
import { nonaktifPadaSite } from "@/lib/prisma-nonaktif";

export const dynamic = "force-dynamic";

/**
 * GET /api/alarm-ambang
 * Prisma yang sedang di atas Normal, di seluruh site aktif — sumber alarm suara
 * di dasbor (components/alarm-ambang.tsx), ditanya tiap 10 detik.
 *
 * Dibaca dari `status_prisma.tingkat`, tingkat yang diakui jalur peringatan
 * pada akhir tiap siklus — keputusan yang sama dengan pesan WhatsApp, jadi
 * bunyi di layar dan pesan di grup tidak pernah bercerita beda.
 *
 * Hanya slot yang masih terdaftar di t_prisma. Baris status_prisma tidak ikut
 * terhapus saat slot dihapus di Prism Config; tanpa penyaring ini prisma yang
 * sudah dicabut bisa membunyikan alarm selamanya dengan angka terakhirnya.
 *
 * `kejadian`: kejadian yang masih butuh operator — aktif (perlu konfirmasi atau
 * sedang disenyapkan) atau sudah pulih tapi belum diverifikasi. Dibaca terpisah
 * dan boleh gagal sendiri: tanpa tabel kejadian_alarm (migrasi 024) alarm
 * suaranya tetap harus jalan.
 */
export async function GET() {
  try {
    const rows = await prisma.$queryRaw<
      Array<{
        site: string;
        nama: string;
        id_prisma: string;
        tingkat: string;
        nilai_mm: number | null;
        waktu: string | null;
        nama_prisma: string | null;
      }>
    >`
      SELECT s.site, ts.nama, s.id_prisma, s.tingkat, s.nilai_mm,
        (SELECT DATE_FORMAT(MAX(l.datetime), '%Y-%m-%d %H:%i:%s')
           FROM log_kontrol l
          WHERE l.id_log = s.siklus_terakhir AND l.site = s.site) AS waktu,
        (SELECT p.nama_prisma FROM t_prisma p
          WHERE p.site = s.site AND p.id_prisma = s.id_prisma LIMIT 1) AS nama_prisma
      FROM status_prisma s
      JOIN t_site ts ON ts.slug = s.site AND ts.aktif = 1
      WHERE s.tingkat IN ('Waspada', 'Siaga', 'Awas')
        AND EXISTS (
          SELECT 1 FROM t_prisma p WHERE p.site = s.site AND p.id_prisma = s.id_prisma
        )
      ORDER BY ts.urutan, s.site, s.id_prisma
    `;

    // Prisma yang dinonaktifkan sementara tidak dibunyikan dan tidak tampil
    // di banner (lihat aturan-prisma-nonaktif.ts).
    const kini = teksWaktuDb(sekarangDb()) as string;
    const nonaktif = new Map<string, Set<string>>();
    for (const s of new Set(rows.map((r) => r.site))) {
      nonaktif.set(s, new Set((await nonaktifPadaSite(s, kini)).keys()));
    }
    const data: PrismaAlarm[] = rows
      .filter((r) => (TINGKAT_ALARM as readonly string[]).includes(r.tingkat))
      .filter((r) => !nonaktif.get(r.site)?.has(r.id_prisma))
      .map((r) => ({
        site: r.site,
        namaSite: r.nama,
        idPrisma: r.id_prisma,
        label: labelPrisma(r.id_prisma, r.nama_prisma),
        tingkat: r.tingkat as TingkatAlarm,
        nilaiMm: r.nilai_mm == null ? null : Number(r.nilai_mm),
        waktu: r.waktu,
      }));

    let kejadian: KejadianRingkas[] = [];
    try {
      const baris = await prisma.kejadianAlarm.findMany({
        where: { OR: [{ pulih: null }, { diverifikasi: null }] },
        orderBy: [{ mulai: "desc" }, { id: "desc" }],
        take: 50,
      });
      kejadian = await ringkasKejadian(baris, true);
    } catch (e) {
      console.error("[GET /api/alarm-ambang] kejadian:", e instanceof Error ? e.message : e);
    }

    // Kejadian 24 jam terakhir, selesai maupun belum — bahan hitungan "belum
    // dibuka" di lencana menu Riwayat Alarm (lencanaRiwayat di aturan-kejadian.ts).
    let terbaru: KejadianRingkas[] = [];
    try {
      const sejak = waktuDateLokal(Date.now() - JENDELA_LENCANA_MS);
      const baris = await prisma.kejadianAlarm.findMany({
        where: { OR: [{ mulai: { gte: sejak } }, { pulih: { gte: sejak } }] },
        orderBy: { id: "desc" },
        take: 20,
      });
      terbaru = await ringkasKejadian(baris, true);
    } catch (e) {
      console.error("[GET /api/alarm-ambang] terbaru:", e instanceof Error ? e.message : e);
    }

    return NextResponse.json(
      { success: true, data, kejadian, terbaru },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[GET /api/alarm-ambang]", error);
    return NextResponse.json(
      { success: false, error: "Gagal membaca status alarm" },
      { status: 500 }
    );
  }
}
