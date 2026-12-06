/**
 * Peta Visualisasi 3D yang diunggah dari web — berkas, dekoder, dan basis data.
 * Aturannya di aturan-peta-3d.ts; kontur → DEM di kontur-dem.ts.
 *
 * Alur (Master Data → Peta 3D, admin saja):
 *   1. Peramban mengunggah ECW dan/atau DXF per potongan 4 MB (simpanPotongan)
 *      ke PETA_3D_DIR/unggah/<token>.
 *   2. mulaiProses() membuat baris peta_3d_versi berstatus "proses" dan
 *      mengolahnya di latar: ECW → ortofoto JPG + topeng PNG + kotak batas
 *      (biner `ecwbasemap`, tools/ecw), DXF → DEM PNG dengan kotak yang sama.
 *      Bila hanya satu yang diunggah, bagian lainnya diambil dari versi yang
 *      terpasang.
 *   3. Admin memeriksa pratinjau, lalu pasangVersi() mengisi t_site.basemap_*.
 *      Versi yang digantikan menjadi "arsip" dan bisa dikembalikan.
 *
 * Berkas hasil disimpan DI LUAR folder aplikasi supaya tidak tersapu deploy dan
 * tidak butuh build ulang (Next hanya melayani public/ yang ada saat build):
 * PETA_3D_DIR, bawaan <cwd>/../../adr-data/peta-3d — di server 3 itu
 * /var/www/vhosts/monitoring4system.com/adr-data/peta-3d, di luar docroot.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import type { Peta3dVersi } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSite, invalidateSiteCache, type SiteBasemap } from "@/lib/sites";
import { waktuDateLokal } from "@/components/monitoring/format";
import {
  BATAS_PROSES_MS,
  LEBAR_DEM,
  LEBAR_ORTOFOTO,
  MAKS_KONTUR,
  MAKS_ORTOFOTO,
  type JenisUnggahan,
  type KotakUtm,
  namaBerkas,
  namaBerkasSah,
  periksaEcw,
  pindahGridDem,
  tokenSah,
  uraiKeluaranEcw,
  urlBerkas,
} from "@/lib/aturan-peta-3d";
import { RasterKontur, bacaKonturDxfBerkas, bacaPngAbuAlfa, pngAbuAlfa } from "@/lib/kontur-dem";
import { konturDariDem, type KonturLaporan, type KotakEn } from "@/lib/kontur-garis";

export function direktoriPeta(): string {
  return process.env.PETA_3D_DIR?.trim() || path.resolve(process.cwd(), "..", "..", "adr-data", "peta-3d");
}

const dirUnggah = () => path.join(direktoriPeta(), "unggah");

async function siapkanDirektori() {
  await fs.mkdir(dirUnggah(), { recursive: true });
}

// ─── Unggah per potongan ────────────────────────────────────────────────────

/**
 * Tambahkan satu potongan ke berkas unggahan `token`. `offset` = ukuran berkas
 * yang sudah diterima; potongan yang tidak urut ditolak, jadi tidak ada byte
 * yang terselip atau terulang. Mengembalikan ukuran sesudahnya.
 */
export async function simpanPotongan(
  token: string,
  jenis: JenisUnggahan,
  offset: number,
  data: Buffer
): Promise<number> {
  if (!tokenSah(token)) throw new Error("Token unggahan tidak sah");
  await siapkanDirektori();
  const jalur = path.join(dirUnggah(), `${token}.${jenis === "ortofoto" ? "ecw" : "dxf"}`);
  const ada = await fs.stat(jalur).then((s) => s.size).catch(() => -1);
  if (offset === 0) {
    await fs.writeFile(jalur, data);
    return data.length;
  }
  if (ada !== offset) throw new Error(`Potongan tidak urut (server punya ${Math.max(ada, 0)} byte, dikirim mulai ${offset})`);
  const maks = jenis === "ortofoto" ? MAKS_ORTOFOTO : MAKS_KONTUR;
  if (offset + data.length > maks) throw new Error("Berkas melebihi batas ukuran");
  await fs.appendFile(jalur, data);
  return offset + data.length;
}

function jalurUnggahan(token: string, jenis: JenisUnggahan) {
  return path.join(dirUnggah(), `${token}.${jenis === "ortofoto" ? "ecw" : "dxf"}`);
}

/** Buang unggahan yang tertinggal lebih dari sehari (dibatalkan di tengah jalan). */
async function bersihkanUnggahanLama() {
  const batas = Date.now() - 24 * 3_600_000;
  const daftar = await fs.readdir(dirUnggah()).catch(() => [] as string[]);
  for (const n of daftar) {
    const j = path.join(dirUnggah(), n);
    const s = await fs.stat(j).catch(() => null);
    if (s && s.mtimeMs < batas) await fs.rm(j, { force: true });
  }
}

// ─── Dekoder ECW ────────────────────────────────────────────────────────────

/**
 * Jalankan `ecwbasemap`. ECW_DEKODER menimpa lokasinya (bawaan
 * /usr/local/bin/ecwbasemap); berkas .mjs/.js dijalankan dengan Node — dipakai
 * dekoder tiruan saat uji lokal di Windows.
 */
function jalankanDekoder(args: string[]): Promise<string> {
  const dekoder = process.env.ECW_DEKODER?.trim() || "/usr/local/bin/ecwbasemap";
  const [perintah, argumen] = /\.(mjs|js)$/i.test(dekoder) ? [process.execPath, [dekoder, ...args]] : [dekoder, args];
  return new Promise((resolve, reject) => {
    execFile(perintah, argumen, { timeout: 10 * 60_000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const pesan = String(stderr || err.message).trim().split("\n").slice(-3).join(" ");
        reject(new Error(`Dekoder ECW gagal: ${pesan || "tanpa pesan"}`));
      } else resolve(String(stdout));
    });
  });
}

// ─── Olah ───────────────────────────────────────────────────────────────────

const proses = (globalThis as unknown as { __peta3dProses?: Map<number, Promise<void>> }).__peta3dProses ??
  ((globalThis as unknown as { __peta3dProses?: Map<number, Promise<void>> }).__peta3dProses = new Map());

export async function versiTerpasang(site: string): Promise<Peta3dVersi | null> {
  return prisma.peta3dVersi.findFirst({ where: { site, status: "terpasang" }, orderBy: { id: "desc" } });
}

/**
 * Buat versi baru dari unggahan dan olah di latar. Mengembalikan id versinya;
 * peramban memantau statusnya lewat GET /api/peta-3d.
 */
export async function mulaiProses(o: {
  site: string;
  oleh: string;
  ortofoto: { token: string; nama: string } | null;
  kontur: { token: string; nama: string } | null;
}): Promise<number> {
  const terpasang = await versiTerpasang(o.site);
  const v = await prisma.peta3dVersi.create({
    data: {
      site: o.site,
      status: "proses",
      dibuat: waktuDateLokal(Date.now()),
      dibuat_oleh: o.oleh,
      sumber_ortofoto: o.ortofoto?.nama.slice(0, 255) ?? terpasang?.sumber_ortofoto ?? null,
      sumber_kontur: o.kontur?.nama.slice(0, 255) ?? (o.ortofoto ? null : terpasang?.sumber_kontur ?? null),
    },
  });
  const tugas = olah(v.id, o, terpasang)
    .catch(async (e) => {
      const pesan = e instanceof Error ? e.message : String(e);
      console.error(`[peta-3d] versi #${v.id} ${o.site} gagal:`, pesan);
      await hapusBerkasVersi(o.site, v.id);
      await prisma.peta3dVersi.update({ where: { id: v.id }, data: { status: "gagal", galat: pesan.slice(0, 500) } });
    })
    .finally(async () => {
      proses.delete(v.id);
      for (const u of [o.ortofoto && jalurUnggahan(o.ortofoto.token, "ortofoto"), o.kontur && jalurUnggahan(o.kontur.token, "kontur")]) {
        if (u) await fs.rm(u, { force: true }).catch(() => undefined);
      }
      await bersihkanUnggahanLama();
    });
  proses.set(v.id, tugas);
  return v.id;
}

/** Berkas aset lama di public/ atau di PETA_3D_DIR, dari URL-nya. */
function jalurDariUrl(url: string): string | null {
  if (url.startsWith("/api/peta-3d/berkas/")) return path.join(direktoriPeta(), url.slice("/api/peta-3d/berkas/".length));
  if (url.startsWith("/basemap/")) return path.join(process.cwd(), "public", url);
  return null;
}

async function olah(
  id: number,
  o: Parameters<typeof mulaiProses>[0],
  terpasang: Peta3dVersi | null
): Promise<void> {
  const mulai = Date.now();
  const cfg = await getSite(o.site);
  const dir = direktoriPeta();
  const laporan: Record<string, unknown> = {};
  const peringatan: string[] = [];

  // ── Ortofoto ──
  let ortofoto: { url: string; nodataUrl: string | null; kotak: KotakUtm };
  if (o.ortofoto) {
    const sumber = jalurUnggahan(o.ortofoto.token, "ortofoto");
    const info = uraiKeluaranEcw(await jalankanDekoder(["info", sumber]));
    const periksa = periksaEcw(info, cfg.utm);
    if (periksa.galat) throw new Error(periksa.galat);
    peringatan.push(...periksa.peringatan);
    const jpg = namaBerkas(o.site, id, "ortofoto.jpg");
    const png = namaBerkas(o.site, id, "topeng.png");
    const hasil = uraiKeluaranEcw(
      await jalankanDekoder(["basemap", sumber, path.join(dir, jpg), path.join(dir, png), String(LEBAR_ORTOFOTO)])
    );
    if ((hasil.persenBergambar ?? 100) < 1) throw new Error("Ortofoto kosong — tidak ada bagian bergambar yang terbaca");
    ortofoto = {
      url: urlBerkas(jpg),
      nodataUrl: urlBerkas(png),
      kotak: { minE: hasil.minE, maxE: hasil.maxE, minN: hasil.minN, maxN: hasil.maxN },
    };
    laporan.ortofoto = {
      ukuranAsli: `${info.lebar} × ${info.tinggi} px`,
      sel: `${Math.abs(info.selX).toFixed(3)} × ${Math.abs(info.selY).toFixed(3)} m`,
      proyeksi: info.proyeksi || "-",
      datum: info.datum || "-",
      keluaran: `${hasil.lebarKeluar} × ${hasil.tinggiKeluar} px`,
      persenBergambar: hasil.persenBergambar,
    };
  } else {
    if (!terpasang?.basemap_url || terpasang.basemap_min_e === null || terpasang.basemap_max_e === null ||
        terpasang.basemap_min_n === null || terpasang.basemap_max_n === null) {
      throw new Error("Site ini belum punya ortofoto — unggah berkas ECW-nya dulu");
    }
    ortofoto = {
      url: terpasang.basemap_url,
      nodataUrl: terpasang.basemap_nodata_url,
      kotak: { minE: terpasang.basemap_min_e, maxE: terpasang.basemap_max_e, minN: terpasang.basemap_min_n, maxN: terpasang.basemap_max_n },
    };
  }

  // ── Relief ──
  let dem: { url: string; minZ: number; maxZ: number } | null = null;
  const tulisDem = async (abu: Uint8Array, alfa: Uint8Array, lebar: number, tinggi: number) => {
    const nama = namaBerkas(o.site, id, "dem.png");
    await fs.writeFile(path.join(dir, nama), pngAbuAlfa(lebar, tinggi, abu, alfa));
    return urlBerkas(nama);
  };
  // DXF dibaca sebagai aliran dan tiap garis langsung dirasterkan: berkas
  // kontur survei bisa ratusan MB (Kontur.dxf BPP 1-4: 511,6 MB).
  const dariDxf = async (jalurDxf: string) => {
    const raster = new RasterKontur(ortofoto.kotak, LEBAR_DEM);
    const { jumlah, dibuang } = await bacaKonturDxfBerkas(jalurDxf, (g) => raster.tambah(g));
    if (jumlah === 0) throw new Error("DXF tidak memuat garis kontur bertinggi (POLYLINE/LWPOLYLINE)");
    const h = raster.selesaikan();
    laporan.kontur = {
      garis: jumlah,
      dibuang,
      persenBerdata: Number(h.persenBerdata.toFixed(1)),
      rentang: `${h.minZ.toFixed(2)} – ${h.maxZ.toFixed(2)} m`,
      iterasi: h.iterasi,
    };
    if (h.persenBerdata < 5) peringatan.push(`Relief hanya menutupi ${h.persenBerdata.toFixed(1)}% area ortofoto.`);
    return { url: await tulisDem(h.abu, h.alfa, h.lebar, h.tinggi), minZ: h.minZ, maxZ: h.maxZ };
  };

  if (o.kontur) {
    const sumberDxf = jalurUnggahan(o.kontur.token, "kontur");
    dem = await dariDxf(sumberDxf);
    // Kontur aslinya disimpan: kalau nanti hanya ortofoto yang diganti, DEM
    // dihitung ulang darinya untuk kotak baru, bukan dipindah-grid.
    await fs.copyFile(sumberDxf, path.join(dir, namaBerkas(o.site, id, "kontur.dxf")));
  } else if (terpasang?.basemap_dem_url && terpasang.basemap_dem_min_z !== null && terpasang.basemap_dem_max_z !== null) {
    if (!o.ortofoto) {
      dem = { url: terpasang.basemap_dem_url, minZ: terpasang.basemap_dem_min_z, maxZ: terpasang.basemap_dem_max_z };
    } else {
      const dxfLama = path.join(dir, namaBerkas(o.site, terpasang.id, "kontur.dxf"));
      const adaDxfLama = await fs.stat(dxfLama).then(() => true).catch(() => false);
      if (adaDxfLama) {
        dem = await dariDxf(dxfLama);
        laporan.reliefDari = "kontur versi terpasang, dihitung ulang untuk kotak baru";
      } else {
        const jalur = jalurDariUrl(terpasang.basemap_dem_url);
        const lama = jalur ? await fs.readFile(jalur).catch(() => null) : null;
        if (lama && terpasang.basemap_min_e !== null && terpasang.basemap_max_e !== null &&
            terpasang.basemap_min_n !== null && terpasang.basemap_max_n !== null) {
          const png = bacaPngAbuAlfa(lama);
          const p = pindahGridDem(
            { ...png, kotak: { minE: terpasang.basemap_min_e, maxE: terpasang.basemap_max_e, minN: terpasang.basemap_min_n, maxN: terpasang.basemap_max_n } },
            ortofoto.kotak,
            LEBAR_DEM
          );
          dem = { url: await tulisDem(p.abu, p.alfa, p.lebar, p.tinggi), minZ: terpasang.basemap_dem_min_z, maxZ: terpasang.basemap_dem_max_z };
          laporan.reliefDari = `relief versi terpasang dipindah ke kotak baru (menutupi ${p.persenBerdata.toFixed(1)}%)`;
          if (p.persenBerdata < 5) peringatan.push("Relief lama hampir tidak menutupi ortofoto baru — unggah kontur barunya.");
        } else {
          peringatan.push("Relief lama tidak bisa dipindah ke ortofoto baru — lantai datar sampai kontur diunggah.");
        }
      }
    }
  }

  laporan.peringatan = peringatan;
  laporan.detik = Math.round((Date.now() - mulai) / 100) / 10;
  await prisma.peta3dVersi.update({
    where: { id },
    data: {
      status: "draf",
      basemap_url: ortofoto.url,
      basemap_nodata_url: ortofoto.nodataUrl,
      basemap_min_e: ortofoto.kotak.minE,
      basemap_max_e: ortofoto.kotak.maxE,
      basemap_min_n: ortofoto.kotak.minN,
      basemap_max_n: ortofoto.kotak.maxN,
      basemap_dem_url: dem?.url ?? null,
      basemap_dem_min_z: dem?.minZ ?? null,
      basemap_dem_max_z: dem?.maxZ ?? null,
      laporan: JSON.stringify(laporan),
    },
  });
  console.log(`[peta-3d] versi #${id} ${o.site} siap dipratinjau (${laporan.detik} s)`);
}

/** Hapus berkas milik satu versi (draf yang dibatalkan, olahan yang gagal). */
export async function hapusBerkasVersi(site: string, id: number): Promise<void> {
  for (const j of ["ortofoto.jpg", "topeng.png", "dem.png", "kontur.dxf"] as const) {
    await fs.rm(path.join(direktoriPeta(), namaBerkas(site, id, j)), { force: true }).catch(() => undefined);
  }
}

/** Status yang ditampilkan: "proses" yang sudah terlalu lama = terputus. */
export function statusTampil(v: Peta3dVersi): string {
  // Kedua sisi jam dinding (medan UTC = jam dinding), jadi selisihnya benar.
  if (v.status === "proses" && !proses.has(v.id) && waktuDateLokal(Date.now()).getTime() - v.dibuat.getTime() > BATAS_PROSES_MS) {
    return "gagal";
  }
  return v.status;
}

/**
 * Pasang versi ini ke t_site. Versi terpasang sebelumnya menjadi arsip.
 * basemap_z tidak disentuh: itu setelan site, bukan bagian unggahan.
 */
export async function pasangVersi(v: Peta3dVersi, oleh: string): Promise<void> {
  const waktu = waktuDateLokal(Date.now());
  await prisma.$transaction([
    prisma.peta3dVersi.updateMany({ where: { site: v.site, status: "terpasang", NOT: { id: v.id } }, data: { status: "arsip" } }),
    prisma.peta3dVersi.update({ where: { id: v.id }, data: { status: "terpasang", dipasang: waktu, dipasang_oleh: oleh } }),
    prisma.site.update({
      where: { slug: v.site },
      data: {
        basemap_url: v.basemap_url,
        basemap_nodata_url: v.basemap_nodata_url,
        basemap_min_e: v.basemap_min_e,
        basemap_max_e: v.basemap_max_e,
        basemap_min_n: v.basemap_min_n,
        basemap_max_n: v.basemap_max_n,
        basemap_dem_url: v.basemap_dem_url,
        basemap_dem_min_z: v.basemap_dem_min_z,
        basemap_dem_max_z: v.basemap_dem_max_z,
      },
    }),
  ]);
  invalidateSiteCache();
}

// ─── Pratinjau ──────────────────────────────────────────────────────────────

export interface PrismaPratinjau {
  idPrisma: string;
  nama: string;
  E: number;
  N: number;
  Z: number;
  waktu: string;
}

/**
 * Tembakan sah terakhir tiap prisma site ini, koordinat mentah (sensor8 =
 * Easting, sensor9 = Northing, sensor10 = elevasi — lihat /api/deformasi).
 * Untuk pratinjau: prisma harus mendarat di tempatnya di foto baru.
 */
export async function prismaPratinjau(site: string): Promise<PrismaPratinjau[]> {
  const baris = await prisma.$queryRaw<
    Array<{ sensor1: string; sensor8: string; sensor9: string; sensor10: string; waktu: string }>
  >`
    SELECT r.sensor1, r.sensor8, r.sensor9, r.sensor10, DATE_FORMAT(r.waktu, '%Y-%m-%d %H:%i:%s') AS waktu
    FROM rts r JOIN log_kontrol l ON l.id_log = r.id_kontrol
    WHERE l.site = ${site} AND r.sensor1 LIKE 'P%'
    ORDER BY r.id DESC
    LIMIT 2000
  `;
  const nama = new Map(
    (await prisma.prismaTarget.findMany({ where: { site }, select: { id_prisma: true, nama_prisma: true } })).map((p) => [
      p.id_prisma,
      p.nama_prisma,
    ])
  );
  const hasil = new Map<string, PrismaPratinjau>();
  for (const r of baris) {
    if (hasil.has(r.sensor1) || !nama.has(r.sensor1)) continue;
    const E = Number(String(r.sensor8).replace(",", "."));
    const N = Number(String(r.sensor9).replace(",", "."));
    const Z = Number(String(r.sensor10).replace(",", "."));
    if (!(E > 100_000 && E < 900_000 && N > 0 && N < 10_000_000 && Number.isFinite(Z))) continue;
    hasil.set(r.sensor1, { idPrisma: r.sensor1, nama: nama.get(r.sensor1) || r.sensor1, E, N, Z, waktu: r.waktu });
  }
  return [...hasil.values()].sort((a, b) => Number(a.idPrisma.slice(1)) - Number(b.idPrisma.slice(1)));
}

export async function bacaBerkas(nama: string): Promise<Buffer | null> {
  return fs.readFile(path.join(direktoriPeta(), nama)).catch(() => null);
}

const AWALAN_BERKAS = "/api/peta-3d/berkas/";

/**
 * Garis kontur relief site di sekitar `area` untuk laporan PDF (kontur-garis.ts).
 * DEM-nya hasil unggahan Peta 3D (/api/peta-3d/berkas/…) atau, untuk site lama,
 * berkas di public/. Null bila site tidak punya relief atau berkasnya hilang —
 * laporan tetap dibuat, hanya tanpa kontur.
 */
export async function bacaKonturLaporan(basemap: SiteBasemap | null, area: KotakEn): Promise<KonturLaporan | null> {
  if (!basemap?.demUrl || basemap.demMinZ === null || basemap.demMaxZ === null) return null;
  const url = basemap.demUrl;
  let isi: Buffer | null = null;
  if (url.startsWith(AWALAN_BERKAS)) {
    const nama = url.slice(AWALAN_BERKAS.length);
    if (namaBerkasSah(nama)) isi = await bacaBerkas(nama);
  } else if (url.startsWith("/") && !url.includes("..")) {
    isi = await fs.readFile(path.join(process.cwd(), "public", url)).catch(() => null);
  }
  if (!isi) return null;
  try {
    const kotak = { minE: basemap.minE, maxE: basemap.maxE, minN: basemap.minN, maxN: basemap.maxN };
    return konturDariDem(bacaPngAbuAlfa(isi), kotak, basemap.demMinZ, basemap.demMaxZ, area);
  } catch (e) {
    console.error("[bacaKonturLaporan]", url, e);
    return null;
  }
}
