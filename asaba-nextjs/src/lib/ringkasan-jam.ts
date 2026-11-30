/**
 * Ringkasan per jam untuk grup WhatsApp "Summary Hasil Penembakan (ADR)" —
 * aturan murni (teruji di ringkasan-jam.test.ts).
 *
 * Diminta 29 Nov 2026: grup Summary tidak lagi menerima pesan prisma gagal
 * ditembak (kembali ke grup alert EWS), melainkan ringkasan tiap jam: berapa
 * running dalam jam itu yang bacaan tiap prisma berada DI ATAS ambang Waspada
 * prisma itu (ambang site + toleransi alat). Ini hitungan bacaan, bukan alarm
 * resmi — alarm resmi butuh N running beruntun dan tetap dikirim ke grup
 * alert EWS. Jam yang semua bacaannya di bawah ambang tidak dikirim.
 */
import { type StatusLabel, indeksStatus } from "@/lib/ambang";

/** Satu bacaan prisma dalam satu running. `tingkat` null = tidak terbaca. */
export interface BacaanRunning {
  idPrisma: string;
  mm: number | null;
  tingkat: StatusLabel | null;
  /** Ambang Waspada prisma ini (ambang site + toleransi), mm. */
  batasWaspadaMm: number;
  /** Acuan yang dipakai: "R0", atau jam tembakan acuan baru (pembaruan arah bidik). */
  acuan?: string;
  /** False = prisma ini tidak ditembak sama sekali di running itu (running terpotong). */
  ditembak?: boolean;
}

export interface RekapPrisma {
  idPrisma: string;
  /** Running yang prisma ini terbaca. */
  terbaca: number;
  /** Running yang bacaannya di atas ambang Waspada (tingkat Waspada ke atas). */
  diAtas: number;
  /** Rincian di atas Waspada: Siaga dan Awas. */
  siaga: number;
  awas: number;
  maksMm: number | null;
  /** Ambang Waspada terkecil yang dipakai dalam jam itu, mm. */
  batasWaspadaMm: number | null;
}

/** Gabungkan bacaan semua running dalam satu jam, per prisma. Urutan prisma mengikuti `urutan`. */
export function rekapJam(running: ReadonlyArray<ReadonlyArray<BacaanRunning>>, urutan: readonly string[]): RekapPrisma[] {
  const peta = new Map<string, RekapPrisma>();
  const ambil = (id: string): RekapPrisma => {
    let r = peta.get(id);
    if (!r) {
      r = { idPrisma: id, terbaca: 0, diAtas: 0, siaga: 0, awas: 0, maksMm: null, batasWaspadaMm: null };
      peta.set(id, r);
    }
    return r;
  };
  for (const id of urutan) ambil(id);
  for (const satu of running) {
    for (const b of satu) {
      const r = ambil(b.idPrisma);
      if (b.mm === null || b.tingkat === null) continue;
      r.terbaca++;
      r.maksMm = r.maksMm === null ? b.mm : Math.max(r.maksMm, b.mm);
      r.batasWaspadaMm = r.batasWaspadaMm === null ? b.batasWaspadaMm : Math.min(r.batasWaspadaMm, b.batasWaspadaMm);
      const i = indeksStatus(b.tingkat);
      if (i >= indeksStatus("Waspada")) r.diAtas++;
      if (b.tingkat === "Siaga") r.siaga++;
      if (b.tingkat === "Awas") r.awas++;
    }
  }
  return [...peta.values()];
}

/** "13.00–14.00" dari jam mulai "YYYY-MM-DD HH:..". */
function rentangJam(jamMulai: string): string {
  const h = Number(jamMulai.slice(11, 13));
  const p = (n: number) => String(n % 24).padStart(2, "0");
  return `${p(h)}.00–${p(h + 1)}.00`;
}

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Ags", "Sep", "Okt", "Nov", "Des"];

/**
 * Teks pesan ringkasan, atau null bila tidak ada satu pun bacaan di atas
 * ambang Waspada — jam itu tidak dikirim.
 */
export function susunRingkasanJam(o: {
  namaSite: string;
  /** Awal jam, "YYYY-MM-DD HH:00:00" jam dinding. */
  jamMulai: string;
  jumlahRunning: number;
  rekap: readonly RekapPrisma[];
  /** Label tampilan prisma, mis. "DF5 (P4)". */
  label: (idPrisma: string) => string;
}): string | null {
  const diAtas = o.rekap.filter((r) => r.diAtas > 0);
  if (diAtas.length === 0) return null;

  const tgl = `${Number(o.jamMulai.slice(8, 10))} ${BULAN[Number(o.jamMulai.slice(5, 7)) - 1] ?? ""} ${o.jamMulai.slice(0, 4)}`;
  const lebar = Math.max(...diAtas.map((r) => o.label(r.idPrisma).length));
  const mm = (v: number | null) => (v === null ? "—" : `${Math.round(v)} mm`);

  const baris: string[] = [
    `*Ringkasan ${rentangJam(o.jamMulai)} · ${o.namaSite}*`,
    `${tgl} · ${o.jumlahRunning} running`,
    "",
    "Di atas ambang Waspada:",
  ];
  for (const r of diAtas) {
    const rinci = [r.awas > 0 ? `Awas ${r.awas}` : null, r.siaga > 0 ? `Siaga ${r.siaga}` : null].filter(Boolean);
    baris.push(
      `${o.label(r.idPrisma).padEnd(lebar)}  ${r.diAtas} dari ${r.terbaca} running` +
        (rinci.length > 0 ? ` (${rinci.join(", ")})` : "") +
        ` · maks ${mm(r.maksMm)}` +
        (r.batasWaspadaMm !== null ? ` (ambang ${Math.round(r.batasWaspadaMm)})` : "")
    );
  }
  const lain = o.rekap.filter((r) => r.diAtas === 0);
  if (lain.length > 0) {
    baris.push("");
    const takTerbaca = lain.filter((r) => r.terbaca === 0);
    baris.push(
      takTerbaca.length === 0
        ? "Prisma lain di bawah ambang di semua running."
        : `Prisma lain di bawah ambang; tidak terbaca sejam ini: ${takTerbaca.map((r) => o.label(r.idPrisma)).join(", ")}.`
    );
  }
  baris.push("");
  baris.push("Hitungan per running. Alarm resmi (beberapa running beruntun) tetap dikirim ke grup alert EWS.");
  return baris.join("\n");
}
