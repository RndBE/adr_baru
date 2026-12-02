/**
 * Peta Visualisasi 3D yang diunggah dari web — aturan murni, teruji di
 * aturan-peta-3d.test.ts. Sisi berkas dan basis datanya di peta-3d-server.ts.
 */

/** Ukuran satu potongan unggahan. Di bawah batas badan permintaan proxy Next (10 MB). */
export const UKURAN_POTONGAN = 4 * 1024 * 1024;
export const MAKS_ORTOFOTO = 2 * 1024 * 1024 * 1024;
/** Kontur.dxf BPP 1-4 (28 Nov 2026) saja sudah 511,6 MB. */
export const MAKS_KONTUR = 1024 * 1024 * 1024;
/** Lebar ortofoto hasil olahan, piksel — sama dengan aset BPP 1-4 yang dibuat tangan. */
export const LEBAR_ORTOFOTO = 2000;
/** Lebar grid DEM, sel — sama dengan tools/dxf/kontur-ke-dem.py. */
export const LEBAR_DEM = 800;

export type JenisUnggahan = "ortofoto" | "kontur";

const POLA_TOKEN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const tokenSah = (t: unknown): t is string => typeof t === "string" && POLA_TOKEN.test(t);

/** Nama berkas aset yang boleh dilayani /api/peta-3d/berkas/<nama>. */
const POLA_BERKAS = /^[a-z0-9_-]{1,50}-v\d{1,9}-(ortofoto\.jpg|topeng\.png|dem\.png)$/;
export const namaBerkasSah = (n: string) => POLA_BERKAS.test(n);

export function namaBerkas(site: string, versi: number, jenis: "ortofoto.jpg" | "topeng.png" | "dem.png" | "kontur.dxf"): string {
  return `${site}-v${versi}-${jenis}`;
}

export function urlBerkas(nama: string): string {
  return `/api/peta-3d/berkas/${nama}`;
}

/** Ekstensi yang diterima per jenis, huruf kecil. */
export function ekstensiSah(jenis: JenisUnggahan, nama: string): boolean {
  const e = nama.toLowerCase().split(".").pop() ?? "";
  return jenis === "ortofoto" ? e === "ecw" : e === "dxf";
}

// ─── Keluaran ecwbasemap ────────────────────────────────────────────────────

export interface InfoEcw {
  lebar: number;
  tinggi: number;
  selX: number;
  selY: number;
  /** 1 = meter, 2 = derajat, 3 = kaki (CellSizeUnits SDK ECW). */
  satuan: number;
  datum: string;
  proyeksi: string;
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
  lebarKeluar: number | null;
  tinggiKeluar: number | null;
  persenBergambar: number | null;
}

/** Baris key=value dari `ecwbasemap info|basemap`. */
export function uraiKeluaranEcw(teks: string): InfoEcw {
  const kv = new Map<string, string>();
  for (const b of teks.split(/\r?\n/)) {
    const i = b.indexOf("=");
    if (i > 0) kv.set(b.slice(0, i).trim(), b.slice(i + 1).trim());
  }
  const angka = (k: string): number => {
    const v = Number(kv.get(k));
    if (!kv.has(k) || !Number.isFinite(v)) throw new Error(`Keluaran dekoder ECW tidak lengkap (${k})`);
    return v;
  };
  const angkaBoleh = (k: string): number | null => (kv.has(k) && Number.isFinite(Number(kv.get(k))) ? Number(kv.get(k)) : null);
  return {
    lebar: angka("width"),
    tinggi: angka("height"),
    selX: angka("cell_x"),
    selY: angka("cell_y"),
    satuan: angka("cell_units"),
    datum: kv.get("datum") ?? "",
    proyeksi: kv.get("projection") ?? "",
    minE: angka("min_e"),
    maxE: angka("max_e"),
    minN: angka("min_n"),
    maxN: angka("max_n"),
    lebarKeluar: angkaBoleh("out_width"),
    tinggiKeluar: angkaBoleh("out_height"),
    persenBergambar: angkaBoleh("bergambar_persen"),
  };
}

/**
 * Zona UTM dari teks proyeksi ECW: "SUTM49" / "NUTM50" (ER Mapper), atau
 * "EPSG:32749" / "EPSG:32650". Null = tidak dikenali (mis. "LOCAL", "RAW").
 */
export function zonaDariProyeksi(proyeksi: string): { zona: number; utara: boolean } | null {
  const p = proyeksi.trim().toUpperCase();
  const er = /^(N|S)UTM(\d{1,2})$/.exec(p);
  if (er) return { zona: Number(er[2]), utara: er[1] === "N" };
  const epsg = /^EPSG:?(326|327)(\d{2})$/.exec(p);
  if (epsg) return { zona: Number(epsg[2]), utara: epsg[1] === "326" };
  return null;
}

/**
 * Ortofoto boleh dipakai di site ini? Galat yang bisa ditindaklanjuti
 * operator, atau null. `peringatan` untuk yang janggal tapi tidak pasti salah.
 */
export function periksaEcw(
  info: InfoEcw,
  utm: { zone: number; north: boolean }
): { galat: string | null; peringatan: string[] } {
  const peringatan: string[] = [];
  if (info.satuan === 2) {
    return { galat: "Ortofoto ini dalam derajat (lintang/bujur). Ekspor ulang dalam UTM meter.", peringatan };
  }
  if (info.satuan !== 1) peringatan.push("Satuan sel ECW tidak tercatat sebagai meter — periksa posisinya di pratinjau.");
  const z = zonaDariProyeksi(info.proyeksi);
  if (z && (z.zona !== utm.zone || z.utara !== utm.north)) {
    return {
      galat: `Ortofoto memakai UTM ${z.zona}${z.utara ? "N" : "S"}, site ini UTM ${utm.zone}${utm.north ? "N" : "S"}. Ekspor ulang dalam zona site.`,
      peringatan,
    };
  }
  if (!z) peringatan.push(`Proyeksi "${info.proyeksi || "kosong"}" tidak dikenali — pastikan UTM ${utm.zone}${utm.north ? "N" : "S"}.`);
  const sahE = info.minE > 100_000 && info.maxE < 900_000 && info.maxE > info.minE;
  const sahN = info.minN >= 0 && info.maxN <= 10_000_000 && info.maxN > info.minN;
  if (!sahE || !sahN) {
    return { galat: "Kotak batas ortofoto bukan koordinat UTM yang sah — georeferensinya hilang atau rusak.", peringatan };
  }
  const lebarM = info.maxE - info.minE;
  const tinggiM = info.maxN - info.minN;
  if (lebarM > 50_000 || tinggiM > 50_000) {
    return { galat: `Ortofoto meliputi ${Math.round(lebarM)} × ${Math.round(tinggiM)} m — terlalu luas untuk satu site.`, peringatan };
  }
  return { galat: null, peringatan };
}

// ─── Status versi ───────────────────────────────────────────────────────────

export type StatusVersi = "proses" | "draf" | "terpasang" | "arsip" | "gagal" | "dibatalkan";

/** Proses yang tidak selesai selama ini dianggap terputus (server dimulai ulang). */
export const BATAS_PROSES_MS = 15 * 60_000;

export function bolehPasang(status: string): boolean {
  return status === "draf" || status === "arsip";
}

export function bolehBatal(status: string): boolean {
  return status === "draf" || status === "gagal";
}

// ─── Grid DEM ───────────────────────────────────────────────────────────────

export interface KotakUtm {
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
}

/**
 * Pindahkan DEM lama ke kotak ortofoto baru (tetangga terdekat). Dipakai saat
 * hanya ortofoto yang diganti dan kontur aslinya tidak tersimpan: relief tetap
 * ada di bagian yang dulu disurvei, di luar itu tanpa data — bukan karangan.
 */
export function pindahGridDem(
  lama: { lebar: number; tinggi: number; abu: Uint8Array; alfa: Uint8Array; kotak: KotakUtm },
  kotakBaru: KotakUtm,
  lebarBaru: number
): { lebar: number; tinggi: number; abu: Uint8Array; alfa: Uint8Array; persenBerdata: number } {
  const W = lebarBaru;
  const H = Math.max(2, Math.round((W * (kotakBaru.maxN - kotakBaru.minN)) / (kotakBaru.maxE - kotakBaru.minE)));
  const abu = new Uint8Array(W * H);
  const alfa = new Uint8Array(W * H);
  const k = lama.kotak;
  let berdata = 0;
  for (let y = 0; y < H; y++) {
    const N = kotakBaru.maxN - ((y + 0.5) / H) * (kotakBaru.maxN - kotakBaru.minN);
    const ly = Math.floor(((k.maxN - N) / (k.maxN - k.minN)) * lama.tinggi);
    for (let x = 0; x < W; x++) {
      const E = kotakBaru.minE + ((x + 0.5) / W) * (kotakBaru.maxE - kotakBaru.minE);
      const lx = Math.floor(((E - k.minE) / (k.maxE - k.minE)) * lama.lebar);
      if (lx < 0 || ly < 0 || lx >= lama.lebar || ly >= lama.tinggi) continue;
      const s = ly * lama.lebar + lx;
      if (lama.alfa[s] < 128) continue;
      abu[y * W + x] = lama.abu[s];
      alfa[y * W + x] = 255;
      berdata++;
    }
  }
  return { lebar: W, tinggi: H, abu, alfa, persenBerdata: (100 * berdata) / (W * H) };
}

// ─── Bentuk data ke peramban ────────────────────────────────────────────────

export interface LaporanOlah {
  ortofoto?: {
    ukuranAsli: string;
    sel: string;
    proyeksi: string;
    datum: string;
    keluaran: string;
    persenBergambar: number | null;
  };
  kontur?: { garis: number; dibuang: number; persenBerdata: number; rentang: string; iterasi: number };
  reliefDari?: string;
  peringatan?: string[];
  detik?: number;
}

export interface VersiPeta3d {
  id: number;
  site: string;
  status: StatusVersi;
  /** "YYYY-MM-DD HH:mm:ss" jam dinding WIB. */
  dibuat: string;
  dibuatOleh: string | null;
  dipasang: string | null;
  dipasangOleh: string | null;
  sumberOrtofoto: string | null;
  sumberKontur: string | null;
  url: string | null;
  nodataUrl: string | null;
  kotak: KotakUtm | null;
  demUrl: string | null;
  demMinZ: number | null;
  demMaxZ: number | null;
  laporan: LaporanOlah | null;
  galat: string | null;
}

export interface PrismaTitik {
  idPrisma: string;
  nama: string;
  E: number;
  N: number;
  Z: number;
  waktu: string;
}
