import type { PengukuranRow } from "@/components/monitoring/derive";

/**
 * Berkas PDF "Hasil Penembakan RTS".
 *
 * Isinya mengikuti berkas Excel (excel-hasil-pengukuran.ts): judul yang sama,
 * dua baris kepala kolom, 19 kolom dalam METER, dan kolom "Tanggal Running" di
 * paling kiri untuk rentang tanggal. Ini format kita sendiri sampai ada format
 * laporan resmi dari CMI.
 *
 * Yang berbeda dari Excel hanya yang memang perlu di kertas:
 * - angka ditulis 4 desimal seperti tabel di halaman, sedangkan Excel menyimpan
 *   angka mentah;
 * - kepala kolom diulang di tiap halaman;
 * - kaki halaman berisi waktu cetak dan nomor halaman.
 *
 * Dokumennya disusun sebagai objek biasa (susunDokumenPdf), jadi bisa diuji
 * tanpa pdfmake dan bisa dipakai lagi kalau nanti laporan dibuat di server.
 * pdfmake beserta fontnya (±4 MB) baru di-import saat Unduh ditekan.
 */

/**
 * Batas rentang Unduh PDF. Running tiap 10 menit dengan 10 prisma = 1.440
 * baris per hari, ±35 halaman; rentang 31 hari seperti Excel jadi lebih dari
 * 1.000 halaman yang tidak akan dibaca orang.
 */
export const MAKS_HARI_PDF = 7;

/** Satu running dalam berkas. `waktu` null = berkas satu running. */
export interface BlokPdf {
  waktu: string | null;
  rows: PengukuranRow[];
}

/** Kepala kolom baris kedua, A…S, sama dengan Excel. */
const SUB_KEPALA = [
  "",
  "",
  "X",
  "Y",
  "Z",
  "HA",
  "VA",
  "Slop Dis",
  "X",
  "Y",
  "Z",
  "HA",
  "VA",
  "Slop Dis",
  "ΔX",
  "ΔY",
  "ΔZ",
  "Linear",
  "",
];

/**
 * Lebar relatif tiap kolom, kira-kira lebar isinya dalam point pada huruf
 * 6 pt (mis. Y = "9862345.1234", arah = "226.57 (Barat Daya)"). Disebar ke
 * lebar kertas, jadi tiap baris cukup satu garis dan tabel rentang tidak
 * berlipat jumlah halamannya.
 */
const BOBOT = [24, 30, 39, 43, 31, 31, 31, 29, 39, 43, 31, 31, 31, 29, 26, 26, 26, 26, 62];
/** "01-12-2026 00:20" */
const BOBOT_WAKTU = 54;

/** A4 mendatar dalam point. */
const LEBAR_KERTAS = 841.89;
const MARGIN_X = 20;
const MARGIN_Y = 28;
/** Padding kiri + kanan sel dan satu garis, ditambahkan pdfmake di luar `widths`. */
const PADDING_SEL = 2;
const GARIS = 0.5;

const angka = (v: unknown): string => {
  if (v === null || v === undefined || v === "") return "-";
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(4) : String(v);
};

const teks = (v: unknown): string =>
  v === null || v === undefined || v === "" ? "-" : String(v);

/** 19 nilai satu prisma, urutan kolom sama dengan berkas Excel. */
export function isiBarisPdf(row: PengukuranRow): string[] {
  const t = row.temp_tembak ?? {};
  return [
    teks(row.id_prisma),
    row.nama_prisma || "-",
    angka(t.E0),
    angka(t.N0),
    angka(t.Z0),
    teks(t.HA0),
    teks(t.VA0),
    teks(t.SD0),
    angka(t.E1),
    angka(t.N1),
    angka(t.Z1),
    teks(t.HA1),
    teks(t.VA1),
    teks(t.SD1),
    angka(t.DE),
    angka(t.DN),
    angka(t.DZ),
    angka(t.linear),
    teks(t.arah_pergeseran),
  ];
}

type Sel = { text: string; rowSpan?: number; colSpan?: number; style?: string } | Record<string, never>;

export interface TabelPdf {
  headerRows: 2;
  dontBreakRows: true;
  widths: number[];
  body: Sel[][];
}

/** Tabel lengkap: dua baris kepala (diulang tiap halaman) lalu satu baris per prisma. */
export function susunTabelPdf(blok: BlokPdf[]): TabelPdf {
  const denganWaktu = blok.some((b) => b.waktu !== null);
  const kosong = {} as Record<string, never>;
  const kepala = (text: string, extra: Partial<{ rowSpan: number; colSpan: number }> = {}): Sel => ({
    text,
    style: "kepala",
    ...extra,
  });

  // Sel yang tertutup rowSpan/colSpan tetap harus ada sebagai objek kosong.
  const baris1: Sel[] = [
    kepala("Nomor Prisma", { rowSpan: 2 }),
    kepala("Nama Prisma", { rowSpan: 2 }),
    kepala("Awal Pengukuran", { colSpan: 6 }),
    kosong,
    kosong,
    kosong,
    kosong,
    kosong,
    kepala("Hasil Pengukuran", { colSpan: 6 }),
    kosong,
    kosong,
    kosong,
    kosong,
    kosong,
    kepala("Pergeseran", { colSpan: 4 }),
    kosong,
    kosong,
    kosong,
    kepala("Arah Pergeseran", { rowSpan: 2 }),
  ];
  const baris2: Sel[] = SUB_KEPALA.map((s) => (s ? kepala(s) : kosong));

  const body: Sel[][] = [
    denganWaktu ? [kepala("Tanggal Running", { rowSpan: 2 }), ...baris1] : baris1,
    denganWaktu ? [kosong, ...baris2] : baris2,
  ];
  for (const b of blok) {
    for (const row of b.rows) {
      const isi = isiBarisPdf(row).map((text) => ({ text }));
      body.push(denganWaktu ? [{ text: b.waktu ?? "-" }, ...isi] : isi);
    }
  }

  const bobot = denganWaktu ? [BOBOT_WAKTU, ...BOBOT] : BOBOT;
  const total = bobot.reduce((a, b) => a + b, 0);
  const ruang = LEBAR_KERTAS - 2 * MARGIN_X - bobot.length * (2 * PADDING_SEL + GARIS) - GARIS;
  return {
    headerRows: 2,
    dontBreakRows: true,
    widths: bobot.map((b) => Math.floor(((b / total) * ruang) * 100) / 100),
    body,
  };
}

/** "06-12-2026 09:15" dari jam perangkat yang mencetak. */
export function stempelCetak(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Definisi dokumen pdfmake lengkap. */
export function susunDokumenPdf({
  namaSite,
  judulTanggal,
  blok,
  dicetak,
}: {
  namaSite: string;
  /** Baris kedua judul, mis. "Tanggal : 21-11-2025 10:11". */
  judulTanggal: string;
  blok: BlokPdf[];
  /** Waktu cetak yang sudah diformat (stempelCetak). */
  dicetak: string;
}) {
  const judul = `Hasil Penembakan RTS ${namaSite} PT MIP`;
  const garis = () => GARIS;
  const padding = () => PADDING_SEL;
  return {
    pageSize: "A4",
    pageOrientation: "landscape",
    pageMargins: [MARGIN_X, MARGIN_Y, MARGIN_X, MARGIN_Y],
    info: { title: judul, subject: judulTanggal, creator: "ADR Monitoring" },
    defaultStyle: { font: "Roboto", fontSize: blok.some((b) => b.waktu !== null) ? 6 : 6.5, alignment: "center" },
    styles: {
      judul: { fontSize: 13, bold: true },
      tanggal: { fontSize: 9, margin: [0, 2, 0, 8] },
      kepala: { bold: true, fillColor: "#eeeeee" },
    },
    content: [
      { text: judul, style: "judul" },
      { text: judulTanggal, style: "tanggal" },
      {
        table: susunTabelPdf(blok),
        layout: {
          hLineWidth: garis,
          vLineWidth: garis,
          paddingLeft: padding,
          paddingRight: padding,
          paddingTop: () => 1.5,
          paddingBottom: () => 1.5,
        },
      },
    ],
    footer: (halaman: number, total: number) => ({
      margin: [MARGIN_X, 10, MARGIN_X, 0],
      fontSize: 7,
      color: "#555555",
      columns: [
        { text: `Dicetak ${dicetak}`, alignment: "left" },
        { text: `Halaman ${halaman} dari ${total}`, alignment: "right" },
      ],
    }),
  };
}

async function jadiBlob(dokumen: object): Promise<Blob> {
  const [modPdf, modFont] = await Promise.all([
    import("pdfmake/build/pdfmake"),
    import("pdfmake/build/vfs_fonts"),
  ]);
  // Modul UMD: tergantung bundler isinya ada di `default` atau di modulnya sendiri.
  const pdfMake = (modPdf.default ?? modPdf) as typeof modPdf.default;
  const vfs = (modFont.default ?? modFont) as typeof modFont.default;
  pdfMake.addVirtualFileSystem(vfs);
  return new Promise((resolve) => pdfMake.createPdf(dokumen).getBlob(resolve));
}

/** PDF satu running — isi sama dengan Excel running terpilih. */
export async function buatPdfHasilPengukuran({
  rows,
  namaSite,
  tanggal,
}: {
  rows: PengukuranRow[];
  namaSite: string;
  /** Tanggal sesi yang sudah diformat, mis. "21-11-2025 10:11". */
  tanggal: string;
}): Promise<Blob> {
  return jadiBlob(
    susunDokumenPdf({
      namaSite,
      judulTanggal: `Tanggal : ${tanggal}`,
      blok: [{ waktu: null, rows }],
      dicetak: stempelCetak(new Date()),
    })
  );
}

/** PDF beberapa running: kolom "Tanggal Running" + 19 kolom yang sama. */
export async function buatPdfHasilPengukuranRentang({
  running,
  namaSite,
  rentang,
}: {
  running: Array<{ waktu: string; rows: PengukuranRow[] }>;
  namaSite: string;
  /** Rentang yang sudah diformat, mis. "28-11-2026 00:00 s.d. 29-11-2026 23:59". */
  rentang: string;
}): Promise<Blob> {
  return jadiBlob(
    susunDokumenPdf({
      namaSite,
      judulTanggal: `Tanggal : ${rentang} (${running.length} running)`,
      blok: running,
      dicetak: stempelCetak(new Date()),
    })
  );
}

/** Nama berkas: "Hasil_Pengukuran_21_11_2025_10_11.pdf". */
export function namaBerkasPdf(tanggal: string): string {
  return `Hasil_Pengukuran_${tanggal.replace(/[\s:-]/g, "_")}.pdf`;
}

/** Nama berkas rentang: "Hasil_Pengukuran_28_11_2026_sd_29_11_2026.pdf". */
export function namaBerkasPdfRentang(dari: string, sampai: string): string {
  const bersih = (s: string) => s.replace(/[\s:/-]/g, "_");
  return `Hasil_Pengukuran_${bersih(dari)}_sd_${bersih(sampai)}.pdf`;
}
