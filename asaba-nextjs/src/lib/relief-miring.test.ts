// Jalankan: npx tsx src/lib/relief-miring.test.ts
import assert from "node:assert/strict";
import type { PetakDem } from "@/components/visualisasi-3d/basemap";
import { poligonRelief, rentangTinggi, tinggiGrid } from "./relief-miring";

// DEM tiruan 100 × 100 m, 50 × 50 piksel: lereng naik ke timur 0..51 m (abu = i/49·255),
// sepuluh kolom paling timur tanpa data.
const nx = 50, ny = 50;
const nilai = new Uint8ClampedArray(nx * ny);
const ada = new Uint8Array(nx * ny);
for (let j = 0; j < ny; j++) {
  for (let i = 0; i < nx; i++) {
    nilai[j * nx + i] = Math.round((i / (nx - 1)) * 255);
    ada[j * nx + i] = i < 40 ? 1 : 0;
  }
}
const dem: PetakDem = { nx, ny, nilai, ada, minZ: 0, maxZ: 51, kotak: { minE: 0, maxE: 100, minN: 0, maxN: 100 } };

// Grid 4 × 4 sel di atas kotak 10..90: titik paling timur (E = 90) jatuh di sel tanpa data.
const kotak = { minE: 10, maxE: 90, minN: 10, maxN: 90 };
const n = 4;
const h = tinggiGrid(dem, kotak, n);
assert.equal(h.length, (n + 1) * (n + 1));
for (let r = 0; r <= n; r++) {
  assert.ok(Number.isNaN(h[r * (n + 1) + n]), `baris ${r}: E = 90 harus tanpa data`);
  // Lereng ke timur: makin ke timur makin tinggi; utara–selatan sama.
  for (let c = 1; c < n; c++) assert.ok(h[r * (n + 1) + c] > h[r * (n + 1) + c - 1]);
  assert.ok(Math.abs(h[r * (n + 1)] - h[0]) < 1e-9);
}
// E = 10 m: piksel ke-4,5 → abu ≈ 4,5/49·255 → ≈ 4,7 m.
assert.ok(Math.abs(h[0] - (4.5 / 49) * 51) < 0.2, `h[0] ${h[0]}`);

const rentang = rentangTinggi(h);
assert.ok(rentang && rentang.zMin === h[0] && rentang.zMax === h[n - 1]);
assert.equal(rentangTinggi(new Float64Array([Number.NaN, Number.NaN])), null);

// Proyeksi sederhana: x = E, y = −N − h (kamera tidak penting untuk uji ini).
const ke = (e: number, nn: number, t: number) => ({ x: e, y: -nn - t });
const putih = new Uint8ClampedArray(n * n * 4).fill(200);
const sel = poligonRelief(h, putih, n, kotak, ke);
// Kolom paling timur menyentuh titik tanpa data: 4 × 3 sel tersisa.
assert.equal(sel.length, n * (n - 1));
// Urutan pelukis: dari timur laut (E + N besar) ke barat daya (E + N kecil).
// Proyeksi datar x = E, y = N supaya urutannya terbaca langsung.
const selEn = poligonRelief(h, putih, n, kotak, (e, nn) => ({ x: e, y: nn }));
const jumlah = (p: (typeof selEn)[number]) => (p.titik[0] + p.titik[2] + p.titik[4] + p.titik[6] + p.titik[1] + p.titik[3] + p.titik[5] + p.titik[7]) / 4;
for (let i = 1; i < selEn.length; i++) assert.ok(jumlah(selEn[i]) <= jumlah(selEn[i - 1]) + 1e-6, `sel ${i} tidak urut`);
assert.ok(jumlah(selEn[0]) > jumlah(selEn[selEn.length - 1]));
// Sudut: barat laut, timur laut, tenggara, barat daya.
const [x0, y0, x1, y1, x2, y2, x3, y3] = selEn[0].titik;
assert.ok(x0 < x1 && y0 === y1 && x2 === x1 && y2 < y1 && x3 === x0 && y3 === y2);

// Cahaya dari barat laut. Lereng yang naik ke timur menghadap barat: lebih terang dari bidang datar.
const datar = new Float64Array((n + 1) * (n + 1)).fill(20);
const selDatar = poligonRelief(datar, putih, n, kotak, ke);
assert.equal(selDatar.length, n * n);
// Bidang datar ≈ 0,98 × warna foto.
assert.ok(Math.abs(selDatar[0].warna[0] - Math.round(200 * (0.45 + 0.75 * Math.SQRT1_2))) <= 1, `${selDatar[0].warna}`);
assert.ok(sel[0].warna[0] > selDatar[0].warna[0], "lereng menghadap barat harus lebih terang");
// Kebalikannya (naik ke barat, menghadap timur) lebih gelap.
const keBarat = h.map((v) => (Number.isNaN(v) ? v : 60 - v));
const selTimur = poligonRelief(keBarat, putih, n, kotak, ke);
assert.ok(selTimur[0].warna[0] < selDatar[0].warna[0], "lereng menghadap timur harus lebih gelap");

// Sel tanpa gambar (alfa < 128) dilewati.
const bolong = putih.slice();
bolong[3] = 0;
assert.equal(poligonRelief(datar, bolong, n, kotak, ke).length, n * n - 1);

console.log("relief-miring: semua lulus");
