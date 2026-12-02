/**
 * Verifikasi per prisma — sisi basis data (tabel verifikasi_prisma, migrasi
 * 037). Aturannya di aturan-verifikasi-prisma.ts (murni, teruji).
 *
 * Dipakai oleh daftar kejadian (ringkasKejadian), POST verifikasi, langkah
 * perbarui arah bidik, dan kejadian-alarm.ts saat alarm menyala lagi.
 */
import type { KejadianAlarm, VerifikasiPrisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { asStatusLabel } from "@/lib/ambang";
import { labelPrisma } from "@/lib/label-prisma";
import type { HasilLapangan, PrismaKejadian } from "@/lib/aturan-kejadian";
import {
  type PilihanPrisma,
  type RingkasanVerifikasi,
  type Terlibat,
  type VerifikasiBerlaku,
  prismaTerlibat,
  ringkasVerifikasi,
} from "@/lib/aturan-verifikasi-prisma";

/** Date jam dinding (medan UTC = jam dinding) → "YYYY-MM-DD HH:mm:ss". */
const teksWaktu = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
const dariTeks = (w: string) => new Date(`${w.replace(" ", "T")}Z`);
const asHasil = (h: string): HasilLapangan => (h === "benar" ? "benar" : "palsu");

/** Prisma terlibat beberapa kejadian sekaligus, berkunci id kejadian. */
export async function terlibatPer(baris: readonly KejadianAlarm[]): Promise<Map<number, Terlibat[]>> {
  const hasil = new Map<number, Terlibat[]>();
  if (baris.length === 0) return hasil;
  const awal = baris.reduce((m, b) => (b.mulai < m ? b.mulai : m), baris[0].mulai);
  const riwayat = await prisma.logPeringatan.findMany({
    where: { site: { in: [...new Set(baris.map((b) => b.site))] }, waktu: { gte: awal }, NOT: { ke: "Normal" } },
    select: { site: true, id_prisma: true, ke: true, nilai_mm: true, waktu: true },
  });
  const perSite = new Map<string, Array<Parameters<typeof prismaTerlibat>[0][number]>>();
  for (const r of riwayat) {
    const daftar = perSite.get(r.site) ?? [];
    daftar.push({ idPrisma: r.id_prisma, ke: asStatusLabel(r.ke) ?? "Normal", nilaiMm: r.nilai_mm, waktuMs: r.waktu.getTime() });
    perSite.set(r.site, daftar);
  }
  for (const b of baris) {
    hasil.set(
      b.id,
      prismaTerlibat(perSite.get(b.site) ?? [], {
        mulaiMs: b.mulai.getTime(),
        pulihMs: b.pulih ? b.pulih.getTime() : null,
        prismaPuncak: b.prisma_puncak,
        tingkatPuncak: asStatusLabel(b.tingkat_puncak) ?? "Normal",
        nilaiPuncakMm: b.nilai_puncak_mm,
      })
    );
  }
  return hasil;
}

export async function terlibatKejadian(k: KejadianAlarm): Promise<Terlibat[]> {
  return (await terlibatPer([k])).get(k.id) ?? [];
}

/**
 * Verifikasi yang berlaku (batal NULL) berkunci id kejadian lalu id prisma.
 * Kosong (dan dicatat) bila tabelnya belum ada — migrasi 037 — supaya daftar
 * kejadian tetap tampil.
 */
export async function verifikasiBerlakuPer(ids: readonly number[]): Promise<Map<number, Map<string, VerifikasiPrisma>>> {
  const hasil = new Map<number, Map<string, VerifikasiPrisma>>();
  if (ids.length === 0) return hasil;
  try {
    const baris = await prisma.verifikasiPrisma.findMany({
      where: { id_kejadian: { in: [...new Set(ids)] }, batal: null },
      orderBy: { id: "asc" },
    });
    for (const v of baris) {
      const peta = hasil.get(v.id_kejadian) ?? new Map<string, VerifikasiPrisma>();
      peta.set(v.id_prisma, v);
      hasil.set(v.id_kejadian, peta);
    }
  } catch (e) {
    console.error("[kejadian] verifikasi per prisma tidak terbaca:", e instanceof Error ? e.message : e);
  }
  return hasil;
}

/**
 * Prisma tiap kejadian untuk KejadianRingkas.prisma: yang terlibat, tingkat
 * dan pergeserannya, dan verifikasi yang berlaku. Galat = peta kosong, supaya
 * daftar kejadian tetap tampil.
 */
export async function prismaKejadianPer(
  baris: readonly KejadianAlarm[],
  /** Nama prisma berkunci "site\0slot" (Prism Config sekarang). */
  namaDi: ReadonlyMap<string, string | null>
): Promise<Map<number, PrismaKejadian[]>> {
  const hasil = new Map<number, PrismaKejadian[]>();
  if (baris.length === 0) return hasil;
  try {
    const siteAktif = [...new Set(baris.filter((b) => b.pulih === null).map((b) => b.site))];
    const [terlibat, verif, status] = await Promise.all([
      terlibatPer(baris),
      verifikasiBerlakuPer(baris.map((b) => b.id)),
      siteAktif.length > 0
        ? prisma.statusPrisma.findMany({
            where: { site: { in: siteAktif } },
            select: { site: true, id_prisma: true, tingkat: true, nilai_mm: true },
          })
        : Promise.resolve([]),
    ]);
    const st = new Map(status.map((s) => [`${s.site}\u0000${s.id_prisma}`, s]));
    for (const b of baris) {
      const aktif = b.pulih === null;
      const v = verif.get(b.id);
      hasil.set(
        b.id,
        (terlibat.get(b.id) ?? []).map((p): PrismaKejadian => {
          const s = aktif ? st.get(`${b.site}\u0000${p.idPrisma}`) : undefined;
          const r = v?.get(p.idPrisma);
          return {
            idPrisma: p.idPrisma,
            label: labelPrisma(p.idPrisma, namaDi.get(`${b.site}\u0000${p.idPrisma}`)),
            tingkatMaks: p.tingkatMaks,
            tingkatSekarang: aktif ? (asStatusLabel(s?.tingkat) ?? "Normal") : null,
            nilaiMm: s?.nilai_mm ?? p.nilaiMaksMm,
            verifikasi: r
              ? {
                  hasil: asHasil(r.hasil),
                  penyebab: r.penyebab,
                  catatan: r.catatan,
                  oleh: r.diverifikasi_oleh,
                  waktu: teksWaktu(r.diverifikasi),
                }
              : null,
          };
        })
      );
    }
  } catch (e) {
    console.error("[kejadian] prisma kejadian tidak terbaca:", e instanceof Error ? e.message : e);
  }
  return hasil;
}

/**
 * Hitung ulang kolom ringkasan kejadian_alarm dari verifikasi yang berlaku
 * (ringkasVerifikasi). Mengembalikan prisma terlibat yang masih belum
 * diverifikasi.
 */
export async function perbaruiRingkasan(
  idKejadian: number,
  terlibat: readonly string[]
): Promise<{ belum: string[]; ringkasan: RingkasanVerifikasi | null }> {
  const baris = await prisma.verifikasiPrisma.findMany({ where: { id_kejadian: idKejadian, batal: null } });
  const berlaku: VerifikasiBerlaku[] = baris.map((r) => ({
    idPrisma: r.id_prisma,
    hasil: asHasil(r.hasil),
    penyebab: r.penyebab,
    waktu: teksWaktu(r.diverifikasi),
    oleh: r.diverifikasi_oleh,
  }));
  const ringkasan = ringkasVerifikasi(terlibat, berlaku);
  await prisma.kejadianAlarm.update({
    where: { id: idKejadian },
    data: ringkasan
      ? {
          diverifikasi: dariTeks(ringkasan.diverifikasi),
          diverifikasi_oleh: ringkasan.oleh,
          hasil: ringkasan.hasil,
          penyebab: ringkasan.penyebab,
        }
      : { diverifikasi: null, diverifikasi_oleh: null, hasil: null, penyebab: null },
  });
  const sudah = new Set(berlaku.map((v) => v.idPrisma));
  return { belum: terlibat.filter((id) => !sudah.has(id)), ringkasan };
}

/**
 * Simpan hasil beberapa prisma sekaligus (satu catatan untuk semuanya).
 * Verifikasi lama prisma yang sama gugur dengan alasan "diubah".
 */
export async function simpanVerifikasiPrisma(o: {
  k: KejadianAlarm;
  terlibat: readonly string[];
  pilihan: readonly PilihanPrisma[];
  catatan: string;
  oleh: string;
  waktu: Date;
}): Promise<{ belum: string[]; ringkasan: RingkasanVerifikasi | null }> {
  const { k, pilihan, waktu } = o;
  await prisma.$transaction([
    prisma.verifikasiPrisma.updateMany({
      where: { id_kejadian: k.id, id_prisma: { in: pilihan.map((p) => p.idPrisma) }, batal: null },
      data: { batal: waktu, alasan_batal: "diubah" },
    }),
    prisma.verifikasiPrisma.createMany({
      data: pilihan.map((p) => ({
        id_kejadian: k.id,
        site: k.site,
        id_prisma: p.idPrisma,
        hasil: p.hasil,
        penyebab: p.penyebab,
        catatan: o.catatan,
        diverifikasi: waktu,
        diverifikasi_oleh: o.oleh,
      })),
    }),
  ]);
  return perbaruiRingkasan(k.id, o.terlibat);
}

/** Verifikasi yang masih berlaku untuk prisma-prisma ini dalam satu kejadian. */
export async function verifikasiBerlakuUntuk(
  idKejadian: number,
  idPrisma: readonly string[]
): Promise<Array<{ id: number; idPrisma: string; hasil: HasilLapangan }>> {
  if (idPrisma.length === 0) return [];
  try {
    const baris = await prisma.verifikasiPrisma.findMany({
      where: { id_kejadian: idKejadian, id_prisma: { in: [...idPrisma] }, batal: null },
      select: { id: true, id_prisma: true, hasil: true },
    });
    return baris.map((b) => ({ id: b.id, idPrisma: b.id_prisma, hasil: asHasil(b.hasil) }));
  } catch (e) {
    console.error("[kejadian] verifikasi per prisma tidak terbaca:", e instanceof Error ? e.message : e);
    return [];
  }
}

/** Gugurkan verifikasi (prismanya naik/bergeser lagi sesudah konfirmasi). */
export async function gugurkanVerifikasi(id: readonly number[], waktu: Date): Promise<void> {
  if (id.length === 0) return;
  await prisma.verifikasiPrisma.updateMany({
    where: { id: { in: [...id] }, batal: null },
    data: { batal: waktu, alasan_batal: "naik" },
  });
}
