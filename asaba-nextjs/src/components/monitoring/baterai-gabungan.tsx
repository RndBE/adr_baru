"use client";

import { useMemo, useState } from "react";
import { Loader2, ZoomOut } from "lucide-react";
import {
  Area,
  Brush,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "@/lib/utils";
import { fmt } from "./format";
import { fmtTick, fmtWaktuPenuh, keMs } from "./prism-history";
import { Angka } from "./analisa-gabungan";
import { useZoomGrafik } from "./zoom-grafik";
import { KetZoom, PROPS_BATANG_ZOOM } from "./zoom-grafik-ui";
import { KETERANGAN_RAPAT, type IntervalRapat } from "@/lib/interval-gabungan";
import {
  BATERAI_SAH_MAKS_V,
  BATERAI_SAH_MIN_V,
  titikGrafikBaterai,
  type HasilBaterai,
  type TitikBaterai,
} from "@/lib/baterai-gabungan";

/**
 * Tab Baterai di Analisa Gabungan (3 Des 2026): tegangan baterai logger dan
 * daya RTS sepanjang rentang yang dipilih, dengan garis batas baterai site.
 */

const FONT_MONO = "var(--font-geist-mono), ui-monospace, monospace";
const WARNA_BATERAI = "var(--navy)";
const WARNA_DAYA = "#0e7c86";
const LEBAR_Y = 56;
const KANAN = 16;

const fmtV = (v: number | null | undefined) => fmt(v ?? null, 2);
const jamDari = (t: string | undefined) => {
  const ms = keMs(t);
  return ms === null ? undefined : fmtWaktuPenuh(ms, { detik: false });
};

function TipBaterai({
  active,
  payload,
  pita,
  tampilDaya,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: TitikBaterai }>;
  pita: boolean;
  tampilDaya: boolean;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0]?.payload;
  if (!d) return null;
  const baris = [
    { label: pita ? "Baterai rata-rata" : "Baterai logger", v: d.b, warna: WARNA_BATERAI },
    ...(pita ? [{ label: "Baterai terendah", v: d.bmin, warna: WARNA_BATERAI }, { label: "Baterai tertinggi", v: d.bmax, warna: WARNA_BATERAI }] : []),
    ...(tampilDaya ? [{ label: pita ? "Daya RTS rata-rata" : "Daya RTS", v: d.p, warna: WARNA_DAYA }] : []),
  ];
  return (
    <div className="rounded-[10px] bg-(--ink) px-3 py-2.5 text-[12px] text-white shadow-lg">
      <p className="font-mono tabular-nums text-white/65">{fmtWaktuPenuh(d.ts, { detik: false })}</p>
      <ul className="mt-1.5 space-y-0.5">
        {baris.map((x) => (
          <li key={x.label} className="flex items-center gap-2">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-white" style={{ background: x.warna === WARNA_BATERAI ? "#fff" : x.warna }} />
            <span className="text-white/80">{x.label}</span>
            <span className={cn("ml-auto pl-3 font-mono tabular-nums", x.v === null && "text-white/45")}>
              {x.v === null ? "—" : `${fmtV(x.v)} V`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BateraiGabungan({
  hasil,
  loading,
  kosong,
  interval,
}: {
  hasil: HasilBaterai | null;
  loading: boolean;
  kosong: boolean;
  interval: IntervalRapat;
}) {
  const [tampilDaya, setTampilDaya] = useState(false);
  const titik = useMemo(() => (hasil ? titikGrafikBaterai(hasil.baris, hasil.interval) : []), [hasil]);
  const zoom = useZoomGrafik(
    titik.length,
    `${titik.length}|${titik[0]?.ts ?? ""}|${titik[titik.length - 1]?.ts ?? ""}`
  );
  // Pita min–maks hanya berarti bila satu titik mewakili banyak menit.
  const pita = interval !== "mentah";

  if (kosong) {
    return <p className="px-6 py-16 text-center text-[13px] text-(--ink-3)">Pilih site dulu.</p>;
  }
  if (!hasil) {
    return (
      <div className="flex items-center justify-center gap-2 px-6 py-16 text-[13px] text-(--ink-3)">
        {loading && <Loader2 className="size-4 animate-spin" />}
        {loading ? "Memuat data baterai…" : "Data baterai belum ada."}
      </div>
    );
  }
  if (!hasil.idLogger) {
    return (
      <p className="px-6 py-16 text-center text-[13px] text-(--ink-3)">
        Site ini belum punya logger di Master Data, jadi data baterainya tidak bisa dibaca.
      </p>
    );
  }

  const r = hasil.ringkas;
  const persenBawah = r.menit > 0 ? Math.round((r.menitBawah / r.menit) * 100) : null;
  const batasTeks = `${fmt(hasil.batasV, 1)} V`;

  return (
    <div className={cn("transition-opacity", loading && "opacity-60")}>
      {/* ── Angka pokok ── */}
      <div className="grid grid-cols-2 gap-x-6 px-5 py-3 sm:grid-cols-3 lg:grid-cols-5">
        <Angka
          label="Baterai terakhir"
          nilai={fmtV(r.terakhir?.b)}
          satuan="V"
          sub={jamDari(r.terakhir?.t)}
          tebal
        />
        <Angka label="Terendah" nilai={fmtV(r.min?.v)} satuan="V" sub={jamDari(r.min?.t)} tebal />
        <Angka label="Tertinggi" nilai={fmtV(r.maks?.v)} satuan="V" sub={jamDari(r.maks?.t)} />
        <Angka label="Rata-rata" nilai={fmtV(r.rata)} satuan="V" sub={`${r.menit} menit ada laporan`} />
        <Angka
          label={`Di bawah batas ${batasTeks}`}
          nilai={String(r.menitBawah)}
          satuan="menit"
          sub={persenBawah === null ? undefined : `${persenBawah}% dari menit yang ada laporan`}
        />
      </div>

      {/* ── Grafik ── */}
      <div className="border-t border-(--line) px-5 py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="font-display text-[11px] font-semibold uppercase tracking-[0.14em] text-(--ink-3)">
            Tegangan sepanjang rentang <span className="normal-case">(V)</span>
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-[11.5px] text-(--ink-3)">
              {titik.filter((t) => t.b !== null || t.p !== null).length} titik
              {pita ? " · garis rata-rata, pita terendah–tertinggi" : ""} · {KETERANGAN_RAPAT[interval]}
            </p>
            <label
              title="Tampilkan atau sembunyikan garis daya RTS"
              className="inline-flex shrink-0 cursor-pointer select-none items-center gap-1.5 text-[12px] font-medium text-(--ink-2) hover:text-(--ink)"
            >
              <input
                type="checkbox"
                checked={tampilDaya}
                onChange={(e) => setTampilDaya(e.target.checked)}
                className="size-3.5 cursor-pointer accent-(--navy)"
              />
              Tampilkan daya RTS
            </label>
            {zoom.aktif && (
              <button
                type="button"
                onClick={zoom.reset}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[12px] font-medium text-(--ink-2) outline-none hover:text-(--ink) focus-visible:underline"
              >
                <ZoomOut className="size-3.5" />
                Reset zoom
              </button>
            )}
          </div>
        </div>

        {titik.length === 0 ? (
          <p className="py-10 text-center text-[12.5px] text-(--ink-3)">
            Tidak ada laporan baterai dari logger pada rentang ini.
          </p>
        ) : (
          <>
            <div className="mt-2">
              <ResponsiveContainer width="100%" height={zoom.bisa ? 328 : 288}>
                <ComposedChart data={titik} margin={{ top: 12, right: KANAN, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis
                    dataKey="ts"
                    type="number"
                    scale="time"
                    domain={["dataMin", "dataMax"]}
                    tickFormatter={(v: number) => fmtTick(v, { tanggal: interval !== "mentah" })}
                    tick={{ fontSize: 11, fill: "var(--ink-3)", fontFamily: FONT_MONO }}
                    axisLine={false}
                    tickLine={false}
                    tickCount={6}
                    interval="preserveStartEnd"
                    padding={{ left: 6, right: 6 }}
                    minTickGap={interval === "mentah" ? 32 : 56}
                  />
                  <YAxis
                    domain={[(min: number) => Math.floor((min - 0.1) * 10) / 10, (max: number) => Math.ceil((max + 0.1) * 10) / 10]}
                    tickFormatter={(v: number) => v.toFixed(1)}
                    tick={{ fontSize: 11, fill: "var(--ink-3)", fontFamily: FONT_MONO }}
                    axisLine={false}
                    tickLine={false}
                    width={LEBAR_Y}
                  />
                  <Tooltip
                    content={<TipBaterai pita={pita} tampilDaya={tampilDaya} />}
                    cursor={{ stroke: "var(--ink-3)", strokeDasharray: "3 3" }}
                    isAnimationActive={false}
                  />
                  <ReferenceLine
                    y={hasil.batasV}
                    ifOverflow="extendDomain"
                    stroke="var(--st-waspada)"
                    strokeDasharray="4 4"
                    label={{
                      value: `batas ${batasTeks}`,
                      position: "insideTopRight",
                      fill: "var(--st-waspada)",
                      fontSize: 11,
                      fontFamily: FONT_MONO,
                    }}
                  />
                  {pita && (
                    <Area
                      type="monotone"
                      dataKey="pita"
                      stroke="none"
                      fill={WARNA_BATERAI}
                      fillOpacity={0.12}
                      isAnimationActive={false}
                      connectNulls={false}
                      activeDot={false}
                    />
                  )}
                  <Line
                    type="monotone"
                    dataKey="b"
                    stroke={WARNA_BATERAI}
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 4 }}
                    isAnimationActive={false}
                    connectNulls={false}
                  />
                  {tampilDaya && (
                    <Line
                      type="monotone"
                      dataKey="p"
                      stroke={WARNA_DAYA}
                      strokeWidth={1.75}
                      dot={false}
                      activeDot={{ r: 3.5 }}
                      isAnimationActive={false}
                      connectNulls={false}
                    />
                  )}
                  {zoom.bisa && (
                    <Brush
                      dataKey="ts"
                      {...PROPS_BATANG_ZOOM}
                      startIndex={zoom.awal}
                      endIndex={zoom.akhir}
                      onChange={zoom.onChange}
                    >
                      <LineChart data={titik}>
                        <Line
                          type="monotone"
                          dataKey="b"
                          stroke="var(--navy)"
                          strokeOpacity={0.45}
                          strokeWidth={1}
                          dot={false}
                          isAnimationActive={false}
                          connectNulls={false}
                        />
                      </LineChart>
                    </Brush>
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            {zoom.bisa && (
              <KetZoom
                awal={titik[zoom.awal]?.ts ?? null}
                akhir={titik[zoom.akhir]?.ts ?? null}
                aktif={zoom.aktif}
                format={(v) => fmtTick(v, { tanggal: true })}
                kiri={LEBAR_Y}
                kanan={KANAN}
              />
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-(--ink-3)">
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="h-0.5 w-4 rounded-full" style={{ background: WARNA_BATERAI }} />
                Baterai logger
              </span>
              {tampilDaya && (
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-0.5 w-4 rounded-full" style={{ background: WARNA_DAYA }} />
                  Daya RTS
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="h-0 w-4 border-t border-dashed" style={{ borderColor: "var(--st-waspada)" }} />
                Batas baterai site (Master Data)
              </span>
              <span>Garis terputus = logger tidak melapor.</span>
              {r.menitTakSah > 0 && (
                <span className="text-amber-700">
                  {r.menitTakSah} menit bacaan baterai di luar {BATERAI_SAH_MIN_V}–{BATERAI_SAH_MAKS_V} V
                  (baterai terlepas / galat) — tidak digambar.
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
