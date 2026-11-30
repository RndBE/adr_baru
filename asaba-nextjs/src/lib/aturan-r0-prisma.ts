/**
 * R0 per prisma — aturan murni (diminta 30 Nov 2026).
 *
 * R0 site memberi satu titik nol untuk semua prisma: tembakan tiap prisma di
 * sesi bertanda log_kontrol.r0 = 1. R0 prisma menggantikannya untuk SATU
 * prisma, untuk SELURUH riwayat prisma itu: tembakan yang dipilih jadi titik
 * nolnya, dan setiap running (sebelum maupun sesudahnya) dihitung terhadapnya.
 * Perilakunya sama dengan mengganti R0 site, hanya terbatas pada satu prisma.
 *
 * Bedanya dengan acuan baru sesudah arah bidik diperbarui (aturan-acuan.ts):
 * acuan baru hanya berlaku untuk running SESUDAH tembakannya, supaya
 * pergeseran yang memicu alarm tetap terbaca. Menetapkan R0 prisma menghapus
 * acuan baru prisma itu, sama seperti mengganti R0 site menghapus semuanya.
 *
 * Urutan titik nol satu prisma pada satu running:
 *   acuan baru (arah bidik, bila berlaku untuk running itu)
 *   → R0 prisma (bila ada)
 *   → tembakan prisma itu di sesi R0 site.
 *
 * Sisi basis data di r0-prisma.ts; tabelnya dibuat migrasi 035.
 */
import { indeksStatus, type StatusLabel } from "@/lib/ambang";
import { fmtWaktuPendek } from "@/lib/aturan-kejadian";
import { labelPrisma } from "@/lib/label-prisma";

/**
 * Tingkat yang disimpan sesudah titik nol prisma diganti.
 *
 * Turun (atau sama) langsung berlaku: titik nol baru memang dipilih untuk
 * menerima posisi prisma sekarang. NAIK tidak langsung berlaku: tingkat yang
 * naik karena titik nol diganti tetap harus lewat konfirmasi running berikutnya
 * seperti kenaikan biasa, supaya sirene tidak menyala dari satu klik.
 */
export function tingkatSesudahGantiR0(dari: StatusLabel, hitungan: StatusLabel): StatusLabel {
  return indeksStatus(hitungan) <= indeksStatus(dari) ? hitungan : dari;
}

const mm = (v: number | null) => (v === null ? "—" : `${Math.round(v)} mm`);

/** Bahan baris perubahan setelan saat R0 prisma ditetapkan atau dicabut. */
export interface GantiR0Prisma {
  idPrisma: string;
  namaPrisma?: string | null;
  /** "tetapkan" = R0 sendiri dipasang; "cabut" = kembali ke R0 site. */
  jenis: "tetapkan" | "cabut";
  /** Jam mulai running yang tembakannya jadi titik nol baru (cabut: running R0 site). */
  waktuSesi: string | null;
  /**
   * Pergeseran tembakan titik nol baru seperti tampil sebelum ini: terhadap
   * acuan arah bidik bila berlaku di running itu, selain itu titik nol lama.
   */
  geserDibuangMm: number | null;
  /** Pergeseran bacaan terakhir prisma terhadap titik nol lama dan baru. */
  nilaiLamaMm: number | null;
  nilaiBaruMm: number | null;
  dari: StatusLabel;
  ke: StatusLabel;
  alasan?: string | null;
}

/** Satu baris untuk pesan [Perubahan setelan] (laporan-wa.ts teksPerubahanSetelan). */
export function barisGantiR0Prisma(o: GantiR0Prisma): string {
  const ini = labelPrisma(o.idPrisma, o.namaPrisma);
  const kapan = o.waktuSesi ? `running ${fmtWaktuPendek(o.waktuSesi)}` : null;
  const awal =
    o.jenis === "tetapkan"
      ? `R0 ${ini} diganti ke ${kapan ?? "running lain"}` +
        (o.geserDibuangMm !== null ? ` (tembakan itu ${mm(o.geserDibuangMm)} dari acuan sebelumnya)` : "")
      : `R0 ${ini} kembali ke R0 site${kapan ? ` (${kapan})` : ""}`;
  const nilai =
    o.nilaiLamaMm !== null || o.nilaiBaruMm !== null
      ? `; pergeseran terakhir ${mm(o.nilaiLamaMm)} → ${mm(o.nilaiBaruMm)}`
      : "";
  const tingkat = o.dari !== o.ke ? `, ${o.dari} → ${o.ke}` : "";
  const alasan = o.alasan?.trim() ? `. Alasan: ${o.alasan.trim()}` : "";
  return `${awal}${nilai}${tingkat}${alasan}`;
}

/** Baris perubahan setelan saat R0 site diganti. */
export function barisGantiR0Site(o: {
  waktuSesi: string | null;
  idLog: string;
  /** R0 prisma yang ikut dicabut. */
  dicabut: ReadonlyArray<{ idPrisma: string; namaPrisma?: string | null }>;
}): string {
  const kapan = o.waktuSesi ? `running ${fmtWaktuPendek(o.waktuSesi)}` : `sesi ${o.idLog}`;
  const cabut = o.dicabut.length
    ? `; R0 sendiri ${o.dicabut.map((p) => labelPrisma(p.idPrisma, p.namaPrisma)).join(", ")} ikut dicabut`
    : "";
  return `R0 site diganti ke ${kapan}${cabut}`;
}

/**
 * Baris kaki pesan dan ringkasan: prisma mana yang titik nolnya bukan R0 site.
 * Null bila tidak ada.
 */
export function teksR0Prisma(
  daftar: ReadonlyArray<{ idPrisma: string; waktuSesi: string }>,
  namaPrisma?: Readonly<Record<string, string | null>>
): string | null {
  if (daftar.length === 0) return null;
  const isi = [...daftar]
    .sort((a, b) => a.idPrisma.localeCompare(b.idPrisma, undefined, { numeric: true }))
    .map((a) => `${labelPrisma(a.idPrisma, namaPrisma?.[a.idPrisma])} running ${fmtWaktuPendek(a.waktuSesi)}`)
    .join(", ");
  return `R0 sendiri: ${isi}`;
}

/** Alasan dirapikan: kosong = null, dipotong ke panjang kolom. */
export function rapikanAlasan(v: unknown): string | null {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return s ? s.slice(0, 255) : null;
}
