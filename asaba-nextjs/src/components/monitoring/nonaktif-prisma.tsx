"use client";

import { useState } from "react";
import useSWR from "swr";
import { CirclePause, CirclePlay, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  INPUT,
  LABEL,
  ModalError,
  ModalShell,
  TOMBOL_SEKUNDER,
  TOMBOL_UTAMA,
} from "@/components/monitoring/modal-shell";
import { InputKodeAkses, useHanyaLihat, usePerluKode } from "@/components/kejadian-alarm/dialog-kejadian";
import { fmtWaktuPendek } from "@/lib/aturan-kejadian";
import { ALASAN_MAKS, akhirNonaktif, type Nonaktif } from "@/lib/aturan-prisma-nonaktif";

/** Pilihan lama nonaktif, menit. Paling lama 24 jam (aturan-prisma-nonaktif.ts). */
const LAMA: Array<{ menit: number; label: string }> = [
  { menit: 30, label: "30 menit" },
  { menit: 60, label: "1 jam" },
  { menit: 120, label: "2 jam" },
  { menit: 240, label: "4 jam" },
  { menit: 480, label: "8 jam" },
  { menit: 720, label: "12 jam" },
  { menit: 1440, label: "24 jam" },
];

const ambil = (url: string) => fetch(url, { cache: "no-store" }).then((r) => r.json());

async function kirimJson(url: string, method: "POST" | "DELETE", body: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
  if (!json?.success) throw new Error(json?.error || `Gagal (HTTP ${res.status})`);
}

/**
 * Nonaktifkan sementara satu prisma, atau aktifkan lagi (aturan-prisma-nonaktif.ts).
 *
 * RTS tetap menembaknya; yang berubah hanya penilaian: selama nonaktif prisma
 * ini tidak memicu alarm, sirene, atau pesan. Ditampilkan di halaman detail
 * prisma — halaman yang juga bisa dibuka akun geotech.
 */
export function NonaktifPrisma({ site, idPrisma, label }: { site: string; idPrisma: string; label: string }) {
  const url = `/api/prisma-nonaktif?${new URLSearchParams({ site, id_prisma: idPrisma })}`;
  const { data, mutate } = useSWR<{ success?: boolean; data?: { aktif: Nonaktif | null } }>(url, ambil, {
    refreshInterval: 60_000,
  });
  const aktif = data?.data?.aktif ?? null;
  const [buka, setBuka] = useState<"nonaktif" | "aktifkan" | null>(null);
  // Akun viewer hanya melihat keterangan nonaktifnya, tanpa tombol (akses-level.ts).
  const hanyaLihat = useHanyaLihat();
  if (hanyaLihat && !aktif) return null;

  return (
    <>
      {aktif ? (
        <div className="rise-in flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[12px] border border-(--ink-3)/30 bg-(--paper) px-4 py-3">
          <CirclePause className="size-5 shrink-0 text-(--ink-2)" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-[13px] leading-snug text-(--ink-2)">
            <b className="font-semibold text-(--ink)">{label} nonaktif sampai {fmtWaktuPendek(akhirNonaktif(aktif))}</b>
            {" — "}
            {aktif.alasan}
            <span className="text-(--ink-3)">
              {" "}
              · oleh {aktif.oleh ?? "—"} {fmtWaktuPendek(aktif.mulai)}. RTS tetap menembaknya, tapi tidak memicu alarm,
              sirene, atau pesan.
            </span>
          </p>
          {!hanyaLihat && (
            <button type="button" onClick={() => setBuka("aktifkan")} className={cn(TOMBOL_SEKUNDER, "h-9 text-[12.5px]")}>
              <CirclePlay className="size-4" /> Aktifkan sekarang
            </button>
          )}
        </div>
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setBuka("nonaktif")}
            title="Prisma tertutup kegiatan atau sedang dirawat: tetap ditembak, tapi tidak memicu alarm untuk sementara"
            className={cn(TOMBOL_SEKUNDER, "h-9 text-[12.5px]")}
          >
            <CirclePause className="size-4" /> Nonaktifkan sementara
          </button>
        </div>
      )}

      {buka === "nonaktif" && (
        <DialogNonaktif
          site={site}
          idPrisma={idPrisma}
          label={label}
          onClose={() => setBuka(null)}
          onSelesai={() => void mutate()}
        />
      )}
      {buka === "aktifkan" && aktif && (
        <DialogAktifkan label={label} n={aktif} onClose={() => setBuka(null)} onSelesai={() => void mutate()} />
      )}
    </>
  );
}

export function DialogNonaktif({
  site,
  idPrisma,
  label,
  onClose,
  onSelesai,
  kodeAkses,
}: {
  site: string;
  idPrisma: string;
  label: string;
  onClose: () => void;
  onSelesai: () => void;
  /** Kode akses yang sudah dimasukkan (Mulai konfigurasi di Prism Config): tidak diminta lagi. */
  kodeAkses?: string;
}) {
  const [menit, setMenit] = useState(120);
  const [alasan, setAlasan] = useState("");
  const [kode, setKode] = useState(kodeAkses ?? "");
  const perluKode = usePerluKode() && !kodeAkses;
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState("");
  const lengkap = alasan.trim().length >= 3 && (!perluKode || kode.trim() !== "");

  const simpan = async () => {
    if (proses || !lengkap) return;
    setProses(true);
    setGalat("");
    try {
      await kirimJson("/api/prisma-nonaktif", "POST", { site, id_prisma: idPrisma, menit, alasan, kode_akses: kode });
      onSelesai();
      onClose();
    } catch (e) {
      setGalat(e instanceof Error ? e.message : "Terjadi kesalahan");
    } finally {
      setProses(false);
    }
  };

  return (
    <ModalShell
      judul={`Nonaktifkan ${label} sementara`}
      keterangan="RTS tetap menembaknya dan datanya tetap tersimpan, tapi selama itu prisma ini tidak memicu alarm, sirene, atau pesan WhatsApp. Otomatis aktif lagi pada waktunya."
      ikon={<CirclePause className="size-4.5" />}
      onClose={onClose}
      bisaDitutup={!proses}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={proses} className={TOMBOL_SEKUNDER}>
            Batal
          </button>
          <button type="button" onClick={() => void simpan()} disabled={!lengkap || proses} className={TOMBOL_UTAMA}>
            {proses && <Loader2 className="size-4 animate-spin" />}
            Nonaktifkan
          </button>
        </>
      }
    >
      <div className="mb-4">
        <span className={LABEL}>Selama</span>
        <div className="flex flex-wrap gap-1.5">
          {LAMA.map((l) => (
            <button
              key={l.menit}
              type="button"
              onClick={() => setMenit(l.menit)}
              className={cn(
                "h-8 cursor-pointer rounded-[8px] px-3 text-[12.5px] font-semibold ring-1 transition-colors",
                menit === l.menit
                  ? "bg-(--navy) text-white ring-(--navy)"
                  : "bg-white text-(--ink-2) ring-(--line) hover:text-(--ink)"
              )}
            >
              {l.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-4">
        <label htmlFor="alasan-nonaktif" className={LABEL}>
          Alasan
        </label>
        <textarea
          id="alasan-nonaktif"
          value={alasan}
          onChange={(e) => setAlasan(e.target.value.slice(0, ALASAN_MAKS))}
          rows={2}
          placeholder="mis. Tertutup alat berat"
          className={cn(INPUT, "h-auto py-2")}
        />
      </div>
      {perluKode && <InputKodeAkses id="kode-akses-nonaktif" nilai={kode} ubah={setKode} onEnter={() => void simpan()} />}
      {galat && <ModalError>{galat}</ModalError>}
    </ModalShell>
  );
}

export function DialogAktifkan({
  label,
  n,
  onClose,
  onSelesai,
  kodeAkses,
}: {
  label: string;
  n: Nonaktif;
  onClose: () => void;
  onSelesai: () => void;
  /** Kode akses yang sudah dimasukkan (Mulai konfigurasi di Prism Config): tidak diminta lagi. */
  kodeAkses?: string;
}) {
  const [kode, setKode] = useState(kodeAkses ?? "");
  const perluKode = usePerluKode() && !kodeAkses;
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState("");

  const simpan = async () => {
    if (proses || (perluKode && kode.trim() === "")) return;
    setProses(true);
    setGalat("");
    try {
      await kirimJson("/api/prisma-nonaktif", "DELETE", { id: n.id, kode_akses: kode });
      onSelesai();
      onClose();
    } catch (e) {
      setGalat(e instanceof Error ? e.message : "Terjadi kesalahan");
    } finally {
      setProses(false);
    }
  };

  return (
    <ModalShell
      judul={`Aktifkan ${label} sekarang`}
      keterangan={`Nonaktif sejak ${fmtWaktuPendek(n.mulai)} — ${n.alasan}. Mulai running berikutnya prisma ini dinilai lagi; bila posisinya sudah berubah, alarm bisa menyala.`}
      ikon={<CirclePlay className="size-4.5" />}
      onClose={onClose}
      bisaDitutup={!proses}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={proses} className={TOMBOL_SEKUNDER}>
            Batal
          </button>
          <button
            type="button"
            onClick={() => void simpan()}
            disabled={proses || (perluKode && kode.trim() === "")}
            className={TOMBOL_UTAMA}
          >
            {proses && <Loader2 className="size-4 animate-spin" />}
            Aktifkan
          </button>
        </>
      }
    >
      {perluKode && <InputKodeAkses id="kode-akses-aktifkan" nilai={kode} ubah={setKode} onEnter={() => void simpan()} autoFocus />}
      {galat && <ModalError>{galat}</ModalError>}
    </ModalShell>
  );
}
