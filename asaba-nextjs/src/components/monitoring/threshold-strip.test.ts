/**
 * Letak titik di pita "Sisa jarak ke ambang" mengikuti ambang tiap prisma.
 * Jalankan: npx tsx src/components/monitoring/threshold-strip.test.ts
 *
 * Kasus 29 Nov 2026: DF5 21,6 mm, toleransi 8,43 mm (ambang Waspada 28,43)
 * berstatus Normal, tetapi titiknya tergambar di pita Waspada karena pita
 * memakai ambang site 20 mm.
 */
import { statusPergeseran, type AmbangSite } from "@/lib/ambang";
import { ambangDenganToleransi } from "@/lib/akurasi-rts";
import { letakPadaPita } from "./threshold-strip";

let gagal = 0;
function cek(judul: string, ok: boolean, info = "") {
  if (!ok) gagal++;
  console.log(`${ok ? "ok  " : "GAGAL"} ${judul}${ok ? "" : ` ${info}`}`);
}

const SITE: AmbangSite = {
  geser: { normalMax: 20, waspadaMax: 60, siagaMax: 150 },
  laju: { waspadaMin: 40, siagaMin: 80, awasMin: 120 },
};

cek("tanpa toleransi: letak = mm", letakPadaPita(21.6, 0, 20) === 21.6);
cek("DF5 21,6 mm tol 8,43: di pita Normal", letakPadaPita(21.6, 8.43, 20) < 20, String(letakPadaPita(21.6, 8.43, 20)));
cek("tepat di ambang prisma: tepat di batas pita", Math.abs(letakPadaPita(28.43, 8.43, 20) - 20) < 1e-9);
cek("menerus di batas", Math.abs(letakPadaPita(28.43 + 1e-9, 8.43, 20) - 20) < 1e-6);
cek("di atas ambang: digeser sebesar toleransi", Math.abs(letakPadaPita(40, 8.43, 20) - 31.57) < 1e-9);

// Pita tempat titik jatuh (menurut ambang site) selalu sama dengan status prisma
// (menurut ambang site + toleransi), untuk sembarang nilai dan toleransi.
let beda = 0;
for (const tol of [0, 2.17, 8.43, 19.7]) {
  const ambangPrisma = ambangDenganToleransi(SITE, tol);
  for (let mm = 0; mm <= 200; mm += 0.37) {
    if (statusPergeseran(letakPadaPita(mm, tol, 20), SITE) !== statusPergeseran(mm, ambangPrisma)) beda++;
  }
}
cek("pita titik = status prisma untuk 0–200 mm", beda === 0, `${beda} beda`);

console.log(gagal === 0 ? "\nSEMUA LULUS" : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
