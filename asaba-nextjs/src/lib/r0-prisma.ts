/**
 * R0 per prisma — sisi basis data. Aturan dan alasannya di aturan-r0-prisma.ts;
 * tabelnya dibuat migrasi 035.
 *
 * Pembaca titik nol (evaluasi-siklus.ts, /api/deformasi, ringkasan jam,
 * Analisa Gabungan, Hasil Pengukuran, ekspor Excel) membangun peta "tembakan
 * prisma di sesi R0 site" seperti dulu, lalu menimpanya dengan bacaR0Prisma().
 */
import { prisma } from "@/lib/prisma";
import { nfloat } from "@/lib/coordinates";
import { type BarisRts, pergeseranMm } from "@/lib/pergeseran";
import { getSite } from "@/lib/sites";
import { type StatusLabel, asStatusLabel, statusPergeseran } from "@/lib/ambang";
import { ambangDenganToleransi, toleransiMm } from "@/lib/akurasi-rts";
import { tingkatSite } from "@/lib/ews";
import { prismaPuncak } from "@/lib/aturan-kejadian";
import { catatKejadian, sekarangDb, sinkronEws, teksWaktuDb } from "@/lib/kejadian-alarm";
import { acuanBerlaku } from "@/lib/acuan-prisma";
import { type GantiR0Prisma, tingkatSesudahGantiR0 } from "@/lib/aturan-r0-prisma";

/** Baris rts tembakan titik nol: kolom yang dipakai pembaca mana pun. */
export type BarisTitikNol = BarisRts & {
  id: number;
  id_kontrol: string;
  sensor3: string | null;
  sensor5: string | null;
  sensor6: string | null;
  /** "YYYY-MM-DD HH:mm:ss" */
  waktu: string;
};

export interface R0Prisma {
  /** r0_prisma.id */
  id: number;
  idPrisma: string;
  idRts: number;
  idLog: string;
  /** Jam mulai sesi tembakannya, "YYYY-MM-DD HH:mm:ss". */
  waktuSesi: string;
  ditetapkan: string;
  oleh: string | null;
  alasan: string | null;
  geserDibuangMm: number | null;
  baris: BarisTitikNol;
}

type BarisMentah = {
  id_r0: number;
  id_prisma: string;
  id_log_r0: string;
  geser_dibuang_mm: number | null;
  alasan: string | null;
  oleh: string | null;
  ditetapkan: string;
  waktu_sesi: string;
  id: number;
  id_kontrol: string;
  sensor1: string;
  sensor3: string | null;
  sensor5: string | null;
  sensor6: string | null;
  sensor7: string;
  sensor8: string;
  sensor9: string;
  sensor10: string;
  waktu: string;
};

/**
 * R0 prisma yang berlaku di site ini. Kosong (dan dicatat) bila tabelnya belum
 * ada — perhitungan kembali ke R0 site, seperti sebelum fitur ini ada.
 */
export async function bacaR0Prisma(site: string): Promise<R0Prisma[]> {
  try {
    const baris = await prisma.$queryRaw<BarisMentah[]>`
      SELECT a.id AS id_r0, a.id_prisma, a.id_log AS id_log_r0, a.geser_dibuang_mm, a.alasan, a.oleh,
             DATE_FORMAT(a.ditetapkan, '%Y-%m-%d %H:%i:%s') AS ditetapkan,
             DATE_FORMAT(l.datetime, '%Y-%m-%d %H:%i:%s') AS waktu_sesi,
             r.id, r.id_kontrol, r.sensor1, r.sensor3, r.sensor5, r.sensor6, r.sensor7,
             r.sensor8, r.sensor9, r.sensor10,
             DATE_FORMAT(r.waktu, '%Y-%m-%d %H:%i:%s') AS waktu
      FROM r0_prisma a
      JOIN rts r ON r.id = a.id_rts
      JOIN log_kontrol l ON l.id_log = a.id_log
      WHERE a.site = ${site} AND a.dicabut IS NULL
      ORDER BY a.id ASC
    `;
    return baris.map((b) => ({
      id: Number(b.id_r0),
      idPrisma: b.id_prisma,
      idRts: Number(b.id),
      idLog: b.id_log_r0,
      waktuSesi: b.waktu_sesi,
      ditetapkan: b.ditetapkan,
      oleh: b.oleh,
      alasan: b.alasan,
      geserDibuangMm: b.geser_dibuang_mm === null ? null : Number(b.geser_dibuang_mm),
      baris: {
        id: Number(b.id),
        id_kontrol: b.id_kontrol,
        sensor1: b.sensor1,
        sensor3: b.sensor3,
        sensor5: b.sensor5,
        sensor6: b.sensor6,
        sensor7: b.sensor7,
        sensor8: b.sensor8,
        sensor9: b.sensor9,
        sensor10: b.sensor10,
        waktu: b.waktu,
      },
    }));
  } catch (e) {
    console.error(`[r0-prisma] ${site}: R0 prisma tidak terbaca, dihitung terhadap R0 site:`, e instanceof Error ? e.message : e);
    return [];
  }
}

/** R0 prisma per id_prisma. Bila ada dua yang berlaku (tidak semestinya), yang terbaru. */
export function petaR0Prisma(daftar: readonly R0Prisma[]): Map<string, R0Prisma> {
  const peta = new Map<string, R0Prisma>();
  for (const r of daftar) {
    const lama = peta.get(r.idPrisma);
    if (!lama || r.id > lama.id) peta.set(r.idPrisma, r);
  }
  return peta;
}

/** Prisma yang R0-nya tembakan di sesi ini. Penjaga hapus sesi. */
export async function r0PrismaDiSesi(idLog: string): Promise<string[]> {
  try {
    const baris = await prisma.r0Prisma.findMany({
      where: { id_log: idLog, dicabut: null },
      select: { id_prisma: true },
      distinct: ["id_prisma"],
    });
    return baris.map((b) => b.id_prisma);
  } catch {
    return [];
  }
}

/**
 * Dipakai saat R0 site diganti: semua R0 prisma site itu dicabut (tidak
 * dihapus). Mengembalikan prisma yang dicabut. Tidak pernah melempar.
 */
export async function cabutR0PrismaSite(site: string, oleh: string): Promise<string[]> {
  try {
    const aktif = await prisma.r0Prisma.findMany({ where: { site, dicabut: null }, select: { id_prisma: true } });
    if (aktif.length === 0) return [];
    await prisma.r0Prisma.updateMany({ where: { site, dicabut: null }, data: { dicabut: sekarangDb(), dicabut_oleh: oleh } });
    return [...new Set(aktif.map((a) => a.id_prisma))];
  } catch (e) {
    console.warn(`[r0-prisma] ${site}: R0 prisma tidak dicabut (diabaikan):`, e instanceof Error ? e.message : e);
    return [];
  }
}

// ─── Menetapkan dan mencabut ─────────────────────────────────────────────────

type BarisTembakan = BarisRts & { id: number; id_kontrol: string };

function terukur(b: BarisRts): boolean {
  return nfloat(b.sensor8) !== 0 || nfloat(b.sensor9) !== 0 || nfloat(b.sensor10) !== 0;
}

/** Tembakan prisma ini di sesi R0 site: yang PERTAMA, sama dengan pembaca lain. */
async function tembakanR0Site(idR0: string, idPrisma: string): Promise<BarisTembakan | undefined> {
  const baris = await prisma.$queryRaw<BarisTembakan[]>`
    SELECT id, id_kontrol, sensor1, sensor7, sensor8, sensor9, sensor10
    FROM rts WHERE id_kontrol = ${idR0} AND sensor1 = ${idPrisma}
    ORDER BY id ASC LIMIT 1
  `;
  return baris[0];
}

/** Tembakan sah terakhir prisma ini di site ini — bahan menilai ulang statusnya. */
async function bacaanTerakhir(site: string, idPrisma: string): Promise<BarisTembakan | undefined> {
  const calon = await prisma.$queryRaw<BarisTembakan[]>`
    SELECT r.id, r.id_kontrol, r.sensor1, r.sensor7, r.sensor8, r.sensor9, r.sensor10
    FROM rts r JOIN log_kontrol l ON l.id_log = r.id_kontrol
    WHERE l.site = ${site} AND r.sensor1 = ${idPrisma}
    ORDER BY l.datetime DESC, r.id DESC
    LIMIT 20
  `;
  return calon.find(terukur);
}

export type HasilGantiR0 =
  | { ok: true; berubah: false }
  | {
      ok: true;
      berubah: true;
      ganti: GantiR0Prisma;
      /** log_peringatan.id bila tingkat prisma berubah. */
      idLogPeringatan: number | null;
    }
  | { ok: false; status: number; error: string };

/**
 * Tetapkan (idLog berisi sesi) atau cabut (idLog null) R0 prisma ini, lalu
 * nilai ulang statusnya terhadap titik nol barunya. Kabarnya dikirim pemanggil.
 */
export async function gantiR0Prisma(o: {
  site: string;
  idPrisma: string;
  /** Sesi yang tembakannya jadi titik nol; null = kembali ke R0 site. */
  idLog: string | null;
  alasan: string | null;
  oleh: string;
}): Promise<HasilGantiR0> {
  const { site, idPrisma, idLog } = o;
  const tag = `[r0-prisma] ${site} ${idPrisma}`;

  const r0Site = await prisma.logKontrol.findFirst({ where: { site, r0: 1 }, select: { id_log: true, datetime: true } });
  if (!r0Site) {
    return { ok: false, status: 409, error: "Site ini belum punya R0. Tetapkan R0 site dulu, baru R0 per prisma." };
  }
  const [terdaftar] = await prisma.$queryRaw<Array<{ nama_prisma: string | null }>>`
    SELECT nama_prisma FROM t_prisma WHERE site = ${site} AND id_prisma = ${idPrisma} LIMIT 1
  `;
  if (!terdaftar) return { ok: false, status: 404, error: `Prisma ${idPrisma} tidak terdaftar di site ini` };

  const aktif = petaR0Prisma(await bacaR0Prisma(site)).get(idPrisma);

  // ── Titik nol baru ──
  let tembakanBaru: BarisTembakan | undefined;
  let waktuSesi: string | null = null;
  if (idLog !== null) {
    const [sesi] = await prisma.$queryRaw<Array<{ site: string | null; waktu: string }>>`
      SELECT site, DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS waktu FROM log_kontrol WHERE id_log = ${idLog} LIMIT 1
    `;
    if (!sesi || sesi.site !== site) {
      return { ok: false, status: 404, error: `Running "${idLog}" tidak ditemukan di site ini` };
    }
    if (aktif?.idLog === idLog || (!aktif && idLog === r0Site.id_log)) return { ok: true, berubah: false };
    const calon = await prisma.$queryRaw<BarisTembakan[]>`
      SELECT id, id_kontrol, sensor1, sensor7, sensor8, sensor9, sensor10
      FROM rts WHERE id_kontrol = ${idLog} AND sensor1 = ${idPrisma} ORDER BY id ASC
    `;
    tembakanBaru = calon.find(terukur);
    if (!tembakanBaru) {
      return {
        ok: false,
        status: 409,
        error: `Prisma ${idPrisma} tidak terbaca di running itu, jadi tembakannya tidak bisa jadi titik nol. Pilih running lain.`,
      };
    }
    waktuSesi = sesi.waktu;
  } else if (!aktif) {
    return { ok: true, berubah: false };
  }

  const cfg = await getSite(site);
  const barisR0Site = await tembakanR0Site(r0Site.id_log, idPrisma);
  const sah = (b: BarisTembakan | undefined) => (b && terukur(b) ? b : undefined);
  /** Titik nol seluruh riwayat sebelum perubahan ini. */
  const nolLama: BarisRts | undefined = aktif?.baris ?? sah(barisR0Site);

  // ── Bacaan terakhir terhadap titik nol lama ──
  const terakhir = await bacaanTerakhir(site, idPrisma);
  const acuanArahLama = terakhir ? (await acuanBerlaku(site, terakhir.id_kontrol)).get(idPrisma)?.baris : undefined;
  const nilaiLamaMm = pergeseranMm(terakhir, acuanArahLama ?? nolLama, cfg.rotation);
  // Yang dibuang = pergeseran running itu seperti tampil di layar sebelum ini:
  // terhadap acuan arah bidik bila berlaku di running itu, selain itu titik nol lama.
  const acuanArahSesi =
    tembakanBaru && idLog !== null ? (await acuanBerlaku(site, idLog)).get(idPrisma)?.baris : undefined;
  const geserDibuangMm = tembakanBaru ? pergeseranMm(tembakanBaru, acuanArahSesi ?? nolLama, cfg.rotation) : null;

  // ── Simpan ──
  const sekarang = sekarangDb();
  if (tembakanBaru && idLog !== null) {
    await prisma.$transaction([
      prisma.r0Prisma.updateMany({
        where: { site, id_prisma: idPrisma, dicabut: null },
        data: { dicabut: sekarang, dicabut_oleh: o.oleh },
      }),
      prisma.r0Prisma.create({
        data: {
          site,
          id_prisma: idPrisma,
          id_rts: Number(tembakanBaru.id),
          id_log: idLog,
          geser_dibuang_mm: geserDibuangMm,
          alasan: o.alasan,
          ditetapkan: sekarang,
          oleh: o.oleh,
        },
      }),
      // Acuan baru (arah bidik) diukur dari titik nol lama; dengan R0 prisma
      // seluruh riwayat prisma itu kembali ke satu titik nol.
      prisma.acuanPrisma.deleteMany({ where: { site, id_prisma: idPrisma } }),
    ]);
  } else {
    await prisma.r0Prisma.updateMany({
      where: { site, id_prisma: idPrisma, dicabut: null },
      data: { dicabut: sekarang, dicabut_oleh: o.oleh },
    });
  }

  // ── Bacaan terakhir terhadap titik nol baru ──
  const acuanArahBaru =
    terakhir && !tembakanBaru ? (await acuanBerlaku(site, terakhir.id_kontrol)).get(idPrisma)?.baris : undefined;
  const nolBaru: BarisRts | undefined = tembakanBaru ?? sah(barisR0Site);
  const acuanTerakhir = acuanArahBaru ?? nolBaru;
  const nilaiBaruMm = pergeseranMm(terakhir, acuanTerakhir, cfg.rotation);

  const sp = await prisma.statusPrisma.findUnique({ where: { site_id_prisma: { site, id_prisma: idPrisma } } });
  const dari: StatusLabel = asStatusLabel(sp?.tingkat) ?? "Normal";
  const ambangPrisma = ambangDenganToleransi(
    cfg.thresholds,
    toleransiMm(nfloat(terakhir?.sensor7) || nfloat(acuanTerakhir?.sensor7), cfg.akurasiRts)
  );
  const ke = tingkatSesudahGantiR0(dari, nilaiBaruMm === null ? dari : statusPergeseran(nilaiBaruMm, ambangPrisma));

  // Calon tingkat dan hitungan konfirmasinya diukur dari titik nol lama: dibuang.
  await prisma.statusPrisma.upsert({
    where: { site_id_prisma: { site, id_prisma: idPrisma } },
    create: { site, id_prisma: idPrisma, tingkat: ke, tingkat_calon: null, hitung_calon: 0, nilai_mm: nilaiBaruMm, gagal_beruntun: 0 },
    update: { tingkat: ke, tingkat_calon: null, hitung_calon: 0, nilai_mm: nilaiBaruMm },
  });

  let idLogPeringatan: number | null = null;
  if (dari !== ke) {
    const idLogNilai = terakhir?.id_kontrol ?? idLog ?? r0Site.id_log;
    const log = await prisma.logPeringatan.create({
      data: {
        // Tingkat hanya berubah bila nilai barunya terbaca, jadi tidak pernah 0 palsu.
        site, id_prisma: idPrisma, id_log: idLogNilai, dari, ke, nilai_mm: nilaiBaruMm ?? 0,
        waktu: sekarang, terkirim: false, galat: "R0 prisma diganti",
      },
    });
    idLogPeringatan = log.id;

    // Kejadian dan sirene site — prisma yang masih terdaftar saja, seperti
    // tetapkanAcuanPrisma(). Turun ke Normal semua = kejadian ditutup.
    const [daftar, semuaStatus] = await Promise.all([
      prisma.$queryRaw<Array<{ id_prisma: string }>>`SELECT id_prisma FROM t_prisma WHERE site = ${site}`,
      prisma.statusPrisma.findMany({ where: { site } }),
    ]);
    const ada = new Set(daftar.map((p) => p.id_prisma));
    const semua = semuaStatus
      .filter((s) => ada.has(s.id_prisma))
      .map((s) => ({ idPrisma: s.id_prisma, tingkat: asStatusLabel(s.tingkat) ?? "Normal", nilaiMm: s.nilai_mm }));
    const tingkat = tingkatSite(semua.map((p) => p.tingkat));
    const puncak = prismaPuncak(semua);
    await catatKejadian({
      site,
      tingkat,
      puncak: puncak && puncak.tingkat !== "Normal" ? { idPrisma: puncak.idPrisma, nilaiMm: puncak.nilaiMm } : null,
      idLog: idLogNilai,
      waktuMs: Date.now(),
      prisma: semua,
    });
    await sinkronEws(site, cfg.idLoggerEws, tingkat);
  }

  const ganti: GantiR0Prisma = {
    idPrisma,
    namaPrisma: terdaftar.nama_prisma,
    jenis: tembakanBaru ? "tetapkan" : "cabut",
    waktuSesi: tembakanBaru ? waktuSesi : teksWaktuDb(r0Site.datetime),
    geserDibuangMm,
    nilaiLamaMm,
    nilaiBaruMm,
    dari,
    ke,
    alasan: o.alasan,
  };
  console.log(
    `${tag}: ${ganti.jenis} ${idLog ?? `-> R0 site ${r0Site.id_log}`} oleh ${o.oleh}; ` +
      `dibuang ${geserDibuangMm === null ? "—" : geserDibuangMm.toFixed(1)} mm; ` +
      `terakhir ${nilaiLamaMm === null ? "—" : nilaiLamaMm.toFixed(1)} -> ${nilaiBaruMm === null ? "—" : nilaiBaruMm.toFixed(1)} mm; ` +
      `${dari} -> ${ke} (${teksWaktuDb(sekarang)})`
  );
  return { ok: true, berubah: true, ganti, idLogPeringatan };
}
