/**
 * Prisma dinonaktifkan sementara.
 * Jalankan: npx tsx src/lib/aturan-prisma-nonaktif.test.ts
 */
import {
  akhirNonaktif,
  berlakuPada,
  nonaktifPada,
  teksDinonaktifkan,
  teksSingkatNonaktif,
  validasiNonaktif,
  type Nonaktif,
} from "./aturan-prisma-nonaktif";

let gagal = 0;
function cek(judul: string, dapat: unknown, harus: unknown) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harus);
  if (!ok) gagal++;
  console.log(`${ok ? "ok  " : "GAGAL"} ${judul}${ok ? "" : `\n      dapat ${JSON.stringify(dapat)}\n      harus ${JSON.stringify(harus)}`}`);
}

const df5: Nonaktif = {
  id: 1, idPrisma: "P4", mulai: "2026-11-29 10:00:00", sampai: "2026-11-29 12:00:00",
  alasan: "Tertutup alat berat", oleh: "Budi", diakhiri: null, diakhiriOleh: null,
};

cek("sebelum mulai: tidak berlaku", berlakuPada(df5, "2026-11-29 09:59:59"), false);
cek("tepat mulai: berlaku", berlakuPada(df5, "2026-11-29 10:00:00"), true);
cek("di tengah: berlaku", berlakuPada(df5, "2026-11-29 11:20:00"), true);
cek("tepat sampai: sudah aktif lagi", berlakuPada(df5, "2026-11-29 12:00:00"), false);

const diakhiri = { ...df5, diakhiri: "2026-11-29 10:45:00", diakhiriOleh: "Andi" };
cek("diakhiri lebih cepat: akhir = diakhiri", akhirNonaktif(diakhiri), "2026-11-29 10:45:00");
cek("sesudah diakhiri: tidak berlaku", berlakuPada(diakhiri, "2026-11-29 11:00:00"), false);
cek("diakhiri sesudah sampai: akhir tetap sampai", akhirNonaktif({ ...df5, diakhiri: "2026-11-29 13:00:00" }), "2026-11-29 12:00:00");

const peta = nonaktifPada([df5, { ...df5, id: 2, idPrisma: "P8", mulai: "2026-11-29 11:00:00" }, { ...df5, id: 3, alasan: "Diperpanjang", sampai: "2026-11-29 14:00:00" }], "2026-11-29 11:30:00");
cek("peta: dua prisma", [...peta.keys()].sort(), ["P4", "P8"]);
cek("peta: tumpang-tindih ambil yang terbaru", peta.get("P4")?.alasan, "Diperpanjang");

cek("validasi: 120 menit + alasan lolos", validasiNonaktif({ menit: 120, alasan: "Alat berat" }), null);
cek("validasi: lebih dari 24 jam ditolak", validasiNonaktif({ menit: 24 * 60 + 1, alasan: "x y z" }) !== null, true);
cek("validasi: alasan kosong ditolak", validasiNonaktif({ menit: 60, alasan: "  " }), "Alasan wajib diisi");

cek("teks singkat", teksSingkatNonaktif(df5), "nonaktif s.d. 29 Nov 12:00");
cek(
  "kabar nonaktif baris 2",
  teksDinonaktifkan({ namaSite: "Kolam BPP 1-4", label: "DF5 (P4)", sampai: df5.sampai, alasan: df5.alasan, oleh: "Budi" }).split("\n")[1],
  "DF5 (P4) dinonaktifkan oleh Budi sampai 29 Nov 12:00: Tertutup alat berat."
);

console.log(gagal === 0 ? "\nSEMUA LULUS" : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
