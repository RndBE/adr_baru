// Jalankan: npx tsx src/lib/laporan-pemantauan.test.ts
import assert from "node:assert/strict";
import { susunLaporan, selisihHari, azimutDeg, namaArah, type DataRentangApi, type BarisRentangApi } from "./laporan-pemantauan";

const dekat = (a: number | null | undefined, b: number, eps = 1e-3) =>
  assert.ok(a !== null && a !== undefined && Math.abs(a - b) < eps, `${a} ≠ ${b}`);

/** Baris prisma pantau: geser dalam mm. */
function fs(id: string, tol: number, dEmm: number, dNmm: number, dHmm = 0, tertembak = true): BarisRentangApi {
  return {
    id_prisma: id,
    nama_prisma: id,
    jenis: "fs",
    toleransi_mm: tol,
    temp_tembak: {
      E1: 1000 + dEmm / 1000,
      N1: 2000 + dNmm / 1000,
      Z1: 30 + dHmm / 1000,
      DE: (dEmm / 1000).toFixed(6),
      DN: (dNmm / 1000).toFixed(6),
      DZ: (dHmm / 1000).toFixed(6),
      SD1: id === "P1" ? "500.1234" : "1200.5",
      tertembak,
      acuan_sah: true,
    },
  };
}
const bs: BarisRentangApi = { id_prisma: "P9", nama_prisma: "BS1", jenis: "bs", toleransi_mm: 1, temp_tembak: { DE: "0", DN: "0", DZ: "0" } };
const orientasi = (lewat: boolean) => ({ perBs: [{ nama: "BS1", dZMili: lewat ? 22 : 1.5 }], dZMili: lewat ? 22 : 1.5, lewat, sepakat: null });

// P1 toleransi 5 mm (Waspada mulai 15), P2 toleransi 2 mm (Waspada mulai 12).
const data: DataRentangApi = {
  site: {
    slug: "kolam_bpp",
    nama: "Kolam BPP 1-4",
    ambang: { geser: { normalMax: 10, waspadaMax: 20, siagaMax: 30 }, laju: { waspadaMin: 2, siagaMin: 5, awasMin: 10 } },
    akurasi: { sudutDetik: 1, jarakMm: 1, jarakPpm: 1 },
    utm: { zone: 50, north: false },
    rts: { E: 1000, N: 2000, Z: 38 },
    satuan_sudut: "gon",
  },
  dari: "2026-12-01 00:00:00",
  sampai: "2026-12-03 23:59:59",
  r0: { id_log: "r0", waktu: "2026-11-28 10:00:00" },
  interval_menit: 10,
  sesi: [
    { id_log: "a", waktu: "2026-12-01 08:00:00", orientasi: orientasi(false), rows: [fs("P1", 5, 1, 0), fs("P2", 2, 0, 10, -2), bs] },
    // Orientasi tidak normal: tampil, tetapi tidak dirata-rata.
    { id_log: "b", waktu: "2026-12-01 08:10:00", orientasi: orientasi(true), rows: [fs("P1", 5, 3, 0), fs("P2", 2, 0, 12), bs] },
    { id_log: "c", waktu: "2026-12-03 09:00:00", orientasi: orientasi(false), rows: [fs("P1", 5, 4, 3), fs("P2", 2, 0, 14), bs] },
    // P2 tidak ketemu: tidak ikut rata-rata, tampil "tidak terbaca".
    { id_log: "d", waktu: "2026-12-03 09:10:00", orientasi: orientasi(false), rows: [fs("P1", 5, 4, 3), fs("P2", 2, 0, 0, 0, false), bs] },
  ],
};

const lap = susunLaporan(data, "06/12/2026 10:00");

// Prisma: backsight dipisah, ambang = ambang site + toleransi.
assert.equal(lap.jumlahPantau, 2);
assert.equal(lap.jumlahBacksight, 1);
assert.deepEqual(lap.prisma.map((p) => p.id), ["P1", "P2"]);
assert.equal(lap.prisma[1].ambang?.geser.normalMax, 12);
dekat(lap.prisma[0].jarakM, 500.1234);
assert.equal(lap.jumlahHari, 3);

// Siklus: mm, status per bacaan, siklus valid.
assert.equal(lap.siklusTercatat, 4);
assert.equal(lap.siklusValid, 3);
assert.equal(lap.siklusOrientasiLewat, 1);
assert.equal(lap.siklus[0].bacaan.length, 2);
dekat(lap.siklus[0].bacaan[1].dN, 10);
dekat(lap.siklus[0].bacaan[1].dH, -2);
assert.equal(lap.siklus[0].bacaan[1].status, "Normal");
assert.equal(lap.siklus[1].bacaan[1].status, "Waspada"); // 12 mm = batas Waspada P2
assert.equal(lap.siklus[1].valid, false);
assert.equal(lap.siklus[3].bacaan[1].E, null);
assert.equal(lap.siklus[3].bacaan[1].status, null);

// Harian: siklus tidak valid dan bacaan gagal tidak ikut.
assert.equal(lap.harian.length, 2);
const [h1, h2] = lap.harian;
assert.equal(h1.tanggal, "2026-12-01");
assert.equal(h1.siklusValid, 1);
assert.equal(h1.siklusTercatat, 2);
dekat(h1.perPrisma[0].dh, 1);
dekat(h1.perPrisma[1].dh, 10);
dekat(h1.resultanMm, Math.hypot(0.5, 5));
assert.equal(h1.status, "Normal");
assert.equal(h1.kecRata, null);
assert.equal(h2.siklusValid, 2);
dekat(h2.perPrisma[0].dh, 5);
dekat(h2.perPrisma[1].dh, 14);
assert.equal(h2.perPrisma[1].n, 1);
// Kecepatan = perubahan vektor dibanding hari sebelumnya / jeda hari (2 hari).
dekat(h2.perPrisma[0].kec, Math.hypot(3, 3) / 2);
dekat(h2.perPrisma[1].kec, 2);
assert.equal(h2.status, "Waspada");
assert.equal(h2.terbesarNama, "P2");

// Akhir rentang dan status terburuk.
assert.equal(lap.tanggalAkhir, "2026-12-03");
assert.equal(lap.statusTerburuk, "Waspada");
assert.equal(lap.penentu?.id, "P2");
assert.equal(lap.akhir[1].ambangWaspadaMm, 12);
dekat(lap.akhir[1].d3, 14);

// Statistik kelompok.
const st = lap.statistik;
dekat(st.resultanMm, Math.hypot(2, 8.5));
dekat(st.arahDeg, (Math.atan2(2, 8.5) * 180) / Math.PI);
assert.equal(st.terbesar?.nama, "P2");
dekat(st.medianMm, 9.5);
dekat(st.terkecilMm, 5);
dekat(st.keseragamanPct, (Math.hypot(0.8, 1.6) / 2) * 100);
dekat(st.simpanganArahDeg, (Math.sqrt(-2 * Math.log(Math.hypot(0.8, 1.6) / 2)) * 180) / Math.PI);
dekat(st.bedaGerakMm, Math.hypot(4, 11));
dekat(st.sebaranMm, 4.5);
dekat(st.kecRata, (Math.hypot(3, 3) / 2 + 2) / 2);
assert.equal(st.kecTertinggi?.nama, "P1");

// Satu siklus: tidak ada kecepatan, statistik tetap terisi.
const satu = susunLaporan({ ...data, dari: data.sesi[0].waktu, sampai: data.sesi[0].waktu, sesi: [data.sesi[0]] }, "x");
assert.equal(satu.siklusTercatat, 1);
assert.equal(satu.harian.length, 1);
assert.equal(satu.statistik.kecRata, null);
assert.equal(satu.akhir[0].kec, null);
assert.equal(satu.statusTerburuk, "Normal");

// Rentang kosong tidak melempar.
const kosong = susunLaporan({ ...data, sesi: [] }, "x");
assert.equal(kosong.statusTerburuk, null);
assert.equal(kosong.penentu, null);
assert.equal(kosong.statistik.terbesar, null);

// Pembantu.
assert.equal(selisihHari("2026-11-30", "2026-12-02"), 2);
assert.equal(azimutDeg(0, 0), null);
dekat(azimutDeg(-1, 1), 315);
assert.equal(namaArah(323), "barat laut");

console.log("laporan-pemantauan: semua lulus");
