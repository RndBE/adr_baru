/**
 * Batas akun geotech.
 * Jalankan: npx tsx src/lib/akses-level.test.ts
 */
import assert from "node:assert/strict";
import { aksesDitolak, geotechDitolak, halamanTerlarangGeotech, levelTerbatas } from "./akses-level";

// Tangani alarm: boleh.
for (const a of ["konfirmasi", "verifikasi", "arah-bidik"]) {
  assert.equal(geotechDitolak(`/api/kejadian-alarm/4/${a}`, "POST"), false, a);
}
assert.equal(geotechDitolak("/api/kejadian-alarm/4/arah-bidik", "GET"), false);

// Melihat data: boleh.
for (const p of ["/beranda", "/riwayat-alarm", "/hasil-pengukuran", "/analisa-gabungan", "/visualisasi-3d"]) {
  assert.equal(geotechDitolak(p, "GET"), false, p);
}
assert.equal(geotechDitolak("/api/deformasi", "GET"), false);
assert.equal(geotechDitolak("/api/alarm-ambang", "GET"), false);
assert.equal(geotechDitolak("/api/export-excel", "POST"), false);
assert.equal(geotechDitolak("/api/auth/signout", "POST"), false, "keluar tetap bisa");

// Kontrol RTS, sirene uji, master data: tidak.
for (const a of ["start", "stop", "jog", "measure", "set-home", "verify-access", "power"]) {
  assert.equal(geotechDitolak(`/api/kontrol/${a}`, "POST"), true, a);
}
assert.equal(geotechDitolak("/api/kontrol/get-config", "GET"), true, "GET yang mengirim perintah ke RTS");
assert.equal(geotechDitolak("/api/ews-uji", "POST"), true);
assert.equal(geotechDitolak("/api/prism-config", "POST"), true);
assert.equal(geotechDitolak("/api/log-kontrol/150214", "PATCH"), true, "ganti R0");
assert.equal(geotechDitolak("/api/log-kontrol/150214", "DELETE"), true);
assert.equal(geotechDitolak("/api/r0-prisma", "POST"), true, "R0 per prisma");
assert.equal(geotechDitolak("/api/r0-prisma", "DELETE"), true);
assert.equal(geotechDitolak("/api/r0-prisma", "GET"), false, "boleh melihat");
assert.equal(aksesDitolak("viewer", "/api/r0-prisma", "POST"), true);
assert.equal(geotechDitolak("/api/sites/3", "PUT"), true);
assert.equal(geotechDitolak("/api/users", "GET"), true, "daftar akun");
assert.equal(geotechDitolak("/api/kode-akses", "GET"), true);
assert.equal(geotechDitolak("/api/kejadian-alarm-palsu", "POST"), true, "awalan harus persis");

for (const p of ["/kontrol-adr", "/prism-config", "/power-rts", "/master-data", "/pengaturan"]) {
  assert.equal(halamanTerlarangGeotech(p), true, p);
}
assert.equal(halamanTerlarangGeotech("/master-data-lain"), false);


// ── Level viewer: hanya lihat (30 Nov 2026) ──
{
  const v = (p: string, m = "GET") => aksesDitolak("viewer", p, m);
  for (const p of ["/beranda", "/hasil-pengukuran", "/analisa-gabungan", "/riwayat-alarm", "/visualisasi-3d"]) {
    assert.equal(v(p), false, `viewer boleh membuka ${p}`);
  }
  for (const p of ["/kontrol-adr", "/prism-config", "/power-rts", "/master-data", "/pengaturan"]) {
    assert.equal(v(p), true, `viewer tidak membuka ${p}`);
  }
  assert.equal(v("/api/deformasi"), false, "baca data boleh");
  assert.equal(v("/api/alarm-ambang"), false);
  assert.equal(v("/api/export-excel", "POST"), false, "unduh Excel boleh");
  assert.equal(v("/api/auth/signout", "POST"), false, "keluar tetap bisa");
  for (const p of ["/api/kejadian-alarm/4/konfirmasi", "/api/kejadian-alarm/4/verifikasi", "/api/kejadian-alarm/4/arah-bidik", "/api/prisma-nonaktif", "/api/ews-uji", "/api/log-kontrol", "/api/kontrol/start", "/api/sites/1", "/api/notifikasi"]) {
    assert.equal(v(p, "POST"), true, `viewer tidak boleh POST ${p}`);
  }
  assert.equal(v("/api/prisma-nonaktif", "DELETE"), true);
  assert.equal(v("/api/users"), true, "data akun tidak dibaca");
  assert.equal(v("/api/kode-akses"), true);
  // Geotech tetap seperti sebelumnya; admin/operator tidak dibatasi.
  assert.equal(aksesDitolak("geotech", "/api/kejadian-alarm/4/konfirmasi", "POST"), false);
  assert.equal(aksesDitolak("admin", "/api/kontrol/start", "POST"), false);
  assert.equal(aksesDitolak("operator", "/kontrol-adr", "GET"), false);
  assert.equal(levelTerbatas("viewer"), true);
  assert.equal(levelTerbatas("geotech"), true);
  assert.equal(levelTerbatas("admin"), false);
}

console.log("akses-level.test.ts: semua lolos");
