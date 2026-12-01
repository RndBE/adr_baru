"use client";

import { useEffect, useMemo, useState } from "react";
import { Ruler } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useR0Prisma, type R0PrismaInfo } from "@/hooks/use-api";
import { labelPrisma } from "@/lib/label-prisma";
import { fmtDate } from "./format";
import type { LogKontrolRow } from "./derive";

/** Nilai pilihan "Berlaku untuk" yang berarti R0 site, bukan satu prisma. */
const SEMUA = "__semua__";

/**
 * Keterangan acuan R0, dan penggantiannya.
 *
 * Dialog ini pernah punya pemilih tanggal dan tombol "Simpan" yang tidak
 * berfungsi: tombolnya tak punya handler dan `log_kontrol.r0` tidak punya
 * penulis sama sekali — bukan di aplikasi ini, bukan juga di CI3. Sesudah itu
 * kontrolnya dicopot dan dialognya jadi baca-saja. Sekarang endpoint-nya ada
 * (PATCH /api/log-kontrol/[id_log]), jadi kontrolnya kembali — kali ini dengan
 * yang di baliknya.
 *
 * Sejak 30 Nov 2026 R0 juga bisa dipilih per prisma ("Berlaku untuk"): tembakan
 * prisma itu di running yang dipilih jadi titik nol seluruh riwayatnya
 * (POST/DELETE /api/r0-prisma, aturan-r0-prisma.ts). Prisma lain tidak berubah.
 *
 * Dijaga kode akses seperti perintah kontrol. Mengganti acuan menggeser angka
 * pergeseran sekaligus, dan sejak jalur peringatan ada, ikut menghitung ulang
 * ambang yang memutuskan orang dibangunkan tengah malam.
 */
export function R0Dialog({
  open,
  onOpenChange,
  site,
  siteNama,
  r0Log,
  jumlahSesi,
  sesiSite,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Slug site yang sedang dilihat. */
  site: string | null;
  siteNama: string;
  /** Sesi yang bertanda r0 = 1 untuk site ini. Null bila belum ada. */
  r0Log: LogKontrolRow | null;
  jumlahSesi: number;
  /** Sesi site yang sedang dilihat, terbaru dulu — kandidat acuan. */
  sesiSite: LogKontrolRow[];
  /** Dipanggil sesudah acuan berpindah, supaya pemanggil memuat ulang datanya. */
  onSaved: () => void;
}) {
  const { prisma: daftarPrisma, mutate: muatUlangR0Prisma } = useR0Prisma(open ? site : null);
  const [untuk, setUntuk] = useState(SEMUA);
  const [pilihan, setPilihan] = useState("");
  const [alasan, setAlasan] = useState("");
  const [kode, setKode] = useState("");
  const [galat, setGalat] = useState("");
  const [menyimpan, setMenyimpan] = useState(false);

  const prismaDipilih = untuk === SEMUA ? null : daftarPrisma.find((p) => p.id_prisma === untuk) ?? null;
  const labelDipilih = prismaDipilih ? labelPrisma(prismaDipilih.id_prisma, prismaDipilih.nama_prisma) : "";
  const r0Sendiri = daftarPrisma.filter((p) => p.r0 !== null);
  /** Sesi titik nol yang berlaku sekarang untuk pilihan "Berlaku untuk". */
  const acuanSekarang = prismaDipilih?.r0?.id_log ?? r0Log?.id_log ?? "";

  // Bersihkan tiap kali dibuka. Kode akses khususnya tidak boleh menggantung di
  // state sesudah dialog ditutup — dan pilihan yang basi bisa menunjuk sesi
  // milik site yang sudah berganti di belakang dialog.
  useEffect(() => {
    if (open) {
      setUntuk(SEMUA);
      setPilihan(r0Log?.id_log ?? "");
      setAlasan("");
      setKode("");
      setGalat("");
    }
  }, [open, r0Log?.id_log]);

  const gantiUntuk = (v: string) => {
    setUntuk(v);
    setGalat("");
    const p = daftarPrisma.find((x) => x.id_prisma === v);
    setPilihan(p?.r0?.id_log ?? r0Log?.id_log ?? "");
  };

  const tandaSekarang = (idLog: string) => (idLog === acuanSekarang ? " · R0 sekarang" : "");

  /**
   * Acuan yang dipakai prisma ini untuk running sekarang: acuan arah bidik
   * (berlaku sesudah tembakannya), lalu R0 sendiri, lalu R0 site.
   */
  const acuanBerlaku = (p: R0PrismaInfo): { teks: string; khusus: boolean } => {
    if (p.acuan_arah) return { teks: `arah bidik · ${fmtDate(p.acuan_arah.waktu)}`, khusus: true };
    if (p.r0) return { teks: `R0 sendiri · ${fmtDate(p.r0.waktu)}`, khusus: true };
    return { teks: r0Log ? `R0 site · ${fmtDate(r0Log.datetime)}` : "R0 site", khusus: false };
  };
  const opsiUntuk = useMemo(
    () => [
      { value: SEMUA, label: "Semua prisma (R0 site)" },
      ...daftarPrisma.map((p) => ({
        value: p.id_prisma,
        label: `${labelPrisma(p.id_prisma, p.nama_prisma)}${p.r0 ? " · R0 sendiri" : ""}${
          p.acuan_arah ? " · arah bidik diperbarui" : ""
        }`,
      })),
    ],
    [daftarPrisma]
  );
  const opsi = useMemo(
    () =>
      sesiSite.map((l) => ({
        value: l.id_log,
        label: `${fmtDate(l.datetime)} · ${l.id_log}${l.id_log === acuanSekarang ? " · R0 sekarang" : ""}`,
      })),
    [sesiSite, acuanSekarang]
  );

  const berubah = pilihan !== "" && pilihan !== acuanSekarang;
  const bisaSimpan = berubah && kode.trim() !== "" && !menyimpan && (untuk === SEMUA || prismaDipilih !== null);
  const bisaKembali = prismaDipilih?.r0 != null && kode.trim() !== "" && !menyimpan;

  const kirim = async (cara: "simpan" | "kembali") => {
    if (cara === "simpan" ? !bisaSimpan : !bisaKembali) return;
    setMenyimpan(true);
    setGalat("");
    try {
      const res =
        untuk === SEMUA
          ? await fetch(`/api/log-kontrol/${encodeURIComponent(pilihan)}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ kode_akses: kode }),
            }).then((r) => r.json())
          : await fetch("/api/r0-prisma", {
              method: cara === "kembali" ? "DELETE" : "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                site,
                id_prisma: untuk,
                ...(cara === "simpan" ? { id_log: pilihan, alasan } : {}),
                kode_akses: kode,
              }),
            }).then((r) => r.json());

      if (res.success) {
        void muatUlangR0Prisma();
        onSaved();
        onOpenChange(false);
      } else {
        setGalat(res.error || "Gagal menetapkan acuan R0");
      }
    } catch {
      setGalat("Gagal menghubungi server");
    } finally {
      setMenyimpan(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-[9px] bg-[#303481] text-white">
              <Ruler className="size-4" />
            </span>
            Acuan R0
          </DialogTitle>
          <DialogDescription>
            Semua pergeseran di halaman ini dihitung sebagai selisih terhadap satu sesi acuan.
            Sesi itulah yang disebut R0. Prisma tertentu bisa diberi R0 sendiri.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-[12px] bg-[#F3F4F8] p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6b6f8e]">
            {prismaDipilih ? `Titik nol ${labelDipilih}` : `Berlaku untuk ${siteNama}`}
          </p>
          {prismaDipilih?.r0 ? (
            <>
              <p className="mt-1.5 font-mono text-[19px] font-semibold tabular-nums text-[#14173a]">
                {fmtDate(prismaDipilih.r0.waktu)}
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-[#4f5374]">
                R0 sendiri, sesi <span className="font-mono">{prismaDipilih.r0.id_log}</span> · ditetapkan{" "}
                {fmtDate(prismaDipilih.r0.ditetapkan)}
                {prismaDipilih.r0.oleh ? ` oleh ${prismaDipilih.r0.oleh}` : ""}
                {prismaDipilih.r0.alasan ? ` · ${prismaDipilih.r0.alasan}` : ""}
              </p>
            </>
          ) : r0Log ? (
            <>
              <p className="mt-1.5 font-mono text-[19px] font-semibold tabular-nums text-[#14173a]">
                {fmtDate(r0Log.datetime)}
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-[#4f5374]">
                {prismaDipilih ? (
                  <>
                    Ikut R0 site, sesi <span className="font-mono">{r0Log.id_log}</span>.
                  </>
                ) : (
                  <>
                    Sesi <span className="font-mono">{r0Log.id_log}</span> · dibandingkan dengan{" "}
                    {jumlahSesi} sesi lain di site ini.
                    {r0Sendiri.length > 0 &&
                      ` R0 sendiri: ${r0Sendiri.map((p) => labelPrisma(p.id_prisma, p.nama_prisma)).join(", ")}.`}
                  </>
                )}
              </p>
            </>
          ) : (
            <>
              <p className="mt-1.5 text-[15px] font-semibold text-[#14173a]">Belum ditetapkan</p>
              <p className="mt-1 text-[12px] leading-relaxed text-[#4f5374]">
                Tidak ada sesi bertanda R0 untuk site ini, jadi perhitungan memakai sesi paling
                awal sebagai acuan — dan peringatan pergeseran tidak berjalan sama sekali.
              </p>
            </>
          )}
          {prismaDipilih?.acuan_arah && (
            <p className="mt-2 border-t border-[#E2E4EE] pt-2 text-[12px] leading-relaxed text-[#4f5374]">
              Sejak <span className="font-mono">{fmtDate(prismaDipilih.acuan_arah.waktu)}</span> diukur
              terhadap acuan baru dari Perbarui arah bidik
              {prismaDipilih.acuan_arah.oleh ? ` oleh ${prismaDipilih.acuan_arah.oleh}` : ""}
              {prismaDipilih.acuan_arah.geser_diterima_mm !== null
                ? ` (pergeseran ${Math.round(prismaDipilih.acuan_arah.geser_diterima_mm)} mm diterima)`
                : ""}
              .
            </p>
          )}
        </div>

        {!prismaDipilih && daftarPrisma.length > 0 && (
          <div className="rounded-[12px] border border-[#E2E4EE] px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6b6f8e]">
              Acuan tiap prisma
            </p>
            <ul className="mt-2 flex flex-col gap-1">
              {daftarPrisma.map((p) => {
                const a = acuanBerlaku(p);
                return (
                  <li key={p.id_prisma} className="flex items-baseline justify-between gap-3 text-[12px]">
                    <span className="text-[#14173a]">{labelPrisma(p.id_prisma, p.nama_prisma)}</span>
                    <span
                      className={`text-right font-mono tabular-nums ${
                        a.khusus ? "font-semibold text-[#303481]" : "text-[#6b6f8e]"
                      }`}
                    >
                      {a.teks}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-semibold text-[#4f5374]">Berlaku untuk</span>
            <Select value={untuk} onValueChange={(v) => gantiUntuk(v as string)} items={opsiUntuk}>
              <SelectTrigger className="h-9 w-full cursor-pointer border-[#D1D5DB] text-sm">
                <SelectValue placeholder="Pilih prisma" />
              </SelectTrigger>
              <SelectContent>
                {opsiUntuk.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-semibold text-[#4f5374]">Jadikan acuan</span>
            <Select
              value={pilihan}
              onValueChange={(v) => setPilihan(v as string)}
              items={opsi}
            >
              <SelectTrigger className="h-9 w-full cursor-pointer border-[#D1D5DB] text-sm">
                <SelectValue placeholder="Pilih sesi" />
              </SelectTrigger>
              <SelectContent>
                {sesiSite.map((l) => (
                  <SelectItem key={l.id_log} value={l.id_log}>
                    {fmtDate(l.datetime)} · {l.id_log}
                    {tandaSekarang(l.id_log)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>

          {prismaDipilih && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold text-[#4f5374]">Alasan (opsional)</span>
              <Input
                value={alasan}
                onChange={(e) => setAlasan(e.target.value)}
                placeholder="Mis. prisma dipasang ulang"
                maxLength={255}
              />
            </label>
          )}

          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-semibold text-[#4f5374]">Kode akses</span>
            <Input
              type="password"
              value={kode}
              onChange={(e) => setKode(e.target.value)}
              placeholder="Kode akses kontrol"
              autoComplete="off"
              onKeyDown={(e) => {
                if (e.key === "Enter") void kirim("simpan");
              }}
            />
          </label>

          <p className="text-[12px] leading-relaxed text-[#6b6f8e]">
            {prismaDipilih ? (
              <>
                Seluruh riwayat {labelDipilih} dihitung ulang terhadap tembakannya di running yang
                dipilih; prisma lain tidak berubah. Acuan baru dari Perbarui arah bidik untuk prisma
                ini ikut dihapus. Status prisma ini langsung dinilai ulang (naik tetap lewat
                konfirmasi running berikutnya), dan perubahannya dikabarkan ke grup Geotek dan Teknis.
              </>
            ) : (
              <>
                Mengganti acuan menghitung ulang seluruh pergeseran site ini sekaligus, dan mereset
                keadaan peringatan tiap prisma — tingkat yang sedang berlaku dibangun ulang dari nol
                selama tiga siklus berikutnya.
                {r0Sendiri.length > 0 &&
                  ` R0 sendiri ${r0Sendiri.map((p) => labelPrisma(p.id_prisma, p.nama_prisma)).join(", ")} ikut dicabut.`}
              </>
            )}
          </p>

          {galat && (
            <p role="alert" className="text-[12px] font-medium text-(--st-awas)">
              {galat}
            </p>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="h-9 cursor-pointer rounded-[9px] px-4 text-[13px] font-semibold text-[#4f5374] outline-none transition-colors hover:bg-[#F3F4F8] focus-visible:ring-2 focus-visible:ring-[#303481]/40"
          >
            Tutup
          </button>
          {prismaDipilih?.r0 && (
            <button
              type="button"
              onClick={() => void kirim("kembali")}
              disabled={!bisaKembali}
              className="h-9 cursor-pointer rounded-[9px] px-4 text-[13px] font-semibold text-[#303481] ring-1 ring-[#303481]/30 outline-none transition-colors hover:bg-[#F3F4F8] focus-visible:ring-2 focus-visible:ring-[#303481]/40 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Kembali ke R0 site
            </button>
          )}
          <button
            type="button"
            onClick={() => void kirim("simpan")}
            disabled={!bisaSimpan}
            className="h-9 cursor-pointer rounded-[9px] bg-[#303481] px-4 text-[13px] font-semibold text-white outline-none transition-colors hover:bg-[#252865] focus-visible:ring-2 focus-visible:ring-[#303481]/40 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {menyimpan ? "Menyimpan…" : "Jadikan acuan"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
