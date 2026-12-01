/**
 * Konfirmasi beberapa sesi. Jalankan: npx tsx src/lib/aturan-konfirmasi-sesi.test.ts
 */
import assert from "node:assert/strict";
import type { AmbangSite } from "./ambang";
import { keadaanAwal, nilaiPeredam } from "./peredam";
import {
  naikLangsung,
  geserTerkonfirmasi,
  KONFIRMASI_SESI_BAWAAN,
  nilaiTurun,
  pemicuKonfirmasi,
  pilihPenilaian,
  validasiKonfirmasiSesi,
} from "./aturan-konfirmasi-sesi";
import type { StatusLabel } from "./ambang";

assert.equal(KONFIRMASI_SESI_BAWAAN, 2);
assert.equal(validasiKonfirmasiSesi(2), null);
assert.equal(validasiKonfirmasiSesi(1), null);
assert.match(validasiKonfirmasiSesi(0) ?? "", /1–5/);
assert.match(validasiKonfirmasiSesi(6) ?? "", /1–5/);
assert.match(validasiKonfirmasiSesi(1.5) ?? "", /1–5/);

// ── Nilai pemicu ────────────────────────────────────────────────────────────
assert.deepEqual(pemicuKonfirmasi(52, [], 1), { nilaiMm: 52, bolehNaik: true }, "1 sesi = sesi ini sendiri");
assert.deepEqual(pemicuKonfirmasi(52, [27], 1), { nilaiMm: 52, bolehNaik: true }, "1 sesi: riwayat diabaikan");
assert.deepEqual(pemicuKonfirmasi(52, [27], 2), { nilaiMm: 27, bolehNaik: true }, "Waspada lalu Normal = Normal");
assert.deepEqual(pemicuKonfirmasi(27, [52], 2), { nilaiMm: 27, bolehNaik: true });
assert.deepEqual(pemicuKonfirmasi(52, [47], 2), { nilaiMm: 47, bolehNaik: true }, "dua-duanya Waspada");
assert.deepEqual(pemicuKonfirmasi(90, [47], 2), { nilaiMm: 47, bolehNaik: true }, "Waspada lalu Siaga = Waspada dulu");
assert.deepEqual(pemicuKonfirmasi(52, [null], 2), { nilaiMm: 52, bolehNaik: false }, "sesi lalu gagal ditembak");
assert.deepEqual(pemicuKonfirmasi(52, [], 2), { nilaiMm: 52, bolehNaik: false }, "belum ada sesi sejak R0");
assert.deepEqual(pemicuKonfirmasi(52, [47, 5], 2), { nilaiMm: 47, bolehNaik: true }, "hanya N−1 terbaru");
assert.deepEqual(pemicuKonfirmasi(60, [55, 50], 3), { nilaiMm: 50, bolehNaik: true }, "3 sesi: ketiganya");
assert.deepEqual(pemicuKonfirmasi(60, [55, null], 3), { nilaiMm: 55, bolehNaik: false });

// ── Lewat peredam, deret nyata ──────────────────────────────────────────────
const KOLAM: AmbangSite = {
  geser: { normalMax: 35, waspadaMax: 80, siagaMax: 150 },
  laju: { waspadaMin: 35, siagaMin: 80, awasMin: 150 },
};

/** Deret bacaan satu prisma (terlama dulu); null = gagal ditembak. Tingkat yang diakui + yang dikirim. */
function jalankan(bacaan: Array<number | null>, sesi: number) {
  let keadaan = keadaanAwal();
  const riwayat: Array<number | null> = [];
  const tingkat: string[] = [];
  const kirim: Array<{ sesi: number; tingkat: string }> = [];
  bacaan.forEach((mm, i) => {
    if (mm !== null) {
      const p = pemicuKonfirmasi(mm, riwayat, sesi);
      const h = nilaiPeredam({ keadaan, nilaiMm: p.nilaiMm, ambang: KOLAM, sekarangMs: i * 420_000, bolehNaik: p.bolehNaik });
      keadaan = h.keadaan;
      if (h.kirim) kirim.push({ sesi: i, tingkat: h.keadaan.tingkat });
    }
    tingkat.push(keadaan.tingkat);
    // Seperti evaluasi-siklus: sesi yang tidak menembak prisma ini dilewati.
    if (mm !== null) riwayat.unshift(mm);
  });
  return { tingkat, kirim };
}

// P4, uji lapangan Kolam BPP 27 Nov 2026 (tembakan sah 130829 … 140545, R0 125815).
const P4 = [46.9, 37.9, 27.1, 52.3, 32.4, 52.3];
// Di sini (ambang 35 mm tanpa toleransi alat) 1 sesi: tiap loncatan jadi pesan.
assert.equal(jalankan(P4, 1).kirim.length, 3, "1 sesi: loncatan jadi pesan");
// 2 sesi: hanya 46,9 → 37,9 (dua-duanya Waspada) yang memicu; 52,3 → 32,4 → 52,3 tidak.
assert.deepEqual(jalankan(P4, 2).kirim, [
  { sesi: 1, tingkat: "Waspada" },
  { sesi: 2, tingkat: "Normal" },
]);
assert.deepEqual(jalankan(P4, 2).tingkat, ["Normal", "Waspada", "Normal", "Normal", "Normal", "Normal"]);
// Bolak-balik murni: tidak pernah memicu.
assert.deepEqual(jalankan([46.9, 27.1, 52.3, 32.4, 52.3], 2).kirim, []);

// Contoh dari lapangan: Waspada lalu Waspada baru memicu.
assert.deepEqual(jalankan([10, 46, 52], 2).kirim, [{ sesi: 2, tingkat: "Waspada" }]);
// Waspada lalu Normal: tidak memicu.
assert.deepEqual(jalankan([10, 46, 20], 2).kirim, []);
// Sesi pertama sesudah R0 tidak pernah memicu sendirian.
assert.deepEqual(jalankan([46, 52], 2).kirim, [{ sesi: 1, tingkat: "Waspada" }]);
// Waspada, lalu Siaga dua kali.
assert.deepEqual(jalankan([46, 52, 90, 95], 2).kirim, [
  { sesi: 1, tingkat: "Waspada" },
  { sesi: 3, tingkat: "Siaga" },
]);
// Gagal ditembak di tengah: sesi itu dilewati, 46 dan 52 tetap saling memastikan.
assert.deepEqual(jalankan([10, 46, null, 52, 55], 2).kirim, [{ sesi: 3, tingkat: "Waspada" }]);
// Gagal ditembak lalu Normal: tidak memicu.
assert.deepEqual(jalankan([10, 46, null, 12], 2).kirim, []);
// Sudah Waspada, satu sesi Normal langsung menurunkan (pulih dikirim).
assert.deepEqual(jalankan([46, 52, 10], 2).kirim, [
  { sesi: 1, tingkat: "Waspada" },
  { sesi: 2, tingkat: "Normal" },
]);
// Loncatan tunggal 161 mm: tidak memicu.
assert.deepEqual(jalankan([12, 15, 161, 14, 13], 2).kirim, []);

// ── Bergeser lagi sesudah konfirmasi ────────────────────────────────────────
assert.equal(geserTerkonfirmasi(40, [], 1), 40, "1 sesi = sesi ini sendiri");
assert.equal(geserTerkonfirmasi(40, [38], 2), 38);
assert.equal(geserTerkonfirmasi(40, [5], 2), 5, "sesi sebelumnya belum bergeser");
assert.equal(geserTerkonfirmasi(40, [null], 2), null, "sesi sebelumnya tak ada jarak");
assert.equal(geserTerkonfirmasi(40, [], 2), null, "belum ada sesi sebelumnya");
assert.equal(geserTerkonfirmasi(null, [40], 2), null);

// ── Siaga/Awas langsung (migrasi 033) ──
assert.equal(naikLangsung("Normal"), false);
assert.equal(naikLangsung("Waspada"), false);
assert.equal(naikLangsung("Siaga"), true);
assert.equal(naikLangsung("Awas"), true);
// Langsung: tembakan ini dipakai apa adanya, walau sesi sebelumnya belum ada.
assert.deepEqual(pemicuKonfirmasi(170, [30], 2, true), { nilaiMm: 170, bolehNaik: true });
assert.deepEqual(pemicuKonfirmasi(170, [], 2, true), { nilaiMm: 170, bolehNaik: true });
// Tanpa langsung tetap aturan terkecil dari N.
assert.deepEqual(pemicuKonfirmasi(170, [30], 2, false), { nilaiMm: 30, bolehNaik: true });


// ── Turun dan pulih: N tembakan beruntun di bawah ambang (1 Des 2026) ──
assert.equal(nilaiTurun(20, [29], 2), 29, "terbesar dari N");
assert.equal(nilaiTurun(20, [null], 2), null, "belum cukup tembakan: turun ditahan");
assert.equal(nilaiTurun(20, [], 1), 20, "N = 1: tembakan ini saja");
{
  const AMBANG: AmbangSite = { geser: { normalMax: 25, waspadaMax: 60, siagaMax: 150 }, laju: KOLAM.laju };
  /** Tingkat sesudah tiap tembakan, dengan aturan yang sama dengan evaluasi-siklus.ts. */
  const jalankan = (bacaan: number[], n: number, nPulih = n): StatusLabel[] => {
    let keadaan = keadaanAwal();
    const hasil: StatusLabel[] = [];
    bacaan.forEach((mm, i) => {
      const sebelumnya = Array.from({ length: Math.max(n, nPulih) - 1 }, (_, j) => bacaan[i - 1 - j] ?? null);
      const pemicu = pemicuKonfirmasi(mm, sebelumnya, n);
      const p = pilihPenilaian({ tingkat: keadaan.tingkat, naik: pemicu.nilaiMm, turun: nilaiTurun(mm, sebelumnya, nPulih), sekarang: mm, ambang: AMBANG });
      keadaan =
        p.arah === "tahan"
          ? { ...keadaan, tingkatCalon: null, hitungCalon: 0 }
          : nilaiPeredam({ keadaan, nilaiMm: p.nilaiMm, ambang: AMBANG, sekarangMs: i * 600_000, bolehNaik: pemicu.bolehNaik, kebijakan: { konfirmasiPulih: 1, histeresisRasio: 0 } }).keadaan;
      hasil.push(keadaan.tingkat);
    });
    return hasil;
  };
  // Kasus yang dilaporkan: sekali turun lalu naik lagi TIDAK pulih.
  assert.deepEqual(jalankan([28, 29, 20, 30, 31], 2), ["Normal", "Waspada", "Waspada", "Waspada", "Waspada"]);
  // Dua tembakan beruntun di bawah ambang: pulih di tembakan kedua.
  assert.deepEqual(jalankan([28, 29, 20, 19], 2), ["Normal", "Waspada", "Waspada", "Normal"]);
  // Naik lagi di tengah: hitungan pulih mulai dari awal.
  assert.deepEqual(jalankan([28, 29, 20, 30, 21, 19], 2), ["Normal", "Waspada", "Waspada", "Waspada", "Waspada", "Normal"]);
  // Di bawah ambang tetap pulih walau dekat ambang (tanpa margin histeresis).
  assert.deepEqual(jalankan([28, 29, 24.9, 24.8], 2), ["Normal", "Waspada", "Waspada", "Normal"]);
  // N = 3: tiga beruntun untuk naik dan untuk pulih.
  assert.deepEqual(jalankan([28, 29, 30, 20, 19, 18], 3), ["Normal", "Normal", "Waspada", "Waspada", "Waspada", "Normal"]);
  // Siaga turun ke Waspada juga butuh N beruntun di bawah ambang Siaga.
  assert.deepEqual(jalankan([70, 70, 40, 70, 40, 40], 2), ["Normal", "Siaga", "Siaga", "Siaga", "Siaga", "Waspada"]);

  // Naik 3, pulih 2 (migrasi 036, Kolam BPP 1 Des 2026).
  // Dua tembakan di atas ambang belum alarm; yang ketiga baru Waspada.
  assert.deepEqual(jalankan([28, 29, 20, 28, 29, 30], 3, 2), ["Normal", "Normal", "Normal", "Normal", "Normal", "Waspada"]);
  // Sesudah Waspada, dua tembakan di bawah ambang sudah pulih.
  assert.deepEqual(jalankan([28, 29, 30, 20, 19], 3, 2), ["Normal", "Normal", "Waspada", "Waspada", "Normal"]);
  // Satu tembakan di bawah lalu naik lagi: tetap Waspada.
  assert.deepEqual(jalankan([28, 29, 30, 20, 30, 31], 3, 2), ["Normal", "Normal", "Waspada", "Waspada", "Waspada", "Waspada"]);
  // Sesudah pulih, alarm lagi butuh tiga tembakan baru di atas ambang.
  assert.deepEqual(jalankan([28, 29, 30, 20, 19, 28, 29, 30], 3, 2), ["Normal", "Normal", "Waspada", "Waspada", "Normal", "Normal", "Normal", "Waspada"]);
}

console.log("aturan-konfirmasi-sesi.test.ts: semua lolos");
