/**
 * Normalisasi + validasi payload site.
 * Dipakai bersama oleh POST /api/sites dan PUT /api/sites/[id].
 *
 * Ditaruh di lib, bukan di route.ts, karena App Router membatasi export apa
 * saja yang boleh ada di sebuah route handler.
 */
import { hitungTerkalibrasi } from "@/lib/sites";
import { validasiAmbang } from "@/lib/ambang-kolom";
import { AKURASI_BAWAAN, validasiAkurasi } from "@/lib/akurasi-rts";
import { SENYAP_MALAM_BAWAAN, validasiSenyapMalam } from "@/lib/aturan-senyap-malam";
import { KONFIRMASI_SESI_BAWAAN, validasiKonfirmasiSesi } from "@/lib/aturan-konfirmasi-sesi";
import { MASA_TENANG_BAWAAN, validasiMasaTenang } from "@/lib/aturan-masa-tenang";
import {
  PENGINGAT_AWAS_BAWAAN,
  PENGINGAT_SIAGA_BAWAAN,
  SIAGA_AWAS_LANGSUNG_BAWAAN,
  validasiGangguan,
  validasiPengingat,
} from "@/lib/aturan-pemberitahuan";
import {
  BATAS_BATERAI_BAWAAN,
  JAM_LAPORAN_HARIAN_BAWAAN,
  JAM_RINGKASAN_GEOTEK_BAWAAN,
  KABAR_GAGAL_SIKLUS_BAWAAN,
  bacaDaftarJam,
  validasiDaftarJam,
} from "@/lib/laporan-wa";

/** Angka opsional: "" dan null → null, sisanya divalidasi sebagai angka. */
function optNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Daftar jam "HH:MM,HH:MM" yang dirapikan (urut, tanpa ganda). Isian yang
 * salah dibiarkan apa adanya supaya validate() menolaknya, bukan dibuang diam-diam.
 */
function rapikanJam(v: unknown, bawaan: string): string {
  if (v === undefined) return bawaan;
  const mentah = String(v ?? "").trim();
  return validasiDaftarJam(mentah, "") ? mentah : bacaDaftarJam(mentah).join(",");
}

/** Angka wajib dengan nilai default bila kosong. */
function reqNum(v: unknown, fallback: number): number {
  const n = optNum(v);
  return n === null ? fallback : n;
}

/** Slug harus cocok dengan nilai `log_kontrol.site`: huruf kecil, angka, - dan _. */
const SLUG_RE = /^[a-z0-9][a-z0-9_-]*$/;

export type SitePayload = ReturnType<typeof normalizeBody>;

export function normalizeBody(body: Record<string, unknown>) {
  const rts_e = optNum(body.rts_e);
  const rts_n = optNum(body.rts_n);
  const rts_z = optNum(body.rts_z);
  const map_lat = optNum(body.map_lat);
  const map_lng = optNum(body.map_lng);
  const nama = String(body.nama ?? "").trim();

  return {
    slug: String(body.slug ?? "").trim().toLowerCase(),
    nama,
    badge_label: String(body.badge_label ?? "").trim() || nama.slice(0, 6),
    badge_color: String(body.badge_color ?? "").trim() || "#8D93A4",

    geser_normal_max: reqNum(body.geser_normal_max, 50),
    geser_waspada_max: reqNum(body.geser_waspada_max, 100),
    geser_siaga_max: reqNum(body.geser_siaga_max, 200),
    laju_waspada_min: reqNum(body.laju_waspada_min, 40),
    laju_siaga_min: reqNum(body.laju_siaga_min, 80),
    laju_awas_min: reqNum(body.laju_awas_min, 120),

    // Akurasi RTS — bawaan 2" · 2 mm + 2 ppm, lihat @/lib/akurasi-rts.
    rts_akurasi_sudut_detik: reqNum(body.rts_akurasi_sudut_detik, AKURASI_BAWAAN.sudutDetik),
    rts_akurasi_jarak_mm: reqNum(body.rts_akurasi_jarak_mm, AKURASI_BAWAAN.jarakMm),
    rts_akurasi_jarak_ppm: reqNum(body.rts_akurasi_jarak_ppm, AKURASI_BAWAAN.jarakPpm),

    rts_e,
    rts_n,
    rts_z,
    utm_zone: reqNum(body.utm_zone, 50),
    utm_north: body.utm_north === undefined ? true : Boolean(body.utm_north),
    map_lat,
    map_lng,
    map_zoom: reqNum(body.map_zoom, 16),

    // Logger yang melayani site ini. String kosong berarti "belum dipilih",
    // BUKAN string kosong — kolomnya nullable supaya site bisa dibuat lebih
    // dulu dan loggernya ditentukan belakangan.
    id_logger: body.id_logger === null || body.id_logger === undefined || body.id_logger === ""
      ? null
      : String(body.id_logger).trim(),

    // Logger EWS (sirene). Kosong = site tanpa EWS, perintah level dilewati.
    id_logger_ews:
      body.id_logger_ews === null || body.id_logger_ews === undefined || body.id_logger_ews === ""
        ? null
        : String(body.id_logger_ews).trim(),

    // Sesi beruntun untuk mengakui tingkat baru — lihat @/lib/aturan-konfirmasi-sesi.
    konfirmasi_sesi: reqNum(body.konfirmasi_sesi, KONFIRMASI_SESI_BAWAAN),
    // Turun/pulih; tidak dikirim = sama dengan naik.
    konfirmasi_pulih_sesi: reqNum(body.konfirmasi_pulih_sesi, reqNum(body.konfirmasi_sesi, KONFIRMASI_SESI_BAWAAN)),

    // Bunyi alarm dimatikan otomatis jam malam — lihat @/lib/aturan-senyap-malam.
    senyap_malam: Boolean(body.senyap_malam),
    senyap_malam_mulai: String(body.senyap_malam_mulai ?? "").trim() || SENYAP_MALAM_BAWAAN.mulai,
    senyap_malam_selesai: String(body.senyap_malam_selesai ?? "").trim() || SENYAP_MALAM_BAWAAN.selesai,
    senyap_malam_menit: reqNum(body.senyap_malam_menit, SENYAP_MALAM_BAWAAN.menit),
    // Masa tenang sirene sesudah kejadian dikonfirmasi — lihat @/lib/aturan-masa-tenang.
    masa_tenang_menit: reqNum(body.masa_tenang_menit, MASA_TENANG_BAWAAN),
    // Pemberitahuan WhatsApp tahap 2 — lihat @/lib/aturan-pemberitahuan.
    siaga_awas_langsung:
      body.siaga_awas_langsung === undefined ? SIAGA_AWAS_LANGSUNG_BAWAAN : Boolean(body.siaga_awas_langsung),
    pengingat_awas_menit: reqNum(body.pengingat_awas_menit, PENGINGAT_AWAS_BAWAAN),
    pengingat_siaga_menit: reqNum(body.pengingat_siaga_menit, PENGINGAT_SIAGA_BAWAAN),
    gangguan_menit: optNum(body.gangguan_menit) || null,
    // Pesan WhatsApp tahap 3 — lihat @/lib/laporan-wa.
    kabar_gagal_siklus:
      body.kabar_gagal_siklus === undefined ? KABAR_GAGAL_SIKLUS_BAWAAN : Boolean(body.kabar_gagal_siklus),
    jam_ringkasan_geotek: rapikanJam(body.jam_ringkasan_geotek, JAM_RINGKASAN_GEOTEK_BAWAAN),
    jam_laporan_harian: rapikanJam(body.jam_laporan_harian, JAM_LAPORAN_HARIAN_BAWAAN),
    batas_baterai_v: reqNum(body.batas_baterai_v, BATAS_BATERAI_BAWAAN),

    rotasi_deg: optNum(body.rotasi_deg),
    pivot_e: optNum(body.pivot_e),
    pivot_n: optNum(body.pivot_n),
    ukur_e: optNum(body.ukur_e),
    ukur_n: optNum(body.ukur_n),
    pivot_lat: optNum(body.pivot_lat),
    pivot_lng: optNum(body.pivot_lng),
    ukur_lat: optNum(body.ukur_lat),
    ukur_lng: optNum(body.ukur_lng),

    // Selalu dihitung server-side — tidak boleh diset manual dari client.
    terkalibrasi: hitungTerkalibrasi({ rts_e, rts_n, rts_z, map_lat, map_lng }),
    // Ini justru harus manual: hanya operator yang tahu apakah angka yang
    // diisinya hasil survei atau sekadar nilai contoh.
    data_dummy: Boolean(body.data_dummy),
    aktif: body.aktif === undefined ? true : Boolean(body.aktif),
    urutan: reqNum(body.urutan, 0),
    catatan: body.catatan ? String(body.catatan) : null,
  };
}

/** Validasi yang berlaku untuk create maupun update. Null = lolos. */
export function validate(d: SitePayload): string | null {
  if (!d.slug) return "Slug wajib diisi";
  if (!SLUG_RE.test(d.slug))
    return "Slug hanya boleh huruf kecil, angka, tanda hubung, dan garis bawah";
  if (!d.nama) return "Nama site wajib diisi";

  const errAmbang = validasiAmbang(d);
  if (errAmbang) return errAmbang;
  const errAkurasi = validasiAkurasi({
    sudutDetik: d.rts_akurasi_sudut_detik,
    jarakMm: d.rts_akurasi_jarak_mm,
    jarakPpm: d.rts_akurasi_jarak_ppm,
  });
  if (errAkurasi) return errAkurasi;
  const errSenyap = validasiSenyapMalam({
    aktif: d.senyap_malam,
    mulai: d.senyap_malam_mulai,
    selesai: d.senyap_malam_selesai,
    menit: d.senyap_malam_menit,
  });
  if (errSenyap) return errSenyap;
  const errKonfirmasi =
    validasiKonfirmasiSesi(d.konfirmasi_sesi, "Konfirmasi naik") ??
    validasiKonfirmasiSesi(d.konfirmasi_pulih_sesi, "Konfirmasi pulih");
  if (errKonfirmasi) return errKonfirmasi;
  const errTenang = validasiMasaTenang(d.masa_tenang_menit);
  if (errTenang) return errTenang;
  const errPengingat =
    validasiPengingat(d.pengingat_awas_menit, "Awas") ?? validasiPengingat(d.pengingat_siaga_menit, "Siaga");
  if (errPengingat) return errPengingat;
  const errGangguan = validasiGangguan(d.gangguan_menit);
  if (errGangguan) return errGangguan;
  const errJam =
    validasiDaftarJam(d.jam_ringkasan_geotek, "Jam ringkasan geotek") ??
    validasiDaftarJam(d.jam_laporan_harian, "Jam laporan harian");
  if (errJam) return errJam;
  if (!(d.batas_baterai_v >= 5 && d.batas_baterai_v <= 30)) return "Batas baterai harus 5–30 V";

  if (d.utm_zone < 1 || d.utm_zone > 60) return "Zona UTM harus antara 1 dan 60";
  if (d.map_lat !== null && (d.map_lat < -90 || d.map_lat > 90))
    return "Latitude harus antara -90 dan 90";
  if (d.map_lng !== null && (d.map_lng < -180 || d.map_lng > 180))
    return "Longitude harus antara -180 dan 180";

  // Rotasi hanya berarti kalau sudut dan keempat pivot UTM terisi lengkap —
  // rotasi setengah jadi menghasilkan koordinat salah tanpa error apa pun.
  const rotasiTerisi = [d.rotasi_deg, d.pivot_e, d.pivot_n, d.ukur_e, d.ukur_n].filter(
    (v) => v !== null
  ).length;
  if (rotasiTerisi > 0 && rotasiTerisi < 5)
    return "Parameter rotasi harus lengkap: sudut, pivot E/N, dan hasil ukur E/N";

  return null;
}
