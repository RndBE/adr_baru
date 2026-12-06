import { statusPergeseran, statusTerburuk, batasMasuk, type AmbangSite, type StatusLabel } from "@/lib/ambang";
import { ambangDenganToleransi, type AkurasiRts } from "@/lib/akurasi-rts";
import { arah8ID } from "@/lib/coordinates";
import type { KonturLaporan } from "@/lib/kontur-garis";

/**
 * Isi laporan PDF "Pemantauan Pergeseran Prisma", dihitung dari respons
 * /api/hasil-pengukuran/rentang. Murni: tidak menyentuh DOM, jaringan, atau
 * pdfmake, jadi bisa diuji dan nanti dipakai juga oleh laporan otomatis.
 *
 * Aturan yang dipakai, dan ditulis juga di laporannya:
 * - Pergeseran = posisi siklus dikurangi acuan prisma itu (R0 atau acuan baru
 *   sesudah arah bidik diperbarui), dalam mm. Δh = √(ΔE² + ΔN²).
 * - Status tiap prisma memakai ambang site + toleransi alat prisma itu, sama
 *   dengan alarm (akurasi-rts.ts).
 * - Siklus valid = siklus yang orientasi alatnya normal menurut backsight
 *   (orientasi-bs.ts). Siklus yang orientasinya melewati ambang tetap tampil di
 *   tabel tiap siklus tetapi tidak ikut rata-rata harian.
 * - Rata-rata harian = rata-rata ΔE, ΔN, ΔH semua bacaan sah pada siklus valid
 *   hari itu; Δh dihitung dari rata-rata ΔE dan ΔN.
 * - Kecepatan = besar perubahan vektor (ΔE, ΔN) rata-rata harian dibagi jumlah
 *   hari. Harian: terhadap hari sebelumnya. Rentang: hari pertama ke terakhir.
 */

// ── Bentuk respons API (hanya bagian yang dipakai) ──────────────────────────

export interface BarisRentangApi {
  id_prisma: string;
  nama_prisma: string;
  jenis?: string;
  toleransi_mm?: number;
  temp_tembak: {
    E1?: number | string;
    N1?: number | string;
    Z1?: number | string;
    DE?: number | string;
    DN?: number | string;
    DZ?: number | string;
    SD1?: string;
    tertembak?: boolean;
    acuan_sah?: boolean;
  };
}

export interface OrientasiApi {
  perBs: Array<{ nama: string; dZMili: number }>;
  dZMili: number | null;
  lewat: boolean;
  sepakat: boolean | null;
}

export interface DataRentangApi {
  site: {
    slug: string;
    nama: string;
    ambang?: AmbangSite;
    akurasi?: AkurasiRts;
    utm?: { zone: number; north: boolean };
    rts?: { E: number; N: number; Z: number } | null;
    satuan_sudut?: string;
    /** Ortofoto Peta 3D (latar denah PDF); null bila site belum punya. */
    basemap?: {
      url: string;
      nodataUrl: string | null;
      minE: number;
      maxE: number;
      minN: number;
      maxN: number;
      demUrl?: string | null;
      demMinZ?: number | null;
      demMaxZ?: number | null;
    } | null;
  };
  dari: string;
  sampai: string;
  r0?: { id_log: string; waktu: string | null } | null;
  interval_menit?: number | null;
  sesi: Array<{ id_log: string; waktu: string; rows: BarisRentangApi[]; orientasi?: OrientasiApi | null }>;
  /** Garis kontur Peta 3D di sekitar prisma; hanya bila diminta dengan &kontur=1. */
  kontur?: KonturLaporan | null;
}

// ── Bentuk laporan ──────────────────────────────────────────────────────────

export interface PrismaLaporan {
  id: string;
  nama: string;
  toleransiMm: number;
  /** Ambang site + toleransi prisma ini. */
  ambang: AmbangSite | null;
  /** Jarak miring terakhir dari RTS, meter. */
  jarakM: number | null;
}

/** Satu bacaan prisma pantau di satu siklus. Angka null = tidak terbaca. */
export interface BacaanSiklus {
  id: string;
  nama: string;
  E: number | null;
  N: number | null;
  H: number | null;
  /** mm terhadap acuan. */
  dE: number | null;
  dN: number | null;
  dH: number | null;
  dh: number | null;
  status: StatusLabel | null;
}

export interface SiklusLaporan {
  /** "YYYY-MM-DD HH:MM:SS" jam dinding. */
  waktu: string;
  orientasi: OrientasiApi | null;
  /** Orientasi normal (atau tidak ada backsight untuk diperiksa). */
  valid: boolean;
  bacaan: BacaanSiklus[];
}

export interface RataPrisma {
  id: string;
  nama: string;
  /** Jarak miring terakhir dari RTS, meter. */
  jarakM: number | null;
  E: number;
  N: number;
  H: number;
  dE: number;
  dN: number;
  dH: number;
  dh: number;
  /** Δ3D = √(ΔE² + ΔN² + ΔH²). */
  d3: number;
  /** mm/hari; null bila belum ada hari pembanding. */
  kec: number | null;
  status: StatusLabel | null;
  /** Batas masuk Waspada prisma ini (ambang site + toleransi), mm. */
  ambangWaspadaMm: number | null;
  /** Banyak bacaan yang dirata-rata. */
  n: number;
}

export interface HarianLaporan {
  /** "YYYY-MM-DD". */
  tanggal: string;
  siklusValid: number;
  siklusTercatat: number;
  /** Rata-rata vektor (ΔE, ΔN) semua prisma — gerak kelompok. */
  resultanMm: number | null;
  arahDeg: number | null;
  terbesarMm: number | null;
  terbesarNama: string | null;
  kecRata: number | null;
  status: StatusLabel | null;
  perPrisma: RataPrisma[];
}

export interface StatistikKelompok {
  resultanMm: number;
  arahDeg: number | null;
  arahTeks: string | null;
  terbesar: { mm: number; nama: string } | null;
  medianMm: number | null;
  terkecilMm: number | null;
  /** Panjang rata-rata vektor satuan × 100: 100 = semua searah. */
  keseragamanPct: number | null;
  /** Selisih vektor terbesar antara dua prisma, mm. */
  bedaGerakMm: number | null;
  /** Simpangan baku sirkular arah gerak, derajat. */
  simpanganArahDeg: number | null;
  /** Simpangan baku besar geser (Δh), mm. */
  sebaranMm: number | null;
  kecRata: number | null;
  kecTertinggi: { nilai: number; nama: string } | null;
}

export interface LaporanPemantauan {
  site: { slug: string; nama: string };
  /** "YYYY-MM-DD HH:MM:SS" — rentang yang diminta. */
  dari: string;
  sampai: string;
  /** Hari kalender yang tercakup rentang. */
  jumlahHari: number;
  dibuat: string;
  intervalMenit: number | null;
  r0Waktu: string | null;
  jumlahPantau: number;
  jumlahBacksight: number;
  akurasi: AkurasiRts | null;
  utm: { zone: number; north: boolean } | null;
  rts: { E: number; N: number; Z: number } | null;
  /** Relief site untuk denah; null bila site tidak punya DEM Peta 3D. */
  kontur: KonturLaporan | null;
  satuanSudut: string;
  ambangSite: AmbangSite | null;
  prisma: PrismaLaporan[];
  /** Urut waktu, lama ke baru. */
  siklus: SiklusLaporan[];
  harian: HarianLaporan[];
  /** Rata-rata per prisma pada hari terakhir yang punya data. */
  akhir: RataPrisma[];
  tanggalAkhir: string | null;
  statistik: StatistikKelompok;
  siklusValid: number;
  siklusTercatat: number;
  siklusOrientasiLewat: number;
  statusTerburuk: StatusLabel | null;
  /** Prisma penentu status terburuk (Δh terbesar di antara yang statusnya terburuk). */
  penentu: RataPrisma | null;
}

// ── Pembantu ────────────────────────────────────────────────────────────────

const angka = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

const rata = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

const tanggalDari = (waktu: string) => waktu.slice(0, 10);

/** Selisih hari kalender dua tanggal "YYYY-MM-DD". */
export function selisihHari(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/** Azimut dari utara searah jarum jam, derajat; null untuk vektor nol. */
export function azimutDeg(dE: number, dN: number): number | null {
  if (Math.hypot(dE, dN) < 1e-9) return null;
  return arah8ID(dE, dN).bearing;
}

/** "barat laut", dsb. */
export function namaArah(deg: number): string {
  return arah8ID(Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)).arah_id.toLowerCase();
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ── Penyusun ────────────────────────────────────────────────────────────────

export function susunLaporan(data: DataRentangApi, dibuat: string): LaporanPemantauan {
  const ambangSite = data.site.ambang ?? null;

  // Prisma pantau, urutan pertama kali muncul (respons sudah urut slot).
  const prismaPeta = new Map<string, PrismaLaporan>();
  const backsight = new Set<string>();
  for (const s of data.sesi) {
    for (const r of s.rows) {
      if (r.jenis === "bs") {
        backsight.add(r.id_prisma);
        continue;
      }
      const tol = Math.max(0, angka(r.toleransi_mm) ?? 0);
      const jarak = angka(r.temp_tembak.SD1);
      const lama = prismaPeta.get(r.id_prisma);
      prismaPeta.set(r.id_prisma, {
        id: r.id_prisma,
        nama: r.nama_prisma || lama?.nama || r.id_prisma,
        // Toleransi dan jarak dari bacaan terakhir: jaraknya nyaris tetap.
        toleransiMm: tol || lama?.toleransiMm || 0,
        ambang: ambangSite ? ambangDenganToleransi(ambangSite, tol || lama?.toleransiMm || 0) : null,
        jarakM: jarak && jarak > 0 ? jarak : lama?.jarakM ?? null,
      });
    }
  }
  const prisma = [...prismaPeta.values()];

  const siklus: SiklusLaporan[] = data.sesi.map((s) => {
    const peta = new Map(s.rows.filter((r) => r.jenis !== "bs").map((r) => [r.id_prisma, r]));
    const bacaan = prisma.map((p): BacaanSiklus => {
      const r = peta.get(p.id);
      const t = r?.temp_tembak;
      const sah = !!t && t.tertembak !== false && t.acuan_sah !== false;
      const dE = sah ? (angka(t?.DE) ?? 0) * 1000 : null;
      const dN = sah ? (angka(t?.DN) ?? 0) * 1000 : null;
      const dH = sah ? (angka(t?.DZ) ?? 0) * 1000 : null;
      const dh = dE !== null && dN !== null ? Math.hypot(dE, dN) : null;
      return {
        id: p.id,
        nama: r?.nama_prisma || p.nama,
        E: sah ? angka(t?.E1) : null,
        N: sah ? angka(t?.N1) : null,
        H: sah ? angka(t?.Z1) : null,
        dE,
        dN,
        dH,
        dh,
        status: dh !== null && p.ambang ? statusPergeseran(dh, p.ambang) : null,
      };
    });
    const orientasi = s.orientasi ?? null;
    return { waktu: s.waktu, orientasi, valid: !orientasi?.lewat, bacaan };
  });

  // Rata-rata harian per prisma.
  const perTanggal = new Map<string, SiklusLaporan[]>();
  for (const s of siklus) {
    const t = tanggalDari(s.waktu);
    perTanggal.set(t, [...(perTanggal.get(t) ?? []), s]);
  }

  const harian: HarianLaporan[] = [];
  const sebelumnya = new Map<string, { tanggal: string; dE: number; dN: number }>();
  for (const [tanggal, daftar] of [...perTanggal.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const valid = daftar.filter((s) => s.valid);
    const perPrisma: RataPrisma[] = [];
    for (const p of prismaPeta.values()) {
      const b = valid
        .map((s) => s.bacaan.find((x) => x.id === p.id))
        .filter((x): x is BacaanSiklus => !!x && x.dE !== null && x.E !== null);
      if (b.length === 0) continue;
      const dE = rata(b.map((x) => x.dE as number));
      const dN = rata(b.map((x) => x.dN as number));
      const dH = rata(b.map((x) => x.dH as number));
      const dh = Math.hypot(dE, dN);
      const lalu = sebelumnya.get(p.id);
      const jeda = lalu ? selisihHari(lalu.tanggal, tanggal) : 0;
      perPrisma.push({
        id: p.id,
        nama: b[b.length - 1].nama || p.nama,
        jarakM: p.jarakM,
        E: rata(b.map((x) => x.E as number)),
        N: rata(b.map((x) => x.N as number)),
        H: rata(b.map((x) => x.H as number)),
        dE,
        dN,
        dH,
        dh,
        d3: Math.hypot(dE, dN, dH),
        kec: lalu && jeda > 0 ? Math.hypot(dE - lalu.dE, dN - lalu.dN) / jeda : null,
        status: p.ambang ? statusPergeseran(dh, p.ambang) : null,
        ambangWaspadaMm: p.ambang ? batasMasuk("Waspada", p.ambang) : null,
        n: b.length,
      });
      sebelumnya.set(p.id, { tanggal, dE, dN });
    }
    const terbesar = perPrisma.reduce<RataPrisma | null>((m, x) => (!m || x.dh > m.dh ? x : m), null);
    const resE = perPrisma.length ? rata(perPrisma.map((x) => x.dE)) : null;
    const resN = perPrisma.length ? rata(perPrisma.map((x) => x.dN)) : null;
    const kec = perPrisma.map((x) => x.kec).filter((v): v is number => v !== null);
    harian.push({
      tanggal,
      siklusValid: valid.length,
      siklusTercatat: daftar.length,
      resultanMm: resE !== null && resN !== null ? Math.hypot(resE, resN) : null,
      arahDeg: resE !== null && resN !== null ? azimutDeg(resE, resN) : null,
      terbesarMm: terbesar?.dh ?? null,
      terbesarNama: terbesar?.nama ?? null,
      kecRata: kec.length ? rata(kec) : null,
      status: statusTerburuk(perPrisma.map((x) => x.status)),
      perPrisma,
    });
  }

  // Hari terakhir yang punya rata-rata; kecepatan rentang dari hari pertama.
  const hariAkhir = [...harian].reverse().find((h) => h.perPrisma.length > 0) ?? null;
  const akhir: RataPrisma[] = (hariAkhir?.perPrisma ?? []).map((x) => {
    const awal = harian.find((h) => h.perPrisma.some((y) => y.id === x.id));
    const a = awal?.perPrisma.find((y) => y.id === x.id);
    const jeda = awal && hariAkhir ? selisihHari(awal.tanggal, hariAkhir.tanggal) : 0;
    return { ...x, kec: a && jeda > 0 ? Math.hypot(x.dE - a.dE, x.dN - a.dN) / jeda : null };
  });

  const statistik = hitungStatistik(akhir);
  const statusAkhir = statusTerburuk(akhir.map((x) => x.status));
  const penentu =
    akhir
      .filter((x) => x.status === statusAkhir)
      .reduce<RataPrisma | null>((m, x) => (!m || x.dh > m.dh ? x : m), null) ?? null;

  const hariDari = tanggalDari(data.dari);
  const hariSampai = tanggalDari(data.sampai);

  return {
    site: { slug: data.site.slug, nama: data.site.nama },
    dari: data.dari,
    sampai: data.sampai,
    jumlahHari: selisihHari(hariDari, hariSampai) + 1,
    dibuat,
    intervalMenit: data.interval_menit ?? null,
    r0Waktu: data.r0?.waktu ?? null,
    jumlahPantau: prisma.length,
    jumlahBacksight: backsight.size,
    akurasi: data.site.akurasi ?? null,
    utm: data.site.utm ?? null,
    rts: data.site.rts ?? null,
    kontur: data.kontur?.garis.length ? data.kontur : null,
    satuanSudut: data.site.satuan_sudut ?? "gon",
    ambangSite,
    prisma,
    siklus,
    harian,
    akhir,
    tanggalAkhir: hariAkhir?.tanggal ?? null,
    statistik,
    siklusValid: siklus.filter((s) => s.valid).length,
    siklusTercatat: siklus.length,
    siklusOrientasiLewat: siklus.filter((s) => !s.valid).length,
    statusTerburuk: statusAkhir,
    penentu,
  };
}

export function hitungStatistik(akhir: RataPrisma[]): StatistikKelompok {
  const kosong: StatistikKelompok = {
    resultanMm: 0,
    arahDeg: null,
    arahTeks: null,
    terbesar: null,
    medianMm: null,
    terkecilMm: null,
    keseragamanPct: null,
    bedaGerakMm: null,
    simpanganArahDeg: null,
    sebaranMm: null,
    kecRata: null,
    kecTertinggi: null,
  };
  if (akhir.length === 0) return kosong;

  const resE = rata(akhir.map((x) => x.dE));
  const resN = rata(akhir.map((x) => x.dN));
  const arahDeg = azimutDeg(resE, resN);
  const dh = akhir.map((x) => x.dh);
  const terbesar = akhir.reduce((m, x) => (x.dh > m.dh ? x : m));

  // Arah: hanya prisma yang benar-benar bergerak.
  const bergerak = akhir.filter((x) => x.dh > 1e-6);
  let keseragamanPct: number | null = null;
  let simpanganArahDeg: number | null = null;
  if (bergerak.length > 1) {
    const sx = bergerak.reduce((a, x) => a + x.dE / x.dh, 0);
    const sy = bergerak.reduce((a, x) => a + x.dN / x.dh, 0);
    const R = Math.min(1, Math.hypot(sx, sy) / bergerak.length);
    keseragamanPct = R * 100;
    simpanganArahDeg = R > 0 ? (Math.sqrt(-2 * Math.log(R)) * 180) / Math.PI : null;
  }

  let bedaGerakMm: number | null = null;
  for (let i = 0; i < akhir.length; i++) {
    for (let j = i + 1; j < akhir.length; j++) {
      const d = Math.hypot(akhir[i].dE - akhir[j].dE, akhir[i].dN - akhir[j].dN);
      if (bedaGerakMm === null || d > bedaGerakMm) bedaGerakMm = d;
    }
  }

  const m = rata(dh);
  const sebaranMm = akhir.length > 1 ? Math.sqrt(rata(dh.map((v) => (v - m) ** 2))) : null;
  const kec = akhir.filter((x) => x.kec !== null);
  const tertinggi = kec.reduce<RataPrisma | null>((a, x) => (!a || (x.kec as number) > (a.kec as number) ? x : a), null);

  return {
    resultanMm: Math.hypot(resE, resN),
    arahDeg,
    arahTeks: arahDeg === null ? null : namaArah(arahDeg),
    terbesar: { mm: terbesar.dh, nama: terbesar.nama },
    medianMm: median(dh),
    terkecilMm: Math.min(...dh),
    keseragamanPct,
    bedaGerakMm,
    simpanganArahDeg,
    sebaranMm,
    kecRata: kec.length ? rata(kec.map((x) => x.kec as number)) : null,
    kecTertinggi: tertinggi ? { nilai: tertinggi.kec as number, nama: tertinggi.nama } : null,
  };
}
