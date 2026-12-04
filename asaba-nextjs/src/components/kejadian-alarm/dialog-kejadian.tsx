"use client";

import { useEffect, useState } from "react";
import { BellOff, BellRing, CircleCheck, ClipboardCheck, Eye, EyeOff, Loader2, Siren } from "lucide-react";
import { cn } from "@/lib/utils";
import { WARNA_STATUS } from "@/components/monitoring/status";
import {
  INPUT,
  LABEL,
  ModalError,
  ModalShell,
  TOMBOL_BAHAYA,
  TOMBOL_SEKUNDER,
  TOMBOL_UTAMA,
} from "@/components/monitoring/modal-shell";
import {
  CATATAN_MAKS,
  CATATAN_MIN,
  JEDA_PENGINGAT_MS,
  PENYEBAB_PALSU,
  fmtWaktuPendek,
  jumlahPrismaTerverifikasi,
  type HasilEws,
  type HasilLapangan,
  type KejadianRingkas,
  type PrismaKejadian,
} from "@/lib/aturan-kejadian";
import { type StatusLabel, indeksStatus } from "@/lib/ambang";
import type { PrismaAlarm } from "@/lib/alarm-ambang";
import { DialogRekamArah } from "@/components/kejadian-alarm/dialog-rekam-arah";
import { REKAM_ARAH_AKTIF } from "@/lib/rekam-arah";
import { useSession } from "next-auth/react";
import { LEVEL_GEOTECH, LEVEL_VIEWER } from "@/lib/akses-level";

/** Akun geotech menangani alarm dengan login pribadinya, tanpa kode akses (akses-level.ts). */
export function usePerluKode(): boolean {
  const { data } = useSession();
  return (data?.user as { role?: string } | undefined)?.role !== LEVEL_GEOTECH;
}

/** Akun viewer hanya melihat: tombol yang mengubah sesuatu disembunyikan (akses-level.ts). */
export function useHanyaLihat(): boolean {
  const { data } = useSession();
  return (data?.user as { role?: string } | undefined)?.role === LEVEL_VIEWER;
}

/**
 * Modal alarm (konfirmasi) dan dialog verifikasi kejadian alarm. Dipasang satu
 * kali oleh AlarmAmbangProvider; banner dan halaman Riwayat Alarm hanya
 * memintanya dibuka. Aturan dan validasinya ada di server — komponen ini
 * hanya mengumpulkan isian dan menampilkan jawabannya.
 */

function tintaDi(t: StatusLabel): string {
  return t === "Awas" || t === "Normal" ? "#ffffff" : "#14173a";
}

export function LencanaTingkat({ tingkat, className }: { tingkat: StatusLabel; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide",
        className
      )}
      style={{ background: WARNA_STATUS[tingkat], color: tintaDi(tingkat) }}
    >
      {tingkat}
    </span>
  );
}

function fmtMm(v: number | null): string {
  return v == null ? "—" : `${Math.round(v).toLocaleString("id-ID")} mm`;
}

/** Ringkasan kejadian di kepala dialog verifikasi. Prismanya didaftar di bawahnya. */
function Ringkasan({ k, tingkat }: { k: KejadianRingkas; tingkat: StatusLabel }) {
  return (
    <div className="mb-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-[10px] bg-(--paper) px-3.5 py-3 text-[12.5px]">
      <span className="text-(--ink-3)">Site</span>
      <span className="font-semibold text-(--ink)">{k.namaSite}</span>
      <span className="text-(--ink-3)">Tingkat</span>
      <span>
        <LencanaTingkat tingkat={tingkat} />
        {k.tingkatPuncak !== tingkat && (
          <span className="ml-2 text-(--ink-3)">puncak {k.tingkatPuncak}</span>
        )}
      </span>
      <span className="text-(--ink-3)">Mulai</span>
      <span className="text-(--ink)">
        {fmtWaktuPendek(k.mulai)}
        {k.pulih ? ` · pulih ${fmtWaktuPendek(k.pulih)}` : " · masih aktif"}
      </span>
      {k.dikonfirmasi && (
        <>
          <span className="text-(--ink-3)">Dikonfirmasi</span>
          <span className="text-(--ink)">
            {k.dikonfirmasiOleh} · {fmtWaktuPendek(k.dikonfirmasi)}
          </span>
        </>
      )}
    </div>
  );
}

export function InputKodeAkses({
  nilai,
  ubah,
  onEnter,
  autoFocus,
  id = "kode-akses-alarm",
}: {
  nilai: string;
  ubah: (v: string) => void;
  onEnter: () => void;
  autoFocus?: boolean;
  /** Berbeda per dialog, supaya dua dialog yang terbuka bersamaan tidak berbagi id. */
  id?: string;
}) {
  const [lihat, setLihat] = useState(false);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onEnter();
      }}
    >
      <label htmlFor={id} className={LABEL}>
        Kode akses
      </label>
      <div className="relative">
        <input
          id={id}
          type={lihat ? "text" : "password"}
          value={nilai}
          onChange={(e) => ubah(e.target.value)}
          autoComplete="off"
          autoFocus={autoFocus}
          className={cn(INPUT, "h-11 pr-11 font-mono text-[17px] tracking-[0.25em]")}
        />
        <button
          type="button"
          onClick={() => setLihat((v) => !v)}
          aria-label={lihat ? "Sembunyikan kode" : "Tampilkan kode"}
          className="absolute top-1/2 right-2 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[7px] text-(--ink-3) outline-none transition-colors hover:bg-(--paper) hover:text-(--ink) focus-visible:ring-2 focus-visible:ring-(--navy)/40"
        >
          {lihat ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
    </form>
  );
}

export async function kirim(url: string, body: unknown): Promise<{ ews?: HasilEws }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string; ews?: HasilEws } | null;
  if (!json?.success) throw new Error(json?.error || `Gagal (HTTP ${res.status})`);
  return json;
}

// ─── Modal alarm ────────────────────────────────────────────────────────────

/**
 * Modal alarm: tingkat, site, prisma, dan konfirmasi dalam satu langkah.
 *
 * TIDAK mengunci operator: "Nanti" dan Esc menutupnya, klik di luar tidak —
 * satu klik meleset tidak boleh membuang alarm. Kepala modal berwarna sesuai
 * tingkat dan ikonnya berdenyut, supaya terbaca dari seberang ruangan.
 */
export function ModalAlarm({
  kejadian: k,
  prisma,
  pengingat = false,
  onClose,
  onSelesai,
}: {
  kejadian: KejadianRingkas;
  /** Prisma yang sedang di atas Normal; yang bukan milik site ini disaring di sini. */
  prisma?: PrismaAlarm[];
  /** Tampilkan catatan bahwa modal muncul lagi bila belum dikonfirmasi. */
  pengingat?: boolean;
  onClose: () => void;
  /** Konfirmasi tersimpan. `ews` = nasib perintah ke sirene, bila site punya. */
  onSelesai: (ews: HasilEws | undefined) => void;
}) {
  const [kode, setKode] = useState("");
  const perluKode = usePerluKode();
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !proses) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [proses, onClose]);

  const tingkat = k.tingkatTerakhir;
  const adaSirene = k.adaEws !== false;
  const baris = (prisma ?? [])
    .filter((p) => p.site === k.site)
    .sort((a, b) => indeksStatus(b.tingkat) - indeksStatus(a.tingkat) || (b.nilaiMm ?? -1) - (a.nilaiMm ?? -1));

  const konfirmasi = async () => {
    if (proses || (perluKode && !kode.trim())) return;
    setProses(true);
    setGalat("");
    try {
      const hasil = await kirim(`/api/kejadian-alarm/${k.id}/konfirmasi`, { kode_akses: kode });
      onSelesai(hasil.ews);
    } catch (e) {
      setGalat(e instanceof Error ? e.message : "Terjadi kesalahan");
      setProses(false);
    }
  };

  const mulai = fmtWaktuPendek(k.mulai);

  return (
    <div className="tema-monitoring fixed inset-0 z-50 flex items-center justify-center bg-(--ink)/55 p-4 backdrop-blur-[2px]">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="judul-modal-alarm"
        className="flex max-h-full w-full max-w-[440px] flex-col overflow-hidden rounded-[16px] bg-white shadow-2xl ring-1 ring-(--line)"
      >
        <div
          className="flex shrink-0 items-center gap-3.5 px-5 py-4"
          style={{ background: `color-mix(in srgb, ${WARNA_STATUS[tingkat]} 16%, white)` }}
        >
          <span
            className="flex size-11 shrink-0 animate-pulse items-center justify-center rounded-full motion-reduce:animate-none"
            style={{ background: WARNA_STATUS[tingkat], color: tintaDi(tingkat) }}
          >
            <Siren className="size-6" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[11.5px] font-bold tracking-[0.08em] text-(--ink-2)">
              ALARM {tingkat.toUpperCase()}
            </p>
            <h3 id="judul-modal-alarm" className="font-display text-[19px] leading-tight font-bold text-(--ink)">
              {k.namaSite}
            </h3>
            <p className="mt-0.5 text-[12px] text-(--ink-2)">
              Sejak {mulai}
              {k.tingkatPuncak !== tingkat && ` · puncak ${k.tingkatPuncak}`}
            </p>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-1">
          <ul className="mb-3">
            {(baris.length > 0
              ? baris.map((p) => ({ id: p.idPrisma, label: p.label ?? p.idPrisma, tingkat: p.tingkat as StatusLabel, mm: p.nilaiMm }))
              : k.prismaPuncak
                ? [{ id: k.prismaPuncak, label: k.labelPrismaPuncak ?? k.prismaPuncak, tingkat: k.tingkatPuncak, mm: k.nilaiPuncakMm }]
                : []
            ).map((p) => (
              <li
                key={p.id}
                className="flex items-center gap-2.5 border-t border-(--line) py-2 text-[13.5px] first:border-t-0"
              >
                <LencanaTingkat tingkat={p.tingkat} />
                <span className="font-semibold text-(--ink)">{p.label}</span>
                <span className="ml-auto tabular-nums text-(--ink-2)">
                  {p.mm == null ? "tak terbaca" : fmtMm(p.mm)}
                </span>
              </li>
            ))}
          </ul>

          <p className="mb-3 flex gap-2 text-[12.5px] leading-relaxed text-(--ink-2)">
            <BellRing className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              {adaSirene &&
                (k.dibungkam
                  ? `Bunyi sudah dimatikan otomatis ${fmtWaktuPendek(k.dibungkam)}, tapi alarm belum dikonfirmasi. `
                  : "Sirene dan lampu rotary menyala di lapangan. ")}
              Konfirmasi {adaSirene ? "mematikannya dan " : ""}membungkam suara di semua layar. Status
              tetap {tingkat} dan alarm berbunyi lagi bila tingkatnya naik atau ada prisma lain yang
              menyusul naik. Kabar dikirim ke WhatsApp.
            </span>
          </p>

          {galat && <ModalError>{galat}</ModalError>}
          {perluKode && <InputKodeAkses nilai={kode} ubah={setKode} onEnter={konfirmasi} autoFocus />}
        </div>

        <div className="flex shrink-0 gap-2 px-5 pt-3 pb-3.5">
          <button
            type="button"
            onClick={konfirmasi}
            disabled={proses || (perluKode && !kode.trim())}
            className={cn(TOMBOL_BAHAYA, "h-10 flex-1")}
          >
            {proses && <Loader2 className="size-4 animate-spin" />}
            {adaSirene ? "Konfirmasi dan matikan sirene" : "Konfirmasi alarm"}
          </button>
          <button type="button" onClick={onClose} disabled={proses} className={cn(TOMBOL_SEKUNDER, "h-10")}>
            Nanti
          </button>
        </div>
        {pengingat && (
          <p className="px-5 pb-3.5 text-center text-[11.5px] text-(--ink-3)">
            Banner tetap tampil. Modal muncul lagi bila belum dikonfirmasi dalam{" "}
            {Math.round(JEDA_PENGINGAT_MS / 60_000)} menit.
          </p>
        )}
      </div>
    </div>
  );
}

/** Konfirmasi tersimpan, tapi perintah ke sirene gagal terkirim. */
export function PemberitahuanEwsGagal({ onClose }: { onClose: () => void }) {
  return (
    <ModalShell
      judul="Alarm dikonfirmasi"
      ikon={<BellOff className="size-4.5" />}
      onClose={onClose}
      footer={
        <button type="button" onClick={onClose} className={TOMBOL_UTAMA}>
          Tutup
        </button>
      }
    >
      <ModalError>
        Konfirmasi tersimpan dan suara di website berhenti, tapi perintah ke sirene EWS gagal
        terkirim. Server mengulanginya otomatis di siklus berikutnya.
      </ModalError>
    </ModalShell>
  );
}

// ─── Verifikasi ─────────────────────────────────────────────────────────────

type Pilihan = { hasil: HasilLapangan | null; penyebab: string };

/**
 * Prisma kejadian untuk dialog. Jawaban lama tanpa daftar prisma: prisma
 * puncak saja.
 */
function prismaDialog(k: KejadianRingkas): PrismaKejadian[] {
  if (k.prisma && k.prisma.length > 0) return k.prisma;
  if (!k.prismaPuncak) return [];
  return [
    {
      idPrisma: k.prismaPuncak,
      label: k.labelPrismaPuncak ?? k.prismaPuncak,
      tingkatMaks: k.tingkatPuncak,
      tingkatSekarang: null,
      nilaiMm: k.nilaiPuncakMm,
      verifikasi: null,
    },
  ];
}

/** Pilihan berbeda dari verifikasi yang tersimpan = ikut disimpan. */
function berubah(p: PrismaKejadian, x: Pilihan | undefined): boolean {
  if (!x?.hasil) return false;
  const v = p.verifikasi;
  if (!v) return true;
  return x.hasil !== v.hasil || (x.hasil === "palsu" && x.penyebab !== (v.penyebab ?? ""));
}

/**
 * Verifikasi lapangan PER PRISMA (diminta 2 Des 2026): dalam satu kejadian
 * ada prisma yang benar bergeser dan ada yang palsu. Tiap prisma terlibat
 * dipilih Benar/Palsu sendiri; boleh sebagian, sisanya tetap "belum". Satu
 * catatan untuk semua yang disimpan bersamaan. Riwayat sistem kejadian
 * (alarm menyala lagi, bunyi dimatikan otomatis) tampil terpisah, hanya baca.
 */
export function DialogVerifikasi({
  kejadian: k,
  onClose,
  onSelesai,
}: {
  kejadian: KejadianRingkas;
  onClose: () => void;
  onSelesai: () => void;
}) {
  const daftar = prismaDialog(k);
  const adaPerPrisma = daftar.some((p) => p.verifikasi !== null);
  // Kejadian lama (satu hasil untuk semua): hasilnya diisikan ke tiap prisma
  // sebagai titik awal, supaya "Ubah" cukup membetulkan yang berbeda.
  const warisan = !adaPerPrisma && k.hasil !== null;
  const [pilihan, setPilihan] = useState<Record<string, Pilihan>>(() =>
    Object.fromEntries(
      daftar.map((p) => [
        p.idPrisma,
        p.verifikasi
          ? { hasil: p.verifikasi.hasil, penyebab: p.verifikasi.penyebab ?? "" }
          : warisan
            ? { hasil: k.hasil, penyebab: k.hasil === "palsu" ? (k.penyebab ?? "") : "" }
            : { hasil: null, penyebab: "" },
      ])
    )
  );
  const [catatan, setCatatan] = useState("");
  const [kode, setKode] = useState("");
  const perluKode = usePerluKode();
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState("");

  const disimpan = daftar.filter((p) => berubah(p, pilihan[p.idPrisma]));
  const kurangPenyebab = disimpan.filter((p) => pilihan[p.idPrisma]?.hasil === "palsu" && !pilihan[p.idPrisma]?.penyebab);
  const sudah = jumlahPrismaTerverifikasi(k.hasil, daftar);

  // Pergeseran yang benar membuat arah bidik tersimpan meleset dari prisma.
  // Ditawarkan bila ada prisma yang dipilih Benar dan arahnya belum
  // diperbarui untuk kejadian ini (diminta 29 Nov 2026: centang yang muncul
  // lagi membuat operator tidak tahu apakah sudah diperbarui).
  const sudahDiperbarui = k.arahDiperbarui ?? [];
  const slotDiperbarui = new Set(sudahDiperbarui.map((a) => a.idPrisma));
  const benarBelumArah = daftar.filter(
    (p) => pilihan[p.idPrisma]?.hasil === "benar" && !slotDiperbarui.has(p.idPrisma)
  );
  const [perbaruiArah, setPerbaruiArah] = useState(REKAM_ARAH_AKTIF);
  const [tahap, setTahap] = useState<"isi" | "arah">("isi");

  const lengkap =
    disimpan.length > 0 &&
    kurangPenyebab.length === 0 &&
    catatan.trim().length >= CATATAN_MIN &&
    (!perluKode || kode.trim() !== "");

  const pilih = (p: PrismaKejadian, hasil: HasilLapangan) =>
    setPilihan((lama) => {
      const kini = lama[p.idPrisma];
      // Klik pilihan yang sedang aktif = kembali ke yang tersimpan.
      if (kini?.hasil === hasil) {
        return {
          ...lama,
          [p.idPrisma]: p.verifikasi
            ? { hasil: p.verifikasi.hasil, penyebab: p.verifikasi.penyebab ?? "" }
            : { hasil: null, penyebab: "" },
        };
      }
      return { ...lama, [p.idPrisma]: { hasil, penyebab: hasil === "palsu" ? (kini?.penyebab ?? "") : "" } };
    });

  const simpan = async () => {
    if (proses || !lengkap) return;
    setProses(true);
    setGalat("");
    try {
      await kirim(`/api/kejadian-alarm/${k.id}/verifikasi`, {
        kode_akses: kode,
        catatan,
        prisma: disimpan.map((p) => {
          const x = pilihan[p.idPrisma];
          return { id_prisma: p.idPrisma, hasil: x.hasil, penyebab: x.hasil === "palsu" ? x.penyebab : null };
        }),
      });
      onSelesai();
      if (REKAM_ARAH_AKTIF && perbaruiArah && benarBelumArah.length > 0) setTahap("arah");
      else onClose();
    } catch (e) {
      setGalat(e instanceof Error ? e.message : "Terjadi kesalahan");
    } finally {
      setProses(false);
    }
  };

  if (tahap === "arah") return <DialogRekamArah kejadian={k} kode={kode} onClose={onClose} />;

  return (
    <ModalShell
      judul={sudah > 0 ? "Ubah verifikasi" : "Verifikasi alarm"}
      keterangan="Hasil pengecekan lapangan per prisma, disimpan di riwayat dan dikabarkan ke WhatsApp."
      ikon={<ClipboardCheck className="size-4.5" />}
      lebar="max-w-[520px]"
      onClose={onClose}
      bisaDitutup={!proses}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={proses} className={TOMBOL_SEKUNDER}>
            Batal
          </button>
          <button type="button" onClick={simpan} disabled={proses || !lengkap} className={TOMBOL_UTAMA}>
            {proses && <Loader2 className="size-4 animate-spin" />}
            {disimpan.length > 0 ? `Simpan ${disimpan.length} prisma` : "Simpan verifikasi"}
          </button>
        </>
      }
    >
      {galat && <ModalError>{galat}</ModalError>}
      <Ringkasan k={k} tingkat={k.tingkatPuncak} />

      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <p className={cn(LABEL, "mb-0")}>Hasil pengecekan per prisma</p>
        <span className="text-[11.5px] text-(--ink-3)">
          {sudah} dari {daftar.length} sudah diverifikasi
        </span>
      </div>
      {warisan && (
        <p className="mb-2 text-[11.5px] leading-relaxed text-(--ink-3)">
          Kejadian ini dulu diverifikasi satu untuk semua ({k.hasil}). Hasil itu sudah diisikan ke tiap prisma;
          betulkan yang berbeda.
        </p>
      )}
      {daftar.length === 0 ? (
        <p className="mb-4 rounded-[10px] bg-(--paper) px-3.5 py-3 text-[12.5px] text-(--ink-2)">
          Tidak ada prisma yang tercatat naik dalam kejadian ini.
        </p>
      ) : (
        <ul className="mb-4">
          {daftar.map((p) => {
            const x = pilihan[p.idPrisma];
            const ubah = berubah(p, x);
            const v = p.verifikasi;
            return (
              <li key={p.idPrisma} className="border-t border-(--line) py-2.5 first:border-t-0">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-semibold text-(--ink)">
                      {p.label}
                      <LencanaTingkat tingkat={p.tingkatMaks} />
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-(--ink-3)">
                      {p.tingkatSekarang
                        ? `sekarang ${p.tingkatSekarang}${p.nilaiMm !== null ? ` · ${fmtMm(p.nilaiMm)}` : ""}`
                        : p.nilaiMm !== null
                          ? `tertinggi ${fmtMm(p.nilaiMm)}`
                          : "pergeseran tidak tercatat"}
                      {" · "}
                      {ubah ? (
                        <span className="font-semibold text-(--navy)">akan disimpan</span>
                      ) : v ? (
                        <span title={v.catatan ?? undefined}>
                          {v.hasil === "benar" ? "Benar" : "Palsu"}, {v.oleh ?? "petugas"} {fmtWaktuPendek(v.waktu)}
                        </span>
                      ) : (
                        <span className="font-semibold text-[#c62828]">belum diverifikasi</span>
                      )}
                    </div>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label={`Hasil ${p.label}`}
                    className="flex shrink-0 overflow-hidden rounded-[8px] ring-1 ring-(--line)"
                  >
                    {(["benar", "palsu"] as const).map((h) => {
                      const dipilih = x?.hasil === h;
                      const warna = h === "benar" ? "var(--st-awas)" : "var(--st-normal)";
                      return (
                        <button
                          key={h}
                          type="button"
                          role="radio"
                          aria-checked={dipilih}
                          onClick={() => pilih(p, h)}
                          className={cn(
                            "cursor-pointer px-3 py-1.5 text-[12.5px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--navy)/40 focus-visible:ring-inset",
                            h === "palsu" && "border-l border-(--line)",
                            dipilih ? "text-white" : "bg-white text-(--ink-2) hover:bg-(--paper)"
                          )}
                          style={dipilih ? { background: warna } : undefined}
                        >
                          {h === "benar" ? "Benar" : "Palsu"}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {x?.hasil === "palsu" && (
                  <select
                    aria-label={`Penyebab palsu ${p.label}`}
                    value={x.penyebab}
                    onChange={(e) =>
                      setPilihan((lama) => ({ ...lama, [p.idPrisma]: { hasil: "palsu", penyebab: e.target.value } }))
                    }
                    className={cn(INPUT, "mt-2 h-9 cursor-pointer text-[12.5px]")}
                  >
                    <option value="" disabled>
                      Pilih penyebab…
                    </option>
                    {PENYEBAB_PALSU.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {daftar.some((p) => pilihan[p.idPrisma]?.hasil === "benar") && (
        <div className="mb-4 rounded-[10px] bg-(--st-awas)/8 px-3 py-2.5 text-[12px] leading-relaxed text-(--ink-2)">
          <p>
            Verifikasi tidak mengubah perhitungan. Status prisma yang benar kembali Normal setelah arah bidiknya
            diperbarui, R0 diganti (saat keadaan sudah aman), atau ambangnya diubah.
          </p>
          {sudahDiperbarui.length > 0 && (
            <div className="mt-2 flex items-start gap-2 text-(--ink)">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-(--st-normal)" aria-hidden="true" />
              <div>
                <b className="font-semibold">Arah bidik sudah diperbarui.</b>
                <ul className="mt-0.5 text-(--ink-2)">
                  {sudahDiperbarui.map((a, i) => (
                    <li key={`${a.idPrisma}-${i}`}>
                      <span className="font-mono">{a.label}</span> · {fmtWaktuPendek(a.waktu)}
                      {a.oleh ? ` · oleh ${a.oleh}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          {REKAM_ARAH_AKTIF && benarBelumArah.length > 0 && (
            <label className="mt-2 flex cursor-pointer items-start gap-2 text-(--ink)">
              <input
                type="checkbox"
                checked={perbaruiArah}
                onChange={(e) => setPerbaruiArah(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-(--navy)"
              />
              <span>
                <b className="font-semibold">Perbarui arah bidik prisma yang benar setelah disimpan.</b>{" "}
                <span className="text-(--ink-2)">
                  {benarBelumArah.map((p) => p.label).join(", ")}: sudut HA/VA slotnya di RTS diganti dengan posisi
                  barunya. Prismanya dipastikan di langkah berikut.
                </span>
              </span>
            </label>
          )}
        </div>
      )}

      <div className="mb-4">
        <label htmlFor="catatan-verifikasi" className={LABEL}>
          Catatan
        </label>
        <textarea
          id="catatan-verifikasi"
          value={catatan}
          onChange={(e) => setCatatan(e.target.value.slice(0, CATATAN_MAKS))}
          rows={3}
          placeholder="Apa yang ditemukan di lapangan, tindakan yang diambil"
          className={cn(INPUT, "h-auto resize-y py-2 leading-relaxed")}
        />
        <p className="mt-1 flex justify-between gap-3 text-[11px] text-(--ink-3)">
          <span>
            {disimpan.length > 0
              ? `Berlaku untuk ${disimpan.map((p) => p.label).join(", ")}.`
              : "Pilih Benar atau Palsu pada prisma yang sudah dicek."}
          </span>
          <span className="shrink-0">
            {catatan.trim().length < CATATAN_MIN
              ? `Minimal ${CATATAN_MIN} karakter`
              : `${catatan.length}/${CATATAN_MAKS}`}
          </span>
        </p>
      </div>

      {k.catatan?.trim() && (
        <details className="mb-4 rounded-[10px] bg-(--paper) px-3.5 py-2.5 text-[12px] text-(--ink-2)">
          <summary className="cursor-pointer font-semibold text-(--ink-2)">
            Riwayat kejadian ({k.catatan.trim().split("\n").filter(Boolean).length} baris)
          </summary>
          <p className="mt-2 leading-relaxed whitespace-pre-line">{k.catatan.trim()}</p>
        </details>
      )}

      {perluKode && <InputKodeAkses nilai={kode} ubah={setKode} onEnter={simpan} />}
    </ModalShell>
  );
}
