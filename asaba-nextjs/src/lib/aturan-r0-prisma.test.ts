/**
 * Pemeriksaan aturan R0 per prisma. Jalankan: npx tsx src/lib/aturan-r0-prisma.test.ts
 */
import assert from "node:assert/strict";
import {
  barisGantiR0Prisma,
  barisGantiR0Site,
  rapikanAlasan,
  teksR0Prisma,
  tingkatSesudahGantiR0,
} from "./aturan-r0-prisma";

// ── Tingkat sesudah titik nol diganti ──
assert.equal(tingkatSesudahGantiR0("Awas", "Normal"), "Normal", "turun langsung berlaku");
assert.equal(tingkatSesudahGantiR0("Siaga", "Waspada"), "Waspada");
assert.equal(tingkatSesudahGantiR0("Normal", "Normal"), "Normal");
assert.equal(tingkatSesudahGantiR0("Normal", "Awas"), "Normal", "naik menunggu konfirmasi running berikutnya");
assert.equal(tingkatSesudahGantiR0("Waspada", "Siaga"), "Waspada");

// ── Baris perubahan setelan ──
assert.equal(
  barisGantiR0Prisma({
    idPrisma: "P4",
    namaPrisma: "DF5",
    jenis: "tetapkan",
    waktuSesi: "2026-11-30 08:01:12",
    geserDibuangMm: 21.4,
    nilaiLamaMm: 22.6,
    nilaiBaruMm: 1.2,
    dari: "Waspada",
    ke: "Normal",
    alasan: "  prisma dipasang ulang ",
  }),
  "R0 DF5 (P4) diganti ke running 30 Nov 08:01 (tembakan itu 21 mm dari acuan sebelumnya); " +
    "pergeseran terakhir 23 mm → 1 mm, Waspada → Normal. Alasan: prisma dipasang ulang"
);
assert.equal(
  barisGantiR0Prisma({
    idPrisma: "P11",
    namaPrisma: null,
    jenis: "tetapkan",
    waktuSesi: "2026-11-30 08:01:12",
    geserDibuangMm: null,
    nilaiLamaMm: null,
    nilaiBaruMm: 0,
    dari: "Normal",
    ke: "Normal",
  }),
  "R0 P11 diganti ke running 30 Nov 08:01; pergeseran terakhir — → 0 mm",
  "prisma tanpa titik nol lama (gagal ditembak di sesi R0)"
);
assert.equal(
  barisGantiR0Prisma({
    idPrisma: "P4",
    namaPrisma: "DF5",
    jenis: "cabut",
    waktuSesi: "2026-11-24 09:15:31",
    geserDibuangMm: null,
    nilaiLamaMm: 1,
    nilaiBaruMm: 22.6,
    dari: "Normal",
    ke: "Normal",
  }),
  "R0 DF5 (P4) kembali ke R0 site (running 24 Nov 09:15); pergeseran terakhir 1 mm → 23 mm"
);
assert.equal(
  barisGantiR0Site({ waktuSesi: "2026-11-30 09:15:31", idLog: "091531", dicabut: [] }),
  "R0 site diganti ke running 30 Nov 09:15"
);
assert.equal(
  barisGantiR0Site({
    waktuSesi: null,
    idLog: "091531",
    dicabut: [{ idPrisma: "P4", namaPrisma: "DF5" }, { idPrisma: "P11" }],
  }),
  "R0 site diganti ke sesi 091531; R0 sendiri DF5 (P4), P11 ikut dicabut"
);

// ── Baris kaki pesan ──
assert.equal(teksR0Prisma([]), null);
assert.equal(
  teksR0Prisma(
    [
      { idPrisma: "P10", waktuSesi: "2026-11-30 10:00:00" },
      { idPrisma: "P4", waktuSesi: "2026-11-30 08:01:12" },
    ],
    { P4: "DF5", P10: "BS1" }
  ),
  "R0 sendiri: DF5 (P4) running 30 Nov 08:01, BS1 (P10) running 30 Nov 10:00",
  "urut nomor slot, bukan urutan teks"
);

// ── Alasan ──
assert.equal(rapikanAlasan("  a \n b "), "a b");
assert.equal(rapikanAlasan(""), null);
assert.equal(rapikanAlasan(undefined), null);
assert.equal(rapikanAlasan("x".repeat(300))?.length, 255);

console.log("aturan-r0-prisma.test.ts: semua lolos");
