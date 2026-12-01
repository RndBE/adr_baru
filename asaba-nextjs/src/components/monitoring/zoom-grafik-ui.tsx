"use client";

import type { ReactElement } from "react";
import type { BrushProps } from "recharts";

/**
 * Tampilan batang zoom (Brush recharts) — dirapikan 1 Des 2026 sesudah
 * masukan lapangan: label waktu bawaan recharts terpotong di ujung kanan
 * ("01/12…"), hurufnya lain dari sumbu, dan pegangannya terlalu kecil untuk
 * ditarik di tablet.
 *
 * Label bawaan dimatikan; rentang yang tampil ditulis di bawah batang oleh
 * KetZoom, di dalam kartu, jadi tidak pernah terpotong.
 */

/** Pegangan di kedua ujung batang: lebih lebar, dengan garis pegangan. */
export function peganganZoom(props: { x?: number; y?: number; width?: number; height?: number }): ReactElement<SVGElement> {
  const { x = 0, y = 0, width = 0, height = 0 } = props;
  const tengah = x + width / 2;
  const atas = y + height * 0.3;
  const bawah = y + height * 0.7;
  return (
    (<g style={{ cursor: "ew-resize" }}>
      <rect x={x} y={y} width={width} height={height} rx={4} fill="var(--navy)" />
      <line x1={tengah - 2} x2={tengah - 2} y1={atas} y2={bawah} stroke="#fff" strokeWidth={1.25} strokeLinecap="round" />
      <line x1={tengah + 2} x2={tengah + 2} y1={atas} y2={bawah} stroke="#fff" strokeWidth={1.25} strokeLinecap="round" />
    </g>) as unknown as ReactElement<SVGElement>
  );
}

/** Props bersama untuk <Brush>: dipasang dengan spread di kedua grafik. */
export const PROPS_BATANG_ZOOM: Pick<
  BrushProps,
  "height" | "travellerWidth" | "stroke" | "fill" | "tickFormatter" | "traveller"
> = {
  height: 30,
  travellerWidth: 16,
  stroke: "var(--navy)",
  fill: "var(--paper)",
  // Label bawaan dimatikan — lihat KetZoom.
  tickFormatter: () => "",
  traveller: peganganZoom,
};

/**
 * Baris di bawah batang zoom: waktu awal dan akhir yang sedang tampil, dan
 * cara memakainya. `kiri`/`kanan` = jarak tepi batang dari tepi grafik
 * (lebar sumbu Y + margin), supaya waktunya sejajar dengan ujung batang.
 */
export function KetZoom({
  awal,
  akhir,
  aktif,
  format,
  kiri,
  kanan,
}: {
  awal: number | null;
  akhir: number | null;
  aktif: boolean;
  format: (ts: number) => string;
  kiri: number;
  kanan: number;
}) {
  return (
    <div
      className="mt-1 flex items-start justify-between gap-3 text-[11px] text-(--ink-3)"
      style={{ paddingLeft: kiri, paddingRight: kanan }}
    >
      <span className="shrink-0 font-mono tabular-nums">{awal !== null ? format(awal) : ""}</span>
      <span className="min-w-0 text-center leading-snug">
        {aktif
          ? "Geser bagian tengah batang untuk menggeser"
          : "Tarik ujung batang ke tengah untuk zoom"}
      </span>
      <span className="shrink-0 font-mono tabular-nums">{akhir !== null ? format(akhir) : ""}</span>
    </div>
  );
}
