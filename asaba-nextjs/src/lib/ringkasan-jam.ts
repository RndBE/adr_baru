/**
 * Ringkasan per jam untuk grup WhatsApp "Summary Hasil Penembakan (ADR)" —
 * aturan murni (teruji di ringkasan-jam.test.ts).
 *
 * Diminta 29 Nov 2026: ringkasan tiap jam berapa running yang prisma berada
 * di atas ambang Waspada.
 *
 * Diubah 1 Des 2026: yang dihitung STATUS ALARM RESMI, bukan bacaan. Bacaan
 * yang sempat lewat ambang tetapi tidak memicu alarm (konfirmasi N running
 * beruntun tidak terpenuhi) dihitung Normal dan tidak ditulis. Status resmi
 * tiap running disusun ulang dari perubahan tingkat yang tercatat
 * (log_peringatan): tingkat di awal jam, lalu tiap perubahan berlaku sejak
 * running yang mencatatnya. Pulih ke Normal ikut dilaporkan. Jam tanpa alarm
 * dan tanpa pulih tidak dikirim.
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

/** Perubahan tingkat resmi (log_peringatan) satu prisma, dicatat pada running `idLog`. */
export interface TransisiTingkat {
  idPrisma: string;
  idLog: string;
  ke: StatusLabel;
}

/** Satu running dalam jam itu, urut waktu. */
export interface RunningJam {
  idLog: string;
  /** Jam mulai running, "YYYY-MM-DD HH:mm:ss". */
  waktu: string;
  bacaan: readonly BacaanRunning[];
}

export interface RekapAlarm {
  idPrisma: string;
  /** Running yang prisma ini dinilai (tidak nonaktif). */
  dinilai: number;
  /** Running yang bacaannya terbaca. */
  terbaca: number;
  /** Banyak running per tingkat alarm resmi (Waspada ke atas) sesudah running itu dinilai. */
  perTingkat: Partial<Record<StatusLabel, number>>;
  /** Jam (HH.MM) running alarm pertama dan terakhir dalam jam itu. */
  awalAlarm: string | null;
  akhirAlarm: string | null;
  /** Pergeseran terbesar di running-running yang berstatus alarm, mm. */
  maksMm: number | null;
  /** Jam (HH.MM) running yang statusnya kembali Normal dari alarm. */
  pulih: string[];
  /** Tingkat resmi sesudah running terakhir jam itu. */
  akhir: StatusLabel;
}

const jamTitik = (waktu: string) => `${waktu.slice(11, 13)}.${waktu.slice(14, 16)}`;
const alarm = (t: StatusLabel) => indeksStatus(t) >= indeksStatus("Waspada");
/** Tingkat alarm, tertinggi dulu. */
const URUTAN_ALARM: readonly StatusLabel[] = ["Awas", "Siaga", "Waspada"];

/**
 * Rekap status alarm resmi tiap prisma dalam satu jam.
 *
 * @param awal     tingkat resmi tiap prisma sebelum running pertama jam itu (tidak ada = Normal)
 * @param transisi perubahan tingkat yang dicatat pada running-running jam itu, urut dicatat
 */
export function rekapAlarmJam(
  running: readonly RunningJam[],
  urutan: readonly string[],
  awal: ReadonlyMap<string, StatusLabel>,
  transisi: readonly TransisiTingkat[]
): RekapAlarm[] {
  return urutan.map((idPrisma) => {
    let tingkat: StatusLabel = awal.get(idPrisma) ?? "Normal";
    const r: RekapAlarm = {
      idPrisma, dinilai: 0, terbaca: 0, perTingkat: {}, awalAlarm: null, akhirAlarm: null,
      maksMm: null, pulih: [], akhir: tingkat,
    };
    for (const satu of running) {
      // Yang dicatat terakhir pada running ini yang berlaku.
      for (const t of transisi) if (t.idPrisma === idPrisma && t.idLog === satu.idLog) {
        if (alarm(tingkat) && !alarm(t.ke)) r.pulih.push(jamTitik(satu.waktu));
        tingkat = t.ke;
      }
      const b = satu.bacaan.find((x) => x.idPrisma === idPrisma);
      if (!b) continue; // nonaktif di running ini
      r.dinilai++;
      if (b.mm !== null) r.terbaca++;
      if (alarm(tingkat)) {
        r.perTingkat[tingkat] = (r.perTingkat[tingkat] ?? 0) + 1;
        r.awalAlarm ??= jamTitik(satu.waktu);
        r.akhirAlarm = jamTitik(satu.waktu);
        if (b.mm !== null) r.maksMm = r.maksMm === null ? b.mm : Math.max(r.maksMm, b.mm);
      }
    }
    r.akhir = tingkat;
    return r;
  });
}

/** Banyak running berstatus alarm resmi. */
export function jumlahAlarm(r: RekapAlarm): number {
  return Object.values(r.perTingkat).reduce<number>((a, n) => a + (n ?? 0), 0);
}

/** "13.00–14.00" dari jam mulai "YYYY-MM-DD HH:..". */
function rentangJam(jamMulai: string): string {
  const h = Number(jamMulai.slice(11, 13));
  const p = (n: number) => String(n % 24).padStart(2, "0");
  return `${p(h)}.00–${p(h + 1)}.00`;
}

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Ags", "Sep", "Okt", "Nov", "Des"];

/**
 * Teks pesan ringkasan, atau null bila jam itu tidak ada prisma yang berstatus
 * alarm resmi dan tidak ada yang pulih — jam itu tidak dikirim.
 */
export function susunRingkasanAlarmJam(o: {
  namaSite: string;
  /** Awal jam, "YYYY-MM-DD HH:00:00" jam dinding. */
  jamMulai: string;
  jumlahRunning: number;
  rekap: readonly RekapAlarm[];
  /** Konfirmasi N running beruntun yang berlaku di site ini. */
  konfirmasiSesi: number;
  /** Label tampilan prisma, mis. "DF5 (P4)". */
  label: (idPrisma: string) => string;
}): string | null {
  const ada = o.rekap.filter((r) => jumlahAlarm(r) > 0 || r.pulih.length > 0);
  if (ada.length === 0) return null;

  const tgl = `${Number(o.jamMulai.slice(8, 10))} ${BULAN[Number(o.jamMulai.slice(5, 7)) - 1] ?? ""} ${o.jamMulai.slice(0, 4)}`;
  const lebar = Math.max(...ada.map((r) => o.label(r.idPrisma).length));
  const spasi = " ".repeat(lebar + 2);
  const mm = (v: number | null) => (v === null ? "—" : `${Math.round(v)} mm`);

  const baris: string[] = [`*Ringkasan ${rentangJam(o.jamMulai)} · ${o.namaSite}*`, `${tgl} · ${o.jumlahRunning} running`, ""];
  for (const r of ada) {
    const isi: string[] = [];
    const n = jumlahAlarm(r);
    if (n > 0) {
      const tingkat = [...URUTAN_ALARM]
        .filter((t) => (r.perTingkat[t] ?? 0) > 0)
        .map((t) => `${t} ${r.perTingkat[t]}`)
        .join(", ");
      const rentang = r.awalAlarm === r.akhirAlarm ? r.awalAlarm : `${r.awalAlarm}–${r.akhirAlarm}`;
      isi.push(`${tingkat} dari ${r.dinilai} running (${rentang}) · maks ${mm(r.maksMm)}`);
    }
    const ekor: string[] = [];
    if (r.pulih.length > 0) ekor.push(`pulih ${r.pulih.join(", ")}`);
    if (alarm(r.akhir)) ekor.push(`masih ${r.akhir}`);
    if (isi.length === 0) {
      baris.push(`${o.label(r.idPrisma).padEnd(lebar)}  ${ekor.join(" · ")}`);
    } else {
      baris.push(`${o.label(r.idPrisma).padEnd(lebar)}  ${isi[0]}`);
      if (ekor.length > 0) baris.push(`${spasi}${ekor.join(" · ")}`);
    }
  }
  const lain = o.rekap.filter((r) => !ada.includes(r));
  if (lain.length > 0) {
    baris.push("");
    const takTerbaca = lain.filter((r) => r.dinilai > 0 && r.terbaca === 0);
    baris.push(
      takTerbaca.length === 0
        ? "Prisma lain Normal."
        : `Prisma lain Normal; tidak terbaca sejam ini: ${takTerbaca.map((r) => o.label(r.idPrisma)).join(", ")}.`
    );
  }
  baris.push("");
  baris.push(
    `Hanya status alarm resmi (${o.konfirmasiSesi} running beruntun). Bacaan yang sempat lewat ambang tanpa memicu alarm dihitung Normal.`
  );
  return baris.join("\n");
}
