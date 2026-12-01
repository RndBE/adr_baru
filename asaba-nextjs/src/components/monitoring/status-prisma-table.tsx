"use client";

import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StatusPrismaDasborInfo } from "@/hooks/use-api";
import { fmt, fmtDate, fmtJam } from "./format";
import { StatusDot } from "./panel";
import { WARNA_STATUS } from "./status";

const TH =
  "sticky top-0 z-10 border-b border-(--line) bg-white px-2.5 py-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ink-3)";
const TD = "border-b border-(--line) px-2.5 py-2.5";

/**
 * Kondisi tiap prisma di Dashboard: tingkat alarm resmi dan tembakan sah
 * terakhir yang menentukannya (diminta 1 Des 2026). Hasil satu running ada di
 * Hasil Pengukuran; di sini bacaan sesaat di atas ambang tidak mengubah status.
 */
export function StatusPrismaTable({
  data,
  loading,
  kosong,
  redup,
}: {
  data: StatusPrismaDasborInfo | null;
  loading: boolean;
  kosong: boolean;
  redup: boolean;
}) {
  const kolom = 5;
  const daftar = data?.prisma ?? [];
  const n = data ? Math.max(data.konfirmasiNaik, data.konfirmasiPulih) : 3;
  return (
    <div className={cn("relative flex-1 overflow-auto transition-opacity duration-300", redup && "opacity-50")}>
      <table className="w-full min-w-[600px] border-separate border-spacing-0 text-left">
        <thead>
          <tr>
            <th scope="col" className={cn(TH, "pl-5")}>
              Prisma
            </th>
            <th
              scope="col"
              className={TH}
              title="Pergeseran tembakan sah terakhir, lama ke baru. Berwarna bila tembakan itu sendiri di atas ambang."
            >
              Pergeseran {n} tembakan terakhir <span className="font-normal normal-case tracking-normal">mm</span>
            </th>
            <th scope="col" className={cn(TH, "text-right")} title="Ambang Waspada prisma ini: ambang site + toleransi alat">
              Ambang <span className="font-normal normal-case tracking-normal">mm</span>
            </th>
            <th scope="col" className={TH}>
              Status
            </th>
            <th scope="col" className={cn(TH, "pr-5")} title="Running saat status ini mulai berlaku">
              Sejak
            </th>
          </tr>
        </thead>
        <tbody>
          {loading && daftar.length === 0 ? (
            <tr>
              <td colSpan={kolom} className="h-56 text-center">
                <Loader2 className="mx-auto size-5 animate-spin text-(--navy)" aria-label="Memuat status" />
              </td>
            </tr>
          ) : daftar.length === 0 ? (
            <tr>
              <td colSpan={kolom} className="h-56 px-6 text-center text-[13px] text-(--ink-3)">
                {kosong ? "Belum ada running untuk site ini." : "Belum ada prisma yang dinilai — periksa acuan R0 site ini."}
              </td>
            </tr>
          ) : (
            daftar.map((p) => {
              const nama = p.nama.replace(/_/g, " ");
              return (
                <tr key={p.idPrisma} className="transition-colors hover:bg-(--paper)">
                  <td className={cn(TD, "pl-5 pr-3 whitespace-nowrap")}>
                    <div className="text-[13px] font-semibold text-(--ink)">{nama}</div>
                    <div className="font-mono text-[10.5px] text-(--ink-3)">{p.idPrisma}</div>
                  </td>
                  <td className={cn(TD, "whitespace-nowrap")}>
                    {p.tembakan.length === 0 ? (
                      <span className="text-[12.5px] text-(--ink-3)">tidak terbaca</span>
                    ) : (
                      <span className="inline-flex items-baseline gap-2 font-mono text-[12.5px] tabular-nums">
                        {p.tembakan.map((t, i) => {
                          const lewat = t.tingkat !== null && t.tingkat !== "Normal";
                          return (
                            <span
                              key={t.idLog}
                              title={`${fmtDate(t.waktu)} · ${fmt(t.mm)} mm${t.tingkat ? ` · ${t.tingkat}` : ""}`}
                              className={cn(i === p.tembakan.length - 1 ? "font-semibold" : "", !lewat && "text-(--ink)")}
                              style={lewat ? { color: WARNA_STATUS[t.tingkat!] } : undefined}
                            >
                              {fmt(t.mm)}
                            </span>
                          );
                        })}
                      </span>
                    )}
                  </td>
                  <td className={cn(TD, "text-right font-mono text-[12.5px] tabular-nums text-(--ink-2)")}>
                    {fmt(p.batasWaspadaMm)}
                  </td>
                  <td className={cn(TD, "whitespace-nowrap")}>
                    {p.nonaktif ? (
                      <span
                        title={`Prisma ${p.nonaktif} — tidak dinilai, tidak memicu alarm`}
                        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-(--ink-3)"
                      >
                        <span aria-hidden="true" className="size-2 rounded-full ring-1 ring-(--ink-3)" />
                        Nonaktif
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-(--ink)">
                        <StatusDot status={p.status} />
                        {p.status}
                      </span>
                    )}
                  </td>
                  <td className={cn(TD, "pr-5 whitespace-nowrap font-mono text-[12px] tabular-nums text-(--ink-2)")}>
                    {p.sejak ? (
                      <span title={fmtDate(p.sejak)}>
                        {p.sejak.slice(0, 10) === data?.waktu.slice(0, 10) ? fmtJam(p.sejak) : fmtDate(p.sejak)}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
