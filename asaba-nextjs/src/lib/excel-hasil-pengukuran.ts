import type { PengukuranRow } from "@/components/monitoring/derive";
import type { Worksheet } from "exceljs";

/**
 * Berkas Excel "Hasil Penembakan RTS".
 *
 * Bentuknya SENGAJA dipertahankan persis seperti versi sebelumnya — judul
 * gabungan, dua baris kepala kolom dengan merge, 19 kolom dalam METER, dan
 * lima baris teratas dibekukan. Berkas ini dipakai sebagai lampiran laporan,
 * jadi perubahan kolom atau satuannya akan merusak dokumen yang sudah beredar.
 *
 * Berkas RENTANG tanggal (beberapa running sekaligus) memakai kolom yang sama
 * persis, ditambah satu kolom "Tanggal Running" di paling kiri supaya barisnya
 * bisa disaring dan diurutkan per running.
 *
 * ExcelJS di-import dinamis: pustakanya besar dan hanya dibutuhkan saat operator
 * benar-benar menekan Unduh.
 */
export async function buatExcelHasilPengukuran({
  rows,
  namaSite,
  tanggal,
}: {
  rows: PengukuranRow[];
  /** Nama site untuk judul, mis. "CPP 3". */
  namaSite: string;
  /** Tanggal sesi yang sudah diformat, mis. "21-11-2025 10:11". */
  tanggal: string;
}): Promise<Blob> {
  return susunBerkas({
    namaSite,
    judulTanggal: `Tanggal : ${tanggal}`,
    blok: [{ waktu: null, rows }],
  });
}

/** Satu running dalam berkas rentang. */
export interface RunningExcel {
  /** Tanggal running yang sudah diformat, mis. "29-11-2026 12:11". */
  waktu: string;
  rows: PengukuranRow[];
}

/** Berkas beberapa running: kolom "Tanggal Running" + 19 kolom yang sama. */
export async function buatExcelHasilPengukuranRentang({
  running,
  namaSite,
  rentang,
}: {
  running: RunningExcel[];
  namaSite: string;
  /** Rentang yang sudah diformat, mis. "28-11-2026 00:00 s.d. 29-11-2026 23:59". */
  rentang: string;
}): Promise<Blob> {
  return susunBerkas({
    namaSite,
    judulTanggal: `Tanggal : ${rentang} (${running.length} running)`,
    blok: running,
  });
}

/** Kolom bawaan berkas satu running, berurutan A…S. */
const KOLOM = [
  { key: "no", width: 15 },
  { key: "nama", width: 15 },
  { key: "x0", width: 12 },
  { key: "y0", width: 12 },
  { key: "z0", width: 10 },
  { key: "ha0", width: 11 },
  { key: "va0", width: 11 },
  { key: "sd0", width: 10 },
  { key: "x1", width: 12 },
  { key: "y1", width: 12 },
  { key: "z1", width: 10 },
  { key: "ha1", width: 11 },
  { key: "va1", width: 11 },
  { key: "sd1", width: 10 },
  { key: "dx", width: 8 },
  { key: "dy", width: 8 },
  { key: "dz", width: 8 },
  { key: "lin", width: 10 },
  { key: "arah", width: 16 },
];

/** Huruf kolom Excel untuk nomor kolom 1-based (cukup sampai Z). */
const huruf = (n: number) => String.fromCharCode(64 + n);

async function susunBerkas({
  namaSite,
  judulTanggal,
  blok,
}: {
  namaSite: string;
  judulTanggal: string;
  /** `waktu` null = berkas satu running, tanpa kolom Tanggal Running. */
  blok: Array<{ waktu: string | null; rows: PengukuranRow[] }>;
}): Promise<Blob> {
  const ExcelJS = await import("exceljs").then((m) => m.default || m);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Hasil Pengukuran");

  const denganWaktu = blok.some((b) => b.waktu !== null);
  // Geser satu kolom ke kanan bila ada kolom Tanggal Running.
  const k = denganWaktu ? 1 : 0;
  const akhir = huruf(KOLOM.length + k);

  sheet.columns = denganWaktu ? [{ key: "waktu", width: 18 }, ...KOLOM] : KOLOM;

  const titleRow = sheet.addRow([`Hasil Penembakan RTS ${namaSite} PT MIP`]);
  sheet.mergeCells(`A1:${akhir}1`);
  titleRow.getCell(1).font = { size: 14, bold: true };
  titleRow.getCell(1).alignment = { horizontal: "center", vertical: "middle" };

  const dateRow = sheet.addRow([judulTanggal]);
  sheet.mergeCells(`A2:${akhir}2`);
  dateRow.getCell(1).font = { size: 11 };
  dateRow.getCell(1).alignment = { horizontal: "center", vertical: "middle" };

  sheet.addRow([]);

  kepalaKolom(sheet, denganWaktu);

  const angka = (v: unknown) => Number(v || 0);
  const teks = (v: unknown) => (v === null || v === undefined || v === "" ? "-" : String(v));

  for (const b of blok) {
    for (const row of b.rows) {
      const t = row.temp_tembak ?? {};
      const isi = [
        row.id_prisma,
        row.nama_prisma || "-",
        angka(t.E0),
        angka(t.N0),
        angka(t.Z0),
        teks(t.HA0),
        teks(t.VA0),
        teks(t.SD0),
        angka(t.E1),
        angka(t.N1),
        angka(t.Z1),
        teks(t.HA1),
        teks(t.VA1),
        teks(t.SD1),
        angka(t.DE),
        angka(t.DN),
        angka(t.DZ),
        angka(t.linear),
        teks(t.arah_pergeseran),
      ];
      const dataRow = sheet.addRow(denganWaktu ? [b.waktu ?? "-", ...isi] : isi);

      dataRow.eachCell((cell) => {
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };
      });
    }
  }

  sheet.views = [{ state: "frozen", ySplit: 5 }];

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

/** Dua baris kepala kolom (baris 4–5) beserta merge dan garisnya. */
function kepalaKolom(sheet: Worksheet, denganWaktu: boolean) {
  const k = denganWaktu ? 1 : 0;
  const awal = denganWaktu ? ["Tanggal Running"] : [];
  const kosongAwal = denganWaktu ? [""] : [];

  sheet.addRow([
    ...awal,
    "Nomor Prisma",
    "Nama Prisma",
    "Awal Pengukuran",
    "",
    "",
    "",
    "",
    "",
    "Hasil Pengukuran",
    "",
    "",
    "",
    "",
    "",
    "Pergeseran",
    "",
    "",
    "",
    "Arah Pergeseran",
  ]);
  sheet.addRow([
    ...kosongAwal,
    "",
    "",
    "X",
    "Y",
    "Z",
    "HA",
    "VA",
    "Slop Dis",
    "X",
    "Y",
    "Z",
    "HA",
    "VA",
    "Slop Dis",
    "ΔX",
    "ΔY",
    "ΔZ",
    "Linear",
    "",
  ]);

  // Merge SESUDAH kedua baris kepala ditulis. Dulu merge dilakukan di antara
  // keduanya: mergeCells("A4:A5") sudah menciptakan baris 5, sehingga addRow()
  // berikutnya jatuh ke baris 6 — sub-kepala X/Y/Z tertulis di baris 6 tanpa
  // garis dan tebal, baris 5 kosong, dan pembekuan 5 baris memotong kepalanya.
  // Kolom relatif terhadap tata letak satu running (A = 1), digeser k.
  const c = (n: number) => huruf(n + k);
  if (denganWaktu) sheet.mergeCells("A4:A5");
  sheet.mergeCells(`${c(1)}4:${c(1)}5`);
  sheet.mergeCells(`${c(2)}4:${c(2)}5`);
  sheet.mergeCells(`${c(3)}4:${c(8)}4`);
  sheet.mergeCells(`${c(9)}4:${c(14)}4`);
  sheet.mergeCells(`${c(15)}4:${c(18)}4`);
  sheet.mergeCells(`${c(19)}4:${c(19)}5`);

  // Border & tebal pada seluruh area kepala, termasuk sel hasil merge —
  // eachCell() melewatkan sel yang di-merge, jadi ditulis per koordinat.
  for (let R = 4; R <= 5; R++) {
    for (let C = 1; C <= KOLOM.length + k; C++) {
      const cell = sheet.getCell(R, C);
      cell.font = { bold: true };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
    }
  }
}

/** Nama berkas: "Hasil_Pengukuran_21_11_2025_10_11.xlsx". */
export function namaBerkasExcel(tanggal: string): string {
  return `Hasil_Pengukuran_${tanggal.replace(/[\s:-]/g, "_")}.xlsx`;
}

/** Nama berkas rentang: "Hasil_Pengukuran_28_11_2026_sd_29_11_2026.xlsx". */
export function namaBerkasExcelRentang(dari: string, sampai: string): string {
  const bersih = (s: string) => s.replace(/[\s:/-]/g, "_");
  return `Hasil_Pengukuran_${bersih(dari)}_sd_${bersih(sampai)}.xlsx`;
}
