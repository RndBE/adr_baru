/**
 * Pemeriksaan teks dan jadwal pesan WhatsApp tahap 3. Jalankan: npx tsx src/lib/laporan-wa.test.ts
 */
import assert from "node:assert/strict";
import {
  angka,
  awalRentang,
  bacaDaftarJam,
  bedaSetelanSite,
  bertanda,
  laporanJatuhTempo,
  masalahPerangkat,
  teksKesehatanAlat,
  teksPerubahanSetelan,
  teksRingkasanGeotek,
  teksRingkasanHarian,
  teksTembakanGagal,
  trenPergeseran,
  validasiDaftarJam,
  type DataAlat,
} from "./laporan-wa";

// ── Angka ──
assert.equal(angka(1440), "1.440");
assert.equal(angka(4.83, 1), "4,8");
assert.equal(angka(-0), "0");
assert.equal(bertanda(3), "+3");
assert.equal(bertanda(-2.4), "−2");
assert.equal(bertanda(0.2), "0", "dibulatkan nol: tanpa tanda");
assert.equal(bertanda(4.83, 1), "+4,8");

// ── Jadwal ──
assert.deepEqual(bacaDaftarJam("18:00, 06:00,06:00"), ["06:00", "18:00"]);
assert.deepEqual(bacaDaftarJam(""), []);
assert.equal(validasiDaftarJam("06:00,18:00", "x"), null);
assert.equal(validasiDaftarJam("", "x"), null, "kosong = mati");
assert.notEqual(validasiDaftarJam("6:00", "x"), null);
assert.notEqual(validasiDaftarJam("24:00", "x"), null);

assert.deepEqual(laporanJatuhTempo("2026-11-30 05:59:30", ["06:00", "18:00"]), [], "belum jamnya");
assert.deepEqual(laporanJatuhTempo("2026-11-30 06:00:10", ["06:00", "18:00"]), ["2026-11-30 06:00:00"]);
assert.deepEqual(laporanJatuhTempo("2026-11-30 06:59:59", ["06:00"]), ["2026-11-30 06:00:00"], "masih dalam jendela 60 menit");
assert.deepEqual(laporanJatuhTempo("2026-11-30 07:00:00", ["06:00"]), [], "lewat jendela");
assert.deepEqual(laporanJatuhTempo("2026-11-30 07:05:00", []), [], "mati");

assert.equal(awalRentang("2026-11-30 06:00:00", ["06:00", "18:00"]), "2026-11-29 18:00:00");
assert.equal(awalRentang("2026-11-30 18:00:00", ["06:00", "18:00"]), "2026-11-30 06:00:00");
assert.equal(awalRentang("2026-11-30 07:00:00", ["07:00"]), "2026-11-29 07:00:00", "satu jam = 24 jam ke belakang");
assert.equal(awalRentang("2026-12-01 07:00:00", ["07:00"]), "2026-11-30 07:00:00", "ganti bulan");

// ── Tembakan gagal ──
assert.equal(teksTembakanGagal({ namaSite: "Kolam BPP 1-4", waktu: "2026-11-30 04:31:44", gagal: [], jumlahPrisma: 10 }), null, "running lancar tidak dikirim");
assert.equal(
  teksTembakanGagal({
    namaSite: "Kolam BPP 1-4",
    waktu: "2026-11-30 04:31:44",
    gagal: [
      { label: "DF7 (P6)", beruntun: 2 },
      { label: "DF5 (P4)", beruntun: 1 },
    ],
    jumlahPrisma: 10,
  }),
  "*[Tembakan gagal] Kolam BPP 1-4 · running 30 Nov 04:31*\n2 dari 10 prisma: DF7 (P6) tidak terbaca (2× berturut) · DF5 (P4) tidak terbaca"
);

// ── Perubahan setelan ──
assert.deepEqual(
  bedaSetelanSite(
    { geser_normal_max: "20", geser_waspada_max: 60, pengingat_awas_menit: 15, gangguan_menit: 30, jam_ringkasan_geotek: "06:00,18:00", siaga_awas_langsung: true },
    { geser_normal_max: 25, geser_waspada_max: "60", pengingat_awas_menit: 0, gangguan_menit: null, jam_ringkasan_geotek: "06:00,18:00", siaga_awas_langsung: false }
  ),
  ["Ambang Waspada mulai: 20 mm → 25 mm", "Siaga/Awas langsung: ya → tidak", "Pengingat Awas: 15 menit → mati", "Pemantauan terganggu: 30 menit → mati"],
  "angka sama beda tipe tidak dihitung berubah"
);
assert.deepEqual(bedaSetelanSite({ batas_baterai_v: "11.8" }, { batas_baterai_v: 11.5 }), ["Batas baterai rendah: 11,8 V → 11,5 V"]);
assert.deepEqual(bedaSetelanSite({ nama: "A" }, { nama: "B" }), [], "kolom di luar daftar tidak dikabarkan");
assert.equal(teksPerubahanSetelan({ namaSite: "Kolam BPP 1-4", waktu: "2026-11-30 09:12:00", oleh: "X", apa: [] }), null);
assert.equal(
  teksPerubahanSetelan({ namaSite: "Kolam BPP 1-4", waktu: "2026-11-30 09:12:00", oleh: "PT CMI", apa: ["Target DF9 (P11) ditambahkan"] }),
  "*[Perubahan setelan] Kolam BPP 1-4 · 30 Nov 09:12*\nOleh PT CMI:\n- Target DF9 (P11) ditambahkan"
);

// ── Tren pergeseran ──
{
  const jam = 3600_000;
  assert.equal(trenPergeseran([{ ms: 0, mm: 1 }]), null, "satu bacaan");
  assert.equal(trenPergeseran([{ ms: 0, mm: 1 }, { ms: 30 * 60_000, mm: 5 }]), null, "kurang dari 1 jam");
  const lurus = trenPergeseran([0, 6, 12].map((h) => ({ ms: h * jam, mm: 2 + h / 6 })));
  assert.ok(lurus && Math.abs(lurus.lajuMmHari - 4) < 1e-9 && Math.abs(lurus.deltaMm - 2) < 1e-9, "garis lurus: 4 mm/hari, +2 mm");
  // Derau di kedua ujung tidak meledakkan laju: rata, ujungnya 3 lalu 13.
  const derau = trenPergeseran([3, 8, 8, 8, 8, 8, 8, 8, 8, 13].map((mm, i) => ({ ms: (i * 12 * jam) / 9, mm })));
  assert.ok(derau && Math.abs(derau.lajuMmHari) < 12, "tren jauh di bawah dua ujung (+20 mm/hari)");
}

// ── Ringkasan geotek ──
const geotek = teksRingkasanGeotek({
  namaSite: "Kolam BPP 1-4",
  mulai: "2026-11-29 18:00:00",
  akhir: "2026-11-30 06:00:00",
  jumlahRunning: 70,
  persenBerhasil: 86.4,
  prisma: [
    { label: "DF1 (P1)", mmAkhir: 4.2, deltaMm: 1.1, lajuMmHari: 1.04, status: "Normal", batasWaspadaMm: 22.2, running: 70 },
    { label: "DF5 (P4)", mmAkhir: 21, deltaMm: 3, lajuMmHari: 4.83, status: "Normal", batasWaspadaMm: 28.4, running: 70 },
    { label: "DF7 (P6)", mmAkhir: null, deltaMm: null, lajuMmHari: null, status: "Normal", batasWaspadaMm: 26.9, running: 5 },
    { label: "DF8 (P8)", mmAkhir: null, deltaMm: null, lajuMmHari: null, status: "Normal", batasWaspadaMm: null, running: 0, nonaktif: true },
  ],
  kejadian: [{ tingkat: "Waspada", label: "DF7 (P6)", mulai: "2026-11-30 02:15:00", pulih: "2026-11-30 02:35:00", hasil: "palsu", penyebab: "RTS goyang" }],
  acuanR0: "sesi 091531 · sejak 24 Nov 09:15",
  r0Prisma: "R0 sendiri: DF5 (P4) running 30 Nov 08:01",
}).split("\n");
assert.equal(geotek[0], "*[Ringkasan Geoteknik] Kolam BPP 1-4 · 29 Nov 18:00 → 30 Nov 06:00*");
assert.equal(geotek[1], "Running 70 · tembakan berhasil 86%");
assert.ok(geotek.includes("DF1 (P1): 4 mm · +1 mm · +1,0 mm/hari · Normal"));
assert.ok(geotek.includes("DF5 (P4): 21 mm · +3 mm · +4,8 mm/hari · Normal ⚠ 74% ambang Waspada"), "≥70% ambang ditandai");
assert.ok(geotek.includes("DF7 (P6): tidak terbaca 5 running · Normal"));
assert.ok(geotek.includes("DF8 (P8): nonaktif"));
assert.ok(geotek.includes("Kejadian: Waspada DF7 (P6) 02:15 → pulih 02:35 · Palsu (RTS goyang)"));
assert.ok(geotek.includes("Acuan R0: sesi 091531 · sejak 24 Nov 09:15"));
assert.equal(geotek[geotek.length - 1], "R0 sendiri: DF5 (P4) running 30 Nov 08:01", "R0 per prisma di bawah Acuan R0");
const kosong = teksRingkasanGeotek({
  namaSite: "S", mulai: "2026-11-29 18:00:00", akhir: "2026-11-30 06:00:00",
  jumlahRunning: 0, persenBerhasil: null, prisma: [], kejadian: [], acuanR0: null,
});
assert.equal(kosong.split("\n")[1], "Tidak ada running dalam 12 jam ini.", "rentang tanpa running tetap dikabarkan");

// ── Kesehatan alat dan ringkasan harian ──
const alat: DataAlat = {
  idLogger: "30002",
  menitData: 1411,
  menitRentang: 1440,
  baterai: [11.62, 12.1],
  powerRts: null,
  suhu: [27.2, 38.6],
  kelembapan: [45.5, 80.1],
  restart: 0,
  sdBukanSatu: 0,
  tiltX: [-0.0255, -0.0238],
  tiltY: [-0.0387, -0.038],
};
const sehat = teksKesehatanAlat({
  namaSite: "Kolam BPP 1-4",
  mulai: "2026-11-29 07:00:00",
  akhir: "2026-11-30 07:00:00",
  alat,
  berhasil: [{ label: "DF1 (P1)", persen: 100 }, { label: "DF8 (P8)", persen: 61.2 }, { label: "BS1 (P10)", persen: null }],
}).split("\n");
assert.equal(sehat[0], "*[Kesehatan alat] Kolam BPP 1-4 · 29 Nov 07:00 → 30 Nov 07:00*");
assert.equal(sehat[1], "Data logger 30002: 1.411/1.440 menit (98%)");
assert.equal(sehat[2], "Baterai logger 11,6–12,1 V · suhu 27–39 °C · kelembapan 46–80 %", "Power RTS 0 V tidak ditulis");
assert.equal(sehat[3], "Restart logger: 0× · SD card: normal");
assert.equal(sehat[4], "Kemiringan X −0,026 s/d −0,024 · Y −0,039 s/d −0,038");
assert.equal(sehat[5], "Tembakan berhasil: DF1 (P1) 100% · DF8 (P8) 61% · BS1 (P10) —");

assert.deepEqual(masalahPerangkat(alat, 11.8), ["baterai rendah 11,6 V"]);
assert.deepEqual(masalahPerangkat({ ...alat, baterai: [11.9, 12.1] }, 11.8), [], "normal");
assert.deepEqual(
  masalahPerangkat({ ...alat, baterai: [12, 12], menitData: 1200, restart: 2, sdBukanSatu: 3 }, 11.8),
  ["data logger 83%", "logger restart 2×", "status SD card berubah"]
);

assert.equal(
  teksRingkasanHarian({
    namaSite: "Kolam BPP 1-4",
    akhir: "2026-11-30 07:00:00",
    tingkatSite: "Normal",
    jumlahRunning: 120,
    persenBerhasil: 86,
    persenData: 98,
    kejadianBaru: 1,
    verifikasiBenar: 0,
    verifikasiPalsu: 1,
    masalah: [],
  }),
  [
    "*[Ringkasan Harian] Kolam BPP 1-4 · 30 Nov*",
    "Status site: AMAN",
    "Sistem aktif 98% · 120 running · tembakan berhasil 86%",
    "Peringatan: 1 baru · 0 diverifikasi benar · 1 diverifikasi palsu",
    "Perangkat: normal",
  ].join("\n")
);

console.log("laporan-wa.test.ts: semua lolos");
