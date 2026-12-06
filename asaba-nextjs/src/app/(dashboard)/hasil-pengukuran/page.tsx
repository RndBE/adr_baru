"use client";

import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  Box,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Map as MapIcon,
  Ruler,
  Rows3,
  Table2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { fontDisplay } from "@/lib/fonts";
import { useAcuanR0, useDeformasi, useLogKontrol, useRtsConnectionStatus } from "@/hooks/use-api";
import { useSites } from "@/hooks/use-sites";
import { Chip, Eyebrow, Panel, PanelHeader } from "@/components/monitoring/panel";
import { SessionConsole } from "@/components/monitoring/session-console";
import { SessionList } from "@/components/monitoring/session-list";
import { EventTable } from "@/components/monitoring/event-table";
import { DailyTable } from "@/components/monitoring/daily-table";
import {
  ColumnFilter,
  KOLOM_LENGKAP,
  type ColumnVisibility,
} from "@/components/monitoring/column-filter";
import { R0Dialog } from "@/components/monitoring/r0-dialog";
import {
  ambangBerikutPrisma,
  ringkasPrisma,
  type LogKontrolRow,
  type PengukuranRow,
  type PrismaRingkas,
} from "@/components/monitoring/derive";
import {
  ambangDariSite,
  statusTerburuk,
} from "@/components/monitoring/status";
import { fmtDate, fmtJam, fmtTanggal } from "@/components/monitoring/format";
import {
  buatExcelHasilPengukuran,
  buatExcelHasilPengukuranRentang,
  namaBerkasExcel,
  namaBerkasExcelRentang,
} from "@/lib/excel-hasil-pengukuran";
import { susunLaporan, type DataRentangApi } from "@/lib/laporan-pemantauan";
import {
  bingkaiDenah,
  buatPdfLaporan,
  gambarReliefMiring,
  muatLogo,
  muatOrtofoto,
  namaBerkasLaporan,
  stempelDibuat,
} from "@/lib/pdf-laporan-pemantauan";
import { UnduhExcelMenu, type FormatUnduh } from "@/components/monitoring/unduh-excel-menu";
import { useHanyaLihat } from "@/components/kejadian-alarm/dialog-kejadian";
import { fmtTanggalPendek, stempelDb } from "@/components/monitoring/rentang-waktu";

/** Jam dinding sesi dalam bentuk DB, "2026-12-01 09:11:08". */
function waktuDb(d: string | Date | null | undefined): string {
  if (!d) return "";
  return (typeof d === "string" ? d : d.toISOString()).slice(0, 19).replace("T", " ");
}

/** Picu unduhan berkas yang dibuat di peramban. */
function simpanBerkas(blob: Blob, nama: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nama;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
import type { PrismaMarkerData } from "@/components/PrismaMap";

const PrismaMap = dynamic(() => import("@/components/PrismaMap"), { ssr: false });

const PER_HALAMAN = 10;
/** Jumlah sesi yang diambil sekali jalan, lalu dipaginasi di klien. */
const BATAS_SESI = 100;

/**
 * Tiga cara melihat SATU sesi yang sama, bukan tiga mode aplikasi.
 *
 * Sebelumnya ini dua kontrol terpisah — tab Event/Harian di satu baris dan
 * pengalih Tabel/Peta di baris lain — sehingga tab "Harian" harus disembunyikan
 * saat mode Peta aktif, dan kombinasi Peta+Harian jadi keadaan yang tidak boleh
 * terjadi tapi tetap harus dijaga di kode. Satu kontrol tiga arah menghapus
 * keadaan itu sepenuhnya.
 */
type Tampilan = "Event" | "Harian" | "Peta";

const TAMPILAN: { id: Tampilan; label: string; Icon: typeof Table2; judul: string }[] = [
  { id: "Event", label: "Catatan ukur", Icon: Table2, judul: "Pembacaan mentah sesi ini" },
  { id: "Harian", label: "Harian", Icon: Rows3, judul: "Pergeseran & laju sepanjang hari" },
  { id: "Peta", label: "Peta", Icon: MapIcon, judul: "Sebaran prisma di peta" },
];

/** `?view=` lama dari Dashboard: "Tabel" → catatan ukur, "Peta" → peta. */
function tampilanDariUrl(v: string | null): Tampilan {
  if (v === "Peta") return "Peta";
  if (v === "Harian") return "Harian";
  return "Event";
}

function HasilPengukuranContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isConnected, lastUpdate } = useRtsConnectionStatus();
  // withLogger=true supaya `jumlah_sesi` ikut terbawa — angka di pil site.
  const { sites, badge: siteBadge, bySlug: siteBySlug, isLoading: sitesLoading } = useSites(
    false,
    true
  );

  // "" = semua site. Diambil dari ?site= supaya tautan dari Dashboard membawa
  // serta site yang sedang dilihat.
  const [siteFilter, setSiteFilter] = useState(searchParams.get("site") ?? "");
  const [tampilan, setTampilan] = useState<Tampilan>(() =>
    tampilanDariUrl(searchParams.get("view"))
  );
  const [kolom, setKolom] = useState<ColumnVisibility>(KOLOM_LENGKAP);
  const [halaman, setHalaman] = useState(1);
  const [r0Open, setR0Open] = useState(false);
  // Akun viewer tidak mengganti acuan R0 (akses-level.ts).
  const hanyaLihat = useHanyaLihat();
  const [pilihan, setPilihan] = useState<string | null>(searchParams.get("log"));
  const [mengunduh, setMengunduh] = useState(false);
  const [unduhError, setUnduhError] = useState("");

  // with_prisma=false: server menjalankan satu query `rts` per sesi, dan pada
  // 100 sesi itu mahal sekali sementara jumlah prismanya tidak dipakai di sini —
  // daftar ini dibedakan oleh tanggal dan site-nya.
  const {
    logs,
    isLoading: logsLoading,
    isError: logsError,
    mutate: muatUlangSesi,
  } = useLogKontrol(siteFilter || undefined, BATAS_SESI, { withPrisma: false });
  const daftar = logs as LogKontrolRow[];

  // Sesi aktif DITURUNKAN, tidak disinkronkan lewat effect. Kalau sesi yang
  // dipilih hilang dari daftar (mis. setelah ganti saringan site), otomatis
  // jatuh ke sesi terbaru tanpa perlu effect yang mengejar perubahan.
  const logAktif = useMemo(
    () => daftar.find((l) => l.id_log === pilihan) ?? daftar[0] ?? null,
    [daftar, pilihan]
  );

  const {
    deformasi,
    isLoading: defLoading,
    isError: defError,
    mutate: muatUlangDeformasi,
  } = useDeformasi(logAktif?.id_log ?? null, { keepPreviousData: true });

  const baris = useMemo(
    () => (deformasi?.data_pengukuran ?? []) as PengukuranRow[],
    [deformasi]
  );
  // keepPreviousData menahan hasil sesi sebelumnya selama yang baru dimuat,
  // jadi tabel diredupkan alih-alih berkedip ke kerangka lalu melompat.
  const menahan = defLoading && baris.length > 0;

  const siteAktif = siteBySlug(logAktif?.site ?? null);
  const ambang = useMemo(() => ambangDariSite(siteAktif), [siteAktif]);
  const ringkas = useMemo(() => ringkasPrisma(baris, ambang), [baris, ambang]);

  const puncak = useMemo(() => {
    let geser: PrismaRingkas | null = null;
    let laju: PrismaRingkas | null = null;
    for (const p of ringkas) {
      if (p.geserMm !== null && (geser === null || p.geserMm > (geser.geserMm ?? -1))) geser = p;
      if (p.lajuMmd !== null && (laju === null || p.lajuMmd > (laju.lajuMmd ?? -1))) laju = p;
    }
    const status = statusTerburuk(ringkas.map((p) => p.status));
    return {
      geser,
      laju,
      status,
      berikut: ambangBerikutPrisma(ringkas, ambang),
    };
  }, [ringkas, ambang]);

  const titikAmbang = useMemo(
    () =>
      ringkas
        .filter((p) => p.geserMm !== null)
        .map((p) => ({
          id: p.id,
          nama: p.nama,
          geserMm: p.geserMm as number,
          status: p.status,
          toleransiMm: p.toleransiMm,
        })),
    [ringkas]
  );

  // Sesi acuan untuk site yang sedang dilihat, langsung dari server — bukan
  // dicari di daftar sesi yang dimuat: daftar itu hanya 100 running terbaru,
  // dan R0 cepat tergeser keluar sehingga tampil "belum ditetapkan".
  const { r0Log, mutate: muatUlangR0 } = useAcuanR0(logAktif?.site ?? (siteFilter || null));

  // Kandidat acuan: sesi milik site yang sedang dilihat saja. Menawarkan sesi
  // site lain akan memindahkan acuan site yang tidak sedang dibuka.
  const sesiSiteAktif = useMemo(
    () => daftar.filter((l) => l.site === (logAktif?.site ?? null)),
    [daftar, logAktif]
  );

  const totalHalaman = Math.max(1, Math.ceil(daftar.length / PER_HALAMAN));
  const halamanAman = Math.min(halaman, totalHalaman);
  const halamanIsi = daftar.slice(
    (halamanAman - 1) * PER_HALAMAN,
    halamanAman * PER_HALAMAN
  );

  const perbaruiUrl = (ubah: (q: URLSearchParams) => void) => {
    const q = new URLSearchParams(searchParams.toString());
    ubah(q);
    // replace, bukan push — mengganti saringan bukan langkah navigasi yang
    // perlu bisa ditekan Back berkali-kali.
    router.replace(`/hasil-pengukuran?${q}`, { scroll: false });
  };

  const gantiSite = (slug: string) => {
    setSiteFilter(slug);
    setHalaman(1);
    setPilihan(null);
    perbaruiUrl((q) => {
      if (slug) q.set("site", slug);
      else q.delete("site");
      q.delete("log");
    });
  };

  const pilihSesi = (id: string) => {
    setPilihan(id);
    perbaruiUrl((q) => q.set("log", id));
  };

  const gantiTampilan = (v: Tampilan) => {
    setTampilan(v);
    perbaruiUrl((q) => q.set("view", v));
  };

  const bukaPrisma = (nama: string) =>
    router.push(
      `/hasil-pengukuran/${encodeURIComponent(nama)}?log=${logAktif?.id_log ?? ""}`
    );

  /** Catatan ukur satu rentang dari server; galatnya dilempar sebagai kalimat server. */
  /** `kontur` = sertakan garis kontur Peta 3D untuk denah laporan PDF. */
  const ambilRentang = async (site: string, dari: string, sampai: string, kontur = false): Promise<DataRentangApi> => {
    const res = await fetch(
      `/api/hasil-pengukuran/rentang?${new URLSearchParams({ site, dari, sampai, ...(kontur ? { kontur: "1" } : {}) })}`
    );
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) throw new Error(json?.error ?? "");
    return json.data as DataRentangApi;
  };

  /** Laporan PDF pemantauan (laporan-pemantauan.ts + pdf-laporan-pemantauan.ts). */
  const simpanLaporan = async (data: DataRentangApi) => {
    const laporan = susunLaporan(data, stempelDibuat(new Date()));
    // Ortofoto dipotong dan relief tampak miring digambar di sini (kanvas
    // peramban), bukan di server.
    const titik = laporan.akhir.map((x) => ({ e: x.E, n: x.N, h: x.H }));
    const bingkai = titik.length ? bingkaiDenah(titik, laporan.rts) : null;
    const bm = data.site.basemap;
    const [logo, ortofoto, relief] = await Promise.all([
      muatLogo(),
      bm && bingkai ? muatOrtofoto(bm, bingkai.atas) : Promise.resolve(null),
      bm?.demUrl && titik.length ? gambarReliefMiring(bm, titik, laporan.rts) : Promise.resolve(null),
    ]);
    simpanBerkas(
      await buatPdfLaporan(laporan, logo, ortofoto, relief),
      namaBerkasLaporan(data.site.nama, data.dari, data.sampai)
    );
  };

  const pesanGagal = (jenis: string, e: unknown) =>
    e instanceof Error && e.message ? `Berkas ${jenis} gagal dibuat — ${e.message}` : `Berkas ${jenis} gagal dibuat. Coba lagi.`;

  const unduhRunning = async (format: FormatUnduh) => {
    if (baris.length === 0 || !logAktif) return;
    setMengunduh(true);
    setUnduhError("");
    try {
      if (format === "pdf") {
        // Laporan satu running = rentang dari jam running itu sampai jam yang sama.
        const waktu = waktuDb(logAktif.datetime);
        const data = await ambilRentang(logAktif.site ?? "", waktu, waktu, true);
        if (data.sesi.length === 0) {
          setUnduhError("Running ini belum punya data prisma untuk dilaporkan.");
          return;
        }
        await simpanLaporan(data);
      } else {
        const tanggal = fmtDate(logAktif.datetime);
        const blob = await buatExcelHasilPengukuran({
          rows: baris,
          namaSite: siteAktif?.nama ?? (logAktif.site?.toUpperCase() || ""),
          tanggal,
        });
        simpanBerkas(blob, namaBerkasExcel(tanggal));
      }
    } catch (e) {
      console.error(`[unduh ${format}]`, e);
      setUnduhError(pesanGagal(format === "pdf" ? "PDF" : "Excel", e));
    } finally {
      setMengunduh(false);
    }
  };

  // Rentang tanggal: site yang sedang disaring, atau site running terpilih
  // bila saringannya "Semua site".
  const siteRentang = siteFilter || logAktif?.site || "";
  const tanggalRunning = useMemo(() => {
    const m = logAktif ? /^(\d{2})-(\d{2})-(\d{4})/.exec(fmtDate(logAktif.datetime)) : null;
    return m ? new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])) : new Date();
  }, [logAktif]);

  const unduhRentang = async (
    format: FormatUnduh,
    dari: Date,
    sampai: Date,
    jamDari: string,
    jamSampai: string
  ) => {
    if (!siteRentang) return;
    setMengunduh(true);
    setUnduhError("");
    const jenis = format === "pdf" ? "PDF" : "Excel";
    try {
      const data = await ambilRentang(
        siteRentang,
        stempelDb(dari, jamDari, "awal"),
        stempelDb(sampai, jamSampai, "akhir"),
        format === "pdf"
      );
      const label = `${fmtTanggalPendek(dari)} ${jamDari} s.d. ${fmtTanggalPendek(sampai)} ${jamSampai}`;
      if (data.sesi.length === 0) {
        setUnduhError(`Tidak ada running dengan data prisma pada ${label}.`);
        return;
      }
      if (format === "pdf") {
        await simpanLaporan(data);
        return;
      }
      // "2026-11-29 12:11:08" → "29-11-2026 12:11", bentuk yang sama dengan berkas per running.
      const fmtWaktu = (w: string) => {
        const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(w);
        return m ? `${m[3]}-${m[2]}-${m[1]} ${m[4]}:${m[5]}` : w;
      };
      const blob = await buatExcelHasilPengukuranRentang({
        running: data.sesi.map((s) => ({ waktu: fmtWaktu(s.waktu), rows: s.rows as unknown as PengukuranRow[] })),
        namaSite: data.site?.nama ?? siteRentang.toUpperCase(),
        rentang: label,
      });
      simpanBerkas(blob, namaBerkasExcelRentang(fmtTanggalPendek(dari), fmtTanggalPendek(sampai)));
    } catch (e) {
      console.error(`[unduh ${format} rentang]`, e);
      setUnduhError(pesanGagal(jenis, e));
    } finally {
      setMengunduh(false);
    }
  };

  const peringatanSite = logAktif?.site ? siteBadge(logAktif.site).peringatan : null;
  const belumAdaSesi = !logsLoading && daftar.length === 0;
  const namaSiteAktif =
    siteAktif?.nama ?? (logAktif?.site ? siteBadge(logAktif.site).nama : "Semua site");

  const tombol =
    "inline-flex h-9 cursor-pointer items-center gap-2 rounded-[9px] px-3.5 text-[13px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--navy)/50 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    // Gutter dilepas lewat RUTE_FULL_BLEED di (dashboard)/layout.tsx.
    <div
      className={cn(
        "tema-monitoring min-h-[calc(100vh-4rem)] bg-(--paper) p-3 text-(--ink) sm:p-4 md:p-6",
        fontDisplay.variable
      )}
    >
      <div className="space-y-4 md:space-y-5">
        {/* ── Bar kontrol ── */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <Eyebrow>Site</Eyebrow>
          <div
            role="tablist"
            aria-label="Saring berdasarkan site"
            className="flex max-w-full gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <button
              type="button"
              role="tab"
              aria-selected={siteFilter === ""}
              onClick={() => gantiSite("")}
              className={cn(
                "inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full px-3.5 text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--navy)/40",
                siteFilter === ""
                  ? "bg-(--navy) text-white"
                  : "bg-white text-(--ink-2) ring-1 ring-(--line) hover:text-(--ink)"
              )}
            >
              Semua site
            </button>
            {sites.map((s) => {
              const aktif = s.slug === siteFilter;
              const b = siteBadge(s.slug);
              return (
                <button
                  key={s.slug}
                  type="button"
                  role="tab"
                  aria-selected={aktif}
                  onClick={() => gantiSite(s.slug)}
                  className={cn(
                    "inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full px-3.5 text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--navy)/40",
                    aktif
                      ? "bg-(--navy) text-white"
                      : "bg-white text-(--ink-2) ring-1 ring-(--line) hover:text-(--ink)"
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ background: s.badge_color }}
                  />
                  {s.nama}
                  <span
                    className={cn(
                      "font-mono text-[11px] tabular-nums",
                      aktif ? "text-white/70" : "text-(--ink-3)"
                    )}
                  >
                    {s.jumlah_sesi ?? 0}
                  </span>
                  {b.peringatan && (
                    <AlertTriangle
                      className={cn("size-3.5", aktif ? "text-amber-300" : "text-amber-600")}
                      aria-label="Data site ini belum bisa dipercaya"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex items-center gap-2.5">
            {/* Status koneksi RTS — satu-satunya angka HIDUP di halaman ini,
                jadi ditaruh di bar kontrol, bukan di panel sesi yang seluruh
                isinya catatan masa lalu. */}
            <span
              className="inline-flex h-9 items-center gap-2 rounded-full bg-white px-3 text-[12px] font-medium text-(--ink-2) ring-1 ring-(--line)"
              title={
                lastUpdate
                  ? `Data terakhir ${fmtDate(lastUpdate, { detik: true })}`
                  : "Belum ada data masuk"
              }
            >
              <span
                aria-hidden="true"
                className="size-2 rounded-full"
                style={{ background: isConnected ? "var(--st-normal)" : "var(--st-awas)" }}
              />
              {/* "Logger", bukan "RTS". Yang diukur di sini kesegaran data dari
                  kotak logger, dan itu TIDAK sama dengan instrumennya menyala —
                  logger bisa terus mengirim sementara total station-nya mati.
                  Menyebutnya "RTS" membuat halaman ini membantah Beranda dan
                  Kontrol ADR untuk perangkat yang sama. */}
              Logger {isConnected ? "terhubung" : "terputus"}
            </span>
            {!hanyaLihat && (
              <button
                type="button"
                onClick={() => setR0Open(true)}
                className={cn(tombol, "bg-white text-(--ink-2) ring-1 ring-(--line) hover:text-(--ink)")}
              >
                <Ruler className="size-4" />
                Acuan R0
              </button>
            )}
          </div>
        </div>

        {peringatanSite && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-[12px] border border-amber-200 bg-amber-50 px-4 py-3 text-[12.5px] leading-relaxed text-amber-900"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <p>
              <span className="font-semibold">{peringatanSite}.</span> Angka pergeseran di
              halaman ini belum bisa dipakai mengambil keputusan.
            </p>
          </div>
        )}

        {/* Cek orientasi alat dari backsight untuk sesi yang dibuka — lihat
            src/lib/orientasi-bs.ts. Tidak memicu EWS; hanya memberi tahu bahwa
            pergeseran sesi ini mungkin ulah alat, bukan lereng. */}
        {deformasi?.cek_bs?.lewat && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-[12px] border border-amber-200 bg-amber-50 px-4 py-3 text-[12.5px] leading-relaxed text-amber-900"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <p>{(deformasi.peringatan ?? []).at(-1)}</p>
          </div>
        )}

        {logsError ? (
          <Panel className="items-center px-6 py-14 text-center">
            <p className="font-display text-[20px] font-bold text-(--ink)">
              Riwayat running tidak bisa dimuat
            </p>
            <p className="mt-1.5 max-w-md text-[13px] text-(--ink-2)">
              Periksa koneksi database, lalu muat ulang halaman ini.
            </p>
          </Panel>
        ) : (
          <>
            <SessionConsole
              className="rise-in"
              tanggal={logAktif ? fmtTanggal(logAktif.datetime) : null}
              jam={logAktif ? fmtJam(logAktif.datetime) : null}
              siteNama={namaSiteAktif}
              siteWarna={siteAktif?.badge_color ?? "var(--ink-3)"}
              r0Tanggal={r0Log ? fmtTanggal(r0Log.datetime) : null}
              terukur={baris.length}
              geser={{
                nilai: puncak.geser?.geserMm ?? null,
                nama: puncak.geser?.nama ?? null,
                status: puncak.status,
              }}
              laju={{
                nilai: puncak.laju?.lajuMmd ?? null,
                nama: puncak.laju?.nama ?? null,
                status: puncak.laju?.statusLaju ?? null,
              }}
              ambangBerikut={puncak.berikut}
              titik={titikAmbang}
              ambang={ambang}
              loading={defLoading || logsLoading}
              belumAdaSesi={belumAdaSesi}
            />

            <div className="grid grid-cols-1 gap-4 md:gap-5 xl:grid-cols-[268px_minmax(0,1fr)]">
              {/* ── Daftar sesi ── */}
              <Panel
                className="rise-in xl:h-[620px]"
                style={{ animationDelay: "120ms" }}
              >
                <PanelHeader title="Tanggal running">
                  <span>
                    <span className="font-mono tabular-nums">{daftar.length}</span> sesi
                    {siteFilter ? " di site ini" : " terbaru"}
                  </span>
                </PanelHeader>
                <div className="max-h-[420px] flex-1 overflow-y-auto border-t border-(--line) xl:max-h-none">
                  <SessionList
                    logs={halamanIsi}
                    activeLog={logAktif?.id_log ?? null}
                    loading={logsLoading}
                    onSelect={pilihSesi}
                    badge={siteBadge}
                  />
                </div>
                {totalHalaman > 1 && (
                  <div className="flex items-center justify-between gap-2 border-t border-(--line) px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => setHalaman(Math.max(1, halamanAman - 1))}
                      disabled={halamanAman === 1}
                      aria-label="Halaman sebelumnya"
                      className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-(--ink-2) outline-none transition-colors hover:bg-(--paper) focus-visible:ring-2 focus-visible:ring-(--navy)/40 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronLeft className="size-4" />
                    </button>
                    <span className="font-mono text-[12px] tabular-nums text-(--ink-3)">
                      {halamanAman} / {totalHalaman}
                    </span>
                    <button
                      type="button"
                      onClick={() => setHalaman(Math.min(totalHalaman, halamanAman + 1))}
                      disabled={halamanAman >= totalHalaman}
                      aria-label="Halaman berikutnya"
                      className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-(--ink-2) outline-none transition-colors hover:bg-(--paper) focus-visible:ring-2 focus-visible:ring-(--navy)/40 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronRight className="size-4" />
                    </button>
                  </div>
                )}
              </Panel>

              {/* ── Data prisma ── */}
              <Panel
                className="rise-in min-w-0 xl:h-[620px]"
                style={{ animationDelay: "180ms" }}
              >
                <PanelHeader
                  title="Data prisma"
                  actions={
                    <>
                      {tampilan === "Event" && (
                        <ColumnFilter value={kolom} onChange={setKolom} />
                      )}
                      <UnduhExcelMenu
                        labelRunning={logAktif ? fmtDate(logAktif.datetime) : null}
                        keteranganRunning={`${namaSiteAktif} · ${baris.length} prisma`}
                        bisaRunning={baris.length > 0 && !!logAktif}
                        bisaRentang={!!siteRentang}
                        tanggalAwal={tanggalRunning}
                        mengunduh={mengunduh}
                        onRunning={(f) => void unduhRunning(f)}
                        onRentang={(f, d, s, j1, j2) => void unduhRentang(f, d, s, j1, j2)}
                      />
                      <button
                        type="button"
                        onClick={() => router.push("/visualisasi-3d")}
                        className={cn(tombol, "bg-(--navy) text-white hover:bg-(--navy-deep)")}
                      >
                        <Box className="size-4" /> Buka 3D
                      </button>
                    </>
                  }
                >
                  <Chip mono>{logAktif ? fmtDate(logAktif.datetime) : "—"}</Chip>
                  <Chip>
                    <span className="font-mono tabular-nums">{baris.length}</span>
                    &nbsp;prisma
                  </Chip>
                  {tampilan === "Harian" && (
                    <span>dihitung dari seluruh running pada tanggal sesi ini</span>
                  )}
                  {tampilan === "Event" && <span>pembacaan mentah, satuan meter</span>}
                </PanelHeader>

                {/* Pengalih tampilan */}
                <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
                  <div
                    role="tablist"
                    aria-label="Cara melihat data"
                    className="inline-flex gap-1 rounded-[10px] bg-(--paper) p-1 ring-1 ring-(--line)"
                  >
                    {TAMPILAN.map(({ id, label, Icon, judul }) => (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={tampilan === id}
                        title={judul}
                        onClick={() => gantiTampilan(id)}
                        className={cn(
                          "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] px-3 text-[12.5px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--navy)/40",
                          tampilan === id
                            ? "bg-white text-(--ink) shadow-sm"
                            : "text-(--ink-3) hover:text-(--ink-2)"
                        )}
                      >
                        <Icon className="size-3.5" />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {(defError || unduhError) && (
                  <div className="mx-5 mb-3 flex items-start gap-2.5 rounded-[10px] border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12.5px] text-red-800">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-600" />
                    <p>
                      {unduhError ||
                        "Data pengukuran sesi ini tidak bisa dimuat. Pilih sesi lain atau muat ulang halaman."}
                    </p>
                  </div>
                )}

                <div className="flex min-h-0 flex-1 flex-col border-t border-(--line)">
                  {tampilan === "Peta" ? (
                    <div className="flex-1 overflow-auto p-4">
                      {!logAktif ? (
                        <div className="flex h-full min-h-[360px] items-center justify-center text-[13px] text-(--ink-3)">
                          Pilih tanggal running di sebelah kiri.
                        </div>
                      ) : (
                        <div className={cn(menahan && "opacity-50 transition-opacity")}>
                          <PrismaMap
                            site={logAktif.site ?? null}
                            markers={baris.map(
                              (row) =>
                                ({
                                  id_prisma: String(row.id_prisma),
                                  nama_prisma: row.nama_prisma ?? "",
                                  site: logAktif.site ?? null,
                                  lat0: row.temp_tembak?.map_lat0 ?? null,
                                  lon0: row.temp_tembak?.map_lon0 ?? null,
                                  lat1: row.temp_tembak?.map_lat1 ?? null,
                                  lon1: row.temp_tembak?.map_lon1 ?? null,
                                  DN: String(row.temp_tembak?.DN ?? "-"),
                                  DE: String(row.temp_tembak?.DE ?? "-"),
                                  DZ: String(row.temp_tembak?.DZ ?? "-"),
                                  linear: row.temp_tembak?.linear ?? 0,
                                  arah_pergeseran: row.temp_tembak?.arah_pergeseran ?? "-",
                                  SD1: String(row.temp_tembak?.SD1 ?? "-"),
                                  hasData: !!row.temp_tembak?.map_lat1,
                                }) as PrismaMarkerData
                            )}
                          />
                        </div>
                      )}
                    </div>
                  ) : tampilan === "Event" ? (
                    <EventTable
                      rows={baris}
                      colVis={kolom}
                      loading={defLoading}
                      belumAdaSesi={!logAktif}
                      redup={menahan}
                      onBukaPrisma={bukaPrisma}
                    />
                  ) : (
                    <DailyTable
                      rows={baris}
                      loading={defLoading}
                      belumAdaSesi={!logAktif}
                      redup={menahan}
                      onBukaPrisma={bukaPrisma}
                    />
                  )}
                </div>
              </Panel>
            </div>
          </>
        )}

        {sitesLoading && sites.length === 0 && (
          <p className="text-[12.5px] text-(--ink-3)">Memuat daftar site…</p>
        )}
      </div>

      <R0Dialog
        open={r0Open}
        onOpenChange={setR0Open}
        site={logAktif?.site ?? (siteFilter || null)}
        siteNama={namaSiteAktif}
        r0Log={r0Log}
        jumlahSesi={Math.max(0, sesiSiteAktif.length - 1)}
        sesiSite={sesiSiteAktif}
        onSaved={() => {
          // Keduanya: daftar sesi membawa tanda R0-nya, dan /api/deformasi
          // menghitung ulang setiap pergeseran terhadap acuan yang baru.
          void muatUlangSesi();
          void muatUlangR0();
          void muatUlangDeformasi();
        }}
      />
    </div>
  );
}

// useSearchParams() memaksa halaman jadi dinamis; Suspense boundary menjaga
// shell-nya tetap bisa di-prerender.
export default function HasilPengukuranPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center p-10">
          <Loader2 className="size-8 animate-spin text-[#303481]" />
        </div>
      }
    >
      <HasilPengukuranContent />
    </Suspense>
  );
}
