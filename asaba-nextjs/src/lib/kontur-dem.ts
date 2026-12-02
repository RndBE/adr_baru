/**
 * Kontur DXF → DEM raster untuk relief Visualisasi 3D.
 *
 * Pindahan tools/dxf/kontur-ke-dem.py ke TypeScript (2 Des 2026), supaya admin
 * bisa mengunggah kontur lewat Master Data → Peta 3D tanpa Python/numpy di
 * server. Alasan cara kerjanya — relaksasi Laplace, penutupan morfologis, sel
 * di luar survei tidak ditambal — ada di tools/dxf/README.md dan tetap berlaku.
 *
 * Bedanya dengan versi Python:
 *  - LWPOLYLINE (elevasi di kode 38) dan POLYLINE 2D (elevasi di kepala
 *    entitas) ikut dibaca, bukan hanya POLYLINE 3D.
 *  - Berkas dibaca sebagai ALIRAN dan tiap garis langsung dirasterkan
 *    (bacaKonturDxfBerkas + RasterKontur): Kontur.dxf BPP 1-4 per 28 Nov 2026
 *    berukuran 511,6 MB, 41 ribu polyline, 2,6 juta simpul — dimuat utuh sebagai
 *    satu string ia melewati batas panjang string Node.
 *  - Polyline yang seluruh tingginya 0 dianggap garis batas/jalan/teks yang
 *    ikut tergambar — KECUALI kontur lain di berkas itu memang menyentuh
 *    sekitar 0 m (BPP 1-4: −0,2 … 43,6 m, layer Major punya kontur 0 m).
 *    Keputusannya di akhir berkas; garis 0 m ditahan sampai saat itu.
 *  - Cuplikan di luar kotak dilewati, bukan ditempel ke tepi grid (np.clip
 *    lama menumpuk kontur luar di tepi sebagai tebing palsu).
 *
 * Teruji di kontur-dem.test.ts.
 */
import { deflateSync, inflateSync } from "node:zlib";

export type Titik3 = readonly [number, number, number];

export interface HasilBacaDxf {
  garis: Titik3[][];
  /** Polyline yang dibuang karena seluruh tingginya 0 (dan kontur lain jauh dari 0 m). */
  dibuang: number;
}

/** Kontur lain sedekat ini ke 0 m = garis bertinggi 0 dianggap kontur sungguhan. */
const BATAS_DEKAT_NOL_M = 2;
/** Garis 0 m yang ditahan sampai akhir berkas, paling banyak sekian simpul. */
const MAKS_SIMPUL_NOL = 2_000_000;

type Simpul = { x?: number; y?: number; z?: number };

/**
 * Pembaca DXF ASCII per pasangan (kode grup, nilai). Garis yang selesai
 * diserahkan ke `keluar` SEGERA, jadi tidak ada daftar garis yang ditumpuk di
 * memori — kecuali garis bertinggi 0, yang ditahan sampai selesai() tahu
 * apakah 0 m memang bagian dari medan.
 */
export class PembacaKonturDxf {
  /** Garis bertinggi 0 yang akhirnya dibuang. */
  dibuang = 0;
  /** Garis yang diserahkan ke `keluar`. */
  jumlah = 0;
  private minAbsZ = Infinity;
  private nol: Titik3[][] = [];
  private simpulNol = 0;
  private jenis: "" | "POLYLINE" | "VERTEX" | "LWPOLYLINE" = "";
  private poly: { simpul: Simpul[]; elevasi: number; flag: number } | null = null;
  private vx: Simpul | null = null;
  private lw: { simpul: Simpul[]; elevasi: number } | null = null;

  constructor(private readonly keluar: (garis: Titik3[]) => void) {}

  private simpan(simpul: Simpul[], elevasiKepala: number | null) {
    const t: Titik3[] = [];
    for (const s of simpul) {
      if (s.x === undefined || s.y === undefined) continue;
      t.push([s.x, s.y, elevasiKepala ?? s.z ?? 0]);
    }
    if (t.length < 2) return;
    if (t.every((p) => p[2] === 0)) {
      if (this.simpulNol + t.length <= MAKS_SIMPUL_NOL) {
        this.nol.push(t);
        this.simpulNol += t.length;
      } else this.dibuang++;
      return;
    }
    for (const p of t) if (p[2] !== 0 && Math.abs(p[2]) < this.minAbsZ) this.minAbsZ = Math.abs(p[2]);
    this.jumlah++;
    this.keluar(t);
  }
  private tutupLw() {
    if (this.lw) this.simpan(this.lw.simpul, this.lw.elevasi);
    this.lw = null;
  }
  private tutupVertex() {
    if (this.vx && this.poly) this.poly.simpul.push(this.vx);
    this.vx = null;
  }
  private tutupPoly() {
    this.tutupVertex();
    if (this.poly) {
      // Bit 8 = polyline 3D: tinggi ada di tiap simpul. Selain itu polyline 2D:
      // satu elevasi di kepala entitas (kode 30), simpulnya bertinggi 0 atau sama.
      const tigaD = (this.poly.flag & 8) !== 0;
      this.simpan(this.poly.simpul, tigaD ? null : this.poly.elevasi !== 0 ? this.poly.elevasi : null);
    }
    this.poly = null;
  }

  pasangan(kodeMentah: string, nilaiMentah: string): void {
    const kode = kodeMentah.trim();
    const nilai = nilaiMentah.trim();
    if (kode === "0") {
      if (this.jenis === "LWPOLYLINE") this.tutupLw();
      if (nilai === "POLYLINE") {
        this.tutupPoly();
        this.poly = { simpul: [], elevasi: 0, flag: 0 };
        this.jenis = "POLYLINE";
      } else if (nilai === "VERTEX" && this.poly) {
        this.tutupVertex();
        this.vx = {};
        this.jenis = "VERTEX";
      } else if (nilai === "SEQEND") {
        this.tutupPoly();
        this.jenis = "";
      } else if (nilai === "LWPOLYLINE") {
        this.tutupPoly();
        this.lw = { simpul: [], elevasi: 0 };
        this.jenis = "LWPOLYLINE";
      } else {
        this.tutupPoly();
        this.jenis = "";
      }
      return;
    }
    if (this.jenis === "") return;
    const v = Number(nilai);
    if (this.jenis === "VERTEX" && this.vx) {
      if (kode === "10") this.vx.x = v;
      else if (kode === "20") this.vx.y = v;
      else if (kode === "30") this.vx.z = v;
    } else if (this.jenis === "POLYLINE" && this.poly) {
      if (kode === "30") this.poly.elevasi = v;
      else if (kode === "70") this.poly.flag = v;
    } else if (this.jenis === "LWPOLYLINE" && this.lw) {
      // Tiap kode 10 memulai simpul baru; 20 melengkapi simpul terakhir.
      if (kode === "10") this.lw.simpul.push({ x: v });
      else if (kode === "20" && this.lw.simpul.length) this.lw.simpul[this.lw.simpul.length - 1].y = v;
      else if (kode === "38") this.lw.elevasi = v;
    }
  }

  selesai(): void {
    this.tutupLw();
    this.tutupPoly();
    if (this.minAbsZ <= BATAS_DEKAT_NOL_M) {
      for (const g of this.nol) {
        this.jumlah++;
        this.keluar(g);
      }
    } else this.dibuang += this.nol.length;
    this.nol = [];
  }
}

const PESAN_BINER = "DXF biner tidak didukung — simpan ulang sebagai DXF ASCII";

/**
 * Baca garis kontur dari DXF teks (ASCII) yang sudah di memori — untuk berkas
 * kecil dan test. Berkas unggahan dibaca lewat bacaKonturDxfBerkas().
 */
export function bacaKonturDxf(teks: string): HasilBacaDxf {
  if (teks.startsWith("AutoCAD Binary DXF")) throw new Error(PESAN_BINER);
  const garis: Titik3[][] = [];
  const p = new PembacaKonturDxf((g) => garis.push(g));
  const baris = teks.split(/\r?\n/);
  for (let i = 0; i + 1 < baris.length; i += 2) p.pasangan(baris[i], baris[i + 1]);
  p.selesai();
  return { garis, dibuang: p.dibuang };
}

/**
 * Baca DXF dari berkas sebagai aliran, baris demi baris. Tiap garis kontur
 * langsung diserahkan ke `keluar`; memorinya tidak bergantung ukuran berkas.
 */
export async function bacaKonturDxfBerkas(
  jalur: string,
  keluar: (garis: Titik3[]) => void
): Promise<{ jumlah: number; dibuang: number }> {
  const { createReadStream } = await import("node:fs");
  const { createInterface } = await import("node:readline");
  const p = new PembacaKonturDxf(keluar);
  const rl = createInterface({ input: createReadStream(jalur, { encoding: "latin1" }), crlfDelay: Infinity });
  let kode: string | null = null;
  let pertama = true;
  for await (const b of rl) {
    if (pertama) {
      pertama = false;
      if (b.startsWith("AutoCAD Binary DXF")) {
        rl.close();
        throw new Error(PESAN_BINER);
      }
    }
    if (kode === null) kode = b;
    else {
      p.pasangan(kode, b);
      kode = null;
    }
  }
  p.selesai();
  return { jumlah: p.jumlah, dibuang: p.dibuang };
}

export interface Kotak {
  minE: number;
  minN: number;
  maxE: number;
  maxN: number;
}

export interface HasilDem {
  lebar: number;
  tinggi: number;
  /** Panjang lebar*tinggi; 0–255 dipetakan linier dari minZ..maxZ. */
  abu: Uint8Array;
  /** 255 = ada data tinggi, 0 = tidak. */
  alfa: Uint8Array;
  minZ: number;
  maxZ: number;
  /** Persen sel kontur dan sel berdata — untuk laporan di layar. */
  persenKontur: number;
  persenBerdata: number;
  iterasi: number;
}

export type OpsiDem = { jangkauan?: number; tepi?: number; iterasi?: number };

/**
 * Grid DEM yang diisi garis demi garis (tambah), lalu diselesaikan dengan
 * penutupan morfologis dan relaksasi Laplace (selesaikan). `kotak` HARUS sama
 * dengan kotak ortofotonya.
 */
export class RasterKontur {
  readonly lebar: number;
  readonly tinggi: number;
  private readonly selE: number;
  private readonly selN: number;
  private readonly Z: Float64Array;
  private readonly tetap: Uint8Array;

  constructor(
    private readonly kotak: Kotak,
    lebar = 800
  ) {
    this.lebar = lebar;
    this.tinggi = Math.max(2, Math.round((lebar * (kotak.maxN - kotak.minN)) / (kotak.maxE - kotak.minE)));
    this.selE = (kotak.maxE - kotak.minE) / this.lebar;
    this.selN = (kotak.maxN - kotak.minN) / this.tinggi;
    this.Z = new Float64Array(this.lebar * this.tinggi);
    this.tetap = new Uint8Array(this.lebar * this.tinggi);
  }

  /** Rasterkan satu garis: tiap ruas dicuplik lebih rapat daripada satu sel. */
  tambah(p: readonly Titik3[]): void {
    const { minE, minN, maxE, maxN } = this.kotak;
    const { lebar: W, tinggi: H, selE, selN, Z, tetap } = this;
    for (let i = 0; i + 1 < p.length; i++) {
      const [x0, y0, z0] = p[i];
      const [x1, y1, z1] = p[i + 1];
      // Ruas yang seluruhnya di luar kotak dilewati tanpa dicuplik.
      if ((x0 < minE && x1 < minE) || (x0 > maxE && x1 > maxE) || (y0 < minN && y1 < minN) || (y0 > maxN && y1 > maxN)) continue;
      const k = Math.floor(Math.max(Math.abs(x1 - x0) / selE, Math.abs(y1 - y0) / selN) * 2) + 2;
      for (let j = 0; j < k; j++) {
        const t = j / (k - 1);
        const x = x0 + (x1 - x0) * t;
        const y = y0 + (y1 - y0) * t;
        if (x < minE || x > maxE || y < minN || y > maxN) continue;
        const cx = Math.min(W - 1, Math.floor((x - minE) / selE));
        const cy = Math.min(H - 1, Math.floor((maxN - y) / selN));
        const s = cy * W + cx;
        Z[s] = z0 + (z1 - z0) * t;
        tetap[s] = 1;
      }
    }
  }

  selesaikan(opsi: OpsiDem = {}): HasilDem {
    return selesaikanDem(this.Z, this.tetap, this.lebar, this.tinggi, this.selE, this.selN, opsi);
  }
}

/**
 * Rasterkan kontur ke grid yang menutupi `kotak` (HARUS sama dengan kotak
 * ortofotonya), lalu relaksasi Laplace. Galat bila tidak ada kontur di dalam
 * kotak — biasanya DXF-nya bukan untuk lokasi itu, atau sistem koordinatnya
 * lain.
 */
export function konturKeDem(garis: readonly Titik3[][], kotak: Kotak, opsi: OpsiDem & { lebar?: number } = {}): HasilDem {
  const r = new RasterKontur(kotak, opsi.lebar ?? 800);
  for (const g of garis) r.tambah(g);
  return r.selesaikan(opsi);
}

function selesaikanDem(
  Zawal: Float64Array,
  tetap: Uint8Array,
  W: number,
  H: number,
  selE: number,
  selN: number,
  opsi: OpsiDem
): HasilDem {
  const jangkauan = opsi.jangkauan ?? 250;
  const tepi = opsi.tepi ?? 15;
  const iterasiMaks = opsi.iterasi ?? 3000;
  const n = W * H;
  let Z: Float64Array<ArrayBufferLike> = Zawal;

  let jumlahTetap = 0;
  let jumlahZ = 0;
  for (let s = 0; s < n; s++) if (tetap[s]) { jumlahTetap++; jumlahZ += Z[s]; }
  if (jumlahTetap === 0) {
    throw new Error("Tidak ada garis kontur di dalam area ortofoto — periksa lokasi dan sistem koordinat DXF-nya");
  }

  const dilatasi = (m: Uint8Array, kali: number): Uint8Array => {
    let a = m.slice();
    for (let r = 0; r < kali; r++) {
      const b = a.slice();
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const s = y * W + x;
          if (a[s]) continue;
          if ((x > 0 && a[s - 1]) || (x + 1 < W && a[s + 1]) || (y > 0 && a[s - W]) || (y + 1 < H && a[s + W])) b[s] = 1;
        }
      }
      a = b;
    }
    return a;
  };
  // Erosi = dilatasi komplemen. Tepi grid dianggap LUAR, seperti versi Python.
  const erosi = (m: Uint8Array, kali: number): Uint8Array => {
    let luar = m.map((v) => (v ? 0 : 1));
    for (let r = 0; r < kali; r++) {
      const b = luar.slice();
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const s = y * W + x;
          if (luar[s]) continue;
          if ((x > 0 && luar[s - 1]) || (x + 1 < W && luar[s + 1]) || (y > 0 && luar[s - W]) || (y + 1 < H && luar[s + W])) b[s] = 1;
        }
      }
      luar = b;
    }
    return luar.map((v) => (v ? 0 : 1));
  };
  const selMin = Math.min(selE, selN);
  const nTutup = Math.round(jangkauan / selMin);
  const nTepi = Math.round(tepi / selMin);
  let ada = erosi(dilatasi(tetap, nTutup), nTutup);
  if (nTepi) ada = dilatasi(ada, nTepi);

  // Relaksasi Laplace (Jacobi) di sel yang belum tetap — sama dengan Python.
  const rata0 = jumlahZ / jumlahTetap;
  for (let s = 0; s < n; s++) if (!tetap[s]) Z[s] = rata0;
  let baru: Float64Array<ArrayBufferLike> = new Float64Array(n);
  let it = 0;
  for (; it < iterasiMaks; it++) {
    let delta = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const s = y * W + x;
        // Urutan tepi meniru numpy: aturan kolom ditulis terakhir, jadi sudut
        // mengikuti tetangga kiri/kanannya.
        let r: number;
        if (x === 0) r = Z[s + 1];
        else if (x === W - 1) r = Z[s - 1];
        else if (y === 0) r = Z[s + W];
        else if (y === H - 1) r = Z[s - W];
        else r = 0.25 * (Z[s - W] + Z[s + W] + Z[s - 1] + Z[s + 1]);
        const v = tetap[s] ? Z[s] : r;
        const d = Math.abs(v - Z[s]);
        if (d > delta) delta = d;
        baru[s] = v;
      }
    }
    const t = Z;
    Z = baru;
    baru = t;
    if (delta < 1e-4) break;
  }

  let minZ = Infinity;
  let maxZ = -Infinity;
  let berdata = 0;
  for (let s = 0; s < n; s++) {
    if (!ada[s]) continue;
    berdata++;
    if (Z[s] < minZ) minZ = Z[s];
    if (Z[s] > maxZ) maxZ = Z[s];
  }
  const abu = new Uint8Array(n);
  const alfa = new Uint8Array(n);
  const rentang = maxZ - minZ || 1;
  for (let s = 0; s < n; s++) {
    if (!ada[s]) continue;
    abu[s] = Math.max(0, Math.min(255, Math.round(((Z[s] - minZ) / rentang) * 255)));
    alfa[s] = 255;
  }
  return {
    lebar: W,
    tinggi: H,
    abu,
    alfa,
    minZ,
    maxZ,
    persenKontur: (100 * jumlahTetap) / n,
    persenBerdata: (100 * berdata) / n,
    iterasi: it,
  };
}

const TABEL_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = TABEL_CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** PNG 8-bit abu-abu + alfa (colour type 4), ditulis tangan — tanpa dependensi. */
export function pngAbuAlfa(lebar: number, tinggi: number, abu: Uint8Array, alfa: Uint8Array): Buffer {
  const mentah = Buffer.alloc(tinggi * (1 + lebar * 2));
  let o = 0;
  for (let y = 0; y < tinggi; y++) {
    mentah[o++] = 0;
    for (let x = 0; x < lebar; x++) {
      const s = y * lebar + x;
      mentah[o++] = abu[s];
      mentah[o++] = alfa[s];
    }
  }
  const potong = (tipe: string, data: Buffer) => {
    const kepala = Buffer.alloc(4);
    kepala.writeUInt32BE(data.length);
    const isi = Buffer.concat([Buffer.from(tipe, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(isi));
    return Buffer.concat([kepala, isi, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(lebar, 0);
  ihdr.writeUInt32BE(tinggi, 4);
  ihdr[8] = 8;
  ihdr[9] = 4;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    potong("IHDR", ihdr),
    potong("IDAT", deflateSync(mentah, { level: 9 })),
    potong("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Baca PNG abu-abu + alfa 8-bit (DEM yang ditulis pngAbuAlfa atau
 * kontur-ke-dem.py). Kelima jenis filter baris didukung. Jenis PNG lain: galat.
 */
export function bacaPngAbuAlfa(png: Uint8Array): { lebar: number; tinggi: number; abu: Uint8Array; alfa: Uint8Array } {
  const b = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  if (b.length < 8 || b.readUInt32BE(0) !== 0x89504e47) throw new Error("Bukan berkas PNG");
  let pos = 8;
  let lebar = 0;
  let tinggi = 0;
  const idat: Buffer[] = [];
  while (pos + 8 <= b.length) {
    const ln = b.readUInt32BE(pos);
    const tipe = b.toString("ascii", pos + 4, pos + 8);
    const isi = b.subarray(pos + 8, pos + 8 + ln);
    if (tipe === "IHDR") {
      lebar = isi.readUInt32BE(0);
      tinggi = isi.readUInt32BE(4);
      if (isi[8] !== 8 || isi[9] !== 4 || isi[12] !== 0) throw new Error("DEM harus PNG abu-abu + alfa 8-bit tanpa interlace");
    } else if (tipe === "IDAT") idat.push(isi);
    else if (tipe === "IEND") break;
    pos += 12 + ln;
  }
  const mentah = inflateSync(Buffer.concat(idat));
  const bpp = 2;
  const stride = lebar * bpp;
  const piksel = new Uint8Array(tinggi * stride);
  for (let y = 0; y < tinggi; y++) {
    const filter = mentah[y * (stride + 1)];
    const asal = y * (stride + 1) + 1;
    const o = y * stride;
    for (let i = 0; i < stride; i++) {
      const raw = mentah[asal + i];
      const a = i >= bpp ? piksel[o + i - bpp] : 0;
      const atas = y > 0 ? piksel[o - stride + i] : 0;
      const c = y > 0 && i >= bpp ? piksel[o - stride + i - bpp] : 0;
      let v: number;
      if (filter === 0) v = raw;
      else if (filter === 1) v = raw + a;
      else if (filter === 2) v = raw + atas;
      else if (filter === 3) v = raw + ((a + atas) >> 1);
      else {
        const p = a + atas - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - atas);
        const pc = Math.abs(p - c);
        v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? atas : c);
      }
      piksel[o + i] = v & 255;
    }
  }
  const abu = new Uint8Array(lebar * tinggi);
  const alfa = new Uint8Array(lebar * tinggi);
  for (let s = 0; s < lebar * tinggi; s++) {
    abu[s] = piksel[s * 2];
    alfa[s] = piksel[s * 2 + 1];
  }
  return { lebar, tinggi, abu, alfa };
}
