/**
 * Ringkasan per jam grup "Summary Hasil Penembakan (ADR)".
 * Jalankan: npx tsx src/lib/ringkasan-jam.test.ts
 */
import { rekapJam, susunRingkasanJam, type BacaanRunning } from "./ringkasan-jam";

let gagal = 0;
function cek(judul: string, dapat: unknown, harus: unknown) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harus);
  if (!ok) gagal++;
  console.log(`${ok ? "ok  " : "GAGAL"} ${judul}${ok ? "" : `\n      dapat ${JSON.stringify(dapat)}\n      harus ${JSON.stringify(harus)}`}`);
}

const nama: Record<string, string> = { P1: "DF1", P4: "DF5", P8: "DF8", P9: "BS2" };
const label = (id: string) => (nama[id] ? `${nama[id]} (${id})` : id);
const b = (idPrisma: string, mm: number | null, batas: number): BacaanRunning => ({
  idPrisma,
  mm,
  batasWaspadaMm: batas,
  tingkat: mm === null ? null : mm < batas ? "Normal" : mm < batas + 40 ? "Waspada" : "Siaga",
});

// Kasus 29 Nov 2026 13.00–14.00: DF5 (ambang 28,4) dua kali di atas ambang.
const running: BacaanRunning[][] = [
  [b("P1", 3, 22.2), b("P4", 25.2, 28.4), b("P8", 18, 29.8), b("P9", 1, 20.3)],
  [b("P1", 2, 22.2), b("P4", 34.2, 28.4), b("P8", null, 29.8), b("P9", 1, 20.3)],
  [b("P1", 3, 22.2), b("P4", 32.6, 28.4), b("P8", 72, 29.8), b("P9", 0, 20.3)],
  [b("P1", 2, 22.2), b("P4", 21.7, 28.4), b("P8", 19, 29.8), b("P9", 1, 20.3)],
];
const rekap = rekapJam(running, ["P1", "P4", "P8", "P9"]);
cek("rekap DF5: 2 dari 4, maks 34,2", (({ terbaca, diAtas, maksMm }) => ({ terbaca, diAtas, maksMm }))(rekap[1]), { terbaca: 4, diAtas: 2, maksMm: 34.2 });
cek("rekap DF8: tidak terbaca tidak dihitung, Siaga 1", (({ terbaca, diAtas, siaga }) => ({ terbaca, diAtas, siaga }))(rekap[2]), { terbaca: 3, diAtas: 1, siaga: 1 });
cek("rekap DF1: tidak pernah di atas", rekap[0].diAtas, 0);

const teks = susunRingkasanJam({ namaSite: "Kolam BPP 1-4", jamMulai: "2026-11-29 13:00:00", jumlahRunning: 4, rekap, label });
const baris = (teks ?? "").split("\n");
cek("judul", baris[0], "*Ringkasan 13.00–14.00 · Kolam BPP 1-4*");
cek("tanggal + jumlah running", baris[1], "29 Nov 2026 · 4 running");
cek("baris DF5", baris[4], "DF5 (P4)  2 dari 4 running · maks 34 mm (ambang 28)");
cek("baris DF8 dengan Siaga", baris[5], "DF8 (P8)  1 dari 3 running (Siaga 1) · maks 72 mm (ambang 30)");
cek("prisma lain", baris[7], "Prisma lain di bawah ambang di semua running.");
cek("kaki menyebut grup alert", baris[baris.length - 1].includes("alert EWS"), true);

// Jam yang semua di bawah ambang: tidak dikirim.
const tenang = rekapJam([[b("P1", 3, 22.2), b("P4", 20, 28.4)]], ["P1", "P4"]);
cek("semua di bawah ambang: tidak ada pesan", susunRingkasanJam({ namaSite: "X", jamMulai: "2026-11-29 02:00:00", jumlahRunning: 1, rekap: tenang, label }), null);

// Prisma yang tidak terbaca sejam penuh disebut.
const hilang = rekapJam([[b("P1", 30, 22.2), b("P4", null, 28.4)], [b("P1", 3, 22.2), b("P4", null, 28.4)]], ["P1", "P4"]);
const t2 = susunRingkasanJam({ namaSite: "X", jamMulai: "2026-11-29 23:00:00", jumlahRunning: 2, rekap: hilang, label }) ?? "";
cek("jam 23.00–00.00", t2.split("\n")[0], "*Ringkasan 23.00–00.00 · X*");
cek("tidak terbaca sejam disebut", t2.includes("tidak terbaca sejam ini: DF5 (P4)"), true);

console.log(gagal === 0 ? "\nSEMUA LULUS" : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
