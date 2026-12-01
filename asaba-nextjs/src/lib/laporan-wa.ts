/**
 * Pesan WhatsApp tahap 3 — aturan dan teks murni.
 *
 * Dari dokumen "Permintaan website: pembagian grup WhatsApp EWS" (29 Nov 2026):
 *
 *   - Tembakan gagal (grup Teknis): satu pesan per running, semua prisma yang
 *     gagal digabung; running yang lancar tidak dikirim.
 *   - Perubahan setelan (grup Geotek + Teknis): per aksi, dengan nama pengubah.
 *   - Ringkasan geoteknik (grup Geotek): 06:00 dan 18:00.
 *   - Kesehatan alat (grup Teknis) dan ringkasan harian (grup Office): 07:00.
 *
 * Jam kirim dan batas baterai bisa diubah per site (migrasi 034). Bagian basis
 * datanya di laporan-wa-server.ts.
 */
import { fmtWaktuPendek } from "@/lib/aturan-kejadian";
import { teksDurasi } from "@/lib/aturan-pemberitahuan";
import type { StatusLabel } from "@/lib/ambang";

export const JAM_RINGKASAN_GEOTEK_BAWAAN = "06:00,18:00";
export const JAM_LAPORAN_HARIAN_BAWAAN = "07:00";
export const BATAS_BATERAI_BAWAAN = 11.8;
export const KABAR_GAGAL_SIKLUS_BAWAAN = true;
/** Laporan terjadwal masih dikirim sampai sekian menit sesudah jamnya (server sempat mati, dsb.). */
export const JENDELA_LAPORAN_MENIT = 60;
/** Prisma Normal yang pergeserannya sudah sekian bagian dari ambang Waspada diberi tanda. */
export const RASIO_MENDEKATI = 0.7;

const ANGKA = new Map<number, Intl.NumberFormat>();
/** Angka gaya Indonesia: koma desimal, titik ribuan. */
export function angka(n: number, desimal = 0): string {
  let f = ANGKA.get(desimal);
  if (!f) {
    f = new Intl.NumberFormat("id-ID", { minimumFractionDigits: desimal, maximumFractionDigits: desimal });
    ANGKA.set(desimal, f);
  }
  return f.format(n === 0 ? 0 : n); // tanpa "-0"
}

/** "+3", "−2", "0" — pergeseran bertanda. */
export function bertanda(n: number, desimal = 0): string {
  const s = angka(Math.abs(n), desimal);
  if (Number(s.replace(/\./g, "").replace(",", ".")) === 0) return s;
  return n > 0 ? `+${s}` : `−${s}`;
}

// ── Jadwal laporan ──────────────────────────────────────────────────────────

const JAM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "06:00, 18:00" → ["06:00", "18:00"], urut, tanpa ganda. Kosong/null = []. */
export function bacaDaftarJam(s: string | null | undefined): string[] {
  const hasil = new Set<string>();
  for (const b of String(s ?? "").split(/[,;\s]+/)) {
    const t = b.trim();
    if (JAM_RE.test(t)) hasil.add(t);
  }
  return [...hasil].sort();
}

/** null = sah. Kosong berarti mati. */
export function validasiDaftarJam(s: string | null | undefined, nama: string): string | null {
  const bagian = String(s ?? "").split(/[,;\s]+/).map((b) => b.trim()).filter(Boolean);
  const salah = bagian.find((b) => !JAM_RE.test(b));
  if (salah) return `${nama}: "${salah}" bukan jam HH:MM`;
  if (bagian.length > 6) return `${nama}: paling banyak 6 jam`;
  return null;
}

const menitDari = (jam: string) => Number(jam.slice(0, 2)) * 60 + Number(jam.slice(3, 5));

/** Jam dinding "YYYY-MM-DD HH:mm:ss" → ms, dibaca seolah UTC (hanya untuk selisih). */
function ms(w: string): number {
  return Date.UTC(+w.slice(0, 4), +w.slice(5, 7) - 1, +w.slice(8, 10), +w.slice(11, 13), +w.slice(14, 16), +(w.slice(17, 19) || 0));
}
function teks(msWaktu: number): string {
  return new Date(msWaktu).toISOString().slice(0, 19).replace("T", " ");
}

/**
 * Laporan terjadwal yang jatuh tempo pada `sekarang`: jam di daftar yang sudah
 * lewat kurang dari `jendela` menit. Hasilnya periode "YYYY-MM-DD HH:MM:00",
 * kunci klaim supaya tiap jadwal dikirim sekali.
 */
export function laporanJatuhTempo(sekarang: string, daftar: readonly string[], jendela = JENDELA_LAPORAN_MENIT): string[] {
  const menitIni = menitDari(sekarang.slice(11, 16));
  return daftar
    .filter((j) => {
      const lewat = menitIni - menitDari(j);
      return lewat >= 0 && lewat < jendela;
    })
    .map((j) => `${sekarang.slice(0, 10)} ${j}:00`);
}

/**
 * Awal rentang laporan yang berakhir di `periode`: jam terjadwal sebelumnya
 * (bisa hari sebelumnya). Daftar satu jam = 24 jam ke belakang.
 */
export function awalRentang(periode: string, daftar: readonly string[]): string {
  const akhir = ms(periode);
  const jam = periode.slice(11, 16);
  const urut = [...daftar].sort();
  const sebelum = urut.filter((j) => j < jam);
  if (sebelum.length > 0) return `${periode.slice(0, 10)} ${sebelum[sebelum.length - 1]}:00`;
  const terakhir = urut[urut.length - 1];
  if (!terakhir || terakhir === jam) return teks(akhir - 24 * 3600_000);
  return `${teks(akhir - 24 * 3600_000).slice(0, 10)} ${terakhir}:00`;
}

// ── Tembakan gagal per running ──────────────────────────────────────────────

/** Grup Teknis, satu pesan per running yang punya tembakan gagal. */
export function teksTembakanGagal(o: {
  namaSite: string;
  /** Jam mulai running. */
  waktu: string;
  gagal: ReadonlyArray<{ label: string; beruntun: number }>;
  jumlahPrisma: number;
}): string | null {
  if (o.gagal.length === 0) return null;
  const isi = o.gagal
    .map((g) => `${g.label} tidak terbaca${g.beruntun >= 2 ? ` (${g.beruntun}× berturut)` : ""}`)
    .join(" · ");
  return [
    `*[Tembakan gagal] ${o.namaSite} · running ${fmtWaktuPendek(o.waktu)}*`,
    `${o.gagal.length} dari ${o.jumlahPrisma} prisma: ${isi}`,
  ].join("\n");
}

// ── Perubahan setelan ───────────────────────────────────────────────────────

type Nilai = unknown;
interface KolomSetelan {
  kolom: string;
  label: string;
  /** Teks satu nilai; null = "mati"/kosong ditulis sendiri oleh fungsi ini. */
  tulis: (v: Nilai) => string;
}

const num = (v: Nilai): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const mm = (v: Nilai) => (num(v) === null ? "—" : `${angka(num(v) as number, (num(v) as number) % 1 ? 1 : 0)} mm`);
const satuan = (s: string, desimal = 0) => (v: Nilai) =>
  num(v) === null ? "—" : `${angka(num(v) as number, (num(v) as number) % 1 ? Math.max(desimal, 1) : 0)} ${s}`.trim();
const menitAtauMati = (v: Nilai) => (num(v) ? `${num(v)} menit` : "mati");
const yaTidak = (v: Nilai) => (v === true || v === 1 || v === "1" ? "ya" : "tidak");
const teksBiasa = (v: Nilai) => (v === null || v === undefined || String(v).trim() === "" ? "kosong" : String(v));

/** Kolom t_site yang dikabarkan bila berubah — yang menentukan kapan dan ke mana alarm berbunyi. */
export const KOLOM_SETELAN: readonly KolomSetelan[] = [
  { kolom: "geser_normal_max", label: "Ambang Waspada mulai", tulis: mm },
  { kolom: "geser_waspada_max", label: "Ambang Siaga mulai", tulis: mm },
  { kolom: "geser_siaga_max", label: "Ambang Awas mulai", tulis: mm },
  { kolom: "laju_waspada_min", label: "Ambang kecepatan Waspada", tulis: satuan("mm/hari") },
  { kolom: "laju_siaga_min", label: "Ambang kecepatan Siaga", tulis: satuan("mm/hari") },
  { kolom: "laju_awas_min", label: "Ambang kecepatan Awas", tulis: satuan("mm/hari") },
  { kolom: "rts_akurasi_sudut_detik", label: "Akurasi sudut RTS", tulis: satuan("″") },
  { kolom: "rts_akurasi_jarak_mm", label: "Akurasi jarak RTS", tulis: satuan("mm") },
  { kolom: "rts_akurasi_jarak_ppm", label: "Akurasi jarak RTS", tulis: satuan("ppm") },
  { kolom: "konfirmasi_sesi", label: "Konfirmasi naik", tulis: satuan("sesi") },
  { kolom: "konfirmasi_pulih_sesi", label: "Konfirmasi pulih", tulis: satuan("sesi") },
  { kolom: "siaga_awas_langsung", label: "Siaga/Awas langsung", tulis: yaTidak },
  { kolom: "senyap_malam", label: "Senyap malam", tulis: yaTidak },
  { kolom: "senyap_malam_mulai", label: "Senyap malam mulai", tulis: teksBiasa },
  { kolom: "senyap_malam_selesai", label: "Senyap malam selesai", tulis: teksBiasa },
  { kolom: "senyap_malam_menit", label: "Senyap malam sesudah", tulis: satuan("menit") },
  { kolom: "masa_tenang_menit", label: "Masa tenang sirene", tulis: menitAtauMati },
  { kolom: "pengingat_awas_menit", label: "Pengingat Awas", tulis: menitAtauMati },
  { kolom: "pengingat_siaga_menit", label: "Pengingat Siaga", tulis: menitAtauMati },
  { kolom: "gangguan_menit", label: "Pemantauan terganggu", tulis: menitAtauMati },
  { kolom: "kabar_gagal_siklus", label: "Pesan tembakan gagal", tulis: yaTidak },
  { kolom: "jam_ringkasan_geotek", label: "Jam ringkasan geotek", tulis: (v) => bacaDaftarJam(v as string).join(", ") || "mati" },
  { kolom: "jam_laporan_harian", label: "Jam laporan harian", tulis: (v) => bacaDaftarJam(v as string).join(", ") || "mati" },
  { kolom: "batas_baterai_v", label: "Batas baterai rendah", tulis: satuan("V", 1) },
  { kolom: "id_logger", label: "Logger RTS", tulis: teksBiasa },
  { kolom: "id_logger_ews", label: "Logger EWS", tulis: teksBiasa },
  { kolom: "aktif", label: "Site aktif", tulis: yaTidak },
];

/** Baris "Ambang Waspada mulai: 20 mm → 25 mm" untuk tiap kolom yang berubah. */
export function bedaSetelanSite(lama: Record<string, Nilai>, baru: Record<string, Nilai>): string[] {
  const hasil: string[] = [];
  for (const k of KOLOM_SETELAN) {
    if (!(k.kolom in baru)) continue;
    const a = k.tulis(lama[k.kolom]);
    const b = k.tulis(baru[k.kolom]);
    if (a !== b) hasil.push(`${k.label}: ${a} → ${b}`);
  }
  return hasil;
}

/** Grup Geotek + Teknis, per aksi. */
export function teksPerubahanSetelan(o: { namaSite: string; waktu: string; oleh: string; apa: readonly string[] }): string | null {
  if (o.apa.length === 0) return null;
  return [
    `*[Perubahan setelan] ${o.namaSite} · ${fmtWaktuPendek(o.waktu)}*`,
    `Oleh ${o.oleh}:`,
    ...o.apa.map((a) => `- ${a}`),
  ].join("\n");
}

// ── Ringkasan geoteknik ─────────────────────────────────────────────────────

/**
 * Tren pergeseran dari SEMUA bacaan sah dalam rentang (kuadrat terkecil),
 * bukan dari dua bacaan ujung. Bacaan prisma jauh berderau beberapa mm; selisih
 * dua titik saja, dikali ke per hari, bisa menulis puluhan mm/hari untuk prisma
 * yang diam (DF7 kolam_bpp 29–30 Nov: +26,8 dari dua ujung, jauh lebih kecil
 * dari trennya). Null bila kurang dari 2 bacaan atau rentangnya < `minHari`.
 */
export function trenPergeseran(
  titik: ReadonlyArray<{ ms: number; mm: number }>,
  minHari = 1 / 24
): { lajuMmHari: number; deltaMm: number } | null {
  if (titik.length < 2) return null;
  const t0 = titik[0].ms;
  const xs = titik.map((p) => (p.ms - t0) / 86_400_000);
  const rentangHari = xs[xs.length - 1] - xs[0];
  if (rentangHari < minHari) return null;
  const n = titik.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = titik.reduce((a, p) => a + p.mm, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (titik[i].mm - my);
    sxx += (xs[i] - mx) ** 2;
  }
  if (sxx === 0) return null;
  const laju = sxy / sxx;
  return { lajuMmHari: laju, deltaMm: laju * rentangHari };
}

export interface BarisGeotek {
  label: string;
  /** Pergeseran terakhir dari acuan dalam rentang, mm; null = tidak terbaca. */
  mmAkhir: number | null;
  /** Perubahan dari bacaan sah pertama ke terakhir dalam rentang, mm. */
  deltaMm: number | null;
  /** Kecepatan dari dua bacaan itu, mm/hari; null bila jaraknya < 1 jam. */
  lajuMmHari: number | null;
  /** Tingkat yang diakui alarm saat laporan dibuat. */
  status: StatusLabel;
  batasWaspadaMm: number | null;
  /** Running dalam rentang yang menembak prisma ini. */
  running: number;
  nonaktif?: boolean;
}

export interface KejadianRingkas {
  tingkat: string;
  label: string | null;
  mulai: string;
  pulih: string | null;
  hasil: string | null;
  penyebab: string | null;
}

function teksKejadian(k: KejadianRingkas, acuan: string): string {
  const jam = (w: string) => (w.slice(0, 10) === acuan.slice(0, 10) ? w.slice(11, 16) : fmtWaktuPendek(w));
  const verif = k.hasil
    ? ` · ${k.hasil === "palsu" ? "Palsu" : "Benar"}${k.penyebab ? ` (${k.penyebab})` : ""}`
    : "";
  return `${k.tingkat}${k.label ? ` ${k.label}` : ""} ${jam(k.mulai)} → ${k.pulih ? `pulih ${jam(k.pulih)}` : "masih aktif"}${verif}`;
}

/** Grup Geotek, 06:00 dan 18:00 (bisa diubah). */
export function teksRingkasanGeotek(o: {
  namaSite: string;
  mulai: string;
  akhir: string;
  jumlahRunning: number;
  persenBerhasil: number | null;
  prisma: readonly BarisGeotek[];
  kejadian: readonly KejadianRingkas[];
  acuanR0: string | null;
  /** Baris "R0 sendiri: …" (aturan-r0-prisma.ts teksR0Prisma), null bila tidak ada. */
  r0Prisma?: string | null;
}): string {
  const jamRentang = Math.round((ms(o.akhir) - ms(o.mulai)) / 3600_000);
  const baris: string[] = [
    `*[Ringkasan Geoteknik] ${o.namaSite} · ${fmtWaktuPendek(o.mulai)} → ${fmtWaktuPendek(o.akhir)}*`,
    o.jumlahRunning === 0
      ? `Tidak ada running dalam ${jamRentang} jam ini.`
      : `Running ${angka(o.jumlahRunning)}${o.persenBerhasil === null ? "" : ` · tembakan berhasil ${angka(o.persenBerhasil)}%`}`,
  ];
  if (o.jumlahRunning > 0) {
    baris.push(`Per prisma (dari acuan · ${jamRentang} jam · kecepatan 24 jam · status):`);
    for (const p of o.prisma) {
      if (p.nonaktif) {
        baris.push(`${p.label}: nonaktif`);
        continue;
      }
      if (p.mmAkhir === null) {
        baris.push(`${p.label}: tidak terbaca${p.running > 0 ? ` ${p.running} running` : ""} · ${p.status}`);
        continue;
      }
      const dekat =
        p.status === "Normal" && p.batasWaspadaMm && p.mmAkhir >= RASIO_MENDEKATI * p.batasWaspadaMm
          ? ` ⚠ ${angka((100 * p.mmAkhir) / p.batasWaspadaMm)}% ambang Waspada`
          : "";
      baris.push(
        `${p.label}: ${angka(p.mmAkhir)} mm · ${p.deltaMm === null ? "—" : `${bertanda(p.deltaMm)} mm`} · ` +
          `${p.lajuMmHari === null ? "—" : `${bertanda(p.lajuMmHari, 1)} mm/hari`} · ${p.status}${dekat}`
      );
    }
  }
  baris.push(
    o.kejadian.length === 0
      ? "Kejadian: tidak ada"
      : `Kejadian: ${o.kejadian.map((k) => teksKejadian(k, o.akhir)).join("; ")}`
  );
  if (o.acuanR0) baris.push(`Acuan R0: ${o.acuanR0}`);
  if (o.r0Prisma) baris.push(o.r0Prisma);
  return baris.join("\n");
}

// ── Kesehatan alat ──────────────────────────────────────────────────────────

export type Rentang = [number, number] | null;

export interface DataAlat {
  idLogger: string;
  menitData: number;
  menitRentang: number;
  baterai: Rentang;
  powerRts: Rentang;
  suhu: Rentang;
  kelembapan: Rentang;
  /** Kenaikan penghitung restart logger dalam rentang; null bila tidak ada data. */
  restart: number | null;
  /** Menit dengan status SD selain 1. */
  sdBukanSatu: number;
  tiltX: Rentang;
  tiltY: Rentang;
}

/** "11,6–12,1 V"; nilai negatif memakai tanda minus dan "s/d" supaya tidak terbaca sebagai rentang. */
const rentang = (r: Rentang, desimal: number, s: string): string | null => {
  if (!r) return null;
  const tulis = (x: number) => angka(x, desimal).replace(/^-/, "−");
  const [a, b] = [tulis(r[0]), tulis(r[1])];
  const isi = a === b ? a : r[0] < 0 || r[1] < 0 ? `${a} s/d ${b}` : `${a}–${b}`;
  return `${isi} ${s}`.trim();
};

export function persenData(a: DataAlat): number {
  return a.menitRentang > 0 ? (100 * Math.min(a.menitData, a.menitRentang)) / a.menitRentang : 0;
}

/** Grup Teknis, 07:00 (bisa diubah). */
export function teksKesehatanAlat(o: {
  namaSite: string;
  mulai: string;
  akhir: string;
  alat: DataAlat;
  berhasil: ReadonlyArray<{ label: string; persen: number | null }>;
}): string {
  const a = o.alat;
  const daya = [
    rentang(a.baterai, 1, "V") && `Baterai logger ${rentang(a.baterai, 1, "V")}`,
    rentang(a.powerRts, 1, "V") && `Power RTS ${rentang(a.powerRts, 1, "V")}`,
    rentang(a.suhu, 0, "°C") && `suhu ${rentang(a.suhu, 0, "°C")}`,
    rentang(a.kelembapan, 0, "%") && `kelembapan ${rentang(a.kelembapan, 0, "%")}`,
  ].filter(Boolean);
  const tilt = [
    rentang(a.tiltX, 3, "") && `X ${rentang(a.tiltX, 3, "")}`,
    rentang(a.tiltY, 3, "") && `Y ${rentang(a.tiltY, 3, "")}`,
  ].filter(Boolean);
  const baris = [
    `*[Kesehatan alat] ${o.namaSite} · ${fmtWaktuPendek(o.mulai)} → ${fmtWaktuPendek(o.akhir)}*`,
    `Data logger ${a.idLogger}: ${angka(a.menitData)}/${angka(a.menitRentang)} menit (${angka(persenData(a))}%)`,
  ];
  if (daya.length > 0) baris.push(daya.join(" · "));
  baris.push(
    `Restart logger: ${a.restart === null ? "—" : `${a.restart}×`} · SD card: ${
      a.sdBukanSatu > 0 ? `status bukan 1 selama ${teksDurasi(a.sdBukanSatu * 60_000)}` : "normal"
    }`
  );
  if (tilt.length > 0) baris.push(`Kemiringan ${tilt.join(" · ")}`);
  if (o.berhasil.length > 0) {
    baris.push(
      `Tembakan berhasil: ${o.berhasil.map((b) => `${b.label} ${b.persen === null ? "—" : `${angka(b.persen)}%`}`).join(" · ")}`
    );
  }
  return baris.join("\n");
}

// ── Ringkasan harian ────────────────────────────────────────────────────────

/** Masalah perangkat untuk ringkasan harian; kosong = normal. */
export function masalahPerangkat(a: DataAlat, batasBateraiV: number): string[] {
  const m: string[] = [];
  const p = persenData(a);
  if (p < 95) m.push(`data logger ${angka(p)}%`);
  if (a.baterai && a.baterai[0] < batasBateraiV) m.push(`baterai rendah ${angka(a.baterai[0], 1)} V`);
  if (a.restart && a.restart > 0) m.push(`logger restart ${a.restart}×`);
  if (a.sdBukanSatu > 0) m.push("status SD card berubah");
  return m;
}

/** Grup Office, 07:00 (bisa diubah). */
export function teksRingkasanHarian(o: {
  namaSite: string;
  akhir: string;
  tingkatSite: StatusLabel;
  jumlahRunning: number;
  persenBerhasil: number | null;
  persenData: number;
  kejadianBaru: number;
  verifikasiBenar: number;
  verifikasiPalsu: number;
  masalah: readonly string[];
}): string {
  const tanggal = fmtWaktuPendek(o.akhir).replace(/ \d\d:\d\d$/, "");
  return [
    `*[Ringkasan Harian] ${o.namaSite} · ${tanggal}*`,
    `Status site: ${o.tingkatSite === "Normal" ? "AMAN" : o.tingkatSite.toUpperCase()}`,
    `Sistem aktif ${angka(o.persenData)}% · ${angka(o.jumlahRunning)} running` +
      (o.persenBerhasil === null ? "" : ` · tembakan berhasil ${angka(o.persenBerhasil)}%`),
    `Peringatan: ${o.kejadianBaru} baru · ${o.verifikasiBenar} diverifikasi benar · ${o.verifikasiPalsu} diverifikasi palsu`,
    `Perangkat: ${o.masalah.length === 0 ? "normal" : o.masalah.join(" · ")}`,
  ].join("\n");
}
