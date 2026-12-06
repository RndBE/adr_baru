// Jalankan: npx tsx src/lib/pdf-laporan-pemantauan.test.ts
import assert from "node:assert/strict";
import { susunLaporan, type DataRentangApi } from "./laporan-pemantauan";
import {
  bingkaiDenah,
  fmtAngka,
  fmtTgl,
  fmtWaktu,
  langkahRapi,
  MIRING_H,
  MIRING_W,
  namaBerkasLaporan,
  proyeksiMiring,
  stempelDibuat,
  susunDokumenLaporan,
  svgDenah,
  svgGrafikGeser,
  teksPeriode,
} from "./pdf-laporan-pemantauan";

// Format angka gaya Indonesia, minus sungguhan, tanpa "−0,0".
assert.equal(fmtAngka(412210.701, 3), "412.210,701");
assert.equal(fmtAngka(9649980.7, 3), "9.649.980,700");
assert.equal(fmtAngka(-14.2, 1), "−14,2");
assert.equal(fmtAngka(-0.04, 1), "0,0");
assert.equal(fmtAngka(1349, 0), "1.349");
assert.equal(fmtAngka(1349.4, 0, false), "1349");
assert.equal(fmtAngka(null, 1), "–");
assert.equal(fmtAngka(Number.NaN, 1), "–");

assert.equal(fmtTgl("2026-12-04 23:30:00"), "04/12/2026");
assert.equal(fmtWaktu("2026-12-04 23:30:00"), "04/12/2026 23:30");
assert.equal(fmtWaktu("2026-12-04T23:30:00.000Z"), "04/12/2026 23:30");
assert.equal(teksPeriode({ dari: "2026-11-21 00:00:00", sampai: "2026-12-04 23:59:59", jumlahHari: 14 }), "21/11/2026 – 04/12/2026");
assert.equal(teksPeriode({ dari: "2026-12-01 06:00:00", sampai: "2026-12-01 18:00:00", jumlahHari: 1 }), "01/12/2026 06:00 – 01/12/2026 18:00");
assert.equal(teksPeriode({ dari: "2026-12-01 09:11:08", sampai: "2026-12-01 09:11:08", jumlahHari: 1 }), "01/12/2026 09:11");
assert.equal(stempelDibuat(new Date(2026, 11, 6, 9, 5)), "06/12/2026 09:05");

assert.equal(langkahRapi(28), 10);
assert.equal(langkahRapi(20), 5);
assert.equal(langkahRapi(3.4), 1);
assert.equal(langkahRapi(0.9, 4), 0.5);

assert.equal(
  namaBerkasLaporan("Kolam BPP 1-4", "2026-12-01 09:11:08", "2026-12-01 09:11:08"),
  "Laporan_Pemantauan_Kolam_BPP_1_4_01_12_2026_09_11.pdf"
);
assert.equal(
  namaBerkasLaporan("Kolam BPP 1-4", "2026-11-21 00:00:00", "2026-12-04 23:59:59"),
  "Laporan_Pemantauan_Kolam_BPP_1_4_21_11_2026_sd_04_12_2026.pdf"
);

// Dokumen dari laporan kecil: 2 prisma pantau, 3 siklus, 1 tidak normal.
const baris = (id: string, dE: number, dN: number, tertembak = true) => ({
  id_prisma: id,
  nama_prisma: id,
  jenis: "fs",
  toleransi_mm: 2,
  temp_tembak: {
    E1: 412000 + (id === "P1" ? 0 : 300) + dE / 1000,
    N1: 9649000 + dN / 1000,
    Z1: id === "P1" ? 30 : 25,
    DE: String(dE / 1000),
    DN: String(dN / 1000),
    DZ: "-0.001",
    SD1: id === "P1" ? "200" : "1300",
    tertembak,
    acuan_sah: true,
  },
});
const data: DataRentangApi = {
  site: {
    slug: "kolam_bpp",
    nama: "Kolam BPP 1-4",
    ambang: { geser: { normalMax: 10, waspadaMax: 20, siagaMax: 30 }, laju: { waspadaMin: 2, siagaMin: 5, awasMin: 10 } },
    akurasi: { sudutDetik: 1, jarakMm: 1, jarakPpm: 1 },
    utm: { zone: 50, north: false },
    rts: { E: 412100, N: 9649100, Z: 38 },
    satuan_sudut: "gon",
  },
  dari: "2026-12-01 00:00:00",
  sampai: "2026-12-02 23:59:59",
  r0: { id_log: "r0", waktu: "2026-11-28 10:00:00" },
  interval_menit: 10,
  sesi: [
    { id_log: "a", waktu: "2026-12-01 08:00:00", orientasi: null, rows: [baris("P1", 1, 1), baris("P2", -3, 8)] },
    {
      id_log: "b",
      waktu: "2026-12-02 08:00:00",
      orientasi: { perBs: [{ nama: "BS1", dZMili: 18.4 }], dZMili: 18.4, lewat: true, sepakat: null },
      rows: [baris("P1", 2, 1), baris("P2", -5, 15)],
    },
    { id_log: "c", waktu: "2026-12-02 08:10:00", orientasi: null, rows: [baris("P1", 2, 2), baris("P2", 0, 0, false)] },
  ],
};
const lap = susunLaporan(data, "06/12/2026 10:00");
const dok = susunDokumenLaporan(lap, { logo: null });

assert.equal(dok.pageSize, "A4");
assert.equal(dok.pageOrientation, "portrait");
const teksSemua = JSON.stringify(dok.content);
for (const judul of [
  "Pemantauan\\nPergeseran Prisma",
  "2. Hasil pengukuran rata-rata harian",
  "3. Grafik pergeseran dalam rentang",
  "4. Denah dan tampak 3D",
  "5. Hasil pengukuran tiap siklus",
  "Disusun oleh",
  "UTM zona 50S",
  "10 menit, otomatis",
]) {
  assert.ok(teksSemua.includes(judul), `tidak ada: ${judul}`);
}

// Sampul tanpa kepala/kaki; halaman lain bernomor.
assert.deepEqual(dok.header(1), { text: "" });
assert.ok(JSON.stringify(dok.header(2)).includes("Pemantauan Pergeseran Prisma · Kolam BPP 1-4"));
assert.ok(JSON.stringify(dok.footer(3, 9)).includes("Halaman 3 dari 9"));
assert.ok(JSON.stringify(dok.footer(3, 9)).includes("dibuat 06/12/2026 10:00"));

// Tabel tiap siklus: kepala + (1 baris siklus + 2 prisma) × 3.
type Tabel = { table: { widths: unknown[]; body: unknown[][] } };
const tabelSiklus = (dok.content as unknown as Tabel[]).find((n) => n.table?.widths?.length === 9 && n.table.body.length > 5);
assert.ok(tabelSiklus, "tabel tiap siklus tidak ketemu");
assert.equal(tabelSiklus.table.body.length, 1 + 3 * 3);
const isiSiklus = JSON.stringify(tabelSiklus.table.body);
assert.ok(isiSiklus.includes("Siklus 02/12/2026 08:00"));
assert.ok(isiSiklus.includes("tidak normal, tidak dirata-rata"));
assert.ok(isiSiklus.includes("BS1 18,4"));
assert.ok(isiSiklus.includes("tidak terbaca pada siklus ini"));
assert.ok(isiSiklus.includes("412.000,001"));

// SVG grafik dan denah.
const svg = svgGrafikGeser(
  [{ nama: "P2", titik: [{ t: Date.UTC(2026, 11, 1), mm: 8 }, { t: Date.UTC(2026, 11, 2), mm: 12 }] }],
  { waspada: 10, siaga: 20 },
  false
);
assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"));
assert.ok(svg.includes(">P2<") && svg.includes("Ambang Waspada 10 mm") && svg.includes("01/12"));
const denah = svgDenah(
  lap.akhir.map((x) => ({ nama: x.nama, e: x.E, n: x.N, h: x.H, dE: x.dE, dN: x.dN, status: x.status, warna: "#000" })),
  lap.rts
);
assert.ok(denah.atas.includes(">RTS<") && denah.miring.includes(">P1<"));
assert.ok(denah.faktor >= 1 && denah.tinggiKali >= 1);
assert.equal(denah.adaKontur, false);
assert.ok(!denah.atas.includes("<path"));

// Kontur: digambar di kedua tampak, dipotong ke bingkai, disebut di keterangan.
const kontur = {
  interval: 2,
  utamaTiap: 5,
  garis: [
    { z: 10, utama: true, titik: [[411900, 9649050], [412500, 9649050]] as Array<[number, number]> },
    { z: 12, utama: false, titik: [[411900, 9649020], [412500, 9649020]] as Array<[number, number]> },
    // Jauh di luar bingkai: dibuang.
    { z: 14, utama: false, titik: [[300000, 100], [300010, 100]] as Array<[number, number]> },
  ],
};
const titikDenah = lap.akhir.map((x) => ({ nama: x.nama, e: x.E, n: x.N, h: x.H, dE: x.dE, dN: x.dN, status: x.status, warna: "#000" }));
const denahKontur = svgDenah(titikDenah, lap.rts, kontur);
assert.equal(denahKontur.adaKontur, true);
assert.equal((denahKontur.atas.match(/<path /g) ?? []).length, 2);
assert.equal((denahKontur.miring.match(/<path /g) ?? []).length, 2);
assert.ok(!denahKontur.atas.includes("300000"));
const dokKontur = JSON.stringify(susunDokumenLaporan({ ...lap, kontur }, { logo: null }).content);
assert.ok(dokKontur.includes("di atas kontur relief Peta 3D"));
assert.ok(dokKontur.includes("Kontur tiap 2 m, garis tebal tiap 10 m."));
assert.ok(!teksSemua.includes("Kontur tiap"));

// Bingkai tampak atas: berpusat di prisma + RTS, 250 × 230 pt dengan tepi 22 pt.
const bingkai = bingkaiDenah(titikDenah, lap.rts);
assert.ok(Math.abs(bingkai.skala * bingkai.bentang - 186) < 1e-9);
assert.ok(Math.abs((bingkai.atas.maxE - bingkai.atas.minE) * bingkai.skala - 250) < 1e-6);
assert.ok(Math.abs((bingkai.atas.maxN - bingkai.atas.minN) * bingkai.skala - 230) < 1e-6);
// Hanya P1 punya rata-rata di hari terakhir (P2 tidak terbaca di siklus valid): bingkai = P1 + RTS.
assert.ok(bingkai.atas.minE < 412000 && bingkai.atas.maxE > 412100 && bingkai.atas.maxN > 9649100);

// Ortofoto: latar tampak atas, dihamparkan di lantai tampak miring (terpotong ke
// lantai), dan tampak miring lalu tanpa kontur. Tanpa ortofoto tidak ada <image>.
const ortofoto = { href: "data:image/jpeg;base64,AAAA", kotak: bingkai.atas };
const denahFoto = svgDenah(titikDenah, lap.rts, kontur, ortofoto);
assert.equal(denahFoto.adaFoto, true);
assert.equal((denahFoto.atas.match(/<image /g) ?? []).length, 1);
assert.ok(denahFoto.atas.includes('width="250.00" height="230.00"'));
assert.ok(denahFoto.miring.includes('clip-path="url(#lantai-foto)"') && denahFoto.miring.includes("matrix("));
assert.equal((denahFoto.miring.match(/<path /g) ?? []).length, 0);
assert.equal((denahFoto.atas.match(/<path /g) ?? []).length, 2);
assert.ok(denahFoto.atas.includes(" m</text>"), "skala batang");
assert.equal(denahKontur.adaFoto, false);
assert.ok(!denahKontur.atas.includes("<image") && !denahKontur.miring.includes("<image"));
const dokFoto = JSON.stringify(susunDokumenLaporan({ ...lap, kontur }, { logo: null, ortofoto }).content);
assert.ok(dokFoto.includes("di atas ortofoto dan kontur relief Peta 3D"));
const dokFotoSaja = JSON.stringify(susunDokumenLaporan(lap, { logo: null, ortofoto }).content);
assert.ok(dokFotoSaja.includes("di atas ortofoto Peta 3D."));
assert.equal(denahFoto.adaRelief, false);

// Relief bertekstur: satu <image> selebar tampak miring jadi latarnya, tanpa
// lantai foto datar, kontur, tiang, dan elips; tanda tetap di atasnya.
const relief = { href: "data:image/jpeg;base64,BBBB", zMin: 20, zMax: 34 };
const denahRelief = svgDenah(titikDenah, lap.rts, kontur, ortofoto, relief);
assert.equal(denahRelief.adaRelief, true);
assert.equal((denahRelief.miring.match(/<image /g) ?? []).length, 1);
assert.ok(denahRelief.miring.includes(`width="${MIRING_W}" height="${MIRING_H}"`) && denahRelief.miring.includes("BBBB"));
assert.ok(!denahRelief.miring.includes("lantai-foto") && !denahRelief.miring.includes("<ellipse"));
assert.ok(!denahRelief.miring.includes("stroke-dasharray") && !denahRelief.miring.includes("<path "));
assert.ok(denahRelief.miring.includes(">P1<") && denahRelief.miring.includes(">RTS<"));
// Tampak atas tidak berubah oleh relief.
assert.equal(denahRelief.atas, denahFoto.atas);
// Proyeksi bersama: prisma vektor di svgDenah = proyeksiMiring dengan rentang relief.
const proy = proyeksiMiring(titikDenah, lap.rts, [relief.zMin, relief.zMax]);
assert.equal(proy.tinggiMin, Math.min(20, ...titikDenah.map((t) => t.h), lap.rts!.Z));
assert.equal(denahRelief.tinggiKali, proy.tinggiKali);
const p1 = titikDenah.find((t) => t.nama === "P1")!;
const p1Miring = proy.ke(p1.e, p1.n, p1.h);
assert.ok(denahRelief.miring.includes(`cx="${p1Miring.x.toFixed(1)}" cy="${p1Miring.y.toFixed(1)}"`));
assert.ok(Math.abs(proy.lantai.maxE - proy.lantai.minE - bingkai.bentang) < 1e-9);
const dokRelief = JSON.stringify(susunDokumenLaporan(lap, { logo: null, ortofoto, relief }).content);
assert.ok(dokRelief.includes("Tampak miring memakai relief Peta 3D berbalut ortofoto."));
assert.ok(dokRelief.includes("Tinggi relief dan prisma pada Gambar 4 diperbesar"));
assert.ok(!dokFoto.includes("relief dan prisma"));

console.log("pdf-laporan-pemantauan: semua lulus");
