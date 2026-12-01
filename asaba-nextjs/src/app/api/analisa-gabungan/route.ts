import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { cariAcuanR0 } from "@/lib/log-kontrol";
import { nfloat, rotateEN } from "@/lib/coordinates";
import { statusResmiPada } from "@/lib/status-resmi";
import { getSite } from "@/lib/sites";
import { toleransiMm } from "@/lib/akurasi-rts";
import { bacaAcuanSite } from "@/lib/acuan-prisma";
import { bacaR0Prisma } from "@/lib/r0-prisma";
import {
  bacaInterval,
  FORMAT_STEMPEL,
  resolusiInterval,
  type IntervalGabungan,
} from "@/lib/interval-gabungan";

/**
 * GET /api/analisa-gabungan
 *
 * Riwayat pergeseran BEBERAPA prisma satu site pada satu rentang waktu, untuk
 * halaman Analisa Gabungan.
 *
 * Bedanya dengan dua rute yang sudah ada, dan alasan rute ini perlu ada:
 *
 *   /api/deformasi terikat pada SATU sesi (`id_log`) dan riwayat hariannya
 *   hanya sepanjang tanggal sesi itu. Rentang bebas tidak bisa dimintanya.
 *
 *   /api/analisa melayani rentang bebas, tapi satu prisma satu kolom sensor per
 *   permintaan, dan mengembalikan koordinat UTM MENTAH — pemanggilnya harus
 *   menggabung tiga sumbu sendiri lalu memutar bingkainya (lihat
 *   components/monitoring/prism-history.ts). Untuk sepuluh prisma itu tiga
 *   puluh permintaan, dan tiga puluh kesempatan hasilnya tidak sinkron.
 *
 * Di sini pergeseran dihitung di server dengan aturan yang sama persis dengan
 * /api/deformasi — acuan R0 dari cariAcuanR0(), koreksi rotasi site, dan bacaan
 * gagal tembak disaring — lalu dikembalikan sudah dalam MILIMETER relatif
 * acuannya.
 *
 * Acuan tiap bacaan mengikuti penilaian alarm (evaluasi-siklus.ts): prisma yang
 * arah bidiknya diperbarui punya acuan baru (acuan_prisma) untuk running yang
 * dimulai SESUDAH sesi tembakan acuannya; running itu sendiri dan sebelumnya
 * tetap terhadap R0. Diminta 29 Nov 2026: DF5 kolam BPP sudah diberi acuan
 * baru 16:48 dan statusnya Normal 12,6 mm, tapi garisnya di halaman ini tetap
 * di atas karena masih diukur dari R0. Tiap titik membawa `acuan` (id
 * acuan_prisma, null = R0) supaya halaman tahu di mana acuannya berganti.
 *
 * Query params:
 * - site   : slug site (wajib)
 * - dari   : "YYYY-MM-DD HH:MM:SS" jam dinding WIB (wajib)
 * - sampai : idem (wajib)
 * - prisma : daftar id_prisma dipisah koma (opsional; bawaan seluruh prisma site)
 * - interval: auto | mentah | jam | hari (opsional; bawaan auto)
 */

/** Batas baris yang ditarik sekali jalan. */
const BATAS_BARIS = 20000;
/** Rentang lebih panjang dari ini ditolak, bukan dipotong diam-diam. */
const MAKS_HARI = 366;

const WAKTU = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const site = searchParams.get("site");
    const dari = searchParams.get("dari");
    const sampai = searchParams.get("sampai");
    const pilihan = (searchParams.get("prisma") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const intervalPilihan = bacaInterval(searchParams.get("interval"));
    if (intervalPilihan === null) {
      // Ditolak, bukan dijatuhkan ke "auto". Halaman yang salah eja
      // parameternya akan menerima rata-rata per jam sambil menampilkan tombol
      // "Data mentah" dalam keadaan aktif — salah yang tidak terlihat.
      return NextResponse.json(
        { success: false, error: "interval harus auto, mentah, jam, atau hari" },
        { status: 400 }
      );
    }

    if (!site || !dari || !sampai) {
      return NextResponse.json(
        { success: false, error: "Parameter site, dari, dan sampai wajib diisi" },
        { status: 400 }
      );
    }
    // Bentuknya dikunci, bukan diserahkan ke MySQL. Stempel yang tidak dikenali
    // akan diam-diam jadi rentang kosong, dan grafik kosong itu terbaca sebagai
    // "tidak ada pergeseran" — padahal artinya "pertanyaannya tidak terkirim".
    if (!WAKTU.test(dari) || !WAKTU.test(sampai)) {
      return NextResponse.json(
        { success: false, error: "dari/sampai harus berbentuk YYYY-MM-DD HH:MM:SS" },
        { status: 400 }
      );
    }
    if (dari >= sampai) {
      return NextResponse.json(
        { success: false, error: "dari harus lebih awal dari sampai" },
        { status: 400 }
      );
    }
    const rentangHari =
      (Date.parse(`${sampai.replace(" ", "T")}Z`) - Date.parse(`${dari.replace(" ", "T")}Z`)) /
      86400000;
    if (rentangHari > MAKS_HARI) {
      return NextResponse.json(
        { success: false, error: `Rentang maksimal ${MAKS_HARI} hari` },
        { status: 400 }
      );
    }

    const siteConfig = await getSite(site);

    // Prisma milik SITE ini. id_prisma cuma nomor slot yang dipakai ulang antar
    // site, jadi penyaringnya harus site + slot — bukan slot saja.
    const prismaSite = await prisma.$queryRaw<
      Array<{ id_prisma: string; nama_prisma: string; id_logger: number | null }>
    >`
      SELECT id_prisma, nama_prisma, id_logger
      FROM t_prisma WHERE site = ${site} ORDER BY id_prisma
    `;
    const dipilih = pilihan.length
      ? prismaSite.filter((p) => pilihan.includes(p.id_prisma))
      : prismaSite;

    // Mode yang berlaku ikut dikirim pada jawaban kosong juga: halaman
    // memakainya untuk memberi label sumbu waktu, dan "mentah" yang dikarang
    // di sini akan tampil sebagai pilihan aktif yang tidak pernah diminta.
    const rapat = resolusiInterval(intervalPilihan, rentangHari);

    if (dipilih.length === 0) {
      return NextResponse.json({
        success: true,
        data: kosong(site, siteConfig, dari, sampai, null, intervalPilihan, rapat),
      });
    }

    const idR0 = await cariAcuanR0(site);
    if (!idR0) {
      // Tanpa acuan tidak ada yang bisa disebut "pergeseran". Dikembalikan
      // sebagai keadaan yang dijelaskan, bukan galat — halaman perlu tahu
      // bedanya "belum ada acuan" dan "permintaannya gagal".
      return NextResponse.json({
        success: true,
        data: kosong(site, siteConfig, dari, sampai, null, intervalPilihan, rapat),
      });
    }
    const [logR0] = await prisma.$queryRaw<Array<{ datetime: Date | null }>>`
      SELECT datetime FROM log_kontrol WHERE id_log = ${idR0} LIMIT 1
    `;

    const slot = dipilih.map(() => "?").join(",");
    const idSlot = dipilih.map((p) => p.id_prisma);

    // ── Acuan R0 tiap prisma ──
    // Satu kueri untuk semua, bukan satu per prisma: pada sesi acuan yang sama
    // itu perjalanan bolak-balik yang sia-sia.
    const barisR0 = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT sensor1, sensor7, sensor8, sensor9, sensor10
       FROM rts WHERE id_kontrol = ? AND sensor1 IN (${slot})
       ORDER BY waktu ASC`,
      idR0,
      ...idSlot
    );

    const acuan = new Map<string, Acuan>();
    for (const b of barisR0) {
      const id = String(b.sensor1);
      if (acuan.has(id)) continue; // yang paling awal, sama dengan /api/deformasi
      const ref = keAcuan(b, siteConfig.rotation);
      if (ref) acuan.set(id, ref);
    }
    // R0 per prisma menggantikannya untuk seluruh riwayat prisma itu (aturan-r0-prisma.ts).
    for (const r of await bacaR0Prisma(site)) {
      if (!idSlot.includes(r.idPrisma)) continue;
      const ref = keAcuan(r.baris, siteConfig.rotation);
      if (ref) acuan.set(r.idPrisma, ref);
    }

    // ── Acuan baru per prisma (Perbarui arah bidik) ──
    // Hanya yang bisa berlaku di rentang ini: sesi tembakannya sebelum
    // `sampai`. Yang sebelum `dari` tetap ikut — running di awal rentang bisa
    // sudah diukur terhadapnya.
    const acuanBaru = (await bacaAcuanSite(site)).filter(
      (a) => idSlot.includes(a.idPrisma) && a.waktuSesi < sampai
    );
    const acuanBaruRef = new Map<number, Acuan>();
    for (const a of acuanBaru) {
      const ref = keAcuan(a.baris, siteConfig.rotation);
      if (ref) acuanBaruRef.set(a.id, ref);
    }

    // Acuan tiap baris dipilih di SQL dari jam mulai SESI-nya, bukan dari
    // stempel bacaannya, dengan aturan acuanUntuk() (aturan-acuan.ts): acuan
    // terbaru prisma itu yang sesi tembakannya lebih awal dari sesi bacaan.
    // WHEN diurutkan id menurun, jadi yang pertama cocok adalah yang terbaru.
    // Tanpa acuan baru kuerinya tetap seperti dulu, tanpa JOIN log_kontrol.
    const urutAcuan = [...acuanBaru].sort((a, b) => b.id - a.id);
    const kolomAcuan = urutAcuan.length
      ? `CASE ${urutAcuan.map(() => "WHEN r.sensor1 = ? AND s.datetime > ? THEN ?").join(" ")} ELSE 0 END`
      : "0";
    const argAcuan = urutAcuan.flatMap((a) => [a.idPrisma, a.waktuSesi, a.id]);
    const gabungSesi = urutAcuan.length ? "LEFT JOIN log_kontrol s ON s.id_log = r.id_kontrol" : "";

    // ── Pembacaan pada rentang ──
    // Bacaan gagal tembak ("000,00,00" → nol di MySQL) disaring di SQL, bukan
    // setelah dirata-rata: pada mode per jam, nol yang ikut dibagi menghasilkan
    // pecahan tepat sebesar jumlah bacaan sahnya. Aturan yang sama dengan
    // valid1 di /api/deformasi dan SAH di /api/analisa.
    const SAH = "AND NOT (r.sensor8+0 = 0 AND r.sensor9+0 = 0 AND r.sensor10+0 = 0)";
    const kondisiLogger = siteConfig.idLogger ? "AND r.code_logger = ?" : "";
    const argLogger = siteConfig.idLogger ? [siteConfig.idLogger] : [];

    // Satu bentuk kueri untuk ketiga mode; yang berbeda hanya seberapa kasar
    // stempelnya dibulatkan sebelum GROUP BY. Mode "mentah" pun ikut
    // dikelompokkan — pada ketelitian detik penuh, jadi pembacaan yang berbeda
    // tetap berdiri sendiri. Yang runtuh cuma baris kembar pada detik yang
    // SAMA untuk prisma yang sama, dan itu memang ada: 17 September 2026 P7
    // menulis 731 baris sementara prisma lain 279. Kembaran itu bukan sekadar
    // sampah; seriGabungan() menutup satu kelompok begitu sebuah prisma muncul
    // dua kali, jadi tiap running P7 terpecah jadi tiga baris grafik yang
    // semuanya "tidak lengkap".
    //
    // Acuan ikut dikelompokkan: satu jam (atau hari) yang memuat pergantian
    // acuan jadi dua kelompok, dan di bawah hanya yang mayoritas dipakai —
    // rata-rata koordinat dari dua acuan berbeda tidak punya arti.
    //
    // Stempelnya diformat di SQL, tidak dikembalikan sebagai DATETIME. Kolom
    // DATETIME diserahkan Prisma sebagai objek Date, dan String(Date)
    // merendernya menurut zona waktu SERVER — jam dindingnya jadi bergantung
    // pada mesin yang menjalankan.
    //
    // FORMAT_STEMPEL diinterpolasi ke SQL, bukan diikat sebagai parameter:
    // DATE_FORMAT butuh literal. Aman karena kuncinya sudah disempitkan
    // bacaInterval() jadi salah satu dari tiga nilai tetap — tidak ada teks
    // dari permintaan yang sampai ke sini. kolomAcuan pun hanya berisi `?`.
    const barisRentang = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT r.sensor1,
              DATE_FORMAT(r.waktu, '${FORMAT_STEMPEL[rapat]}') AS t,
              ${kolomAcuan} AS acuan,
              COUNT(*) AS jumlah,
              AVG(CAST(r.sensor8 AS DECIMAL(20,6))) AS e,
              AVG(CAST(r.sensor9 AS DECIMAL(20,6))) AS n,
              AVG(CAST(r.sensor10 AS DECIMAL(20,6))) AS z
       FROM rts r ${gabungSesi}
       WHERE r.sensor1 IN (${slot}) AND r.waktu >= ? AND r.waktu <= ? ${SAH} ${kondisiLogger}
       GROUP BY r.sensor1, t, acuan
       ORDER BY t ASC, acuan ASC
       LIMIT ${BATAS_BARIS}`,
      ...argAcuan,
      ...idSlot,
      dari,
      sampai,
      ...argLogger
    );

    type Titik = { t: string; dnMm: number; deMm: number; dzMm: number; acuan: number | null; jumlah: number };
    const titik = new Map<string, Titik[]>();
    for (const b of barisRentang) {
      const id = String(b.sensor1);
      const idAcuan = Number(b.acuan) || null;
      const a = idAcuan ? acuanBaruRef.get(idAcuan) : acuan.get(id);
      if (!a) continue;
      let N = nfloat(b.n);
      let E = nfloat(b.e);
      const Z = nfloat(b.z);
      if (N === 0 && E === 0 && Z === 0) continue;
      if (siteConfig.rotation) {
        const [rE, rN] = rotateEN(E, N, siteConfig.rotation);
        E = rE;
        N = rN;
      }
      const baru: Titik = {
        t: String(b.t),
        dnMm: (N - a.N) * 1000,
        deMm: (E - a.E) * 1000,
        dzMm: (Z - a.Z) * 1000,
        acuan: idAcuan,
        jumlah: Number(b.jumlah) || 1,
      };
      if (!titik.has(id)) titik.set(id, []);
      const daftar = titik.get(id)!;
      const akhir = daftar[daftar.length - 1];
      // Stempel sama, acuan berbeda — jam/hari tempat acuannya berganti. Tetap
      // satu titik per stempel (seriGabungan menutup running begitu prisma
      // muncul dua kali), dan titik itu memakai bacaan acuan yang MAYORITAS
      // saja (seri: yang lebih baru). Merata-ratakan keduanya menghasilkan
      // angka yang bukan jarak dari acuan mana pun: DF5 jam 16:00 tanggal 29
      // Nov 2026 = tiga bacaan ±51 mm dari R0 dan satu 12,6 mm dari acuan
      // baru, dirata-rata jadi 40,8 mm.
      if (akhir && akhir.t === baru.t) {
        if (baru.jumlah >= akhir.jumlah) daftar[daftar.length - 1] = baru;
      } else {
        daftar.push(baru);
      }
    }

    const tanpaAcuan: string[] = [];
    const tanpaBacaan: string[] = [];
    // Tingkat alarm resmi tiap prisma di akhir rentang (konfirmasi N running) —
    // warna titik prisma di halaman, lihat @/lib/status-resmi.
    const resmi = await statusResmiPada(site, sampai);
    const hasil = dipilih.map((p) => {
      const baruPrisma = acuanBaru
        .filter((a) => a.idPrisma === p.id_prisma && acuanBaruRef.has(a.id))
        .sort((a, b) => a.id - b.id);
      const adaAcuan = acuan.has(p.id_prisma) || baruPrisma.length > 0;
      const t = (titik.get(p.id_prisma) ?? []).map((x) => ({
        t: x.t,
        dnMm: x.dnMm,
        deMm: x.deMm,
        dzMm: x.dzMm,
        acuan: x.acuan,
      }));
      if (!adaAcuan) tanpaAcuan.push(p.nama_prisma || p.id_prisma);
      else if (t.length === 0) tanpaBacaan.push(p.nama_prisma || p.id_prisma);
      // Toleransi dari jarak miring acuan yang berlaku pada bacaan terakhir —
      // acuan yang sama yang dipakai alarm sekarang.
      const idAcuanAkhir = t[t.length - 1]?.acuan ?? null;
      const acuanAkhir = idAcuanAkhir ? acuanBaruRef.get(idAcuanAkhir) : acuan.get(p.id_prisma);
      return {
        id_prisma: p.id_prisma,
        nama_prisma: p.nama_prisma || p.id_prisma,
        acuan_sah: adaAcuan,
        // Ditambahkan ke ambang pergeseran site, sama dengan penilaian alarm
        // (evaluasi-siklus.ts) — supaya status dan garis ambang di halaman ini
        // tidak berbeda dari peringatan yang sebenarnya.
        toleransi_mm: acuanAkhir ? toleransiMm(acuanAkhir.jarakM, siteConfig.akurasiRts) : null,
        status_resmi: resmi.get(p.id_prisma) ?? "Normal",
        // Acuan baru prisma ini (urut lama ke baru) — halaman memakainya
        // untuk penanda di grafik dan titik nol basis "selama".
        acuan_baru: baruPrisma.map((a) => ({
          id: a.id,
          waktu_sesi: a.waktuSesi,
          waktu_tembakan: a.waktuTembakan,
          ditetapkan: a.ditetapkan,
          geser_diterima_mm: a.geserDiterimaMm,
        })),
        titik: t,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        ...kosong(site, siteConfig, dari, sampai, logR0?.datetime ?? null),
        r0: { id_log: idR0, waktu: logR0?.datetime ?? null },
        interval: rapat,
        interval_diminta: intervalPilihan,
        terpotong: barisRentang.length >= BATAS_BARIS,
        prisma: hasil,
        dibuang: { tanpa_acuan: tanpaAcuan, tanpa_bacaan: tanpaBacaan },
      },
    });
  } catch (error) {
    console.error("[GET /api/analisa-gabungan]", error);
    return NextResponse.json(
      { success: false, error: "Gagal menghitung analisa gabungan" },
      { status: 500 }
    );
  }
}

function kosong(
  slug: string,
  siteConfig: Awaited<ReturnType<typeof getSite>>,
  dari: string,
  sampai: string,
  waktuR0: Date | null,
  intervalDiminta: IntervalGabungan = "auto",
  rapat: ReturnType<typeof resolusiInterval> = "mentah"
) {
  return {
    site: {
      slug: siteConfig.slug || slug,
      nama: siteConfig.nama,
      badge_color: siteConfig.badgeColor,
      terkalibrasi: siteConfig.terkalibrasi,
      data_dummy: siteConfig.dataDummy,
      tidak_dikenal: siteConfig.tidakDikenal,
    },
    r0: waktuR0 ? { id_log: null, waktu: waktuR0 } : null,
    dari,
    sampai,
    interval: rapat,
    interval_diminta: intervalDiminta,
    terpotong: false,
    prisma: [] as Array<unknown>,
    dibuang: { tanpa_acuan: [] as string[], tanpa_bacaan: [] as string[] },
  };
}

/** `jarakM`: jarak miring tembakan acuan — dasar toleransi alat prisma ini. */
type Acuan = { N: number; E: number; Z: number; jarakM: number };

/**
 * Satu tembakan acuan (R0 atau acuan baru) dalam bingkai site.
 *
 * Null bila seluruh sumbunya nol: prisma itu tidak benar-benar terbidik pada
 * tembakan acuannya, dan memakainya akan menghasilkan pergeseran sebesar
 * koordinat UTM penuh.
 */
function keAcuan(
  b: { sensor7?: unknown; sensor8?: unknown; sensor9?: unknown; sensor10?: unknown },
  rotasi: Awaited<ReturnType<typeof getSite>>["rotation"]
): Acuan | null {
  // sensor8 = EASTING, sensor9 = NORTHING — kebalikan dari PROTOKOL_MQTT_ADR
  // bagian F, tapi sesuai isi tabelnya. Lihat catatan panjang di
  // /api/deformasi dan di CLAUDE.md: Easting UTM selalu 160.000-834.000,
  // jadi sensor9 yang bernilai ~9.748.000 tidak mungkin Easting.
  //
  // Besaran pergeseran tidak terpengaruh — hypot simetris — tapi SELURUH
  // keluaran arah halaman ini terpengaruh: bearing resultan, beda arah tiap
  // prisma, dan denah vektornya. Tertukar berarti kompasnya tercermin pada
  // diagonal timur laut, dan operator diberi tahu arah gerak yang salah.
  let E = nfloat(b.sensor8);
  let N = nfloat(b.sensor9);
  const Z = nfloat(b.sensor10);
  if (N === 0 && E === 0 && Z === 0) return null;
  if (rotasi) {
    const [rE, rN] = rotateEN(E, N, rotasi);
    E = rE;
    N = rN;
  }
  return { N, E, Z, jarakM: nfloat(b.sensor7) };
}
