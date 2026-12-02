/**
 * Kunci aturan peta 3D unggahan. Jalankan: npx tsx src/lib/aturan-peta-3d.test.ts
 */
import assert from "node:assert/strict";
import {
  bolehBatal,
  bolehPasang,
  ekstensiSah,
  namaBerkas,
  namaBerkasSah,
  periksaEcw,
  pindahGridDem,
  tokenSah,
  uraiKeluaranEcw,
  zonaDariProyeksi,
} from "@/lib/aturan-peta-3d";

// ── keluaran ecwbasemap ─────────────────────────────────────────────────────
const keluaran = [
  "width=9000",
  "height=5056",
  "bands=3",
  "cell_units=1",
  "cell_x=0.284529",
  "cell_y=-0.284551",
  "origin_x=462357.843400",
  "origin_y=9749590.239000",
  "datum=WGS84",
  "projection=SUTM49",
  "min_e=462357.8434",
  "max_e=464918.6054",
  "max_n=9749590.2390",
  "min_n=9748151.5532",
  "out_width=2000",
  "out_height=1124",
  "bergambar_persen=63.9",
].join("\n");
const info = uraiKeluaranEcw(keluaran);
assert.equal(info.lebar, 9000);
assert.equal(info.proyeksi, "SUTM49");
assert.equal(info.minN, 9748151.5532);
assert.equal(info.persenBergambar, 63.9);
assert.equal(uraiKeluaranEcw(keluaran.split("\n").slice(0, 14).join("\n")).lebarKeluar, null, "mode info: tanpa keluaran");
assert.throws(() => uraiKeluaranEcw("width=10\nheight=5"), /tidak lengkap/);

// ── zona UTM ────────────────────────────────────────────────────────────────
assert.deepEqual(zonaDariProyeksi("SUTM49"), { zona: 49, utara: false });
assert.deepEqual(zonaDariProyeksi("nutm50"), { zona: 50, utara: true });
assert.deepEqual(zonaDariProyeksi("EPSG:32749"), { zona: 49, utara: false });
assert.deepEqual(zonaDariProyeksi("EPSG32650"), { zona: 50, utara: true });
assert.equal(zonaDariProyeksi("LOCAL"), null);

const utm49s = { zone: 49, north: false };
assert.deepEqual(periksaEcw(info, utm49s), { galat: null, peringatan: [] });
assert.match(periksaEcw({ ...info, proyeksi: "SUTM50" }, utm49s).galat ?? "", /UTM 50S, site ini UTM 49S/);
assert.match(periksaEcw({ ...info, satuan: 2 }, utm49s).galat ?? "", /derajat/);
const lokal = periksaEcw({ ...info, proyeksi: "LOCAL" }, utm49s);
assert.equal(lokal.galat, null);
assert.match(lokal.peringatan[0], /tidak dikenali/);
assert.match(periksaEcw({ ...info, minE: 0, maxE: 2000 }, utm49s).galat ?? "", /bukan koordinat UTM/);
assert.match(periksaEcw({ ...info, maxE: info.minE + 80_000 }, utm49s).galat ?? "", /terlalu luas/);

// ── nama berkas, token, ekstensi ────────────────────────────────────────────
assert.equal(namaBerkas("kolam_bpp", 12, "dem.png"), "kolam_bpp-v12-dem.png");
assert.ok(namaBerkasSah("kolam_bpp-v12-ortofoto.jpg"));
assert.ok(namaBerkasSah("ccp-v3-topeng.png"));
assert.ok(!namaBerkasSah("kolam_bpp-v12-kontur.dxf"), "sumber DXF tidak dilayani");
assert.ok(!namaBerkasSah("../.env"));
assert.ok(!namaBerkasSah("kolam_bpp-v12-dem.png/../../x"));
assert.ok(tokenSah("0f8fad5b-d9cb-469f-a165-70867728950e"));
assert.ok(!tokenSah("../../etc/passwd"));
assert.ok(ekstensiSah("ortofoto", "Ortofoto BPP.ECW"));
assert.ok(!ekstensiSah("ortofoto", "foto.tif"));
assert.ok(ekstensiSah("kontur", "Situasi_BPP.dxf"));
assert.ok(!ekstensiSah("kontur", "Situasi_BPP.dwg"));

// ── status ──────────────────────────────────────────────────────────────────
assert.ok(bolehPasang("draf") && bolehPasang("arsip") && !bolehPasang("terpasang") && !bolehPasang("gagal"));
assert.ok(bolehBatal("draf") && bolehBatal("gagal") && !bolehBatal("terpasang") && !bolehBatal("arsip"));

// ── pindahGridDem: DEM 4×2 di kotak 0..400 × 0..200, digeser 100 m ke timur ─
const lama = {
  lebar: 4,
  tinggi: 2,
  abu: Uint8Array.from([10, 20, 30, 40, 50, 60, 70, 80]),
  alfa: Uint8Array.from([255, 255, 255, 0, 255, 255, 255, 255]),
  kotak: { minE: 0, maxE: 400, minN: 0, maxN: 200 },
};
const baru = pindahGridDem(lama, { minE: 100, maxE: 500, minN: 0, maxN: 200 }, 4);
assert.equal(baru.tinggi, 2);
assert.deepEqual([...baru.abu], [20, 30, 0, 0, 60, 70, 80, 0], "geser satu sel; sel lama tanpa data dan di luar kotak lama = 0");
assert.deepEqual([...baru.alfa], [255, 255, 0, 0, 255, 255, 255, 0]);
assert.equal(baru.persenBerdata, 62.5);

console.log("aturan-peta-3d: semua lolos");
