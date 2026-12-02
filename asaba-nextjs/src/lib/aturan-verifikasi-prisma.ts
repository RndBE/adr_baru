/**
 * Verifikasi lapangan per prisma — aturan murni, teruji di
 * aturan-verifikasi-prisma.test.ts.
 *
 * Diminta 2 Des 2026: satu kejadian alarm site bisa memuat prisma yang
 * bergeser sungguhan dan prisma yang palsu. Kejadian kolam_bpp 1 Des 00:01
 * memuat tujuh prisma, sebagian benar, sebagian palsu, padahal hasilnya hanya
 * bisa satu. Sekarang tiap prisma yang terlibat diberi hasil sendiri (tabel
 * verifikasi_prisma, migrasi 037), dan kolom hasil di kejadian_alarm menjadi
 * ringkasannya.
 *
 * Prisma yang naik/bergeser lagi sesudah konfirmasi hanya menggugurkan
 * verifikasi prisma itu sendiri (kejadian-alarm.ts); yang lain tetap.
 */
import { type StatusLabel, indeksStatus } from "@/lib/ambang";
import {
  CATATAN_MAKS,
  CATATAN_MIN,
  PENYEBAB_PALSU,
  type HasilLapangan,
  fmtWaktuPendek,
  validasiVerifikasi,
} from "@/lib/aturan-kejadian";

/** Urut slot: P2 sebelum P10. Yang bukan "P<n>" di belakang, urut abjad. */
export function urutSlot(a: string, b: string): number {
  const na = /^P(\d+)$/.exec(a)?.[1];
  const nb = /^P(\d+)$/.exec(b)?.[1];
  if (na && nb) return Number(na) - Number(nb);
  if (na) return -1;
  if (nb) return 1;
  return a.localeCompare(b);
}

export interface Terlibat {
  idPrisma: string;
  tingkatMaks: StatusLabel;
  /** Pergeseran terbesar yang tercatat saat tingkatnya berubah, mm. */
  nilaiMaksMm: number | null;
}

/**
 * Prisma yang terlibat dalam satu kejadian: yang tingkat resminya naik di
 * atas Normal di dalam rentang kejadian (log_peringatan.waktu antara `mulai`
 * dan `pulih`, keduanya termasuk — baris pembuka kejadian bertanggal sama
 * dengan `mulai`), ditambah prisma puncak. Urut slot.
 */
export function prismaTerlibat(
  riwayat: ReadonlyArray<{ idPrisma: string; ke: StatusLabel; nilaiMm: number | null; waktuMs: number }>,
  k: {
    mulaiMs: number;
    pulihMs: number | null;
    prismaPuncak: string | null;
    tingkatPuncak: StatusLabel;
    nilaiPuncakMm: number | null;
  }
): Terlibat[] {
  const peta = new Map<string, Terlibat>();
  const catat = (idPrisma: string, ke: StatusLabel, mm: number | null) => {
    const lama = peta.get(idPrisma);
    if (!lama) {
      peta.set(idPrisma, { idPrisma, tingkatMaks: ke, nilaiMaksMm: mm });
      return;
    }
    if (indeksStatus(ke) > indeksStatus(lama.tingkatMaks)) lama.tingkatMaks = ke;
    if (mm !== null && (lama.nilaiMaksMm === null || mm > lama.nilaiMaksMm)) lama.nilaiMaksMm = mm;
  };
  for (const r of riwayat) {
    if (r.ke === "Normal") continue;
    if (r.waktuMs < k.mulaiMs || (k.pulihMs !== null && r.waktuMs > k.pulihMs)) continue;
    catat(r.idPrisma, r.ke, r.nilaiMm);
  }
  if (k.prismaPuncak && k.tingkatPuncak !== "Normal") catat(k.prismaPuncak, k.tingkatPuncak, k.nilaiPuncakMm);
  return [...peta.values()].sort((a, b) => urutSlot(a.idPrisma, b.idPrisma));
}

// ─── Isian dialog ───────────────────────────────────────────────────────────

export interface PilihanPrisma {
  idPrisma: string;
  hasil: HasilLapangan;
  penyebab: string | null;
}

export type HasilValidasiPrisma =
  | { ok: true; catatan: string; prisma: PilihanPrisma[] }
  | { ok: false; galat: string };

/** Paling banyak prisma dalam satu simpan — slot RTS tidak sampai sebanyak ini. */
const PRISMA_MAKS = 50;

/**
 * Isian POST verifikasi: { prisma: [{ id_prisma, hasil, penyebab? }], catatan }.
 * Satu catatan berlaku untuk semua prisma yang disimpan bersamaan.
 *
 * Bentuk lama { hasil, penyebab?, catatan } — dari halaman yang masih terbuka
 * sejak sebelum pembaruan — diterapkan ke semua prisma yang terlibat.
 */
export function validasiVerifikasiPrisma(
  body: { prisma?: unknown; hasil?: unknown; penyebab?: unknown; catatan?: unknown },
  terlibat: readonly string[]
): HasilValidasiPrisma {
  if (terlibat.length === 0) return { ok: false, galat: "Kejadian ini belum punya prisma yang bisa diverifikasi" };

  if (body.prisma === undefined) {
    const lama = validasiVerifikasi(body);
    if (!lama.ok) return lama;
    return {
      ok: true,
      catatan: lama.catatan,
      prisma: terlibat.map((idPrisma) => ({ idPrisma, hasil: lama.hasil, penyebab: lama.penyebab })),
    };
  }

  if (!Array.isArray(body.prisma) || body.prisma.length === 0) {
    return { ok: false, galat: "Pilih hasil untuk paling sedikit satu prisma" };
  }
  if (body.prisma.length > PRISMA_MAKS) return { ok: false, galat: "Terlalu banyak prisma" };

  const boleh = new Set(terlibat);
  const sudah = new Set<string>();
  const prisma: PilihanPrisma[] = [];
  for (const item of body.prisma as unknown[]) {
    const p = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const idPrisma = typeof p.id_prisma === "string" ? p.id_prisma.trim() : "";
    if (!boleh.has(idPrisma)) {
      return { ok: false, galat: `Prisma ${idPrisma || "(kosong)"} tidak terlibat dalam kejadian ini` };
    }
    if (sudah.has(idPrisma)) return { ok: false, galat: `Prisma ${idPrisma} terkirim dua kali` };
    sudah.add(idPrisma);
    if (p.hasil !== "benar" && p.hasil !== "palsu") {
      return { ok: false, galat: `Pilih hasil ${idPrisma}: benar atau palsu` };
    }
    let penyebab: string | null = null;
    if (p.hasil === "palsu") {
      const s = typeof p.penyebab === "string" ? p.penyebab.trim() : "";
      if (!(PENYEBAB_PALSU as readonly string[]).includes(s)) {
        return { ok: false, galat: `Pilih penyebab alarm palsu untuk ${idPrisma}` };
      }
      penyebab = s;
    }
    prisma.push({ idPrisma, hasil: p.hasil, penyebab });
  }

  const catatan = typeof body.catatan === "string" ? body.catatan.trim() : "";
  if (catatan.length < CATATAN_MIN) {
    return { ok: false, galat: `Catatan wajib diisi, minimal ${CATATAN_MIN} karakter` };
  }
  if (catatan.length > CATATAN_MAKS) {
    return { ok: false, galat: `Catatan paling banyak ${CATATAN_MAKS} karakter` };
  }
  return { ok: true, catatan, prisma: prisma.sort((a, b) => urutSlot(a.idPrisma, b.idPrisma)) };
}

// ─── Ringkasan kejadian ─────────────────────────────────────────────────────

export interface VerifikasiBerlaku {
  idPrisma: string;
  hasil: HasilLapangan;
  penyebab: string | null;
  /** "YYYY-MM-DD HH:mm:ss" jam dinding. */
  waktu: string;
  oleh: string | null;
}

export interface RingkasanVerifikasi {
  diverifikasi: string;
  oleh: string | null;
  hasil: HasilLapangan;
  penyebab: string | null;
}

/**
 * Isi kolom ringkasan kejadian_alarm (diverifikasi, diverifikasi_oleh, hasil,
 * penyebab), atau null selama masih ada prisma terlibat yang belum
 * diverifikasi — kejadiannya lalu tetap "perlu verifikasi".
 *
 * Hasil BENAR bila satu saja prisma benar: ada pergeseran nyata di lapangan.
 * Penyebab hanya diisi bila semuanya palsu dengan penyebab yang sama.
 * Waktu dan petugas = verifikasi terakhir.
 */
export function ringkasVerifikasi(
  terlibat: readonly string[],
  berlaku: readonly VerifikasiBerlaku[]
): RingkasanVerifikasi | null {
  if (terlibat.length === 0) return null;
  const peta = new Map(berlaku.map((v) => [v.idPrisma, v]));
  const milik = terlibat.map((id) => peta.get(id));
  if (milik.some((v) => !v)) return null;
  const daftar = milik as VerifikasiBerlaku[];
  const terakhir = daftar.reduce((a, b) => (b.waktu > a.waktu ? b : a));
  const benar = daftar.some((v) => v.hasil === "benar");
  const penyebab = benar ? null : new Set(daftar.map((v) => v.penyebab)).size === 1 ? daftar[0].penyebab : null;
  return { diverifikasi: terakhir.waktu, oleh: terakhir.oleh, hasil: benar ? "benar" : "palsu", penyebab };
}

// ─── Kabar WhatsApp ─────────────────────────────────────────────────────────

export function teksVerifikasiPrisma(o: {
  namaSite: string;
  tingkatPuncak: StatusLabel;
  mulai: string;
  disimpan: ReadonlyArray<{ label: string; hasil: HasilLapangan; penyebab: string | null }>;
  /** Label prisma terlibat yang masih belum diverifikasi sesudah simpan ini. */
  belum: readonly string[];
  catatan: string;
  oleh: string;
  waktu: string;
}): string {
  const baris = o.disimpan.map(
    (p) =>
      `• ${p.label}: ${p.hasil === "benar" ? "BENAR — pergeseran nyata" : `PALSU${p.penyebab ? ` — ${p.penyebab}` : ""}`}`
  );
  return [
    `*[Diverifikasi] ${o.namaSite}*`,
    `Alarm ${o.tingkatPuncak} sejak ${fmtWaktuPendek(o.mulai)}, hasil cek lapangan:`,
    ...baris,
    o.belum.length > 0
      ? `Belum diverifikasi: ${o.belum.join(", ")}.`
      : "Semua prisma kejadian ini sudah diverifikasi.",
    `Catatan: ${o.catatan}`,
    `Oleh ${o.oleh}, ${fmtWaktuPendek(o.waktu)}.`,
  ].join("\n");
}
