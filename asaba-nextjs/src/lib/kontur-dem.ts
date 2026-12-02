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
 *  - Polyline yang seluruh tingginya 0 dibuang: itu garis batas, jalan, atau
 *    teks yang ikut tergambar, bukan kontur. Dihitung di `dibuang`.
 *  - Cuplikan di luar kotak dilewati, bukan ditempel ke tepi grid (np.clip
 *    lama menumpuk kontur luar di tepi sebagai tebing palsu).
 *
 * Murni (tanpa fs); teruji di kontur-dem.test.ts.
 */
import { deflateSync, inflateSync } from "node:zlib";

export type Titik3 = readonly [number, number, number];

export interface HasilBacaDxf {
  garis: Titik3[][];
  /** Polyline yang dibuang karena seluruh tingginya 0. */
  dibuang: number;
}

/**
 * Baca garis kontur dari DXF teks (ASCII). DXF biner tidak didukung — galat
 * dengan pesan yang bisa ditindaklanjuti.
 */
export function bacaKonturDxf(teks: string): HasilBacaDxf {
  if (teks.startsWith("AutoCAD Binary DXF")) {
    throw new Error("DXF biner tidak didukung — simpan ulang sebagai DXF ASCII");
  }
  const baris = teks.split(/\r?\n/);
  const garis: Titik3[][] = [];
  let dibuang = 0;

  type Simpul = { x?: number; y?: number; z?: number };
  // Entitas yang sedang dibaca.
  let jenis: "" | "POLYLINE" | "VERTEX" | "LWPOLYLINE" = "";
  let poly: { simpul: Simpul[]; elevasi: number; flag: number } | null = null;
  let vx: Simpul | null = null;
  let lw: { simpul: Simpul[]; elevasi: number } | null = null;

  const simpan = (simpul: Simpul[], elevasiKepala: number | null) => {
    const t: Titik3[] = [];
    for (const s of simpul) {
      if (s.x === undefined || s.y === undefined) continue;
      t.push([s.x, s.y, elevasiKepala ?? s.z ?? 0]);
    }
    if (t.length < 2) return;
    if (t.every((p) => p[2] === 0)) {
      dibuang++;
      return;
    }
    garis.push(t);
  };
  const tutupLw = () => {
    if (lw) simpan(lw.simpul, lw.elevasi);
    lw = null;
  };
  const tutupVertex = () => {
    if (vx && poly) poly.simpul.push(vx);
    vx = null;
  };
  const tutupPoly = () => {
    tutupVertex();
    if (poly) {
      // Bit 8 = polyline 3D: tinggi ada di tiap simpul. Selain itu polyline 2D:
      // satu elevasi di kepala entitas (kode 30), simpulnya bertinggi 0.
      const tigaD = (poly.flag & 8) !== 0;
      simpan(poly.simpul, tigaD ? null : poly.elevasi !== 0 ? poly.elevasi : null);
    }
    poly = null;
  };

  for (let i = 0; i + 1 < baris.length; i += 2) {
    const kode = baris[i].trim();
    const nilai = baris[i + 1].trim();
    if (kode === "0") {
      if (jenis === "LWPOLYLINE") tutupLw();
      if (nilai === "POLYLINE") {
        tutupPoly();
        poly = { simpul: [], elevasi: 0, flag: 0 };
        jenis = "POLYLINE";
      } else if (nilai === "VERTEX" && poly) {
        tutupVertex();
        vx = {};
        jenis = "VERTEX";
      } else if (nilai === "SEQEND") {
        tutupPoly();
        jenis = "";
      } else if (nilai === "LWPOLYLINE") {
        tutupPoly();
        lw = { simpul: [], elevasi: 0 };
        jenis = "LWPOLYLINE";
      } else {
        tutupPoly();
        jenis = "";
      }
      continue;
    }
    const v = Number(nilai);
    if (jenis === "VERTEX" && vx) {
      if (kode === "10") vx.x = v;
      else if (kode === "20") vx.y = v;
      else if (kode === "30") vx.z = v;
    } else if (jenis === "POLYLINE" && poly) {
      if (kode === "30") poly.elevasi = v;
      else if (kode === "70") poly.flag = v;
    } else if (jenis === "LWPOLYLINE" && lw) {
      // Tiap kode 10 memulai simpul baru; 20 melengkapi simpul terakhir.
      if (kode === "10") lw.simpul.push({ x: v });
      else if (kode === "20" && lw.simpul.length) lw.simpul[lw.simpul.length - 1].y = v;
      else if (kode === "38") lw.elevasi = v;
    }
  }
  tutupLw();
  tutupPoly();
  return { garis, dibuang };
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

/**
 * Rasterkan kontur ke grid yang menutupi `kotak` (HARUS sama dengan kotak
 * ortofotonya), lalu relaksasi Laplace. Galat bila tidak ada kontur di dalam
 * kotak — biasanya DXF-nya bukan untuk lokasi itu, atau sistem koordinatnya
 * lain.
 */
export function konturKeDem(
  garis: readonly Titik3[][],
  kotak: Kotak,
  opsi: { lebar?: number; jangkauan?: number; tepi?: number; iterasi?: number } = {}
): HasilDem {
  const W = opsi.lebar ?? 800;
  const jangkauan = opsi.jangkauan ?? 250;
  const tepi = opsi.tepi ?? 15;
  const iterasiMaks = opsi.iterasi ?? 3000;
  const { minE, minN, maxE, maxN } = kotak;
  const H = Math.max(2, Math.round((W * (maxN - minN)) / (maxE - minE)));
  const selE = (maxE - minE) / W;
  const selN = (maxN - minN) / H;
  const n = W * H;

  let Z: Float64Array<ArrayBufferLike> = new Float64Array(n);
  const tetap = new Uint8Array(n);

  // Rasterisasi: tiap ruas dicuplik lebih rapat daripada satu sel.
  for (const p of garis) {
    for (let i = 0; i + 1 < p.length; i++) {
      const [x0, y0, z0] = p[i];
      const [x1, y1, z1] = p[i + 1];
      const k = Math.floor(Math.max(Math.abs(x1 - x0) / selE, Math.abs(y1 - y0) / selN) * 2) + 2;
      for (let j = 0; j < k; j++) {
        const t = k === 1 ? 0 : j / (k - 1);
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
