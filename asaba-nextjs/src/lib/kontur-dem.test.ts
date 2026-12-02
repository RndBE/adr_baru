/**
 * Kunci port kontur DXF → DEM. Jalankan: npx tsx src/lib/kontur-dem.test.ts
 */
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RasterKontur,
  bacaKonturDxf,
  bacaKonturDxfBerkas,
  bacaPngAbuAlfa,
  konturKeDem,
  pngAbuAlfa,
  type Titik3,
} from "@/lib/kontur-dem";

const dxf = (...baris: Array<string | number>) => baris.join("\n") + "\n";

// ── bacaKonturDxf ───────────────────────────────────────────────────────────
const contoh = dxf(
  0, "SECTION", 2, "ENTITIES",
  // POLYLINE 3D (flag 8): tinggi per simpul
  0, "POLYLINE", 8, "K", 66, 1, 70, 8,
  0, "VERTEX", 10, 1, 20, 2, 30, 12.5,
  0, "VERTEX", 10, 3, 20, 4, 30, 12.5,
  0, "SEQEND",
  // POLYLINE 2D: elevasi di kepala, simpul bertinggi 0
  0, "POLYLINE", 8, "K", 66, 1, 10, 0, 20, 0, 30, 14, 70, 0,
  0, "VERTEX", 10, 5, 20, 6, 30, 0,
  0, "VERTEX", 10, 7, 20, 8, 30, 0,
  0, "SEQEND",
  // LWPOLYLINE: elevasi di kode 38
  0, "LWPOLYLINE", 8, "K", 90, 3, 38, 16, 10, 9, 20, 10, 10, 11, 20, 12, 10, 13, 20, 14,
  // Garis bertinggi 0: batas, bukan kontur
  0, "LWPOLYLINE", 8, "BATAS", 90, 2, 10, 0, 20, 0, 10, 1, 20, 1,
  // Satu simpul saja: diabaikan
  0, "LWPOLYLINE", 8, "K", 90, 1, 38, 20, 10, 0, 20, 0,
  0, "LINE", 10, 0, 20, 0, 30, 5, 11, 1, 21, 1, 31, 5,
  0, "ENDSEC", 0, "EOF"
);
const baca = bacaKonturDxf(contoh);
assert.deepEqual(baca.garis, [
  [[1, 2, 12.5], [3, 4, 12.5]],
  [[5, 6, 14], [7, 8, 14]],
  [[9, 10, 16], [11, 12, 16], [13, 14, 16]],
]);
assert.equal(baca.dibuang, 1, "garis bertinggi 0 dibuang (kontur lain jauh dari 0 m)");
// Garis 0 m dipakai bila kontur lain menyentuh sekitar 0 m (BPP 1-4: -0,2 ... 43,6 m).
const dekatNol = dxf(
  0, "SECTION", 2, "ENTITIES",
  0, "POLYLINE", 8, "Minor", 66, 1, 10, 0, 20, 0, 30, -0.2,
  0, "VERTEX", 10, 1, 20, 1, 30, -0.2,
  0, "VERTEX", 10, 2, 20, 1, 30, -0.2,
  0, "SEQEND",
  0, "POLYLINE", 8, "Major", 66, 1, 10, 0, 20, 0, 30, 0,
  0, "VERTEX", 10, 1, 20, 2, 30, 0,
  0, "VERTEX", 10, 2, 20, 2, 30, 0,
  0, "SEQEND",
  0, "TEXT", 8, "FEATURE_LABEL", 10, 1, 20, 1, 30, 0, 1, "0.0",
  0, "ENDSEC", 0, "EOF"
);
const nol = bacaKonturDxf(dekatNol);
assert.equal(nol.garis.length, 2, "kontur 0 m dipakai karena ada kontur -0,2 m");
assert.deepEqual(nol.garis[1], [[1, 2, 0], [2, 2, 0]]);
assert.equal(nol.dibuang, 0);

assert.equal(bacaKonturDxf(contoh.replace(/\n/g, "\r\n")).garis.length, 3, "CRLF");
assert.throws(() => bacaKonturDxf("AutoCAD Binary DXF\r\n\x1a\x00"), /biner/);

// ── konturKeDem: bukit bujur sangkar 10 → 14 m di tengah kotak 200 m ────────
const persegi = (r: number, z: number): Titik3[] => [
  [100 - r, 100 - r, z], [100 + r, 100 - r, z], [100 + r, 100 + r, z], [100 - r, 100 + r, z], [100 - r, 100 - r, z],
];
const bukit = [persegi(60, 10), persegi(45, 11), persegi(30, 12), persegi(15, 13), persegi(3, 14)];
const kotak = { minE: 0, minN: 0, maxE: 200, maxN: 200 };
const dem = konturKeDem(bukit, kotak, { lebar: 100, jangkauan: 20, tepi: 2 });
assert.equal(dem.lebar, 100);
assert.equal(dem.tinggi, 100);
assert.ok(Math.abs(dem.minZ - 10) < 0.01 && Math.abs(dem.maxZ - 14) < 0.01, `rentang ${dem.minZ}..${dem.maxZ}`);
const sel = (E: number, N: number) => {
  const x = Math.floor(E / 2);
  const y = Math.floor((200 - N) / 2);
  return { z: dem.minZ + (dem.abu[y * 100 + x] / 255) * (dem.maxZ - dem.minZ), ada: dem.alfa[y * 100 + x] === 255 };
};
assert.ok(sel(100, 100).ada && sel(100, 100).z > 13.8, "puncak di tengah");
const lereng = sel(100 + 37, 100);
assert.ok(lereng.ada && lereng.z > 11 && lereng.z < 12, `di antara kontur 11 dan 12: ${lereng.z}`);
assert.ok(!sel(5, 5).ada, "jauh di luar kontur terluar: tanpa data");
assert.ok(sel(100 + 61, 100).ada, "sedikit di luar kontur terluar masih berdata (tepi)");
assert.ok(dem.iterasi > 0 && dem.persenKontur > 0 && dem.persenBerdata > dem.persenKontur);

assert.throws(
  () => konturKeDem([[[1000, 1000, 5], [1100, 1000, 5]]], kotak, { lebar: 50 }),
  /Tidak ada garis kontur di dalam area/,
  "kontur di luar kotak"
);

// ── pngAbuAlfa ──────────────────────────────────────────────────────────────
const png = pngAbuAlfa(3, 2, Uint8Array.from([0, 128, 255, 1, 2, 3]), Uint8Array.from([255, 0, 255, 255, 255, 0]));
assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
assert.equal(png.toString("ascii", 12, 16), "IHDR");
assert.equal(png.readUInt32BE(16), 3);
assert.equal(png.readUInt32BE(20), 2);
assert.equal(png[24], 8);
assert.equal(png[25], 4, "colour type 4 = abu + alfa");
const panjangIdat = png.readUInt32BE(33);
assert.equal(png.toString("ascii", 37, 41), "IDAT");
assert.deepEqual(
  [...inflateSync(png.subarray(41, 41 + panjangIdat))],
  [0, 0, 255, 128, 0, 255, 255, 0, 1, 255, 2, 255, 3, 0]
);

const balik = bacaPngAbuAlfa(png);
assert.deepEqual([balik.lebar, balik.tinggi, [...balik.abu], [...balik.alfa]], [3, 2, [0, 128, 255, 1, 2, 3], [255, 0, 255, 255, 255, 0]], "PNG bolak-balik");
const besar = konturKeDem(bukit, kotak, { lebar: 100, jangkauan: 20, tepi: 2 });
const balikBesar = bacaPngAbuAlfa(pngAbuAlfa(besar.lebar, besar.tinggi, besar.abu, besar.alfa));
assert.deepEqual(balikBesar.abu, besar.abu);
assert.throws(() => bacaPngAbuAlfa(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9])), /Bukan berkas PNG/);

// ── bacaKonturDxfBerkas + RasterKontur: aliran = teks ───────────────────────
async function ujiAliran() {
  const dir = mkdtempSync(join(tmpdir(), "kontur-"));
  try {
    const jalur = join(dir, "kontur.dxf");
    writeFileSync(jalur, contoh.replace(/\n/g, "\r\n"));
    const garis: Titik3[][] = [];
    const h = await bacaKonturDxfBerkas(jalur, (g) => garis.push(g));
    assert.deepEqual(garis, baca.garis, "aliran berkas = baca teks");
    assert.deepEqual(h, { jumlah: 3, dibuang: 1 });
    const bin = join(dir, "biner.dxf");
    writeFileSync(bin, "AutoCAD Binary DXF\r\n\x1a\x00");
    await assert.rejects(() => bacaKonturDxfBerkas(bin, () => undefined), /biner/);

    const r = new RasterKontur(kotak, 100);
    for (const g of bukit) r.tambah(g);
    const bertahap = r.selesaikan({ jangkauan: 20, tepi: 2 });
    assert.deepEqual(bertahap.abu, dem.abu, "raster bertahap = konturKeDem");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

ujiAliran().then(() => console.log("kontur-dem: semua lolos"));
