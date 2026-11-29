/**
 * Berkas Excel Hasil Pengukuran: satu running (bentuk lama, tidak boleh
 * berubah) dan rentang tanggal (kolom Tanggal Running + kolom yang sama).
 * Juga hasilTembakan(), sumber angka berkas rentang.
 * Jalankan: npx tsx src/lib/excel-hasil-pengukuran.test.ts
 */
import ExcelJS from "exceljs";
import type { PengukuranRow } from "@/components/monitoring/derive";
import { buatExcelHasilPengukuran, buatExcelHasilPengukuranRentang, namaBerkasExcelRentang } from "./excel-hasil-pengukuran";
import { hasilTembakan } from "./hasil-tembakan";

let gagal = 0;
function cek(judul: string, dapat: unknown, harus: unknown) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harus);
  if (!ok) gagal++;
  console.log(`${ok ? "ok  " : "GAGAL"} ${judul}${ok ? "" : `\n      dapat ${JSON.stringify(dapat)}\n      harus ${JSON.stringify(harus)}`}`);
}

async function baca(blob: Blob) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await blob.arrayBuffer());
  return wb.getWorksheet("Hasil Pengukuran")!;
}

async function main() {
  // ── hasilTembakan: data asli DF5, R0 baris 19050 vs sesi 12.21 (baris 21387) ──
  const r0 = { sensor5: "124,28,13", sensor6: "100,79,69", sensor7: "1147.2598", sensor8: "463307.1656", sensor9: "9748576.2987", sensor10: "25.9523" };
  const sesi = { sensor5: "124,28,25", sensor6: "100,79,52", sensor7: "1147.2577", sensor8: "463307.1542", sensor9: "9748576.3172", sensor10: "25.9830" };
  const h = hasilTembakan(sesi, r0, null);
  cek("hasilTembakan: DE", h.DE, "-0.011400");
  cek("hasilTembakan: DN", h.DN, "0.018500");
  cek("hasilTembakan: pergeseran mendatar ~21,7 mm", Math.round(Math.hypot(Number(h.DE), Number(h.DN)) * 10000) / 10, 21.7);
  cek("hasilTembakan: arah", h.arah_pergeseran.endsWith("(Barat Laut)"), true);
  cek("hasilTembakan: sudut acuan ikut", [h.HA0, h.SD0], ["124,28,13", "1147.2598"]);

  const gagalTembak = hasilTembakan({ sensor8: "0", sensor9: "0", sensor10: "0" }, r0, null);
  cek("tembakan gagal: tidak tertembak, selisih nol", [gagalTembak.tertembak, gagalTembak.DE, gagalTembak.linear], [false, "0.000000", 0]);

  // Site berotasi: bacaan gagal tetap gagal (merotasi 0,0 tidak boleh membuatnya sah).
  const rot = { degree: 1.5, pivotE: 464200, pivotN: 9749200, ukurE: 464190, ukurN: 9749190 };
  const gagalRot = hasilTembakan({ sensor8: "0", sensor9: "0", sensor10: "0" }, r0, rot);
  cek("site berotasi: tembakan gagal tetap gagal", [gagalRot.tertembak, gagalRot.linear], [false, 0]);

  // ── Berkas satu running: bentuk lama ──────────────────────────────────────
  const baris: PengukuranRow[] = [
    { id_prisma: "P4", nama_prisma: "DF5", temp_tembak: h },
    { id_prisma: "P1", nama_prisma: "DF1", temp_tembak: hasilTembakan(r0, r0, null) },
  ];
  const satu = await baca(await buatExcelHasilPengukuran({ rows: baris, namaSite: "Kolam BPP 1-4", tanggal: "29-11-2026 12:21" }));
  cek("satu running: judul", satu.getCell("A1").value, "Hasil Penembakan RTS Kolam BPP 1-4 PT MIP");
  cek("satu running: tanggal", satu.getCell("A2").value, "Tanggal : 29-11-2026 12:21");
  cek("satu running: kepala A4/C4/I4/O4/S4", ["A4", "C4", "I4", "O4", "S4"].map((a) => satu.getCell(a).value), ["Nomor Prisma", "Awal Pengukuran", "Hasil Pengukuran", "Pergeseran", "Arah Pergeseran"]);
  cek("satu running: 19 kolom, tidak ada T", [satu.columnCount, satu.getCell("T4").value], [19, null]);
  cek("satu running: sub-kepala di baris 5, bergaris", [satu.getCell("C5").value, satu.getCell("O5").value, !!satu.getCell("C5").border?.top], ["X", "ΔX", true]);
  cek("satu running: baris data pertama", [satu.getCell("A6").value, satu.getCell("B6").value, satu.getCell("O6").value], ["P4", "DF5", -0.0114]);
  cek("satu running: merge judul A1:S1", (satu.model as unknown as { merges: string[] }).merges.includes("A1:S1"), true);

  // ── Berkas rentang ────────────────────────────────────────────────────────
  const rentang = await baca(
    await buatExcelHasilPengukuranRentang({
      running: [
        { waktu: "29-11-2026 12:11", rows: baris },
        { waktu: "29-11-2026 12:21", rows: baris.slice(0, 1) },
      ],
      namaSite: "Kolam BPP 1-4",
      rentang: "29/11/2026 00:00 s.d. 29/11/2026 23:59",
    })
  );
  cek("rentang: tanggal + jumlah running", rentang.getCell("A2").value, "Tanggal : 29/11/2026 00:00 s.d. 29/11/2026 23:59 (2 running)");
  cek("rentang: kepala bergeser satu kolom", ["A4", "B4", "D4", "J4", "P4", "T4"].map((a) => rentang.getCell(a).value), ["Tanggal Running", "Nomor Prisma", "Awal Pengukuran", "Hasil Pengukuran", "Pergeseran", "Arah Pergeseran"]);
  cek("rentang: sub-kepala X di D5", rentang.getCell("D5").value, "X");
  cek("rentang: 20 kolom", rentang.columnCount, 20);
  cek("rentang: baris per running", [6, 7, 8].map((r) => [rentang.getCell(`A${r}`).value, rentang.getCell(`B${r}`).value]), [["29-11-2026 12:11", "P4"], ["29-11-2026 12:11", "P1"], ["29-11-2026 12:21", "P4"]]);
  cek("rentang: angka sama dengan berkas satu running", rentang.getCell("P6").value, satu.getCell("O6").value);
  const merges = (rentang.model as unknown as { merges: string[] }).merges;
  cek("rentang: merge kepala", ["A1:T1", "A4:A5", "B4:B5", "D4:I4", "J4:O4", "P4:S4", "T4:T5"].every((m) => merges.includes(m)), true);

  cek("nama berkas rentang", namaBerkasExcelRentang("28/11/2026", "29/11/2026"), "Hasil_Pengukuran_28_11_2026_sd_29_11_2026.xlsx");

  console.log(gagal === 0 ? "\nSEMUA LULUS" : `\n${gagal} GAGAL`);
  process.exit(gagal === 0 ? 0 : 1);
}

void main();
