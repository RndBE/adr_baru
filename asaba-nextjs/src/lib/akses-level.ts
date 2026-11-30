/**
 * Level akun "geotech": tim geoteknik yang menangani alarm.
 *
 * Akun geotech boleh MELIHAT seluruh data, dan boleh Konfirmasi, Verifikasi,
 * dan Perbarui arah bidik tanpa kode akses — login pribadinya yang jadi
 * kredensial, dan namanya yang tercatat di riwayat. Semua kontrol RTS, sirene
 * uji, master data, dan pengaturan TIDAK boleh. Kode akses tetap milik operator.
 *
 * Dijaga di proxy.ts untuk setiap permintaan, karena banyak route kontrol RTS
 * hanya dijaga login dan kode akses diperiksa di halamannya saja.
 * Ditambahkan 24 Nov 2026.
 */
export const LEVEL_GEOTECH = "geotech";

/** Halaman yang tidak dibuka untuk geotech (dan disembunyikan dari menu). */
export const HALAMAN_TERLARANG_GEOTECH = [
  "/kontrol-adr",
  "/prism-config",
  "/power-rts",
  "/master-data",
  "/masterdata",
  "/pengaturan",
] as const;

/** API yang boleh mengubah sesuatu bagi geotech. Selain ini, geotech hanya GET. */
const API_UBAH_BOLEH = ["/api/kejadian-alarm/", "/api/export-excel", "/api/notifikasi", "/api/prisma-nonaktif"];

/** API yang bahkan GET-nya tidak untuk geotech: data akun dan kode akses. */
const API_BACA_TERLARANG = ["/api/users", "/api/kode-akses", "/api/kontrol/get-config", "/api/kontrol/get-tilt"];

function cocok(path: string, awalan: string): boolean {
  if (awalan.endsWith("/")) return path.startsWith(awalan);
  return path === awalan || path.startsWith(`${awalan}/`);
}

export function halamanTerlarangGeotech(path: string): boolean {
  return HALAMAN_TERLARANG_GEOTECH.some((p) => cocok(path, p));
}

/** True bila permintaan ini harus ditolak untuk akun geotech. */
export function geotechDitolak(path: string, metode: string): boolean {
  return ditolakDengan(path, metode, API_UBAH_BOLEH);
}

function ditolakDengan(path: string, metode: string, ubahBoleh: readonly string[]): boolean {
  if (path.startsWith("/api/")) {
    if (cocok(path, "/api/auth")) return false;
    if (API_BACA_TERLARANG.some((p) => cocok(path, p))) return true;
    const baca = metode === "GET" || metode === "HEAD" || metode === "OPTIONS";
    if (baca) return false;
    return !ubahBoleh.some((p) => cocok(path, p));
  }
  return halamanTerlarangGeotech(path);
}

/**
 * Level akun "viewer": hanya melihat (diminta 30 Nov 2026 untuk akun Office
 * PT CMI). Halaman yang terbuka sama dengan geotech, tetapi TIDAK boleh
 * mengubah apa pun — tidak konfirmasi/verifikasi alarm, tidak memperbarui arah
 * bidik, tidak menonaktifkan prisma, tidak mengganti R0, tidak uji sirene.
 * Yang boleh hanya mengunduh Excel. Pilihan "viewer" sudah ada di Master Data
 * sebelum ini tanpa pembatasan apa pun — akun viewer dulu setara operator.
 */
export const LEVEL_VIEWER = "viewer";

const API_UBAH_BOLEH_VIEWER = ["/api/export-excel"];

/** Level yang tidak melihat menu kontrol RTS dan master data. */
export function levelTerbatas(role: unknown): boolean {
  return role === LEVEL_GEOTECH || role === LEVEL_VIEWER;
}

/** True bila permintaan ini harus ditolak untuk level akun ini. */
export function aksesDitolak(role: unknown, path: string, metode: string): boolean {
  if (role === LEVEL_GEOTECH) return ditolakDengan(path, metode, API_UBAH_BOLEH);
  if (role === LEVEL_VIEWER) return ditolakDengan(path, metode, API_UBAH_BOLEH_VIEWER);
  return false;
}
