/**
 * Grafik baterai Analisa Gabungan: angka dari DB dan titik grafik.
 * Jalankan: npx tsx src/lib/baterai-gabungan.test.ts
 */
import { angkaV, titikGrafikBaterai, type EmberBaterai } from "./baterai-gabungan";

let gagal = 0;
function cek(judul: string, dapat: unknown, harus: unknown) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harus);
  if (!ok) gagal++;
  console.log(`${ok ? "ok  " : "GAGAL"} ${judul}${ok ? "" : `\n      dapat ${JSON.stringify(dapat)}\n      harus ${JSON.stringify(harus)}`}`);
}

cek("float MySQL dibulatkan 2 desimal", angkaV(11.859999656677246), 11.86);
cek("string angka", angkaV("12.05"), 12.05);
cek("0 = tidak dikirim", angkaV(0), null);
cek("negatif = tidak sah", angkaV(-0.02), null);
cek("null", angkaV(null), null);

const e = (t: string, b: number | null): EmberBaterai => ({
  t,
  b,
  bmin: b === null ? null : b - 0.1,
  bmax: b === null ? null : b + 0.1,
  p: 9.47,
  pmin: 9.47,
  pmax: 9.47,
  n: 1,
});

{
  const t = titikGrafikBaterai([e("2026-12-02 10:10:00", 11.6), e("2026-12-02 10:11:00", 11.5), e("2026-12-02 10:12:00", 11.5)], "mentah");
  cek("menit beruntun: tanpa sisipan", t.length, 3);
  cek("ts dari jam dinding", t[0].ts, Date.parse("2026-12-02T10:10:00Z"));
  cek("pita min–maks", t[0].pita, [11.5, 11.7]);
}

{
  // Logger mati 10:13–13:11 (2 Des 2026): garis harus putus.
  const t = titikGrafikBaterai([e("2026-12-02 10:12:00", 11.5), e("2026-12-02 13:11:00", 11.9)], "mentah");
  cek("lubang panjang: satu titik kosong disisipkan", t.length, 3);
  cek("titik kosong semenit sesudah data terakhir", [t[1].ts, t[1].b, t[1].pita], [Date.parse("2026-12-02T10:13:00Z"), null, null]);
}

{
  const t = titikGrafikBaterai([e("2026-12-02 10:00:00", 11.5), e("2026-12-02 12:00:00", 11.6)], "jam");
  cek("per jam: satu jam bolong tidak memutus", t.length, 2);
  const u = titikGrafikBaterai([e("2026-12-02 10:00:00", 11.5), e("2026-12-02 14:00:00", 11.6)], "jam");
  cek("per jam: tiga jam bolong memutus", u.length, 3);
}

cek("ember tanpa bacaan sah: pita kosong", titikGrafikBaterai([e("2026-11-28 15:30:00", null)], "mentah")[0].pita, null);

console.log(gagal === 0 ? "\nSEMUA LULUS" : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
