"use client";

import { useState } from "react";
import { ChevronDown, Download, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MAKS_HARI_PDF } from "@/lib/pdf-laporan-pemantauan";
import { IsiRentang, lamaHari } from "./rentang-waktu";

/** Batas rentang Unduh Excel — sama dengan /api/hasil-pengukuran/rentang. */
export const MAKS_HARI_EXCEL = 31;

type Mode = "running" | "rentang";
export type FormatUnduh = "excel" | "pdf";

const FORMAT: { id: FormatUnduh; label: string; maksHari: number }[] = [
  { id: "excel", label: "Excel", maksHari: MAKS_HARI_EXCEL },
  { id: "pdf", label: "PDF", maksHari: MAKS_HARI_PDF },
];

const tombol =
  "inline-flex h-9 cursor-pointer items-center gap-2 rounded-[9px] px-3.5 text-[13px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--navy)/50 disabled:cursor-not-allowed disabled:opacity-50";

/**
 * Tombol Unduh Hasil Pengukuran dengan dua pilihan: running yang sedang
 * dipilih (berkas lama, tidak berubah) atau semua running site itu pada satu
 * rentang tanggal. Keduanya bisa Excel atau PDF; PDF-nya laporan pemantauan
 * (pdf-laporan-pemantauan.ts) dengan rentang lebih pendek (MAKS_HARI_PDF).
 *
 * Rentang ditahan sebagai draf sampai "Unduh" ditekan, seperti RentangWaktu.
 * Format terakhir yang dipilih tetap terpilih saat menu dibuka lagi.
 */
export function UnduhExcelMenu({
  labelRunning,
  keteranganRunning,
  bisaRunning,
  bisaRentang,
  tanggalAwal,
  mengunduh,
  onRunning,
  onRentang,
}: {
  /** Tanggal running terpilih yang sudah diformat, mis. "29-11-2026 12:11". */
  labelRunning: string | null;
  /** Baris keterangan di bawah tanggal, mis. "Kolam BPP 1-4 · 10 prisma". */
  keteranganRunning?: string;
  bisaRunning: boolean;
  bisaRentang: boolean;
  /** Tanggal bawaan rentang: tanggal running terpilih. */
  tanggalAwal: Date;
  mengunduh: boolean;
  onRunning: (format: FormatUnduh) => void;
  onRentang: (format: FormatUnduh, dari: Date, sampai: Date, jamDari: string, jamSampai: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("running");
  const [format, setFormat] = useState<FormatUnduh>("excel");
  const [dari, setDari] = useState<Date>(tanggalAwal);
  const [sampai, setSampai] = useState<Date>(tanggalAwal);
  const [jamDari, setJamDari] = useState("00:00");
  const [jamSampai, setJamSampai] = useState("23:59");

  const buka = (o: boolean) => {
    if (o) {
      // Tiap dibuka mulai dari running terpilih dan tanggalnya — draf yang
      // ditinggalkan tidak boleh muncul lagi seolah-olah sedang berlaku.
      setMode(bisaRunning ? "running" : "rentang");
      setDari(tanggalAwal);
      setSampai(tanggalAwal);
      setJamDari("00:00");
      setJamSampai("23:59");
    }
    setOpen(o);
  };

  const maksHari = FORMAT.find((f) => f.id === format)?.maksHari ?? MAKS_HARI_EXCEL;
  const hari = lamaHari(dari, sampai);
  const terlaluLama = hari > maksHari;
  const bisaUnduh = mode === "running" ? bisaRunning : bisaRentang && !terlaluLama;
  const IkonBerkas = format === "pdf" ? FileText : FileSpreadsheet;

  const unduh = () => {
    if (!bisaUnduh) return;
    setOpen(false);
    if (mode === "running") onRunning(format);
    else onRentang(format, dari, sampai, jamDari, jamSampai);
  };

  const PILIHAN: { id: Mode; label: string; boleh: boolean }[] = [
    { id: "running", label: "Running terpilih", boleh: bisaRunning },
    { id: "rentang", label: "Rentang tanggal", boleh: bisaRentang },
  ];

  return (
    <Popover open={open} onOpenChange={buka}>
      <PopoverTrigger
        disabled={mengunduh || (!bisaRunning && !bisaRentang)}
        title={
          !bisaRunning && !bisaRentang
            ? "Tidak ada data untuk diunduh"
            : "Unduh catatan ukur sebagai Excel atau PDF — running ini atau satu rentang tanggal"
        }
        className={cn(tombol, "bg-white text-(--ink-2) ring-1 ring-(--line) hover:text-(--ink)")}
      >
        {mengunduh ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        Unduh
        <ChevronDown className="size-3.5 text-(--ink-3)" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="tema-monitoring w-auto max-w-[calc(100vw-2rem)] rounded-[14px] border-(--line) bg-white p-4 shadow-xl"
      >
        <div
          role="tablist"
          aria-label="Data yang diunduh"
          className="grid grid-cols-2 gap-1 rounded-[10px] bg-(--paper) p-1 ring-1 ring-(--line)"
        >
          {PILIHAN.map(({ id, label, boleh }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              disabled={!boleh}
              onClick={() => setMode(id)}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center justify-center rounded-[7px] px-3 text-[12.5px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--navy)/40 disabled:cursor-not-allowed disabled:opacity-40",
                mode === id ? "bg-white text-(--ink) shadow-sm" : "text-(--ink-3) hover:text-(--ink-2)"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Kedua isi ditumpuk di sel grid yang sama dan yang tidak aktif hanya
            disembunyikan (invisible), bukan dilepas. Ukuran panel jadi selalu
            ukuran isi terbesar — pemilih rentang — sehingga berpindah tab tidak
            mengubah ukurannya. Tanpa ini panel melompat: kecil di bawah tombol
            untuk "Running terpilih", lalu membesar dan berbalik ke atas begitu
            "Rentang tanggal" dipilih. */}
        <div className="mt-3 grid">
          <div
            className={cn("col-start-1 row-start-1", mode !== "rentang" && "invisible")}
            aria-hidden={mode !== "rentang"}
          >
            <IsiRentang
              dari={dari}
              sampai={sampai}
              jamDari={jamDari}
              jamSampai={jamSampai}
              setDari={setDari}
              setSampai={setSampai}
              setJamDari={setJamDari}
              setJamSampai={setJamSampai}
            />
          </div>
          <div
            className={cn(
              "col-start-1 row-start-1 flex flex-col items-center justify-center gap-2 rounded-[12px] bg-(--paper) px-6 text-center ring-1 ring-(--line)",
              mode !== "running" && "invisible"
            )}
            aria-hidden={mode !== "running"}
          >
            <IkonBerkas className="size-7 text-(--navy)" aria-hidden="true" />
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-(--ink-3)">Running terpilih</p>
            <p className="font-mono text-[22px] font-semibold tabular-nums text-(--ink)">{labelRunning ?? "—"}</p>
            {keteranganRunning && <p className="text-[12.5px] text-(--ink-2)">{keteranganRunning}</p>}
            <p className="max-w-[320px] text-[12px] leading-relaxed text-(--ink-3)">
              {format === "pdf"
                ? "Laporan pemantauan: status, rata-rata, grafik, denah dan tabel siklus."
                : "Isinya sama dengan tabel catatan ukur di halaman ini."}
            </p>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-3">
          <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-(--ink-3)">Format</span>
          <div
            role="radiogroup"
            aria-label="Format berkas"
            className="grid grid-cols-2 gap-1 rounded-[10px] bg-(--paper) p-1 ring-1 ring-(--line)"
          >
            {FORMAT.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={format === id}
                onClick={() => setFormat(id)}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center justify-center rounded-[7px] px-4 text-[12.5px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--navy)/40",
                  format === id ? "bg-white text-(--ink) shadow-sm" : "text-(--ink-3) hover:text-(--ink-2)"
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3">
          <span className={cn("text-[12px]", terlaluLama && mode === "rentang" ? "text-red-700" : "text-(--ink-3)")}>
            {mode === "rentang" ? (
              <>
                {/* Pendek sengaja: teks kaki yang lebih lebar dari kalender ikut
                    melebarkan panel, dan panelnya jadi berubah lebar tiap pindah tab. */}
                <span className="font-mono tabular-nums">{hari}</span> hari · semua running · maks.{" "}
                {maksHari} hari
              </>
            ) : format === "pdf" ? (
              "Laporan A4, siap cetak."
            ) : (
              "Satu baris per prisma."
            )}
          </span>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className={cn(tombol, "bg-white text-(--ink-2) ring-1 ring-(--line) hover:text-(--ink)")}
            >
              Batal
            </button>
            <button
              type="button"
              onClick={unduh}
              disabled={!bisaUnduh}
              className={cn(tombol, "bg-(--navy) text-white hover:bg-(--navy-deep)")}
            >
              <Download className="size-4" />
              Unduh
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
