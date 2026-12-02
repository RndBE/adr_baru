/**
 * Kunci aturan verifikasi per prisma. Jalankan:
 * npx tsx src/lib/aturan-verifikasi-prisma.test.ts
 */
import assert from "node:assert/strict";
import {
  prismaTerlibat,
  ringkasVerifikasi,
  teksVerifikasiPrisma,
  urutSlot,
  validasiVerifikasiPrisma,
  type VerifikasiBerlaku,
} from "@/lib/aturan-verifikasi-prisma";

const ms = (w: string) => Date.parse(`${w.replace(" ", "T")}Z`);

// ── urutSlot ────────────────────────────────────────────────────────────────
assert.deepEqual(["P10", "P2", "BS", "P1"].sort(urutSlot), ["P1", "P2", "P10", "BS"]);

// ── prismaTerlibat: kejadian kolam_bpp 1 Des 2026 00:01 ─────────────────────
const kejadian21 = {
  mulaiMs: ms("2026-12-01 00:01:29"),
  pulihMs: null,
  prismaPuncak: "P4",
  tingkatPuncak: "Waspada" as const,
  nilaiPuncakMm: 61,
};
const riwayat = [
  { idPrisma: "P3", ke: "Waspada" as const, nilaiMm: 40, waktuMs: ms("2026-11-30 22:00:00") }, // sebelum kejadian
  { idPrisma: "P2", ke: "Waspada" as const, nilaiMm: 24, waktuMs: ms("2026-12-01 00:01:29") }, // pembuka, waktu = mulai
  { idPrisma: "P5", ke: "Waspada" as const, nilaiMm: 36, waktuMs: ms("2026-12-01 03:30:45") },
  { idPrisma: "P5", ke: "Normal" as const, nilaiMm: 20, waktuMs: ms("2026-12-01 03:50:46") },
  { idPrisma: "P5", ke: "Waspada" as const, nilaiMm: 47, waktuMs: ms("2026-12-01 22:32:29") },
  { idPrisma: "P10", ke: "Normal" as const, nilaiMm: 3, waktuMs: ms("2026-12-01 05:00:00") }, // tidak pernah naik
  { idPrisma: "P8", ke: "Siaga" as const, nilaiMm: 90, waktuMs: ms("2026-12-01 08:41:17") },
];
const t = prismaTerlibat(riwayat, kejadian21);
assert.deepEqual(
  t.map((p) => p.idPrisma),
  ["P2", "P4", "P5", "P8"],
  "urut slot; P3 sebelum mulai dan P10 yang tetap Normal tidak ikut; P4 dari puncak"
);
assert.deepEqual(t.find((p) => p.idPrisma === "P5"), { idPrisma: "P5", tingkatMaks: "Waspada", nilaiMaksMm: 47 });
assert.equal(t.find((p) => p.idPrisma === "P8")?.tingkatMaks, "Siaga");
assert.equal(t.find((p) => p.idPrisma === "P4")?.nilaiMaksMm, 61);

const sudahPulih = prismaTerlibat(riwayat, { ...kejadian21, pulihMs: ms("2026-12-01 04:00:00") });
assert.deepEqual(
  sudahPulih.map((p) => p.idPrisma),
  ["P2", "P4", "P5"],
  "yang naik sesudah pulih milik kejadian berikutnya"
);
assert.deepEqual(prismaTerlibat([], { ...kejadian21, prismaPuncak: null }), []);

// ── validasiVerifikasiPrisma ────────────────────────────────────────────────
const terlibat = ["P2", "P4", "P5", "P8"];
const ok = validasiVerifikasiPrisma(
  {
    prisma: [
      { id_prisma: "P8", hasil: "palsu", penyebab: "Prisma terhalang atau kotor" },
      { id_prisma: "P2", hasil: "benar", penyebab: "diabaikan" },
    ],
    catatan: "  Dicek bersama tim geotek  ",
  },
  terlibat
);
assert.deepEqual(ok, {
  ok: true,
  catatan: "Dicek bersama tim geotek",
  prisma: [
    { idPrisma: "P2", hasil: "benar", penyebab: null },
    { idPrisma: "P8", hasil: "palsu", penyebab: "Prisma terhalang atau kotor" },
  ],
});

const galat = (body: Parameters<typeof validasiVerifikasiPrisma>[0], pola: RegExp, pesan: string) => {
  const h = validasiVerifikasiPrisma(body, terlibat);
  assert.ok(!h.ok && pola.test(h.galat), `${pesan}: ${JSON.stringify(h)}`);
};
galat({ prisma: [], catatan: "cukup panjang" }, /paling sedikit satu/, "daftar kosong");
galat({ prisma: [{ id_prisma: "P9", hasil: "benar" }], catatan: "cukup panjang" }, /P9 tidak terlibat/, "prisma lain");
galat(
  { prisma: [{ id_prisma: "P2", hasil: "benar" }, { id_prisma: "P2", hasil: "palsu" }], catatan: "cukup panjang" },
  /dua kali/,
  "ganda"
);
galat({ prisma: [{ id_prisma: "P2", hasil: "mungkin" }], catatan: "cukup panjang" }, /Pilih hasil P2/, "hasil tak dikenal");
galat({ prisma: [{ id_prisma: "P2", hasil: "palsu" }], catatan: "cukup panjang" }, /penyebab.*P2/, "palsu tanpa penyebab");
galat({ prisma: [{ id_prisma: "P2", hasil: "benar" }], catatan: "ok" }, /minimal/, "catatan pendek");
galat({ prisma: [{ id_prisma: "P2", hasil: "benar" }], catatan: "x".repeat(1001) }, /paling banyak/, "catatan panjang");
assert.ok(!validasiVerifikasiPrisma({ prisma: [{ id_prisma: "P2", hasil: "benar" }], catatan: "cukup" }, []).ok);

const lama = validasiVerifikasiPrisma({ hasil: "palsu", penyebab: "Lainnya", catatan: "dari halaman lama" }, terlibat);
assert.ok(lama.ok);
assert.equal(lama.prisma.length, 4, "isian lama berlaku untuk semua prisma terlibat");
assert.ok(lama.prisma.every((p) => p.hasil === "palsu" && p.penyebab === "Lainnya"));
assert.ok(!validasiVerifikasiPrisma({ hasil: "palsu", catatan: "dari halaman lama" }, terlibat).ok);

// ── ringkasVerifikasi ───────────────────────────────────────────────────────
const v = (idPrisma: string, hasil: "benar" | "palsu", waktu: string, penyebab: string | null = null): VerifikasiBerlaku => ({
  idPrisma,
  hasil,
  penyebab,
  waktu,
  oleh: `petugas ${idPrisma}`,
});
assert.equal(ringkasVerifikasi(terlibat, [v("P2", "benar", "2026-12-02 08:00:00")]), null, "belum semua");
assert.deepEqual(
  ringkasVerifikasi(terlibat, [
    v("P2", "palsu", "2026-12-02 08:00:00", "Lainnya"),
    v("P4", "benar", "2026-12-02 09:30:00"),
    v("P5", "palsu", "2026-12-02 08:00:00", "Lainnya"),
    v("P8", "palsu", "2026-12-02 08:10:00", "Prisma terhalang atau kotor"),
    v("P9", "benar", "2026-12-03 00:00:00"), // bukan prisma terlibat: diabaikan
  ]),
  { diverifikasi: "2026-12-02 09:30:00", oleh: "petugas P4", hasil: "benar", penyebab: null },
  "satu benar = benar; waktu dan petugas dari yang terakhir"
);
assert.deepEqual(
  ringkasVerifikasi(["P2", "P5"], [v("P2", "palsu", "2026-12-02 08:00:00", "Lainnya"), v("P5", "palsu", "2026-12-02 08:05:00", "Lainnya")]),
  { diverifikasi: "2026-12-02 08:05:00", oleh: "petugas P5", hasil: "palsu", penyebab: "Lainnya" }
);
assert.equal(
  ringkasVerifikasi(["P2", "P5"], [v("P2", "palsu", "2026-12-02 08:00:00", "Lainnya"), v("P5", "palsu", "2026-12-02 08:05:00", "Cuaca (hujan, kabut, panas)")])
    ?.penyebab,
  null,
  "penyebab berbeda: tidak diringkas"
);
assert.equal(ringkasVerifikasi([], []), null);

// ── teksVerifikasiPrisma ────────────────────────────────────────────────────
assert.equal(
  teksVerifikasiPrisma({
    namaSite: "Kolam BPP 1-4",
    tingkatPuncak: "Waspada",
    mulai: "2026-12-01 00:01:29",
    disimpan: [
      { label: "DF2 (P2)", hasil: "benar", penyebab: null },
      { label: "DF8 (P8)", hasil: "palsu", penyebab: "Prisma terhalang atau kotor" },
    ],
    belum: ["DF4 (P5)", "DF5 (P4)"],
    catatan: "Dicek bersama tim geotek",
    oleh: "PT Cita Mineral Investindo",
    waktu: "2026-12-02 08:10:00",
  }),
  [
    "*[Diverifikasi] Kolam BPP 1-4*",
    "Alarm Waspada sejak 1 Des 00:01, hasil cek lapangan:",
    "• DF2 (P2): BENAR — pergeseran nyata",
    "• DF8 (P8): PALSU — Prisma terhalang atau kotor",
    "Belum diverifikasi: DF4 (P5), DF5 (P4).",
    "Catatan: Dicek bersama tim geotek",
    "Oleh PT Cita Mineral Investindo, 2 Des 08:10.",
  ].join("\n")
);
assert.match(
  teksVerifikasiPrisma({
    namaSite: "S",
    tingkatPuncak: "Siaga",
    mulai: "2026-12-01 00:01:29",
    disimpan: [{ label: "P1", hasil: "palsu", penyebab: null }],
    belum: [],
    catatan: "x",
    oleh: "o",
    waktu: "2026-12-01 01:00:00",
  }),
  /• P1: PALSU\nSemua prisma kejadian ini sudah diverifikasi\./
);

console.log("aturan-verifikasi-prisma: semua lolos");
