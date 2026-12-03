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
 * running yang mencatatnya. Pulih ke Normal ikut dilaporkan.
 *
 * Diubah 3 Des 2026: dikirim TIAP jam. Jam tanpa alarm dan tanpa pulih tetap
 * dikirim dengan tanda "semua aman", dan jam tanpa running sama sekali
 * dikirim sebagai pemberitahuan tidak ada running (susunRingkasanTanpaRunning).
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
  /** Setiap perubahan tingkat resmi dalam jam itu, urut waktu. */
  peristiwa: Array<{ jam: string; dari: StatusLabel; ke: StatusLabel }>;
  /** Tingkat resmi sesudah running terakhir jam itu. */
  akhir: StatusLabel;
}

const jamTitik = (waktu: string) => `${waktu.slice(11, 13)}.${waktu.slice(14, 16)}`;
const alarm = (t: StatusLabel) => indeksStatus(t) >= indeksStatus("Waspada");
/** Tingkat alarm, terendah dulu — urutan sebutan di pesan. */
const URUTAN_ALARM: readonly StatusLabel[] = ["Waspada", "Siaga", "Awas"];
/** Sebutan tingkat di pesan: Normal = "aman". */
const sebut = (t: StatusLabel) => (t === "Normal" ? "aman" : t.toLowerCase());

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
      maksMm: null, pulih: [], peristiwa: [], akhir: tingkat,
    };
    for (const satu of running) {
      // Yang dicatat terakhir pada running ini yang berlaku.
      for (const t of transisi) if (t.idPrisma === idPrisma && t.idLog === satu.idLog) {
        if (alarm(tingkat) && !alarm(t.ke)) r.pulih.push(jamTitik(satu.waktu));
        if (t.ke !== tingkat) r.peristiwa.push({ jam: jamTitik(satu.waktu), dari: tingkat, ke: t.ke });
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

/**
 * Tingkat resmi tiap prisma di awal jam, dihitung mundur: mulai dari status
 * sekarang, lalu untuk setiap perubahan yang dicatat SEJAK awal jam (terbaru
 * dulu) tingkat sebelumnya adalah `dari`-nya. Prisma tanpa status = Normal.
 *
 * @param sejakAwal perubahan sejak awal jam sampai sekarang, urut dicatat (lama dulu)
 */
export function tingkatAwalMundur(
  sekarang: ReadonlyMap<string, StatusLabel>,
  sejakAwal: ReadonlyArray<{ idPrisma: string; dari: StatusLabel }>
): Map<string, StatusLabel> {
  const hasil = new Map(sekarang);
  for (let i = sejakAwal.length - 1; i >= 0; i--) hasil.set(sejakAwal[i].idPrisma, sejakAwal[i].dari);
  return hasil;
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

/** "1 Des 2026" dari jam mulai "YYYY-MM-DD HH:..". */
function tanggalJam(jamMulai: string): string {
  return `${Number(jamMulai.slice(8, 10))} ${BULAN[Number(jamMulai.slice(5, 7)) - 1] ?? ""} ${jamMulai.slice(0, 4)}`;
}

/**
 * Pesan jam yang tidak punya running sama sekali (logger mati, RTS tidak
 * jalan, atau data tidak sampai), supaya grup tahu ringkasan tidak hilang.
 */
export function susunRingkasanTanpaRunning(o: { namaSite: string; jamMulai: string }): string {
  return [
    `*Ringkasan ${rentangJam(o.jamMulai)} · ${o.namaSite}*`,
    `${tanggalJam(o.jamMulai)} · 0 running`,
    "",
    "Tidak ada running yang masuk di jam ini. Cek logger dan RTS.",
  ].join("\n");
}

/**
 * Teks pesan ringkasan: SEMUA prisma, masing-masing dengan status resminya
 * (diminta 1 Des 2026), mis.
 *   DF1 (P1)  6 dari 6 running (aman)
 *   DF2 (P2)  3 waspada dari 6 running · maks 28 mm di jam 19.01–19.21, 19.31 pulih (aman)
 *   DF3 (P3)  3 waspada, 2 siaga dari 6 running · maks 70 mm di jam 19.01–19.41, naik level siaga di jam 19.31 (siaga)
 * Jam tanpa alarm resmi dan tanpa pulih tetap disusun; baris keduanya diberi
 * "semua aman".
 */
export function susunRingkasanAlarmJam(o: {
  namaSite: string;
  /** Awal jam, "YYYY-MM-DD HH:00:00" jam dinding. */
  jamMulai: string;
  jumlahRunning: number;
  rekap: readonly RekapAlarm[];
  /** Konfirmasi N running beruntun yang berlaku di site ini. */
  konfirmasiSesi: number;
  /** Running beruntun di bawah ambang untuk pulih; tidak diisi = sama dengan konfirmasiSesi. */
  konfirmasiPulihSesi?: number;
  /** Label tampilan prisma, mis. "DF5 (P4)". */
  label: (idPrisma: string) => string;
}): string {
  const adaAlarm = o.rekap.some((r) => jumlahAlarm(r) > 0 || r.pulih.length > 0);
  const lebar = Math.max(...o.rekap.map((r) => o.label(r.idPrisma).length));
  const mm = (v: number | null) => (v === null ? "—" : `${Math.round(v)} mm`);

  const baris: string[] = [
    `*Ringkasan ${rentangJam(o.jamMulai)} · ${o.namaSite}*`,
    `${tanggalJam(o.jamMulai)} · ${o.jumlahRunning} running${adaAlarm ? "" : " · semua aman"}`,
    "",
  ];
  for (const r of o.rekap) {
    const nama = o.label(r.idPrisma).padEnd(lebar);
    if (r.dinilai === 0) {
      baris.push(`${nama}  nonaktif`);
      continue;
    }
    let isi: string;
    if (jumlahAlarm(r) === 0) {
      isi =
        r.terbaca === 0
          ? `tidak terbaca di ${r.dinilai} running`
          : r.terbaca === r.dinilai
            ? `${r.terbaca} dari ${r.dinilai} running`
            : `${r.terbaca} dari ${r.dinilai} running, ${r.dinilai - r.terbaca} tidak terbaca`;
    } else {
      const tingkat = URUTAN_ALARM.filter((t) => (r.perTingkat[t] ?? 0) > 0)
        .map((t) => `${r.perTingkat[t]} ${sebut(t)}`)
        .join(", ");
      const rentang = r.awalAlarm === r.akhirAlarm ? r.awalAlarm : `${r.awalAlarm}–${r.akhirAlarm}`;
      isi = `${tingkat} dari ${r.dinilai} running · maks ${mm(r.maksMm)} di jam ${rentang}`;
    }
    // Masuk alarm dari Normal sudah terbaca dari rentang jamnya; yang disebut
    // pulih, naik level, dan turun level.
    const kejadian = r.peristiwa.flatMap((p) => {
      if (p.ke === "Normal") return [`${p.jam} pulih`];
      if (p.dari === "Normal") return [];
      return indeksStatus(p.ke) > indeksStatus(p.dari)
        ? [`naik level ${sebut(p.ke)} di jam ${p.jam}`]
        : [`turun ke ${sebut(p.ke)} di jam ${p.jam}`];
    });
    baris.push(`${nama}  ${isi}${kejadian.length > 0 ? `, ${kejadian.join(", ")}` : ""} (${sebut(r.akhir)})`);
  }
  baris.push("");
  baris.push(
    `Waspada/siaga/awas = alarm resmi (${o.konfirmasiSesi} running beruntun; siaga/awas bisa langsung). ` +
      `Pulih = ${o.konfirmasiPulihSesi ?? o.konfirmasiSesi} running beruntun di bawah ambang. ` +
      `Bacaan sesaat di atas ambang dihitung aman.`
  );
  return baris.join("\n");
}
