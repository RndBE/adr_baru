import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { cariAcuanR0 } from "@/lib/log-kontrol";
import { acuanBerlaku } from "@/lib/acuan-prisma";
import { bacaR0Prisma, petaR0Prisma } from "@/lib/r0-prisma";
import { Prisma } from "@prisma/client";
import { nfloat, fmt, rotateEN, arah8ID, utm2ll } from "@/lib/coordinates";
import {
  getSite,
  statusPergeseran,
  statusKecepatan,
  type SiteConfig,
} from "@/lib/sites";
import { bacaSudut, sudutKosong } from "@/lib/koreksi-azimut";
import { cekOrientasiBs, pesanCekBs } from "@/lib/orientasi-bs";
import { toleransiMm } from "@/lib/akurasi-rts";
import { nonaktifPadaSite } from "@/lib/prisma-nonaktif";
import { akhirNonaktif, teksSingkatNonaktif } from "@/lib/aturan-prisma-nonaktif";

/** Tembakan dengan sudut dan jarak sah — syarat dipakai cek orientasi BS. */
function tembakanSah(row: Record<string, unknown>): boolean {
  const sd = Number(String(row.sensor7 ?? "").replace(",", "."));
  return !sudutKosong(row.sensor5) && Number.isFinite(sd) && sd > 0;
}

/**
 * Peringatan yang harus terlihat operator, ikut di response dan bukan hanya di
 * log server.
 *
 * "Belum dikalibrasi" DIHAPUS dari daftar ini. Kalibrasi tidak pernah masuk
 * perhitungan: pergeseran adalah selisih dua baris `rts` terhadap sesi acuan
 * R0, sementara `site.rts` cuma dikembalikan sebagai `posisi_rts` untuk marker
 * peta di bawah. Pesannya menyatakan "nilai pergeseran belum bisa dianggap
 * sahih" atas angka yang sebenarnya sah.
 */
function buildPeringatan(site: SiteConfig): string[] {
  const pesan: string[] = [];
  if (site.tidakDikenal) {
    pesan.push(
      `Site "${site.slug}" belum terdaftar di Master Data → Site. ` +
        `Perhitungan memakai ambang default paling ketat dan tanpa koreksi rotasi.`
    );
  } else if (site.dataDummy) {
    // Field-nya lengkap, tapi isinya nilai contoh — tanpa peringatan ini
    // angkanya akan terlihat sama meyakinkannya dengan site yang benar-benar disurvei.
    pesan.push(
      `Site "${site.nama}" memakai DATA CONTOH. Koordinat referensi dan ambang ` +
        `bahayanya belum berasal dari survei, jadi angka pergeseran di sini hanya ` +
        `untuk demo dan tidak boleh dipakai mengambil keputusan.`
    );
  }
  return pesan;
}

/**
 * GET /api/deformasi?id_log=XXXX
 * Calculate deformation data for a specific log_kontrol entry.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const idLog = searchParams.get("id_log");

    if (!idLog) {
      return NextResponse.json(
        { success: false, error: "id_log parameter is required" },
        { status: 400 }
      );
    }

    // Get the log entry
    const log = await prisma.logKontrol.findUnique({
      where: { id_log: idLog },
    });

    if (!log) {
      return NextResponse.json(
        { success: false, error: "id_log tidak ditemukan" },
        { status: 404 }
      );
    }

    const site = log.site || "unknown";
    const datetime = log.datetime?.toISOString() || new Date().toISOString();
    const siteConfig = await getSite(site);
    // null bila site belum dikalibrasi — jangan diganti 0, karena 0 terlihat
    // seperti koordinat sah dan menghasilkan pergeseran raksasa yang palsu.
    const lokasiRts = siteConfig.rts;

    // Acuan (R0) lewat cariAcuanR0 — aturan yang sama dipakai guard penghapusan
    // sesi, supaya yang dilindungi persis yang dipakai menghitung di sini.
    const firstLogId = (await cariAcuanR0(site)) || idLog;
    // Prisma yang arah bidiknya diperbarui diukur terhadap acuan barunya di
    // sesi-sesi sesudah tembakan acuan itu — sama dengan evaluasi-siklus.ts,
    // supaya angka di layar cocok dengan status alarm dan pesan WhatsApp.
    const acuanPrisma = await acuanBerlaku(site, idLog);
    // R0 per prisma menggantikan tembakan di sesi R0 site (aturan-r0-prisma.ts).
    const r0Prisma = petaR0Prisma(await bacaR0Prisma(site));
    const [logR0] = await prisma.$queryRaw<Array<{ waktu: string }>>`
      SELECT DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS waktu FROM log_kontrol WHERE id_log = ${firstLogId} LIMIT 1
    `;
    // Prisma yang dinonaktifkan sementara pada waktu sesi ini: tidak dinilai.
    const nonaktif = await nonaktifPadaSite(site, datetime.slice(0, 19).replace("T", " "));

    // Get daily logs
    const dt = log.datetime;
    const dailyLogs = await prisma.$queryRaw<Array<{id_log: string}>>`
      SELECT id_log FROM log_kontrol 
      WHERE site = ${site} 
      AND DATE(datetime) = DATE(${dt})
    `;
    const dailyLogIds = dailyLogs.map(l => l.id_log);

    // Prisma milik SITE ini. Sebelumnya diambil per logger dengan menelusuri
    // semua logger di t_prisma, padahal satu logger bisa melayani lebih dari
    // satu site — jadi prisma site lain ikut terbawa dan baru tersaring secara
    // kebetulan karena tidak punya baris `rts` di sesi ini.
    const prisms = await prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT p.*
      FROM t_prisma p
      WHERE p.site = ${site}
      ORDER BY p.id_prisma
    `;

    const dataPengukuran: Array<Record<string, unknown>> = [];
    const haBsAcuan = new Map<string, number>();
    const haBsSesi = new Map<string, number>();
    const namaBs = new Map<string, string>();

    {
      for (const p of prisms) {
        const idPrisma = p.id_prisma as string;
        if (!idPrisma) continue;
        const idLogger = Number(p.id_logger);

        // Current measurement
        const cekTembak = await prisma.$queryRaw<Array<Record<string, unknown>>>`
          SELECT * FROM rts 
          WHERE id_kontrol = ${idLog} AND sensor1 = ${idPrisma}
          LIMIT 1
        `;

        // Baseline measurement: acuan baru prisma ini bila ada, lalu R0
        // prisma itu sendiri, selain itu R0 site.
        const acuanBaru = acuanPrisma.get(idPrisma);
        const r0Sendiri = r0Prisma.get(idPrisma);
        const idRtsAcuan = acuanBaru?.idRts ?? r0Sendiri?.idRts;
        const firstData = idRtsAcuan
          ? await prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT * FROM rts WHERE id = ${idRtsAcuan} LIMIT 1`
          : await prisma.$queryRaw<Array<Record<string, unknown>>>`
          SELECT * FROM rts 
          WHERE id_kontrol = ${firstLogId} AND sensor1 = ${idPrisma}
          ORDER BY waktu ASC LIMIT 1
        `;

        // Tanpa acuan tidak ada yang bisa dibandingkan: prisma ini belum pernah
        // terukur sama sekali, jadi tetap dilewati.
        if (!firstData?.[0]) continue;

        // Prisma yang TIDAK mengirim satu baris pun di sesi ini dulu ikut
        // dibuang di sini. Akibatnya layar bercerita lain dari pesan WhatsApp:
        // siklus 30 Nov 2026 15:42 kolam_bpp menampilkan 6 prisma di tabel,
        // sementara pesannya menyebut sepuluh - sembilan di antaranya "tidak
        // terbaca". Prisma yang lenyap dari daftar terbaca sebagai "datanya
        // hilang", padahal justru itu yang paling perlu dilihat: prismanya
        // dibidik dan tidak ketemu, atau alat tidak sempat menembaknya.
        //
        // Barisnya dibuat dengan koordinat nol - bentuk yang sama persis dengan
        // tembakan gagal yang memang mengirim 000,00,00. Jadi valid1, peta,
        // ekspor Excel dan visualisasi 3D tidak menemui keadaan baru: ketiganya
        // sudah menyaring triplet nol sejak awal. `ada_kiriman` di bawah yang
        // memisahkan "mengirim nol" dari "tidak mengirim apa-apa".
        const adaKiriman = Boolean(cekTembak?.[0]);
        const current: Record<string, unknown> = cekTembak?.[0] ?? {
          sensor1: idPrisma,
          sensor3: (p.nama_prisma as string) ?? "",
          sensor5: "",
          sensor6: "",
          sensor7: "",
          sensor8: "0",
          sensor9: "0",
          sensor10: "0",
          waktu: null,
        };
        const baseline = firstData[0];

        // Backsight: HA-nya dikumpulkan untuk cek orientasi alat (di bawah).
        if (p.jenis === "bs" && tembakanSah(current) && tembakanSah(baseline)) {
          haBsAcuan.set(idPrisma, bacaSudut(baseline.sensor5) as number);
          haBsSesi.set(idPrisma, bacaSudut(current.sensor5) as number);
          namaBs.set(idPrisma, String(p.nama_prisma ?? idPrisma));
        }

        // sensor8 = EASTING, sensor9 = NORTHING — kebalikan dari
        // PROTOKOL_MQTT_ADR bagian F, dan kebalikan dari cara route lain di app
        // ini membacanya. Yang dipakai di sini isi tabelnya, bukan dokumennya.
        //
        // Buktinya tidak perlu keluar dari respons ini. `posisi_rts` di bawah
        // datang dari t_site.rts_e/rts_n dan menyebut angka ~464.000 sebagai E;
        // kalau sensor8 (yang juga ~464.000) dibaca sebagai N, satu objek JSON
        // yang sama memberi dua nama berbeda untuk besaran yang sama, dan
        // marker RTS di halaman 3D melayang 9,28 juta meter dari awan prismanya.
        // Easting UTM selalu 160.000–834.000, jadi sensor9 = 9.748.870 memang
        // tidak mungkin Easting.
        //
        // Diverifikasi 17 September 2026 terhadap ortofoto drone BPP 1-4: dengan
        // pembacaan ini BS_1 mendarat tepat di atas RTS dan DF_1…DF_5 di tanggul
        // kolam; dengan pembacaan lama tidak satu pun titik jatuh di area foto.
        //
        // Route LAIN belum diikutkan (rekap-data, export-excel, kontrol, …) —
        // besaran pergeseran di sana tidak terpengaruh karena
        // sqrt(DE²+DN²+DZ²) sama saja, yang keliru cuma labelnya.
        let E1 = nfloat(current.sensor8);
        let N1 = nfloat(current.sensor9);
        const Z1 = nfloat(current.sensor10);

        let E0 = nfloat(baseline.sensor8);
        let N0 = nfloat(baseline.sensor9);
        const Z0 = nfloat(baseline.sensor10);

        // Save raw UTM (before rotation) for map display
        const rawE0 = E0; const rawN0 = N0;
        const rawE1 = E1; const rawN1 = N1;

        // Koreksi rotasi — hanya untuk site yang memang punya parameternya.
        if (siteConfig.rotation) {
          const [rE1, rN1] = rotateEN(E1, N1, siteConfig.rotation);
          E1 = rE1;
          N1 = rN1;
          const [rE0, rN0] = rotateEN(E0, N0, siteConfig.rotation);
          E0 = rE0;
          N0 = rN0;
        }

        // Compute map lat/lon using the SAME logic as PHP utm2ll().
        // Zona UTM per site — jangan diasumsikan semua site di Zone 50 North.
        let mapLat0: number | null = null, mapLon0: number | null = null;
        let mapLat1: number | null = null, mapLon1: number | null = null;
        const mapZone  = siteConfig.utm.zone;
        const mapNorth = siteConfig.utm.north;
        if (E0 !== 0 || N0 !== 0) {
          const ll0 = utm2ll(E0, N0, mapZone, mapNorth);
          mapLat0 = ll0.lat; mapLon0 = ll0.lon;
        }
        if (E1 !== 0 || N1 !== 0) {
          const ll1 = utm2ll(E1, N1, mapZone, mapNorth);
          mapLat1 = ll1.lat; mapLon1 = ll1.lon;
        }

        const valid1 = N1 !== 0 || E1 !== 0 || Z1 !== 0;
        const valid0 = N0 !== 0 || E0 !== 0 || Z0 !== 0;

        let DN = 0, DE = 0, DZ = 0, linier3d = 0, linier2d = 0;
        if (valid1 && valid0) {
          DN = N1 - N0;
          DE = E1 - E0;
          DZ = Z1 - Z0;
          linier3d = Math.sqrt(DE * DE + DN * DN + DZ * DZ);
          linier2d = Math.sqrt(DE * DE + DN * DN);
        }

        let arah = "-";
        if (linier2d > 0) {
          const tmp = arah8ID(DE, DN);
          arah = `${tmp.bearing.toFixed(2)} (${tmp.arah_id})`;
        }

        // Toleransi alat prisma ini (mm), ditambahkan ke ambang pergeseran —
        // sama dengan evaluasi-siklus.ts: jarak miring dari tembakan sesi ini,
        // bila kosong dari tembakan acuannya (jaraknya nyaris tidak berubah).
        const toleransi = toleransiMm(
          nfloat(current.sensor7) || nfloat(baseline.sensor7),
          siteConfig.akurasiRts
        );

        const namaPrisma =
          (current.sensor3 as string) ||
          (p.nama_prisma as string) ||
          "";

        const entry: Record<string, any> = {
          id_prisma: idPrisma,
          nama_prisma: namaPrisma,
          id_logger: idLogger,
          waktu: current.waktu || datetime,
          acuan_prisma: acuanBaru ? { id_log: acuanBaru.idLog, waktu: acuanBaru.waktuTembakan } : null,
          // Titik nol seluruh riwayat prisma ini: R0 sendiri, atau R0 site.
          acuan_r0: r0Sendiri
            ? { id_log: r0Sendiri.idLog, waktu: r0Sendiri.waktuSesi, sendiri: true }
            : { id_log: firstLogId, waktu: logR0?.waktu ?? null, sendiri: false },
          // Toleransi alat (mm) — klien menambahkannya ke ambang pergeseran
          // site saat menilai status prisma ini (components/monitoring/derive.ts).
          toleransi_mm: toleransi,
          // Dinonaktifkan sementara pada waktu sesi ini: angkanya tetap, statusnya tidak dinilai.
          nonaktif: (() => {
            const n = nonaktif.get(idPrisma);
            return n ? { teks: teksSingkatNonaktif(n), sampai: akhirNonaktif(n), alasan: n.alasan, oleh: n.oleh, id: n.id } : null;
          })(),
          temp_tembak: {
            nama_prisma: namaPrisma,
            N0, E0, Z0,
            HA0: baseline.sensor5 || "",
            VA0: baseline.sensor6 || "",
            SD0: baseline.sensor7 || "",
            N1, E1, Z1,
            HA1: current.sensor5 || "",
            VA1: current.sensor6 || "",
            SD1: current.sensor7 || "",
            DN: fmt(DN, 6),
            DE: fmt(DE, 6),
            DZ: fmt(DZ, 6),
            linear: linier3d,
            arah_pergeseran: arah,
            // Apakah prismanya benar-benar KETEMU. Tanpa penanda ini, bacaan
            // gagal tidak bisa dibedakan dari prisma yang sempurna diam:
            // keduanya sama-sama DN/DE/DZ nol, dan nol itu lalu dinilai
            // "Normal" — bacaan yang artinya "tidak tahu" tampil sebagai
            // "aman". Di temp_prisma, status_get = 1 dengan N/E/Z semuanya nol
            // berarti "Failed / Not Found": dibidik tapi tidak ketemu.
            //
            // Angkanya sengaja TIDAK diubah jadi null di sini — beberapa
            // pemakai (peta, ekspor Excel, visualisasi 3D) mengharapkan angka.
            // Penyaringannya dilakukan sekali di components/monitoring/derive.ts
            // supaya seluruh panel ikut, bukan ditambal satu per satu.
            tertembak: valid1,
            acuan_sah: valid0,
            // false = alat tidak mengirim baris apa pun untuk prisma ini di
            // sesi ini, jadi tidak ada "pembacaan mentah" yang bisa ditampilkan.
            // Beda dari tembakan gagal, yang MENGIRIM 000,00,00 - angka itu isi
            // kirimannya dan tetap ditampilkan apa adanya.
            ada_kiriman: adaKiriman,
            // Raw UTM coords for map (before rotation)
            raw_E0: rawE0, raw_N0: rawN0,
            raw_E1: rawE1, raw_N1: rawN1,
            // Computed Lat/Lon for map (using same utm2ll as PHP)
            map_lat0: mapLat0, map_lon0: mapLon0,
            map_lat1: mapLat1, map_lon1: mapLon1,
          },
          daily: {
            count: 0,
            first_time: null,
            last_time: null,
            pergeseran_mm: null,
            kecepatan_mmd: null,
            status_pergeseran: null,
            status_kecepatan: null,
            series: []
          }
        };

        // Calculate daily logic
        const base_ok = !(Math.abs(E0) < 1e-12 && Math.abs(N0) < 1e-12 && Math.abs(Z0) < 1e-12);
        if (base_ok && dailyLogIds.length > 0) {
          const dailyRows = await prisma.$queryRaw<Array<Record<string, unknown>>>`
            SELECT waktu, sensor8, sensor9, sensor10 
            FROM rts 
            WHERE code_logger = ${idLogger}
              AND sensor1 = ${idPrisma}
              AND id_kontrol IN (${Prisma.join(dailyLogIds)}) 
            ORDER BY waktu ASC
          `;

          let first_lin: number | null = null;
          let last_lin: number | null = null;
          let first_time: string | null = null;
          let last_time: string | null = null;
          const series: Array<{t: string, mm: number}> = [];

          for (const rw of dailyRows) {
            // sensor8 = E, sensor9 = N — sama dengan pembacaan di atas.
            let e1_d = nfloat(rw.sensor8);
            let n1_d = nfloat(rw.sensor9);
            const z1_d = nfloat(rw.sensor10);

            if (Math.abs(e1_d) < 1e-12 && Math.abs(n1_d) < 1e-12 && Math.abs(z1_d) < 1e-12) {
              continue;
            }

            if (siteConfig.rotation) {
              const [e1r_d, n1r_d] = rotateEN(e1_d, n1_d, siteConfig.rotation);
              e1_d = e1r_d;
              n1_d = n1r_d;
            }

            const lin_m = Math.sqrt(Math.pow(e1_d - E0, 2) + Math.pow(n1_d - N0, 2));

            const wkt = String(rw.waktu);
            if (first_lin === null) {
              first_lin = lin_m;
              first_time = wkt;
            }
            last_lin = lin_m;
            last_time = wkt;
            series.push({
              t: wkt,
              mm: lin_m * 1000.0
            });
          }

          if (first_lin !== null && last_lin !== null) {
            const pergeseran_mm = last_lin * 1000.0;
            const delta_mm = Math.abs(last_lin - first_lin) * 1000.0;
            const kecepatan_mmd = delta_mm;

            entry.daily = {
              count: dailyRows.length,
              first_time,
              last_time,
              pergeseran_mm,
              kecepatan_mmd,
              status_pergeseran: nonaktif.has(idPrisma) ? null : statusPergeseran(pergeseran_mm, siteConfig, toleransi),
              status_kecepatan: statusKecepatan(kecepatan_mmd, siteConfig),
              series
            };
          }
        }

        dataPengukuran.push(entry);
      }
    }

    const faktor = siteConfig.koreksiAzimut?.faktorDerajat ?? 0.9;
    const cekBs = haBsAcuan.size > 0 ? cekOrientasiBs(haBsAcuan, haBsSesi, faktor) : null;
    const pesanBs = cekBs
      ? pesanCekBs(cekBs, faktor === 0.9 ? "gon" : "°", (id) => namaBs.get(id) ?? id)
      : null;

    return NextResponse.json({
      success: true,
      data: {
        tanggal: datetime,
        posisi_rts: lokasiRts,
        data_pengukuran: dataPengukuran,
        site: {
          slug: siteConfig.slug,
          nama: siteConfig.nama,
          badge_label: siteConfig.badgeLabel,
          badge_color: siteConfig.badgeColor,
          map: siteConfig.map,
          // Ortofoto untuk lantai scene Visualisasi 3D. Kotak batasnya meter
          // UTM pada zona `utm` di bawah — satuan yang sama dengan E/N prisma
          // di atas, jadi penampil tidak perlu mengonversi apa pun.
          basemap: siteConfig.basemap,
          utm: siteConfig.utm,
          terkalibrasi: siteConfig.terkalibrasi,
          data_dummy: siteConfig.dataDummy,
          tidak_dikenal: siteConfig.tidakDikenal,
        },
        // Orientasi alat menurut backsight, sesi ini vs acuan. Tidak memicu EWS
        // — hanya memberi tahu bahwa pergeseran sesi ini mungkin ulah alat.
        cek_bs: cekBs,
        // Peringatan yang harus ditampilkan di UI, bukan sekadar log server.
        peringatan: [...buildPeringatan(siteConfig), ...(pesanBs ? [pesanBs] : [])],
      },
    });
  } catch (error) {
    console.error("[GET /api/deformasi] Detail error:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to calculate deformation",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
