/**
 * Pemeriksaan aturan pemberitahuan tahap 2. Jalankan: npx tsx src/lib/aturan-pemberitahuan.test.ts
 */
import assert from "node:assert/strict";
import {
  langkahGangguan,
  perluPengingat,
  selangPengingat,
  teksDurasi,
  teksGangguan,
  teksGangguanPulih,
  teksPengingat,
  validasiGangguan,
  validasiPengingat,
} from "./aturan-pemberitahuan";

const M = 60_000;
const P = { awasMenit: 15, siagaMenit: 30 };

// ── Setelan ──
assert.equal(validasiPengingat(0, "Awas"), null, "0 = mati");
assert.equal(validasiPengingat(15, "Awas"), null);
assert.notEqual(validasiPengingat(3, "Awas"), null, "terlalu sering");
assert.notEqual(validasiPengingat(241, "Siaga"), null);
assert.notEqual(validasiPengingat(1.5, "Siaga"), null);
assert.equal(validasiGangguan(null), null, "null = mati");
assert.equal(validasiGangguan(0), null, "0 = mati");
assert.equal(validasiGangguan(30), null);
assert.notEqual(validasiGangguan(2), null);
assert.notEqual(validasiGangguan(2000), null);

// ── Pengingat ──
assert.equal(selangPengingat("Awas", P), 15);
assert.equal(selangPengingat("Siaga", P), 30);
assert.equal(selangPengingat("Waspada", P), null, "Waspada tidak diulang");
assert.equal(selangPengingat("Awas", { awasMenit: 0, siagaMenit: 30 }), null, "0 = mati");

const k = {
  aktif: true,
  dikonfirmasi: false,
  lahirTenang: false,
  tingkat: "Awas" as const,
  sejakMs: 0,
  pengingatTerakhirMs: null,
};
assert.equal(perluPengingat(k, P, 14 * M), false, "Awas: belum 15 menit");
assert.equal(perluPengingat(k, P, 15 * M), true, "Awas: 15 menit");
assert.equal(perluPengingat({ ...k, pengingatTerakhirMs: 15 * M }, P, 29 * M), false, "sesudah pengingat pertama");
assert.equal(perluPengingat({ ...k, pengingatTerakhirMs: 15 * M }, P, 30 * M), true, "pengingat kedua");
assert.equal(perluPengingat({ ...k, tingkat: "Siaga" }, P, 15 * M), false, "Siaga: 30 menit");
assert.equal(perluPengingat({ ...k, tingkat: "Siaga" }, P, 30 * M), true);
assert.equal(perluPengingat({ ...k, tingkat: "Waspada" }, P, 600 * M), false, "Waspada tidak diingatkan");
assert.equal(perluPengingat({ ...k, dikonfirmasi: true }, P, 60 * M), false, "sudah dikonfirmasi");
assert.equal(perluPengingat({ ...k, lahirTenang: true }, P, 60 * M), false, "kejadian masa tenang");
assert.equal(perluPengingat({ ...k, aktif: false }, P, 60 * M), false, "sudah pulih");
// Bunyi menyala lagi (bergeser lagi): hitungan mulai dari situ.
assert.equal(perluPengingat({ ...k, sejakMs: 100 * M, pengingatTerakhirMs: 90 * M }, P, 110 * M), false);
assert.equal(perluPengingat({ ...k, sejakMs: 100 * M, pengingatTerakhirMs: 90 * M }, P, 115 * M), true);

assert.equal(
  teksPengingat({
    namaSite: "Kolam BPP 1-4",
    waktu: "2026-11-29 16:24:00",
    tingkat: "Awas",
    label: "DF1 (P1)",
    nilaiMm: 98.4,
    sejak: "2026-11-29 16:09:00",
    lamaMs: 15 * M,
  }),
  "*[Belum dikonfirmasi] Kolam BPP 1-4 · 29 Nov 16:24*\nAlarm AWAS DF1 (P1) (98 mm) sejak 16:09 belum dikonfirmasi (15 menit)."
);
assert.equal(
  teksPengingat({
    namaSite: "Kolam BPP 1-4",
    waktu: "2026-11-30 00:10:00",
    tingkat: "Siaga",
    label: null,
    nilaiMm: null,
    sejak: "2026-11-29 23:40:00",
    lamaMs: 30 * M,
  }),
  "*[Belum dikonfirmasi] Kolam BPP 1-4 · 30 Nov 00:10*\nAlarm SIAGA sejak 29 Nov 23:40 belum dikonfirmasi (30 menit).",
  "beda hari: tanggal ikut ditulis"
);

// ── Durasi ──
assert.equal(teksDurasi(45 * M), "45 menit");
assert.equal(teksDurasi(60 * M), "1 jam");
assert.equal(teksDurasi(65 * M), "1 jam 5 menit");
assert.equal(teksDurasi(-5 * M), "0 menit");

// ── Gangguan ──
const g = (o: Partial<Parameters<typeof langkahGangguan>[0]>) =>
  langkahGangguan({ dataTerakhirMs: 0, sekarangMs: 0, menit: 30, terbuka: null, ...o });
assert.equal(g({ sekarangMs: 29 * M }), "tetap", "belum 30 menit");
assert.equal(g({ sekarangMs: 30 * M }), "buka", "30 menit tanpa data");
assert.equal(g({ sekarangMs: 300 * M, menit: null }), "tetap", "pemantauan mati");
assert.equal(g({ sekarangMs: 300 * M, terbuka: { dataTerakhirMs: 0 } }), "tetap", "masih terputus: tidak dikirim lagi");
assert.equal(g({ dataTerakhirMs: 61 * M, sekarangMs: 62 * M, terbuka: { dataTerakhirMs: 0 } }), "pulih", "data masuk lagi");
assert.equal(
  g({ dataTerakhirMs: 61 * M, sekarangMs: 62 * M, menit: null, terbuka: { dataTerakhirMs: 0 } }),
  "pulih",
  "pemantauan dimatikan saat gangguan: tetap ditutup"
);
assert.equal(g({ dataTerakhirMs: 5 * M, sekarangMs: 0 }), "tetap", "jam logger mendahului server");

assert.equal(
  teksGangguan({
    namaSite: "Kolam BPP 1-4",
    waktu: "2026-11-29 03:40:00",
    idLogger: "30002",
    dataTerakhir: "2026-11-29 03:10:00",
    lamaMs: 30 * M,
  }),
  "*[Pemantauan terganggu] Kolam BPP 1-4 · 29 Nov 03:40*\n" +
    "Tidak ada data dari logger 30002 sejak 03:10 (30 menit).\n" +
    "Selama gangguan, peringatan otomatis TIDAK dapat dikirim."
);
assert.equal(
  teksGangguanPulih({
    namaSite: "Kolam BPP 1-4",
    waktu: "2026-11-29 04:12:00",
    idLogger: "30002",
    dataTerakhir: "2026-11-29 03:10:00",
    dataBaru: "2026-11-29 04:11:00",
    lamaMs: 61 * M,
  }),
  "*[Pemantauan pulih] Kolam BPP 1-4 · 29 Nov 04:12*\n" +
    "Data dari logger 30002 masuk lagi pukul 04:11. Terputus 1 jam 1 menit (sejak 03:10)."
);

console.log("aturan-pemberitahuan.test.ts: semua lolos");
