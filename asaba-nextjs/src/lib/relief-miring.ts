/**
 * Relief bertekstur untuk tampak miring laporan PDF — padanan datar dari lantai
 * Visualisasi 3D (components/visualisasi-3d/basemap.ts): tinggi dari DEM Peta 3D,
 * warna dari ortofoto, digambar sebagai sel-sel kecil dengan proyeksi yang sama
 * dengan prisma di pdf-laporan-pemantauan.ts (proyeksiMiring).
 *
 * Bagian ini murni hitungan (teruji di relief-miring.test.ts); kanvasnya di
 * gambarReliefMiring() pdf-laporan-pemantauan.ts.
 *
 * Bedanya dengan halaman 3D: di sana pencahayaan dimatikan karena kameranya
 * bisa diputar. Di gambar diam, tanpa bayangan tanggul nyaris tidak terbaca
 * sebagai tanggul — jadi tiap sel diberi bayangan lereng (cahaya dari barat
 * laut, 45°) seperti hillshade peta.
 */
import { sampelDem, type PetakDem } from "@/components/visualisasi-3d/basemap";
import type { KotakEn } from "@/lib/kontur-garis";

/**
 * Tinggi titik sudut grid n×n sel yang menutupi `kotak`: (n+1)² titik, baris 0
 * di tepi utara. NaN = DEM tidak berdata di sana (sampelDem menolak sampel
 * yang menyentuh nodata, jadi tepi survei terpotong tegas, tidak melandai).
 */
export function tinggiGrid(dem: PetakDem, kotak: KotakEn, n: number): Float64Array {
  const h = new Float64Array((n + 1) * (n + 1));
  const sE = (kotak.maxE - kotak.minE) / n, sN = (kotak.maxN - kotak.minN) / n;
  for (let r = 0; r <= n; r++) {
    for (let c = 0; c <= n; c++) {
      const t = sampelDem(dem, kotak.minE + c * sE, kotak.maxN - r * sN);
      h[r * (n + 1) + c] = t === null ? Number.NaN : t;
    }
  }
  return h;
}

/** Tinggi terendah dan tertinggi grid yang berdata; null bila tidak ada sama sekali. */
export function rentangTinggi(h: Float64Array): { zMin: number; zMax: number } | null {
  let zMin = Infinity, zMax = -Infinity;
  for (const v of h) {
    if (Number.isNaN(v)) continue;
    if (v < zMin) zMin = v;
    if (v > zMax) zMax = v;
  }
  return zMax >= zMin ? { zMin, zMax } : null;
}

export interface PoligonRelief {
  /** Empat sudut terproyeksi: x0,y0 … x3,y3 (NW, NE, SE, SW). */
  titik: [number, number, number, number, number, number, number, number];
  warna: [number, number, number];
}

/** Arah cahaya: azimut 315° (barat laut), ketinggian 45°, sebagai vektor E, N, atas. */
const CAHAYA = (() => {
  const az = (315 * Math.PI) / 180, alt = Math.PI / 4;
  return { e: Math.sin(az) * Math.cos(alt), n: Math.cos(az) * Math.cos(alt), u: Math.sin(alt) };
})();

/**
 * Rata-rata 3×3 titik grid yang berdata (NaN tetap NaN). Hanya untuk bayangan:
 * DEM PNG 8-bit bertangga (mis. 32 m / 255 ≈ 12 cm per tingkat), dan lereng
 * dari tangga itu, setelah dibesarkan kaliBayang, muncul sebagai riak seperti
 * pasir di bidang yang sebenarnya datar.
 */
function haluskan(h: Float64Array, m: number): Float64Array {
  const hasil = new Float64Array(h.length);
  for (let r = 0; r < m; r++) {
    for (let c = 0; c < m; c++) {
      const i = r * m + c;
      if (Number.isNaN(h[i])) {
        hasil[i] = Number.NaN;
        continue;
      }
      let jumlah = 0, banyak = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= m || cc >= m) continue;
          const v = h[rr * m + cc];
          if (Number.isNaN(v)) continue;
          jumlah += v;
          banyak++;
        }
      }
      hasil[i] = jumlah / banyak;
    }
  }
  return hasil;
}

/**
 * Sel relief siap digambar, urut dari yang terjauh (timur laut) ke yang
 * terdekat (barat daya) — algoritma pelukis untuk kamera dari barat daya, jadi
 * tanggul di depan menutupi kolam di belakangnya.
 *
 * `h` = tinggiGrid (n+1)², `rgba` = warna n² sel (ortofoto yang sudah ditopeng;
 * alfa < 128 = tidak bergambar). Sel dilewati bila tidak bergambar atau salah
 * satu sudutnya tanpa tinggi. `kaliBayang` membesarkan lereng untuk bayangan
 * saja, supaya tanggul rendah tetap terbaca.
 */
export function poligonRelief(
  h: Float64Array,
  rgba: Uint8ClampedArray,
  n: number,
  kotak: KotakEn,
  ke: (e: number, n: number, h: number) => { x: number; y: number },
  kaliBayang = 3
): PoligonRelief[] {
  const sE = (kotak.maxE - kotak.minE) / n, sN = (kotak.maxN - kotak.minN) / n;
  const m = n + 1;
  const hb = haluskan(h, m);
  const hasil: PoligonRelief[] = [];
  // Kedalaman ∝ E + N: kolom ke timur dan baris ke utara makin jauh.
  for (let k = n - 1; k >= -(n - 1); k--) {
    for (let c = Math.max(0, k); c <= Math.min(n - 1, n - 1 + k); c++) {
      const r = c - k;
      const sel = r * n + c;
      if (rgba[sel * 4 + 3] < 128) continue;
      const h00 = h[r * m + c], h10 = h[r * m + c + 1], h01 = h[(r + 1) * m + c], h11 = h[(r + 1) * m + c + 1];
      if (Number.isNaN(h00) || Number.isNaN(h10) || Number.isNaN(h01) || Number.isNaN(h11)) continue;
      const b00 = hb[r * m + c], b10 = hb[r * m + c + 1], b01 = hb[(r + 1) * m + c], b11 = hb[(r + 1) * m + c + 1];
      const gE = (((b10 + b11) - (b00 + b01)) / (2 * sE)) * kaliBayang;
      const gN = (((b00 + b10) - (b01 + b11)) / (2 * sN)) * kaliBayang;
      const panjang = Math.hypot(gE, gN, 1);
      const terang = Math.max(0, (-gE * CAHAYA.e - gN * CAHAYA.n + CAHAYA.u) / panjang);
      // Bidang datar ≈ 0,98: warnanya hampir sama dengan fotonya.
      const f = 0.45 + 0.75 * terang;
      const e0 = kotak.minE + c * sE, e1 = e0 + sE;
      const n0 = kotak.maxN - r * sN, n1 = n0 - sN;
      const a = ke(e0, n0, h00), b = ke(e1, n0, h10), d = ke(e1, n1, h11), g = ke(e0, n1, h01);
      hasil.push({
        titik: [a.x, a.y, b.x, b.y, d.x, d.y, g.x, g.y],
        warna: [
          Math.min(255, Math.round(rgba[sel * 4] * f)),
          Math.min(255, Math.round(rgba[sel * 4 + 1] * f)),
          Math.min(255, Math.round(rgba[sel * 4 + 2] * f)),
        ],
      });
    }
  }
  return hasil;
}
