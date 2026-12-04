/**
 * Pemeriksaan analisa gabungan beberapa prisma.
 * Jalankan: npx tsx src/components/monitoring/gabungan.test.ts
 *
 * Dua hal yang dijaga di sini, keduanya pernah jadi sumber layar yang
 * menyesatkan di aplikasi ini:
 *
 *   1. Prisma yang gagal ditembak tidak boleh ikut sebagai nol. Di tabel per
 *      prisma itu sudah diperbaiki (derive.test.ts); di sini kesalahan yang
 *      sama akan menarik rata-rata kelompok ke arah diam.
 *
 *   2. Vektor rata-rata sendirian bisa menipu. Dua prisma yang bergeser 30 mm
 *      ke arah berlawanan menghasilkan resultan nol — angka yang terbaca
 *      "tidak ada pergeseran" untuk site yang justru sedang terbelah.
 */
import {
  gabungkanPrisma,
  susunLabelGaris,
  kunciGaris,
  olahRentang,
  selisihArah,
  seriGabungan,
  siapkanGaris,
  TOLERANSI_RUNNING_MS,
  type PrismaRentang,
} from "./gabungan";
import type { AmbangSite } from "@/lib/ambang";
import type { PrismaRingkas } from "./derive";

let gagal = 0;
function cek(judul: string, dapat: unknown, harus: unknown) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harus);
  if (!ok) gagal++;
  console.log(`${ok ? "ok  " : "GAGAL"} ${judul}${ok ? "" : `\n      dapat ${JSON.stringify(dapat)}\n      harus ${JSON.stringify(harus)}`}`);
}
function dekat(judul: string, dapat: number | null, harus: number, toleransi = 1e-6) {
  const ok = dapat !== null && Math.abs(dapat - harus) <= toleransi;
  if (!ok) gagal++;
  console.log(`${ok ? "ok  " : "GAGAL"} ${judul}${ok ? "" : `\n      dapat ${dapat}\n      harus ${harus} (±${toleransi})`}`);
}

/** Prisma dengan pergeseran mendatar dx (timur) / dy (utara), mm. */
function prisma(
  nama: string,
  dxMm: number | null,
  dyMm: number | null,
  ubah: Partial<PrismaRingkas> = {}
): PrismaRingkas {
  const geserMm = dxMm !== null && dyMm !== null ? Math.hypot(dxMm, dyMm) : null;
  return {
    id: nama,
    nama,
    dxMm,
    dyMm,
    dzMm: 0,
    linierMm: geserMm,
    geserMm,
    bearing: null,
    arahTeks: null,
    lajuMmd: null,
    status: null,
    statusLaju: null,
    e: null,
    n: null,
    tertembak: true,
    ...ubah,
  };
}

// ── Satu blok bergerak utuh ─────────────────────────────────────────────────
{
  // Tiga prisma, semuanya 20 mm ke timur.
  const r = gabungkanPrisma([prisma("A", 20, 0), prisma("B", 20, 0), prisma("C", 20, 0)])!;
  cek("blok utuh: ketiganya dipakai", r.dipakai.length, 3);
  dekat("blok utuh: besar resultan = besar tiap prisma", r.vektorRata.besarMm, 20);
  dekat("blok utuh: arah timur", r.vektorRata.bearing, 90);
  dekat("blok utuh: keseragaman penuh", r.keseragaman, 1);
  cek("blok utuh: dibaca seragam", r.pola, "seragam");
  dekat("blok utuh: tidak ada simpangan arah", r.simpangArahDeg, 0);
  // Inti "blok bergerak utuh": tidak ada gerak relatif di dalam kelompok.
  dekat("blok utuh: pergeseran diferensial nol", r.diferensialMm, 0);
  dekat("blok utuh: sebarannya rapat", r.sebaran.sdMm, 0);
}

// ── Site yang terbelah: rata-rata nol, tapi prismanya bergerak jauh ─────────
{
  const r = gabungkanPrisma([prisma("A", 30, 0), prisma("B", -30, 0)])!;
  // Angka yang menipu kalau dibaca sendirian.
  dekat("terbelah: resultan nol", r.vektorRata.besarMm, 0);
  cek("terbelah: arah tidak dikarang", r.vektorRata.bearing, null);
  // Angka-angka yang membongkarnya.
  dekat("terbelah: keseragaman nol", r.keseragaman, 0);
  cek("terbelah: dibaca berpencar", r.pola, "berpencar");
  dekat("terbelah: pergeseran terbesar tetap 30 mm", r.sebaran.maksMm, 30);
  dekat("terbelah: diferensial 60 mm", r.diferensialMm, 60);
  cek("terbelah: simpangan arah tak terhingga → null", r.simpangArahDeg, null);
}

// ── Satu prisma bergerak sendirian ──────────────────────────────────────────
{
  // Pola khas tiang tersenggol: tetangganya diam, satu melompat.
  const r = gabungkanPrisma([prisma("A", 0, 0), prisma("B", 0, 0), prisma("C", 40, 0)])!;
  dekat("sendirian: keseragaman tetap penuh (yang lain nol, tidak melawan)", r.keseragaman, 1);
  // Yang membedakannya dari blok utuh: sebaran dan diferensialnya lebar.
  dekat("sendirian: median nol — kebanyakan prisma diam", r.sebaran.medianMm, 0);
  dekat("sendirian: maks 40 mm", r.sebaran.maksMm, 40);
  dekat("sendirian: diferensial 40 mm", r.diferensialMm, 40);
}

// ── Gagal ditembak tidak boleh ikut sebagai nol ─────────────────────────────
{
  const r = gabungkanPrisma([
    prisma("A", 20, 0),
    prisma("B", 20, 0),
    prisma("GAGAL", null, null, { tertembak: false, geserMm: null, linierMm: null }),
  ])!;
  cek("gagal tembak: tidak masuk hitungan", r.dipakai.length, 2);
  cek("gagal tembak: disebut namanya", r.diabaikan, ["GAGAL"]);
  // Kalau ia ikut sebagai (0,0), resultannya turun jadi 13,33 mm.
  dekat("gagal tembak: tidak menarik rata-rata ke arah diam", r.vektorRata.besarMm, 20);
}

// ── Tidak ada yang bisa dihitung ────────────────────────────────────────────
{
  const r = gabungkanPrisma([prisma("X", null, null, { tertembak: false })]);
  cek("semua gagal: null, bukan angka nol", r, null);
  cek("pilihan kosong: null", gabungkanPrisma([]), null);
}

// ── Seluruh kelompok benar-benar diam ───────────────────────────────────────
{
  const r = gabungkanPrisma([prisma("A", 0, 0), prisma("B", 0, 0)])!;
  cek("diam: keseragaman tidak dikarang", r.keseragaman, null);
  cek("diam: polanya diam", r.pola, "diam");
}

// ── Selisih arah tiap prisma terhadap arah kelompok ─────────────────────────
{
  const r = gabungkanPrisma([prisma("A", 0, 10), prisma("B", 10, 0)])!;
  // Resultan (5,5) → timur laut, 45°.
  dekat("selisih arah: resultan 45°", r.vektorRata.bearing, 45);
  dekat("selisih arah: prisma utara −45°", selisihArah({ dxMm: 0, dyMm: 10 }, r.vektorRata), -45);
  dekat("selisih arah: prisma timur +45°", selisihArah({ dxMm: 10, dyMm: 0 }, r.vektorRata), 45);
  cek(
    "selisih arah: prisma diam tidak punya arah",
    selisihArah({ dxMm: 0, dyMm: 0 }, r.vektorRata),
    null
  );
}

// ── Status kelompok mengikuti yang terburuk ─────────────────────────────────
{
  const r = gabungkanPrisma([
    prisma("A", 1, 0, { status: "Normal", lajuMmd: 2 }),
    prisma("B", 1, 0, { status: "Siaga", lajuMmd: 8 }),
    prisma("C", 1, 0, { status: "Waspada", lajuMmd: null }),
  ])!;
  cek("status kelompok: terburuk", r.status, "Siaga");
  cek("status kelompok: cacahnya", r.hitunganStatus, { Normal: 1, Siaga: 1, Waspada: 1 });
  // Prisma tanpa angka laju tidak boleh dihitung sebagai laju nol.
  dekat("laju rata-rata: hanya dari yang punya angka", r.lajuRataMmd, 5);
  dekat("laju tertinggi", r.lajuMaksMmd, 8);
}

// ── Riwayat harian: pengelompokan per running ───────────────────────────────
{
  // Dua running. Di dalam satu running tiap prisma dibidik pada detik berbeda,
  // jadi stempel waktunya tidak pernah sama persis.
  const s = seriGabungan([
    { id: "A", nama: "A", seri: [{ t: "2026-09-17 08:00:10", mm: 10 }, { t: "2026-09-17 10:00:05", mm: 12 }] },
    { id: "B", nama: "B", seri: [{ t: "2026-09-17 08:02:40", mm: 20 }, { t: "2026-09-17 10:03:00", mm: 24 }] },
  ]);
  cek("riwayat: dua running, bukan empat titik", s.baris.length, 2);
  cek("riwayat: kunci dari indeks, bukan nama", s.prisma.map((p) => p.kunci), ["p0", "p1"]);
  cek("riwayat: kedua prisma masuk baris pertama", [s.baris[0].p0, s.baris[0].p1], [10, 20]);
  cek("riwayat: running lengkap ditandai", s.baris.every((b) => b.lengkap), true);
  dekat("riwayat: rata-rata running pertama", s.baris[0].rata as number, 15);
}

// ── Running yang tidak lengkap dilaporkan ───────────────────────────────────
{
  const s = seriGabungan([
    { id: "A", nama: "A", seri: [{ t: "2026-09-17 08:00:10", mm: 10 }, { t: "2026-09-17 10:00:05", mm: 12 }] },
    { id: "B", nama: "B", seri: [{ t: "2026-09-17 08:02:40", mm: 20 }] },
  ]);
  cek("tidak lengkap: dihitung", s.tidakLengkap, 1);
  cek("tidak lengkap: prisma yang hilang jadi null, bukan nol", s.baris[1].p1, null);
  // Rata-rata running kedua hanya dari prisma yang terbaca — dan karena itulah
  // `lengkap` ikut dikembalikan, supaya lompatannya bisa diterangkan di layar.
  dekat("tidak lengkap: rata-rata dari yang terbaca saja", s.baris[1].rata as number, 12);
  cek("tidak lengkap: barisnya ditandai", s.baris[1].lengkap, false);
}

// ── Prisma yang muncul dua kali menutup kelompok ────────────────────────────
{
  // Jeda hanya 3 menit — di bawah toleransi — tapi prisma A muncul lagi, dan
  // itu hanya mungkin kalau running berikutnya sudah dimulai.
  const s = seriGabungan([
    { id: "A", nama: "A", seri: [{ t: "2026-09-17 08:00:00", mm: 10 }, { t: "2026-09-17 08:03:00", mm: 11 }] },
  ]);
  cek("prisma berulang: dipecah jadi dua running", s.baris.length, 2);
  cek("toleransi tetap batas atas", TOLERANSI_RUNNING_MS, 600000);
}

// ── Bacaan tak terbaca tidak menyelinap ke grafik ───────────────────────────
{
  const s = seriGabungan([
    { id: "A", nama: "A", seri: [{ t: "bukan tanggal", mm: 10 }, { t: "2026-09-17 08:00:00", mm: "x" }] },
  ]);
  cek("stempel/nilai rusak dibuang, bukan jadi titik nol", s.baris.length, 0);
}

// ── Rentang waktu: dua basis membaca data yang sama ─────────────────────────

const AMBANG_R: AmbangSite = {
  geser: { normalMax: 35, waspadaMax: 80, siagaMax: 150 },
  laju: { waspadaMin: 40, siagaMin: 80, awasMin: 120 },
};

// Satu prisma yang sudah 100 mm dari R0 di awal jendela, lalu bergerak 12 mm
// lagi ke timur selama 6 jam. Dua pertanyaan berbeda atas data yang sama.
const RENTANG = [
  {
    id_prisma: "P1",
    nama_prisma: "DF_1",
    acuan_sah: true,
    titik: [
      { t: "2026-09-17 06:00:00", dnMm: 0, deMm: 100, dzMm: 0 },
      { t: "2026-09-17 09:00:00", dnMm: 0, deMm: 106, dzMm: 0 },
      { t: "2026-09-17 12:00:00", dnMm: 0, deMm: 112, dzMm: 0 },
    ],
  },
];

{
  const { ringkas, seri } = olahRentang(RENTANG, "akhir", AMBANG_R);
  dekat("basis akhir: pergeseran dari R0", ringkas[0].geserMm, 112);
  // 112 mm: di atas ambang waspada 80, di bawah awas 150.
  cek("basis akhir: dinilai dengan ambang pergeseran", ringkas[0].status, "Siaga");
  cek("basis akhir: grafik mengukur dari R0", seri[0].seri.map((t) => t.mm), [100, 106, 112]);
}

{
  const { ringkas, seri } = olahRentang(RENTANG, "selama", AMBANG_R);
  dekat("basis selama: gerak dalam jendela saja", ringkas[0].geserMm, 12);
  // Inti pemisahan ini: 12 mm dalam 6 jam TIDAK boleh disebut "Normal" hanya
  // karena di bawah 35 mm — ambang itu untuk pergeseran total dari R0.
  cek("basis selama: TIDAK dinilai dengan ambang pergeseran", ringkas[0].status, null);
  cek("basis selama: grafik mengukur dari awal rentang", seri[0].seri.map((t) => t.mm), [0, 6, 12]);
}

{
  // 12 mm dalam 6 jam = 48 mm/hari → lewat ambang laju Waspada (40).
  const { ringkas } = olahRentang(RENTANG, "akhir", AMBANG_R);
  dekat("laju dari lama rentang sebenarnya, bukan 24 jam", ringkas[0].lajuMmd, 48);
  cek("laju dinilai dengan ambang laju", ringkas[0].statusLaju, "Waspada");
}

{
  // Toleransi alat ikut ambang, sama dengan penilaian alarm: DF7 Kolam BPP
  // (924 m, toleransi 13,8 mm) di 29,1 mm masih Normal terhadap ambang 20 mm.
  const ambang20: AmbangSite = { ...AMBANG_R, geser: { normalMax: 20, waspadaMax: 60, siagaMax: 150 } };
  const df7 = (tol: number | undefined) =>
    olahRentang(
      [{ id_prisma: "P6", nama_prisma: "DF7", acuan_sah: true, toleransi_mm: tol, titik: [{ t: "2026-11-28 15:00:00", dnMm: 0, deMm: 29.1, dzMm: 0 }] }],
      "akhir",
      ambang20
    ).ringkas[0];
  cek("dengan toleransi 13,8: 29,1 mm Normal", df7(13.8).status, "Normal");
  cek("toleransi dibawa ke ringkasan", df7(13.8).toleransiMm, 13.8);
  cek("tanpa toleransi (data lama): 29,1 mm Waspada", df7(undefined).status, "Waspada");
}

{
  // Prisma tanpa bacaan di jendela, dan prisma tanpa acuan R0 yang sah.
  const { ringkas } = olahRentang(
    [
      { id_prisma: "P8", nama_prisma: "BS_1", acuan_sah: false, titik: [] },
      { id_prisma: "P9", nama_prisma: "DF_9", acuan_sah: true, titik: [] },
    ],
    "akhir",
    AMBANG_R
  );
  cek("tanpa acuan: ditandai tidak tertembak", ringkas[0].tertembak, false);
  cek("tanpa bacaan: ditandai tidak tertembak", ringkas[1].tertembak, false);
  // Keduanya tetap terdaftar supaya namanya bisa disebut di layar.
  cek("keduanya tetap terdaftar", ringkas.map((r) => r.nama), ["BS_1", "DF_9"]);
  cek("tidak dikarang jadi nol", [ringkas[0].geserMm, ringkas[1].geserMm], [null, null]);
}

{
  // Acuan baru di tengah rentang — DF5 (P4) kolam BPP, 29 Nov 2026, angka
  // sungguhan (mm, relatif acuannya seperti dikirim API). Tembakan 16:42:42
  // (sesi 16:41:17) jadi acuan baru #10; sesi itu sendiri dan sebelumnya
  // terhadap R0, sesi 16:51:30 dan sesudahnya terhadap acuan baru.
  const df5: PrismaRentang = {
    id_prisma: "P4",
    nama_prisma: "DF5",
    acuan_sah: true,
    acuan_baru: [{ id: 10, waktu_tembakan: "2026-11-29 16:42:42", geser_diterima_mm: 43.146 }],
    titik: [
      { t: "2026-11-29 14:02:42", deMm: -18.7, dnMm: 30.9, dzMm: 0, acuan: null },
      { t: "2026-11-29 16:22:56", deMm: 52.7, dnMm: -15.0, dzMm: 0, acuan: null },
      { t: "2026-11-29 16:42:42", deMm: 43.1, dnMm: -2.0, dzMm: 0, acuan: null },
      { t: "2026-11-29 16:52:55", deMm: 7.4, dnMm: -10.2, dzMm: 0, acuan: 10 },
      { t: "2026-11-29 17:02:47", deMm: 10.4, dnMm: -14.7, dzMm: 0, acuan: 10 },
    ],
  };
  const bulat = (s: { mm: number }[]) => s.map((x) => Math.round(x.mm * 10) / 10);

  const ak = olahRentang([df5], "akhir", AMBANG_R);
  cek("akhir: sebelum acuan baru terhadap R0, sesudahnya terhadap acuan baru", bulat(ak.seri[0].seri), [36.1, 54.8, 43.1, 12.6, 18]);
  cek("akhir: angka utama = jarak dari acuan baru, seperti alarm", Math.round(ak.ringkas[0].geserMm! * 10) / 10, 18);
  cek(
    "acuan baru dilaporkan, berganti di dalam rentang",
    ak.acuanBaru.map((a) => [a.idPrisma, a.idAcuan, a.gantiDiRentang, a.geserDiterimaMm]),
    [["P4", 10, true, 43.146]]
  );
  cek("titik seri membawa acuannya", ak.seri[0].seri.map((x) => x.acuan), [null, null, null, 10, 10]);

  const sl = olahRentang([df5], "selama", AMBANG_R);
  cek(
    "selama: dari titik pertama sampai acuan baru, sesudahnya dari acuan baru",
    bulat(sl.seri[0].seri),
    [0, 84.9, 70, 12.6, 18]
  );
  cek("selama: angka utama dari acuan baru", Math.round(sl.ringkas[0].geserMm! * 10) / 10, 18);
  // Laju selebar rentang (14:02 -> 17:02) tanpa 43 mm yang diterima:
  // |(10,4; -14,7) - (-18,7; 30,9)| = 54,1 mm dalam 3 jam. Bukan 18 mm dalam
  // 20 menit sejak acuan (1.300 mm/hari dari derau alat).
  cek("laju selebar rentang, tanpa pergeseran yang diterima", Math.round(sl.ringkas[0].lajuMmd!), 433);
  cek("laju sama pada kedua basis", Math.round(ak.ringkas[0].lajuMmd!), 433);

  // Acuan baru yang ditetapkan SEBELUM rentang: tidak ada penanda, gerak
  // "selama" tetap dari titik pertama.
  const sebelum = olahRentang(
    [{ ...df5, titik: df5.titik!.slice(3) }],
    "selama",
    AMBANG_R
  );
  cek("acuan dari sebelum rentang: bukan pergantian", sebelum.acuanBaru.map((a) => a.gantiDiRentang), [false]);
  cek("acuan dari sebelum rentang: selama dari titik pertama", bulat(sebelum.seri[0].seri), [0, 5.4]);
}

{
  // Garis grafik: celah panjang dan pergantian acuan putus-putus, celah
  // pendek tetap utuh, nilai asli tidak disentuh.
  const t = (m: number) => `2026-11-29 ${14 + Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:00`;
  const seri = seriGabungan([
    {
      id: "P4",
      nama: "DF5",
      // Tidak terbaca di running 2 dan 3, acuan berganti di running 6.
      seri: [
        ...[0, 1, 4, 5].map((i) => ({ t: t(i * 15), mm: i, acuan: null as number | null })),
        { t: t(90), mm: 1, acuan: 10 },
      ],
    },
    { id: "P1", nama: "DF1", seri: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ t: t(i * 15), mm: 2 })) },
    { id: "P2", nama: "DF2", seri: [0, 1, 3, 4, 5, 6].map((i) => ({ t: t(i * 15), mm: i })) },
  ]);
  const g = siapkanGaris(seri);
  const ambil = (kunci: string) => g.map((b) => (typeof b[kunci] === "number" ? Math.round((b[kunci] as number) * 100) / 100 : null));
  const k0 = kunciGaris("p0");
  cek("DF5 potongan pertama utuh", ambil(k0.utuhA), [0, 1, null, null, null, null, 1]);
  cek("DF5 sesudah hilang 2 running: potongan berikutnya", ambil(k0.utuhB), [null, null, null, null, 4, 5, null]);
  cek("DF5 putus-putus di celah panjang dan pergantian acuan", ambil(k0.putus), [null, 1, 2, 3, 4, 5, 1]);
  cek("nilai asli tidak diisi interpolasi", g.map((b) => b.p0), [0, 1, null, null, 4, 5, 1]);
  const k1 = kunciGaris("p1");
  cek("DF1 terbaca semua: utuh, tanpa putus-putus", [ambil(k1.utuhA).every((v) => v === 2), ambil(k1.putus).every((v) => v === null)], [true, true]);
  const k2 = kunciGaris("p2");
  cek("DF2 hilang 1 running: disambung utuh", ambil(k2.utuhA), [0, 1, 2, 3, 4, 5, 6]);
  cek("DF2 hilang 1 running: tanpa putus-putus", ambil(k2.putus).every((v) => v === null), true);

  // Satu prisma terpilih yang hilang dua jam: tidak ada baris di celah itu,
  // jadi yang memutus adalah jedanya (> 3 x jarak running biasa) — untuk
  // garis prisma DAN garis rata-rata yang berhimpit dengannya.
  const sendiri = siapkanGaris(
    seriGabungan([
      { id: "P4", nama: "DF5", seri: [0, 10, 20, 30, 140, 150].map((m) => ({ t: t(m), mm: m / 10 })) },
    ])
  );
  const ambilS = (kunci: string) => sendiri.map((b) => (typeof b[kunci] === "number" ? (b[kunci] as number) : null));
  cek("jeda dua jam: prisma putus-putus", ambilS(kunciGaris("p0").putus), [null, null, null, 3, 14, null]);
  cek("jeda dua jam: rata-rata putus-putus juga", ambilS(kunciGaris("rata").putus), [null, null, null, 3, 14, null]);
  cek("rata-rata utuh di luar celah", ambilS(kunciGaris("rata").utuhA), [0, 1, 2, 3, null, null]);
  // Rata-rata putus-putus juga di baris tempat acuan prisma berganti.
  const kR = kunciGaris("rata");
  cek("rata-rata putus-putus saat acuan DF5 berganti", ambil(kR.putus).slice(5), [g[5].rata, g[6].rata]);
}

// ── Label garis Waspada per prisma: yang berhimpit ditulis satu baris ──────
{
  // Piksel: 100 & 106 rapat (satu baris), 130 cukup jauh (baris sendiri),
  // 140 hanya 10 px dari 130 (ikut baris 130). Urutan masukan sengaja acak.
  const g = [
    { k: "DF3", yPx: 130 },
    { k: "DF1", yPx: 100 },
    { k: "BS1", yPx: 140 },
    { k: "DF2", yPx: 106 },
  ];
  const b = susunLabelGaris(g, 13);
  cek("label rapat jadi satu baris, urut dari atas", b.map((x) => x.isi.map((i) => i.k)), [["DF1", "DF2"], ["DF3", "BS1"]]);
  cek("label tepat di atas garis teratas kelompoknya", b.map((x) => x.yLabel), [96, 126]);
  cek("garis di luar domain (NaN) dilewati", susunLabelGaris([{ yPx: NaN }, { yPx: 5 }], 13).length, 1);
  cek("tanpa garis, tanpa label", susunLabelGaris([], 13), []);
}

{
  // Data uji lokal 4 Des 2026: P1 di 45,0 px, P10 57,5, P9 58,0 (P10 dan P9
  // sama-sama 22,9 mm). Diukur ke garis pembuka, P9 terpisah dari P10 yang
  // berhimpit dengannya; diukur ke garis terdekat, ketiganya satu baris.
  const b = susunLabelGaris([{ k: "P1", yPx: 44.96 }, { k: "P10", yPx: 57.52 }, { k: "P9", yPx: 57.99 }], 13);
  cek("garis berhimpit tidak terpisah ke dua baris", b.map((x) => x.isi.map((i) => i.k)), [["P1", "P10", "P9"]]);
}

{
  // Garis teratas di dekat tepi atas grafik: labelnya terdorong ke batas atas,
  // dan baris berikutnya ikut terdorong supaya tidak tertimpa (P3 23,9 px,
  // P1 45,0 px, batas atas 22 px).
  const b = susunLabelGaris([{ k: "P3", yPx: 23.9 }, { k: "P1", yPx: 30 }, { k: "P10", yPx: 45 }], 13, 22);
  cek("dua garis teratas satu baris", b.map((x) => x.isi.length), [2, 1]);
  cek("label teratas tidak keluar batas atas", b[0].yLabel, 22);
  cek("baris berikutnya sedikitnya 13 px di bawahnya", b[1].yLabel - b[0].yLabel >= 13, true);
}

// ── Bacaan tak wajar: salah tembak, bukan gerakan ──────────────────────────
//
// 4 Des 2026 09:46, BS1 kolam BPP: jarak miringnya tetap 30,0 m tapi
// koordinatnya 53,4 m dari acuan — alat menembak ke arah lain. Jalur alarm
// membuangnya ("melebihi batas wajar 1,5 m, diperlakukan sebagai tidak
// terbaca") dan tingkat BS1 tetap Normal, sementara grafik menggambarnya
// penuh: sumbu Y melar ke 60.000 mm dan gerak nyata 0–50 mm rata jadi satu
// garis di dasar grafik. Satu salah tembak menghapus seluruh isi layar.
{
  const bs1: PrismaRentang = {
    id_prisma: "P10",
    nama_prisma: "BS1",
    acuan_sah: true,
    titik: [
      { t: "2026-12-04 09:06:00", dnMm: 3, deMm: 4, dzMm: 0 },
      { t: "2026-12-04 09:46:00", dnMm: -51323.2, deMm: -14684.1, dzMm: 8500 },
      { t: "2026-12-04 10:06:00", dnMm: 6, deMm: 8, dzMm: 0 },
    ],
  };
  const o = olahRentang([bs1], "akhir", AMBANG_R);
  cek("batas = 10x ambang Awas, sama dengan alarm", o.batasTakWajarMm, 1500);
  cek("bacaan 53 m tidak jadi titik grafik", o.seri[0].seri.map((t) => t.mm), [5, 10]);
  cek("yang dibuang dilaporkan, bukan hilang diam-diam", o.takWajar.length, 1);
  cek("yang dibuang menyebut prisma dan besarnya", [o.takWajar[0].nama, Math.round(o.takWajar[0].mm)], ["BS1", 53383]);
  // Angka utamanya kembali ke bacaan terakhir yang sah, bukan ke lompatannya.
  dekat("pergeseran akhir dari bacaan sah terakhir", o.ringkas[0].geserMm, 10);
  cek("prisma tetap terbaca selama ada bacaan sah lain", o.ringkas[0].tertembak, true);
}

{
  // Seluruh bacaan prisma tak wajar = prisma itu tidak terbaca, persis seperti
  // gagal ditembak. Nol bukan jawabannya: "tidak diketahui", bukan "diam".
  const o = olahRentang(
    [{ id_prisma: "P10", nama_prisma: "BS1", acuan_sah: true, titik: [{ t: "2026-12-04 09:46:00", dnMm: -51323.2, deMm: -14684.1, dzMm: 0 }] }],
    "akhir",
    AMBANG_R
  );
  cek("semua bacaan tak wajar: prisma jadi tidak terbaca", [o.ringkas[0].tertembak, o.ringkas[0].geserMm], [false, null]);
  cek("dan tetap dilaporkan sebagai bacaan dibuang", o.takWajar.length, 1);
}

{
  // Bacaan besar yang MASIH di bawah batas tidak boleh ikut tersaring: 120 mm
  // itu Siaga sungguhan, justru yang paling perlu terlihat.
  const o = olahRentang(
    [{ id_prisma: "P1", nama_prisma: "DF1", acuan_sah: true, titik: [{ t: "2026-12-04 09:06:00", dnMm: 0, deMm: 120, dzMm: 0 }] }],
    "akhir",
    AMBANG_R
  );
  cek("pergeseran sungguhan tidak ikut tersaring", [o.takWajar.length, o.ringkas[0].status], [0, "Siaga"]);
}

{
  // Status resmi dari server (1 Des 2026): titik prisma mengikuti tingkat alarm.
  const resmi = [{ ...RENTANG[0], status_resmi: "Waspada" }];
  cek("status resmi: basis akhir memakai tingkat alarm", olahRentang(resmi, "akhir", AMBANG_R).ringkas[0].status, "Waspada");
  cek("status resmi: basis selama tetap tanpa status", olahRentang(resmi, "selama", AMBANG_R).ringkas[0].status, null);
}

console.log(gagal === 0 ? "\nSEMUA LULUS" : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
