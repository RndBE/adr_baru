// Jalankan: npx tsx src/lib/pdf-hasil-pengukuran.test.ts
import assert from "node:assert/strict";
import type { PengukuranRow } from "@/components/monitoring/derive";
import {
  isiBarisPdf,
  namaBerkasPdf,
  namaBerkasPdfRentang,
  stempelCetak,
  susunDokumenPdf,
  susunTabelPdf,
} from "./pdf-hasil-pengukuran";

const prisma: PengukuranRow = {
  id_prisma: 3,
  nama_prisma: "DF3",
  temp_tembak: {
    E0: 489129.87671,
    N0: 9862349.3234,
    Z0: 14.3456,
    HA0: "122°45'06\"",
    VA0: "89°12'32\"",
    SD0: "143.4560",
    E1: 489129.8771,
    N1: 9862349.3219,
    Z1: 14.3449,
    HA1: "122°45'08\"",
    VA1: "89°12'32\"",
    SD1: "143.4570",
    DE: "0.000400",
    DN: "-0.001500",
    DZ: "-0.000700",
    linear: 0.0017029,
    arah_pergeseran: "165.07 (Selatan)",
  },
};

// Urutan dan isi kolom sama dengan Excel; angka 4 desimal seperti tabel halaman.
assert.deepEqual(isiBarisPdf(prisma), [
  "3",
  "DF3",
  "489129.8767",
  "9862349.3234",
  "14.3456",
  "122°45'06\"",
  "89°12'32\"",
  "143.4560",
  "489129.8771",
  "9862349.3219",
  "14.3449",
  "122°45'08\"",
  "89°12'32\"",
  "143.4570",
  "0.0004",
  "-0.0015",
  "-0.0007",
  "0.0017",
  "165.07 (Selatan)",
]);

// Nilai kosong jadi "-", bukan 0: prisma yang gagal tidak boleh terbaca diam.
const kosong = isiBarisPdf({ id_prisma: 7, temp_tembak: { E1: "" as unknown as number, DE: null as unknown as string } });
assert.equal(kosong[1], "-");
assert.equal(kosong[8], "-");
assert.equal(kosong[14], "-");
assert.equal(kosong[18], "-");
assert.equal(isiBarisPdf({ id_prisma: 1 }).length, 19);

// Satu running: 19 kolom, 2 baris kepala + 1 baris per prisma.
const satu = susunTabelPdf([{ waktu: null, rows: [prisma, prisma] }]);
assert.equal(satu.headerRows, 2);
assert.equal(satu.widths.length, 19);
assert.equal(satu.body.length, 4);
for (const baris of satu.body) assert.equal(baris.length, 19);
assert.deepEqual(satu.body[0][0], { text: "Nomor Prisma", style: "kepala", rowSpan: 2 });
assert.deepEqual(satu.body[0][2], { text: "Awal Pengukuran", style: "kepala", colSpan: 6 });
assert.deepEqual(satu.body[1][16], { text: "ΔZ", style: "kepala" });
assert.deepEqual(satu.body[1][18], {});

// Lebar tabel + padding + garis tidak melewati A4 mendatar dikurangi margin.
const lebarTotal = (w: number[]) => w.reduce((a, b) => a + b, 0) + w.length * 4.5 + 0.5;
assert.ok(lebarTotal(satu.widths) <= 841.89 - 40, `terlalu lebar: ${lebarTotal(satu.widths)}`);

// Rentang: kolom Tanggal Running di kiri, tiap baris membawa waktu running-nya.
const rentang = susunTabelPdf([
  { waktu: "05-12-2026 09:31", rows: [prisma] },
  { waktu: "05-12-2026 09:10", rows: [prisma, prisma] },
]);
assert.equal(rentang.widths.length, 20);
assert.equal(rentang.body.length, 5);
for (const baris of rentang.body) assert.equal(baris.length, 20);
assert.deepEqual(rentang.body[0][0], { text: "Tanggal Running", style: "kepala", rowSpan: 2 });
assert.deepEqual(rentang.body[2][0], { text: "05-12-2026 09:31" });
assert.deepEqual(rentang.body[4][0], { text: "05-12-2026 09:10" });
assert.ok(lebarTotal(rentang.widths) <= 841.89 - 40, `terlalu lebar: ${lebarTotal(rentang.widths)}`);

// Dokumen: judul sama dengan Excel, kaki halaman berisi waktu cetak dan nomor halaman.
const dok = susunDokumenPdf({
  namaSite: "Kolam BPP 1-4",
  judulTanggal: "Tanggal : 05-12-2026 09:31",
  blok: [{ waktu: null, rows: [prisma] }],
  dicetak: "06-12-2026 09:15",
});
assert.equal(dok.pageSize, "A4");
assert.equal(dok.pageOrientation, "landscape");
assert.deepEqual(dok.content[0], { text: "Hasil Penembakan RTS Kolam BPP 1-4 PT MIP", style: "judul" });
assert.deepEqual(dok.content[1], { text: "Tanggal : 05-12-2026 09:31", style: "tanggal" });
const kaki = dok.footer(2, 5);
assert.deepEqual(
  kaki.columns.map((c) => c.text),
  ["Dicetak 06-12-2026 09:15", "Halaman 2 dari 5"]
);

assert.equal(stempelCetak(new Date(2026, 11, 6, 9, 5)), "06-12-2026 09:05");
assert.equal(namaBerkasPdf("21-11-2025 10:11"), "Hasil_Pengukuran_21_11_2025_10_11.pdf");
assert.equal(
  namaBerkasPdfRentang("28-11-2026", "29-11-2026"),
  "Hasil_Pengukuran_28_11_2026_sd_29_11_2026.pdf"
);

console.log("pdf-hasil-pengukuran: semua lulus");
