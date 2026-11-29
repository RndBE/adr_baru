/**
 * Pemberitahuan WhatsApp tahap 2 yang dijalankan cron tiap menit lewat
 * POST /api/jadwal-running/pemberitahuan: pengingat alarm yang belum
 * dikonfirmasi, dan pemantauan terganggu. Aturannya di aturan-pemberitahuan.ts.
 *
 * Kedua fungsi hanya MEMUTUSKAN dan mengklaim; teksnya dikirim pemanggil di
 * dalam after(), supaya cron tidak menunggu WhatsApp.
 */
import { prisma } from "@/lib/prisma";
import { getSite } from "@/lib/sites";
import { asStatusLabel } from "@/lib/ambang";
import { labelPrisma } from "@/lib/label-prisma";
import { sekarangDb, teksWaktuDb } from "@/lib/kejadian-alarm";
import { waktuWib } from "@/lib/aturan-kejadian";
import {
  langkahGangguan,
  perluPengingat,
  teksGangguan,
  teksGangguanPulih,
  teksPengingat,
} from "@/lib/aturan-pemberitahuan";

export type KabarPengingat = { id: number; site: string; teks: string };
export type KabarGangguan = { id: number; site: string; jenis: "buka" | "pulih"; teks: string };

/** Kejadian Siaga/Awas aktif yang belum dikonfirmasi dan sudah waktunya diingatkan. */
export async function jalankanPengingat(sekarang: Date = sekarangDb()): Promise<KabarPengingat[]> {
  const hasil: KabarPengingat[] = [];
  const calon = await prisma.kejadianAlarm.findMany({
    where: { pulih: null, dikonfirmasi: null, tingkat_terakhir: { in: ["Siaga", "Awas"] } },
  });
  for (const k of calon) {
    try {
      const cfg = await getSite(k.site);
      const tingkat = asStatusLabel(k.tingkat_terakhir) ?? "Normal";
      const sejak = k.berbunyi_sejak ?? k.mulai;
      const perlu = perluPengingat(
        {
          aktif: true,
          dikonfirmasi: false,
          // Masa tenang membuka kejadian yang sudah dibungkam sejak detik
          // pertamanya (kejadian-alarm.ts); jam malam membungkam belakangan.
          lahirTenang: k.dibungkam !== null && k.dibungkam.getTime() === k.mulai.getTime(),
          tingkat,
          // getTime() di kedua sisi: keduanya jam dinding, selisihnya benar.
          sejakMs: sejak.getTime(),
          pengingatTerakhirMs: k.pengingat_terakhir?.getTime() ?? null,
        },
        cfg.pengingat,
        sekarang.getTime()
      );
      if (!perlu) continue;

      // Klaim dulu: dua putaran cron yang bertumpuk tidak boleh mengirim dua kali.
      const ubah = await prisma.kejadianAlarm.updateMany({
        where: { id: k.id, pulih: null, dikonfirmasi: null, pengingat_terakhir: k.pengingat_terakhir },
        data: { pengingat_terakhir: sekarang },
      });
      if (ubah.count === 0) continue;

      // Prisma yang SEKARANG menentukan tingkat itu, bukan puncak kejadian: kejadian
      // yang pernah Awas lalu turun ke Siaga diingatkan sebagai Siaga.
      const penentu = await prisma.statusPrisma.findFirst({
        where: { site: k.site, tingkat },
        orderBy: { nilai_mm: "desc" },
        select: { id_prisma: true, nilai_mm: true },
      });
      const idPrisma = penentu?.id_prisma ?? k.prisma_puncak;
      const nama = idPrisma
        ? (await prisma.prismaTarget.findFirst({ where: { site: k.site, id_prisma: idPrisma }, select: { nama_prisma: true } }))
            ?.nama_prisma
        : null;
      hasil.push({
        id: k.id,
        site: k.site,
        teks: teksPengingat({
          namaSite: cfg.nama,
          waktu: teksWaktuDb(sekarang) ?? "",
          tingkat,
          label: idPrisma ? labelPrisma(idPrisma, nama) : null,
          nilaiMm: penentu?.nilai_mm ?? k.nilai_puncak_mm,
          sejak: teksWaktuDb(sejak) ?? "",
          lamaMs: sekarang.getTime() - sejak.getTime(),
        }),
      });
      console.log(`[pemberitahuan] ${k.site} #${k.id}: pengingat ${tingkat} belum dikonfirmasi`);
    } catch (e) {
      console.error(`[pemberitahuan] pengingat #${k.id} ${k.site}: gagal (diabaikan):`, e instanceof Error ? e.message : e);
    }
  }
  return hasil;
}

function keMs(w: unknown): number | null {
  if (w instanceof Date) return isNaN(w.getTime()) ? null : w.getTime();
  return waktuWib(w === null || w === undefined ? null : String(w));
}

/** Logger site yang berhenti mengirim data, dan yang mulai mengirim lagi. */
export async function jalankanPantauGangguan(sekarang: Date = sekarangDb()): Promise<KabarGangguan[]> {
  const hasil: KabarGangguan[] = [];
  const sites = await prisma.site.findMany({
    where: { aktif: true, NOT: { id_logger: null } },
    select: { slug: true, id_logger: true, gangguan_menit: true },
  });
  for (const s of sites) {
    try {
      const idLogger = s.id_logger as string;
      const terbuka = await prisma.gangguanPemantauan.findFirst({
        where: { site: s.slug, pulih: null },
        orderBy: { id: "desc" },
      });
      if (!s.gangguan_menit && !terbuka) continue;

      // temp_rts = payload TERAKHIR logger ini, laporan menit termasuk.
      const baris = await prisma.$queryRaw<Array<{ waktu: unknown }>>`
        SELECT waktu FROM temp_rts WHERE code_logger = ${idLogger} LIMIT 1
      `;
      const dataMs = keMs(baris[0]?.waktu);
      if (dataMs === null) continue; // belum pernah ada data: tidak ada yang terputus

      const langkah = langkahGangguan({
        dataTerakhirMs: dataMs,
        sekarangMs: sekarang.getTime(),
        menit: s.gangguan_menit,
        terbuka: terbuka ? { dataTerakhirMs: terbuka.data_terakhir.getTime() } : null,
      });
      if (langkah === "tetap") continue;

      const cfg = await getSite(s.slug);
      const waktu = teksWaktuDb(sekarang) ?? "";
      const data = new Date(dataMs);

      if (langkah === "buka") {
        let id: number;
        try {
          id = (
            await prisma.gangguanPemantauan.create({
              data: { site: s.slug, id_logger: idLogger, data_terakhir: data, mulai: sekarang },
            })
          ).id;
        } catch {
          continue; // gangguan yang sama sudah dicatat putaran lain (kunci unik)
        }
        hasil.push({
          id,
          site: s.slug,
          jenis: "buka",
          teks: teksGangguan({
            namaSite: cfg.nama,
            waktu,
            idLogger,
            dataTerakhir: teksWaktuDb(data) ?? "",
            lamaMs: sekarang.getTime() - dataMs,
          }),
        });
        console.log(`[pemberitahuan] ${s.slug}: logger ${idLogger} diam sejak ${teksWaktuDb(data)} — gangguan #${id}`);
      } else if (terbuka) {
        const ubah = await prisma.gangguanPemantauan.updateMany({
          where: { id: terbuka.id, pulih: null },
          data: { pulih: data },
        });
        if (ubah.count === 0) continue;
        hasil.push({
          id: terbuka.id,
          site: s.slug,
          jenis: "pulih",
          teks: teksGangguanPulih({
            namaSite: cfg.nama,
            waktu,
            idLogger,
            dataTerakhir: teksWaktuDb(terbuka.data_terakhir) ?? "",
            dataBaru: teksWaktuDb(data) ?? "",
            lamaMs: dataMs - terbuka.data_terakhir.getTime(),
          }),
        });
        console.log(`[pemberitahuan] ${s.slug}: logger ${idLogger} mengirim lagi ${teksWaktuDb(data)} — gangguan #${terbuka.id} pulih`);
      }
    } catch (e) {
      console.error(`[pemberitahuan] gangguan ${s.slug}: gagal (diabaikan):`, e instanceof Error ? e.message : e);
    }
  }
  return hasil;
}

/** Simpan hasil kiriman kabar gangguan di catatannya. Tidak pernah melempar. */
export async function catatKabarGangguan(g: KabarGangguan, kabar: string): Promise<void> {
  try {
    await prisma.gangguanPemantauan.update({
      where: { id: g.id },
      data: g.jenis === "buka" ? { kabar: kabar.slice(0, 255) } : { kabar_pulih: kabar.slice(0, 255) },
    });
  } catch (e) {
    console.error(`[pemberitahuan] gangguan #${g.id}: kabar tidak tercatat:`, e instanceof Error ? e.message : e);
  }
}
