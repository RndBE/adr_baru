/**
 * Ringkasan per jam: hanya status alarm resmi, plus pulih.
 * Jalankan: npx tsx src/lib/ringkasan-jam.test.ts
 */
import type { StatusLabel } from "./ambang";
import {
  jumlahAlarm,
  rekapAlarmJam,
  susunRingkasanAlarmJam,
  susunRingkasanTanpaRunning,
  tingkatAwalMundur,
  type BacaanRunning,
  type RunningJam,
  type TransisiTingkat,
} from "./ringkasan-jam";

let gagal = 0;
function cek(judul: string, dapat: unknown, harus: unknown) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harus);
  if (!ok) gagal++;
  console.log(`${ok ? "ok  " : "GAGAL"} ${judul}${ok ? "" : `\n      dapat ${JSON.stringify(dapat)}\n      harus ${JSON.stringify(harus)}`}`);
}

const nama: Record<string, string> = { P1: "DF1", P2: "DF2", P4: "DF5", P8: "DF8" };
const label = (id: string) => (nama[id] ? `${nama[id]} (${id})` : id);
const b = (idPrisma: string, mm: number | null): BacaanRunning => ({
  idPrisma,
  mm,
  batasWaspadaMm: 24,
  tingkat: mm === null ? null : mm < 24 ? "Normal" : "Waspada",
});
const jalan = (jam: string, bacaan: BacaanRunning[]): RunningJam => ({
  idLog: jam.replace(":", "") + "00",
  waktu: `2026-12-01 ${jam}:00`,
  bacaan,
});
const t = (idPrisma: string, jam: string, ke: StatusLabel): TransisiTingkat => ({ idPrisma, idLog: jam.replace(":", "") + "00", ke });

// 17.00–18.00, 6 running.
// DF1: lewat ambang 2 kali tidak beruntun, tidak pernah alarm -> Normal, tidak ditulis.
// DF2: alarm resmi di 17:21 (3 beruntun 17:01–17:21), pulih di 17:51.
// DF5: alarm resmi sejak 17:41, masih Waspada di akhir jam.
const running: RunningJam[] = [
  jalan("17:01", [b("P1", 30), b("P2", 26), b("P4", 10), b("P8", null)]),
  jalan("17:11", [b("P1", 12), b("P2", 27), b("P4", 11), b("P8", null)]),
  jalan("17:21", [b("P1", 31), b("P2", 29), b("P4", 25), b("P8", null)]),
  jalan("17:31", [b("P1", 10), b("P2", 28), b("P4", 26), b("P8", null)]),
  jalan("17:41", [b("P1", 11), b("P2", 12), b("P4", 31), b("P8", null)]),
  jalan("17:51", [b("P1", 12), b("P2", 11), b("P4", 30), b("P8", null)]),
];
const transisi = [t("P2", "17:21", "Waspada"), t("P4", "17:41", "Waspada"), t("P2", "17:51", "Normal")];
const rekap = rekapAlarmJam(running, ["P1", "P2", "P4", "P8"], new Map(), transisi);

cek("DF1 lewat ambang tanpa alarm: dihitung Normal", jumlahAlarm(rekap[0]), 0);
cek("DF2: Waspada 3 running 17.21–17.41", [rekap[1].perTingkat, rekap[1].awalAlarm, rekap[1].akhirAlarm], [{ Waspada: 3 }, "17.21", "17.41"]);
cek("DF2: maks hanya dari running alarm", rekap[1].maksMm, 29);
cek("DF2: pulih 17.51", [rekap[1].pulih, rekap[1].akhir], [["17.51"], "Normal"]);
cek("DF5: Waspada 2 running, masih Waspada", [rekap[2].perTingkat, rekap[2].akhir], [{ Waspada: 2 }, "Waspada"]);

const teks = susunRingkasanAlarmJam({
  namaSite: "Kolam BPP 1-4", jamMulai: "2026-12-01 17:00:00", jumlahRunning: 6, rekap, konfirmasiSesi: 3, konfirmasiPulihSesi: 2, label,
}) ?? "";
const baris = teks.split("\n");
cek("judul", baris[0], "*Ringkasan 17.00–18.00 · Kolam BPP 1-4*");
cek("tanggal + jumlah running", baris[1], "1 Des 2026 · 6 running");
cek("DF1 lewat ambang tanpa alarm ditulis aman", baris[3], "DF1 (P1)  6 dari 6 running (aman)");
cek("DF2 waspada lalu pulih", baris[4], "DF2 (P2)  3 waspada dari 6 running · maks 29 mm di jam 17.21–17.41, 17.51 pulih (aman)");
cek("DF5 masih waspada", baris[5], "DF5 (P4)  2 waspada dari 6 running · maks 31 mm di jam 17.41–17.51 (waspada)");
cek("DF8 tidak terbaca", baris[6], "DF8 (P8)  tidak terbaca di 6 running (aman)");
cek("kaki menyebut konfirmasi", baris[baris.length - 1].startsWith("Waspada/siaga/awas = alarm resmi (3 running beruntun"), true);
cek("kaki menyebut pulih", baris[baris.length - 1].includes("Pulih = 2 running beruntun di bawah ambang."), true);

// Alarm dari jam sebelumnya lalu pulih di running pertama: hanya baris pulih.
{
  const r = rekapAlarmJam(
    [jalan("18:01", [b("P2", 10)]), jalan("18:11", [b("P2", 9)])],
    ["P2"],
    new Map<string, StatusLabel>([["P2", "Waspada"]]),
    [t("P2", "18:01", "Normal")]
  );
  const s = susunRingkasanAlarmJam({ namaSite: "X", jamMulai: "2026-12-01 18:00:00", jumlahRunning: 2, rekap: r, konfirmasiSesi: 3, label }) ?? "";
  cek("pulih di running pertama", s.split("\n")[3], "DF2 (P2)  2 dari 2 running, 18.01 pulih (aman)");
}

// Alarm sepanjang jam (dari jam sebelumnya): tetap dilaporkan tiap jam.
{
  const r = rekapAlarmJam(
    [jalan("19:01", [b("P4", 30)]), jalan("19:11", [b("P4", 22)])],
    ["P4"],
    new Map<string, StatusLabel>([["P4", "Siaga"]]),
    []
  );
  cek("Siaga sepanjang jam", [r[0].perTingkat, r[0].akhir, r[0].maksMm], [{ Siaga: 2 }, "Siaga", 30]);
}

// Prisma nonaktif sepanjang jam disebut nonaktif.
{
  const r = rekapAlarmJam([jalan("21:01", [b("P2", 30)])], ["P1", "P2"], new Map<string, StatusLabel>([["P2", "Waspada"]]), []);
  const s = (susunRingkasanAlarmJam({ namaSite: "X", jamMulai: "2026-12-01 21:00:00", jumlahRunning: 1, rekap: r, konfirmasiSesi: 3, label }) ?? "").split("\n");
  cek("nonaktif", s[3], "DF1 (P1)  nonaktif");
  cek("turun ke waspada", rekapAlarmJam([jalan("22:01", [b("P2", 30)])], ["P2"], new Map<string, StatusLabel>([["P2", "Siaga"]]), [t("P2", "22:01", "Waspada")])[0].peristiwa, [{ jam: "22.01", dari: "Siaga", ke: "Waspada" }]);
}

// Jam yang tidak ada alarm resmi dan tidak ada pulih: tetap dikirim (3 Des 2026), ditandai semua aman.
{
  const r = rekapAlarmJam([jalan("02:01", [b("P1", 40)]), jalan("02:11", [b("P1", 3)])], ["P1"], new Map(), []);
  const s = susunRingkasanAlarmJam({ namaSite: "X", jamMulai: "2026-12-01 02:00:00", jumlahRunning: 2, rekap: r, konfirmasiSesi: 3, label }).split("\n");
  cek("tanpa alarm resmi: tetap dikirim", s[0], "*Ringkasan 02.00–03.00 · X*");
  cek("tanpa alarm resmi: semua aman", s[1], "1 Des 2026 · 2 running · semua aman");
  cek("tanpa alarm resmi: baris prisma", s[3], "DF1 (P1)  2 dari 2 running (aman)");
  cek("ada alarm: tanpa tanda semua aman", baris[1].includes("semua aman"), false);
}

// Jam tanpa running sama sekali.
cek(
  "tanpa running",
  susunRingkasanTanpaRunning({ namaSite: "Kolam BPP 1-4", jamMulai: "2026-12-02 11:00:00" }),
  "*Ringkasan 11.00–12.00 · Kolam BPP 1-4*\n2 Des 2026 · 0 running\n\nTidak ada running yang masuk di jam ini. Cek logger dan RTS."
);

// Naik ke Siaga di tengah jam: rincian per tingkat, tertinggi dulu.
{
  const r = rekapAlarmJam(
    [jalan("20:01", [b("P8", 30)]), jalan("20:11", [b("P8", 70)]), jalan("20:21", [b("P8", 72)])],
    ["P8"],
    new Map<string, StatusLabel>([["P8", "Waspada"]]),
    [t("P8", "20:11", "Siaga")]
  );
  const s = susunRingkasanAlarmJam({ namaSite: "X", jamMulai: "2026-12-01 20:00:00", jumlahRunning: 3, rekap: r, konfirmasiSesi: 3, label }) ?? "";
  cek(
    "naik level siaga",
    s.split("\n")[3],
    "DF8 (P8)  1 waspada, 2 siaga dari 3 running · maks 72 mm di jam 20.01–20.21, naik level siaga di jam 20.11 (siaga)"
  );
  cek("jam 23.00–00.00", (susunRingkasanAlarmJam({ namaSite: "X", jamMulai: "2026-12-01 23:00:00", jumlahRunning: 3, rekap: r, konfirmasiSesi: 3, label }) ?? "").split("\n")[0], "*Ringkasan 23.00–00.00 · X*");
}


// Tingkat awal dihitung mundur dari status sekarang (kasus 1 Des 2026: catatan
// Siaga DF6 dari 17 September basi, statusnya sekarang Normal).
{
  const sekarang = new Map<string, StatusLabel>([["P7", "Normal"], ["P2", "Waspada"], ["P8", "Normal"]]);
  const awal = tingkatAwalMundur(sekarang, [
    { idPrisma: "P8", dari: "Normal" }, // 09:01 Normal -> Waspada
    { idPrisma: "P8", dari: "Waspada" }, // 09:21 Waspada -> Normal
  ]);
  cek("tanpa perubahan sejak awal jam: status sekarang", awal.get("P7"), "Normal");
  cek("Waspada sepanjang jam", awal.get("P2"), "Waspada");
  cek("dua perubahan: dari yang paling awal", awal.get("P8"), "Normal");
  cek("prisma tanpa status: tidak ada (Normal)", awal.get("P9"), undefined);
}

console.log(gagal === 0 ? "\nSEMUA LULUS" : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
