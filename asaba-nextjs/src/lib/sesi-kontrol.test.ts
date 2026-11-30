/**
 * Pemeriksaan keputusan sesi. Jalankan: npx tsx src/lib/sesi-kontrol.test.ts
 *
 * Ada karena jalur ini hanya dilewati saat perangkat sungguhan menjalankan
 * siklus — tidak bisa dicoba dari layar, dan kalau salah, salahnya muncul
 * sebagai riwayat yang diam-diam berhenti bertambah. Kasus pertama di bawah
 * adalah keadaan nyata yang memicu keluhan: sesi 101109 dibuka 21 November 2025
 * dan masih menampung baris pengukuran bertanggal 26 Agustus 2026.
 */
import { awalSiklus, bolehAdopsiSesi, langkahKontrol, pilihSiteSesi, putaranBaru, paketTerlambat, BATAS_ADOPSI_SESI_MS, BATAS_MULAI_TERTUNDA_MS } from "./sesi-kontrol";

let gagal = 0;
function cek(judul: string, dapat: unknown, harus: unknown) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harus);
  if (!ok) gagal++;
  console.log(`${ok ? "ok  " : "GAGAL"} ${judul}${ok ? "" : `\n      dapat ${JSON.stringify(dapat)}\n      harus ${JSON.stringify(harus)}`}`);
}

// ── awalSiklus ───────────────────────────────────────────────────────────────
cek("0 -> 1 = siklus mulai", awalSiklus("1", "0"), true);
cek("1 -> 1 = sedang berjalan, bukan awal", awalSiklus("1", "1"), false);
cek("1 -> 0 = selesai", awalSiklus("0", "1"), false);
cek("0 -> 0 = diam", awalSiklus("0", "0"), false);
// temp_rts.sensor16 kolom FLOAT: driver bisa mengembalikan angka, bukan string.
cek("angka dari kolom float", awalSiklus(1, 0), true);
cek("float 1.0 dibaca sebagai 1", awalSiklus("1.0", "0"), true);
// Payload pertama logger ini: belum ada baris temp_rts sama sekali.
cek("belum ada payload sebelumnya", awalSiklus("1", undefined), true);
cek("belum ada payload, sensor16 mati", awalSiklus("0", undefined), false);

// ── bolehAdopsiSesi ──────────────────────────────────────────────────────────
cek("sesi kosong & baru dibuat -> diadopsi", bolehAdopsiSesi({ kosong: true, umurMs: 30_000 }), true);
// Inti bug-nya: sesi lama yang SUDAH berisi hasil tidak boleh menampung siklus
// baru. Ini yang membuat sembilan bulan pengukuran menumpuk di sesi 101109.
cek("sesi sudah berisi hasil -> sesi baru", bolehAdopsiSesi({ kosong: false, umurMs: 30_000 }), false);
cek("sesi kosong tapi basi -> sesi baru", bolehAdopsiSesi({ kosong: true, umurMs: BATAS_ADOPSI_SESI_MS + 1 }), false);
cek("tepat di batas -> masih diadopsi", bolehAdopsiSesi({ kosong: true, umurMs: BATAS_ADOPSI_SESI_MS }), true);
// Jam logger beberapa menit lebih maju dari server: selisihnya negatif, dan itu
// bukan alasan memecah satu pengukuran jadi dua sesi.
cek("jam logger sedikit maju -> tetap diadopsi", bolehAdopsiSesi({ kosong: true, umurMs: -120_000 }), true);
cek("tidak ada sesi sama sekali", bolehAdopsiSesi(null), false);
cek("waktu sesi tidak terbaca", bolehAdopsiSesi({ kosong: true, umurMs: null }), false);

// ── pilihSiteSesi ────────────────────────────────────────────────────────────
// 30002 melayani dua site; yang menentukan adalah site tempat operator terakhir
// bekerja, karena target yang direkam instrumen berasal dari Prism Config site itu.
cek("dua site, ikut sesi terakhir", pilihSiteSesi(["ccp", "viewpoint"], "viewpoint"), "viewpoint");
cek("satu site, tanpa sesi terakhir", pilihSiteSesi(["politeknik-pu"], null), "politeknik-pu");
cek("satu site, sesi terakhir cocok", pilihSiteSesi(["politeknik-pu"], "politeknik-pu"), "politeknik-pu");
// Logger dipindah di Master Data: site sesi lama bukan lagi urusan logger ini.
cek("sesi terakhir sudah pindah logger", pilihSiteSesi(["politeknik-pu"], "ccp"), "politeknik-pu");
// Dua site dan tidak satu pun cocok: memilih salah satunya = melempar koin,
// jadi yang dipakai tetap jejak terakhir apa adanya.
cek("dua site, tidak ada yang cocok", pilihSiteSesi(["ccp", "viewpoint"], "politeknik-pu"), "politeknik-pu");
// t_site belum dikalibrasi (id_logger kosong) — jejak terakhir masih lebih baik
// daripada tidak mencatat site sama sekali.
cek("logger tak punya site terdaftar", pilihSiteSesi([], "ccp"), "ccp");
cek("tidak ada petunjuk apa pun", pilihSiteSesi([], null), null);

// ── langkahKontrol ──────────────────────────────────────────────────────────
// Urutan nyata Jadwal running 23 Nov 2026 15:30: Mulai dikirim 15:30:01
// (status=1, manual=1), laporan menit 15:30:00 tiba sesudahnya dengan
// sensor16 = 0, lalu instrumen mulai 15:30:26.
const L = (o: Partial<Parameters<typeof langkahKontrol>[0]>) =>
  langkahKontrol({
    status: 0,
    statusManual: 0,
    sensor16Dilaporkan: true,
    sensor16: "0",
    sensor16Sebelumnya: "0",
    umurMulaiMs: 0,
    ...o,
  });
cek("Mulai diminta, laporan menit sensor16=0 BUKAN selesai", L({ status: "1", statusManual: "1", umurMulaiMs: 5_000 }), "tetap");
cek("Mulai diminta, instrumen mulai", L({ status: "1", statusManual: "1", sensor16: "1" }), "mulai-terkonfirmasi");
cek("siklus berjalan", L({ statusManual: "1", sensor16: "1", sensor16Sebelumnya: "1" }), "tetap");
cek("tepi turun sungguhan = selesai", L({ statusManual: "1", sensor16: "0", sensor16Sebelumnya: "1" }), "selesai");
cek("tepi turun, sebelumnya angka float", L({ statusManual: 1, sensor16: "0", sensor16Sebelumnya: 1 }), "selesai");
cek("manual=1 tapi sensor16 sudah 0 sebelumnya: tidak dinilai dua kali", L({ statusManual: "1", sensor16: "0", sensor16Sebelumnya: "0" }), "tetap");
cek("siklus dimulai logger sendiri", L({ sensor16: "1" }), "mulai-sendiri");
cek("diam", L({}), "tetap");
cek("payload tanpa sensor16 tidak mengubah apa pun", L({ statusManual: "1", sensor16Dilaporkan: false, sensor16Sebelumnya: "1" }), "tetap");
cek("Mulai tidak pernah dijalankan instrumen > 10 menit = batal", L({ status: "1", statusManual: "1", umurMulaiMs: BATAS_MULAI_TERTUNDA_MS + 1 }), "batal");
cek("Mulai tertunda 10 menit pas belum batal", L({ status: "1", statusManual: "1", umurMulaiMs: BATAS_MULAI_TERTUNDA_MS }), "tetap");
cek("umur Mulai tidak diketahui: tidak dibatalkan", L({ status: "1", statusManual: "1", umurMulaiMs: null }), "tetap");

// ── putaranBaru ──────────────────────────────────────────────────────────────
// Urutan nyata sesi 155122 (29 Nov 2026): putaran berikutnya langsung mulai
// dari P1 sesudah P10, sensor16 tetap 1.
const P = (...n: number[]) => n.map((i) => `P${i}`);
cek("P1 sesudah P10, P1 sudah ditembak = putaran baru", putaranBaru("P1", P(1, 2, 3, 4, 5, 6, 7, 8, 9, 10)), true);
cek("P2 di tengah putaran = bukan", putaranBaru("P2", P(1)), false);
cek("salinan tembakan yang sama = bukan", putaranBaru("P10", P(1, 2, 3, 4, 5, 6, 7, 8, 9, 10)), false);
cek("sesi kosong = bukan", putaranBaru("P1", []), false);
cek("putaran terhenti di P5 lalu mulai lagi = putaran baru", putaranBaru("P1", P(1, 2, 3, 4, 5)), true);
// bsSlot [9,10]: 9,10,1,…,8,9,10 lalu 9,10,1,… putaran berikutnya.
cek("bsSlot: P1 sesudah backsight pembuka = bukan", putaranBaru("P1", P(9, 10)), false);
cek("bsSlot: backsight penutup P9 sesudah P8 = bukan", putaranBaru("P9", P(9, 10, 1, 2, 3, 4, 5, 6, 7, 8)), false);
cek("bsSlot: backsight penutup P10 sesudah P9 = bukan", putaranBaru("P10", P(9, 10, 1, 2, 3, 4, 5, 6, 7, 8, 9)), false);
cek("bsSlot: P9 sesudah P10 penutup = putaran baru", putaranBaru("P9", P(9, 10, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10)), true);
cek("slot bukan Pn = bukan", putaranBaru("BS1", ["BS1", "P2"]), false);
cek("huruf kecil dan spasi tetap dikenali", putaranBaru(" p1", ["P1", "P2"]), true);

// ── paketTerlambat ───────────────────────────────────────────────────────────
// 30 Nov 2026 13:01: laporan menit 13:01:00 tiba sesudah P1 13:01:26.
const ms = (w: string) => Date.parse(w.replace(" ", "T") + "Z");
cek("laporan menit lebih tua 26 detik = terlambat", paketTerlambat(ms("2026-11-30 13:01:00"), ms("2026-11-30 13:01:26")), true);
cek("paket lebih baru = bukan", paketTerlambat(ms("2026-11-30 13:02:00"), ms("2026-11-30 13:01:26")), false);
cek("jam sama = bukan", paketTerlambat(ms("2026-11-30 13:01:26"), ms("2026-11-30 13:01:26")), false);
cek("mundur > 10 menit (jam logger di-reset) = bukan", paketTerlambat(ms("2026-11-30 12:00:00"), ms("2026-11-30 13:01:26")), false);
cek("tanpa paket sebelumnya = bukan", paketTerlambat(ms("2026-11-30 13:01:00"), null), false);

console.log(gagal === 0 ? "\nSEMUA LULUS" : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
