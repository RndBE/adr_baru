// Jalankan: npx tsx src/lib/kontur-garis.test.ts
import assert from "node:assert/strict";
import { garisTingkat, konturDariDem, pilihInterval, potongKeKotak, sederhanakan } from "./kontur-garis";

assert.equal(pilihInterval(43.6), 2);
assert.equal(pilihInterval(8), 0.5);
assert.equal(pilihInterval(110), 5);

// Kerucut 21×21, puncak 10 di tengah: tingkat 6 = satu lingkaran tertutup berjari ±8.
const W = 21;
const kerucut = new Float64Array(W * W);
for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) kerucut[j * W + i] = 10 - Math.hypot(i - 10, j - 10) / 2;
const cincin = garisTingkat(kerucut, W, W, 6);
assert.equal(cincin.length, 1);
const g = cincin[0];
assert.ok(Math.hypot(g[0][0] - g[g.length - 1][0], g[0][1] - g[g.length - 1][1]) < 1e-9, "lingkaran harus tertutup");
for (const [x, y] of g) assert.ok(Math.abs(Math.hypot(x - 10, y - 10) - 8) < 0.6, `titik ${x},${y} jauh dari jari-jari 8`);

// Sel kosong (NaN) memutus garis: lingkarannya jadi garis terbuka.
const bolong = kerucut.slice();
for (let j = 0; j < 10; j++) bolong[j * W + 10] = Number.NaN;
const putus = garisTingkat(bolong, W, W, 6);
assert.equal(putus.length, 1);
assert.ok(Math.hypot(putus[0][0][0] - putus[0].at(-1)![0], putus[0][0][1] - putus[0].at(-1)![1]) > 1);

// Douglas–Peucker: titik segaris hilang, sudut tinggal.
assert.deepEqual(sederhanakan([[0, 0], [1, 0.01], [2, 0], [2, 1], [2, 2]], 0.1), [[0, 0], [2, 0], [2, 2]]);

// Potong ke kotak 0..10: ruas keluar-masuk jadi dua potongan.
const potongan = potongKeKotak([[-5, 5], [5, 5], [15, 5], [15, 8], [5, 8]], { minE: 0, maxE: 10, minN: 0, maxN: 10 });
assert.deepEqual(potongan, [[[0, 5], [5, 5], [10, 5]], [[10, 8], [5, 8]]]);
assert.deepEqual(potongKeKotak([[20, 20], [30, 30]], { minE: 0, maxE: 10, minN: 0, maxN: 10 }), []);

// DEM PNG tiruan: lereng 0..255 ke timur (0–51 m), kotak 1000 × 500 m, kolom kanan tanpa data.
const lebar = 100, tinggi = 50;
const abu = new Uint8Array(lebar * tinggi);
const alfa = new Uint8Array(lebar * tinggi);
for (let j = 0; j < tinggi; j++) {
  for (let i = 0; i < lebar; i++) {
    abu[j * lebar + i] = Math.round((i / (lebar - 1)) * 255);
    alfa[j * lebar + i] = i < 95 ? 255 : 0;
  }
}
const kotak = { minE: 1000, maxE: 2000, minN: 5000, maxN: 5500 };
const k = konturDariDem({ lebar, tinggi, abu, alfa }, kotak, 0, 51, { minE: 1100, maxE: 1800, minN: 5100, maxN: 5400 });
assert.ok(k);
assert.equal(k.interval, 2);
assert.equal(k.utamaTiap, 5);
// Lereng lurus: tiap tingkat satu garis utara–selatan; tingkat 10 dan 20 tebal.
const per = new Map<number, number>();
for (const garis of k.garis) per.set(garis.z, (per.get(garis.z) ?? 0) + 1);
assert.ok([...per.values()].every((n) => n === 1), JSON.stringify([...per]));
const z10 = k.garis.find((x) => x.z === 10)!;
assert.equal(z10.utama, true);
assert.equal(k.garis.find((x) => x.z === 12)!.utama, false);
// z = 10 m ada di E ≈ 1000 + (10/51·99 + 0,5)·10 m.
for (const [e] of z10.titik) assert.ok(Math.abs(e - (1000 + ((10 / 51) * 99 + 0.5) * 10)) < 6, `E ${e}`);
// Garis lurus disederhanakan jadi dua titik.
assert.equal(z10.titik.length, 2);

// Area di luar DEM: null.
assert.equal(konturDariDem({ lebar, tinggi, abu, alfa }, kotak, 0, 51, { minE: 5000, maxE: 6000, minN: 0, maxN: 10 }), null);
// DEM datar: null.
assert.equal(konturDariDem({ lebar, tinggi, abu: new Uint8Array(lebar * tinggi), alfa }, kotak, 0, 51, kotak), null);

console.log("kontur-garis: semua lulus");
