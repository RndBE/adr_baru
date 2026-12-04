"use client";

import { useMemo, useRef, useState } from "react";
import {
  Brush,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  usePlotArea,
  useYAxisScale,
  XAxis,
  YAxis,
} from "recharts";
import { Download, Loader2, ZoomOut } from "lucide-react";
import { useZoomGrafik } from "./zoom-grafik";
import { KetZoom, PROPS_BATANG_ZOOM } from "./zoom-grafik-ui";
import { cn } from "@/lib/utils";
import { fmt, fmtSelisih } from "./format";
import { fmtTick, fmtWaktuPenuh, keMs } from "./prism-history";
import { cariSvgRecharts, svgKePng } from "@/lib/grafik-ke-png";
import {
  buatExcelAnalisaGabungan,
  namaBerkasGabungan,
} from "@/lib/excel-analisa-gabungan";
import { StatusDot } from "./panel";
import { KETERANGAN_RAPAT, type IntervalRapat } from "@/lib/interval-gabungan";
import { WARNA_STATUS, statusTerburuk, type AmbangSite, type StatusLabel } from "./status";
import type { PrismaRingkas } from "./derive";
import {
  gabungkanPrisma,
  susunLabelGaris,
  kunciGaris,
  MIN_TERLEWAT_PUTUS,
  olahRentang,
  selisihArah,
  seriGabungan,
  siapkanGaris,
  type BasisGabungan,
  type PrismaRentang,
  type RingkasanGabungan,
} from "./gabungan";

/**
 * Analisa gabungan beberapa prisma di satu site, pada satu rentang waktu.
 *
 * Tabel per prisma tidak bisa membedakan dua hal yang penampakannya sama:
 * sekumpulan prisma yang bergeser searah dengan besar mirip (satu massa
 * bergerak utuh) dari satu prisma yang melompat sendirian di antara tetangganya
 * yang diam (lebih sering tiang tersenggol atau bidikan meleset). Bedanya hanya
 * terlihat kalau beberapa prisma dibaca sekaligus.
 *
 * Seluruh hitungannya ada di `gabungan.ts` supaya bisa dikunci tes; berkas ini
 * hanya menampilkan.
 */

const FONT_MONO = "var(--font-geist-mono), ui-monospace, monospace";

/** Berapa bacaan tak wajar disebut satu per satu sebelum sisanya dihitung saja. */
const BATAS_SEBUT_TAK_WAJAR = 4;

/**
 * Warna pembeda seri grafik — sengaja TIDAK memakai WARNA_STATUS.
 *
 * Di seluruh aplikasi ini hijau/kuning/jingga/merah hanya berarti tingkat
 * bahaya. Memakainya untuk membedakan prisma akan membuat prisma yang normal
 * tampil "awas" semata-mata karena kebetulan berada di urutan keempat. Semua
 * warna di bawah dingin atau netral, tidak satu pun bisa tertukar dengan
 * keempat warna status.
 */
const WARNA_SERI = [
  "#303481",
  "#0e7490",
  "#7c3aed",
  "#be185d",
  "#1d4ed8",
  "#57534e",
  "#9333ea",
  "#115e59",
];
const warnaSeri = (i: number) => WARNA_SERI[i % WARNA_SERI.length];

const BASIS: { id: BasisGabungan; label: string; judul: string }[] = [
  {
    id: "akhir",
    label: "Keadaan di akhir rentang",
    judul: "Pembacaan terakhir tiap prisma, diukur dari acuannya (R0, atau acuan baru bila arah bidiknya diperbarui)",
  },
  {
    id: "selama",
    label: "Gerak selama rentang",
    judul: "Perubahan posisi antara awal dan akhir rentang",
  },
];


// ─── Denah vektor ────────────────────────────────────────────────────────────

const UKURAN = 232;
const C = UKURAN / 2;
const R = 84;

/**
 * Vektor tiap prisma dari satu titik pusat, ditambah resultan kelompok.
 *
 * Kerabat DisplacementRose di Beranda, tapi menjawab pertanyaan lain: di sana
 * yang dicari prisma mana yang paling jauh, di sini apakah vektor-vektornya
 * berhimpit. Karena itu resultannya digambar tebal beserta kipas simpangan
 * arahnya — bagian yang tidak ada di mawar — dan latarnya kertas, bukan konsol.
 */
function DenahVektor({
  dipakai,
  ringkasan,
  ambang,
  pakaiAmbang,
}: {
  dipakai: PrismaRingkas[];
  ringkasan: RingkasanGabungan;
  ambang: AmbangSite | null;
  /** Cincin ambang hanya sahih bila angkanya diukur dari acuan R0. */
  pakaiAmbang: boolean;
}) {
  const maks = ringkasan.sebaran.maksMm;
  const acuanCincin = pakaiAmbang ? (ambang?.geser.normalMax ?? 0) : 0;
  // Sedikitnya sampai ambang Waspada: pergeseran kecil harus terbaca kecil,
  // bukan dibesarkan sampai memenuhi lingkaran.
  const skala = Math.max(maks, acuanCincin, 1) * 1.1;
  const rDari = (mm: number) => (mm / skala) * R;

  const cincin: { r: number; label: string; warna: string }[] = [];
  if (ambang && pakaiAmbang) {
    const batas: [number, StatusLabel][] = [
      [ambang.geser.normalMax, "Waspada"],
      [ambang.geser.waspadaMax, "Siaga"],
      [ambang.geser.siagaMax, "Awas"],
    ];
    for (const [nilai, label] of batas) {
      if (nilai <= skala) {
        cincin.push({ r: rDari(nilai), label: `${fmt(nilai, 0)} mm`, warna: WARNA_STATUS[label] });
      }
    }
  }

  const v = ringkasan.vektorRata;
  const xRata = C + rDari(v.dxMm);
  const yRata = C - rDari(v.dyMm);

  // Kipas simpangan arah: sebaran arah yang setara dengan angka keseragaman,
  // digambar pada panjang resultan supaya lebarnya bisa dibandingkan langsung
  // dengan panjang panahnya.
  let kipas: string | null = null;
  if (v.bearing !== null && ringkasan.simpangArahDeg !== null && ringkasan.simpangArahDeg > 1) {
    const sp = Math.min(ringkasan.simpangArahDeg, 89) * (Math.PI / 180);
    const arah = Math.atan2(v.dxMm, v.dyMm);
    const panjang = Math.max(rDari(v.besarMm), 16);
    const titik = (a: number) => `${C + Math.sin(a) * panjang},${C - Math.cos(a) * panjang}`;
    kipas = `M ${C},${C} L ${titik(arah - sp)} A ${panjang} ${panjang} 0 0 1 ${titik(arah + sp)} Z`;
  }

  const kardinal: [string, number, number][] = [
    ["U", C, C - R - 10],
    ["T", C + R + 11, C + 3.5],
    ["S", C, C + R + 16],
    ["B", C - R - 11, C + 3.5],
  ];

  return (
    <svg
      viewBox={`0 0 ${UKURAN} ${UKURAN}`}
      width={UKURAN}
      height={UKURAN}
      role="img"
      aria-label={`Arah gerak ${dipakai.length} prisma terpilih, resultan ${fmt(v.besarMm)} mm`}
      className="max-w-full"
    >
      <circle cx={C} cy={C} r={R} fill="none" stroke="var(--line)" strokeWidth={1} />
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i * Math.PI) / 4;
        const p = i % 2 === 0 ? 6 : 3.5;
        return (
          <line
            key={i}
            x1={C + Math.sin(a) * (R - p)}
            y1={C - Math.cos(a) * (R - p)}
            x2={C + Math.sin(a) * R}
            y2={C - Math.cos(a) * R}
            stroke="var(--line)"
            strokeWidth={1}
          />
        );
      })}
      {kardinal.map(([huruf, x, y]) => (
        <text key={huruf} x={x} y={y} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="var(--ink-3)">
          {huruf}
        </text>
      ))}

      {cincin.map((c) => (
        <g key={c.label}>
          <circle cx={C} cy={C} r={c.r} fill="none" stroke={c.warna} strokeOpacity={0.5} strokeWidth={1} strokeDasharray="3 3" />
          <text x={C} y={C - c.r - 3} textAnchor="middle" fontSize={8.5} fontFamily={FONT_MONO} fill={c.warna}>
            {c.label}
          </text>
        </g>
      ))}

      {kipas && <path d={kipas} fill="var(--navy)" fillOpacity={0.09} />}

      {/* Vektor per prisma — tipis, warnanya status, bukan warna seri grafik. */}
      {dipakai.map((p) => {
        const dx = p.dxMm as number;
        const dy = p.dyMm as number;
        const x = C + rDari(dx);
        const y = C - rDari(dy);
        const warna = p.status ? WARNA_STATUS[p.status] : "var(--ink-3)";
        return (
          <g key={p.id}>
            <title>{`${p.nama.replace(/_/g, " ")} · ${fmt(Math.hypot(dx, dy))} mm${p.status ? ` · ${p.status}` : ""}`}</title>
            <line x1={C} y1={C} x2={x} y2={y} stroke={warna} strokeWidth={1.25} strokeOpacity={0.75} />
            <circle cx={x} cy={y} r={2.75} fill={warna} stroke="#fff" strokeWidth={1.25} />
          </g>
        );
      })}

      {v.besarMm > 0 && (
        <g>
          <title>{`Resultan kelompok · ${fmt(v.besarMm)} mm · ${fmt(v.bearing, 1)}°`}</title>
          <line x1={C} y1={C} x2={xRata} y2={yRata} stroke="var(--ink)" strokeWidth={2.5} strokeLinecap="round" />
          <circle cx={xRata} cy={yRata} r={4} fill="var(--ink)" stroke="#fff" strokeWidth={1.5} />
        </g>
      )}

      {/* Pusat = titik nol basis yang sedang dipakai */}
      <line x1={C - 5} x2={C + 5} y1={C} y2={C} stroke="var(--ink-3)" strokeWidth={1} />
      <line x1={C} x2={C} y1={C - 5} y2={C + 5} stroke="var(--ink-3)" strokeWidth={1} />
    </svg>
  );
}

// ─── Garis Waspada per prisma ────────────────────────────────────────────────

/** Pola garis Waspada per prisma: titik-strip, beda dari putus-putus celah seri. */
const POLA_WASPADA_PRISMA = "7 3 1.5 3";
/** Jarak tegak terkecil antar baris label (px) — sedikit di atas tinggi hurufnya. */
const JARAK_LABEL_PX = 13;

interface GarisWaspadaPrisma {
  kunci: string;
  nama: string;
  /** Ambang Waspada prisma ini: ambang site + toleransinya, mm. */
  mm: number;
  warna: string;
}

/**
 * Label garis Waspada tiap prisma, di tepi kanan grafik dengan warna prisma.
 *
 * Tidak memakai label bawaan ReferenceLine: ambang antarprisma hanya selisih
 * beberapa milimeter, jadi label bawaan akan saling menimpa. Posisi piksel tiap
 * garis dibaca dari skala sumbu Y grafik itu sendiri, lalu garis yang
 * berhimpit ditulis berjajar dalam satu baris (susunLabelGaris).
 */
function LabelWaspadaPrisma({ garis }: { garis: readonly GarisWaspadaPrisma[] }) {
  const skalaY = useYAxisScale();
  const area = usePlotArea();
  if (!skalaY || !area) return null;
  // Garis dasar teks paling atas 10 px di bawah tepi atas area plot, supaya
  // hurufnya tidak terpotong.
  const baris = susunLabelGaris(
    garis.map((g) => ({ ...g, yPx: skalaY(g.mm) ?? Number.NaN })),
    JARAK_LABEL_PX,
    area.y + 10
  );
  const x = area.x + area.width - 4;
  return (
    <g pointerEvents="none">
      {baris.map((b) => {
        return (
          <text key={b.isi[0].kunci} x={x} y={b.yLabel} textAnchor="end" fontSize={10.5} fontFamily={FONT_MONO}>
            {b.isi.flatMap((g, i) => [
              ...(i > 0
                ? [
                    <tspan key={`${g.kunci}-sela`} fill="var(--ink-3)">
                      {" · "}
                    </tspan>,
                  ]
                : []),
              <tspan key={g.kunci} fill={g.warna}>
                {`${g.nama.replace(/_/g, " ")} ${fmt(g.mm, 1)}`}
              </tspan>,
            ])}
          </text>
        );
      })}
    </g>
  );
}

// ─── Tooltip grafik ──────────────────────────────────────────────────────────

/**
 * Isi tooltip: SEMUA prisma terpilih, urut seperti legenda. Prisma yang tidak
 * terbaca pada titik waktu itu ditulis "—", bukan dihilangkan — garisnya
 * disambung melewati titik itu (utuh atau putus-putus), jadi tanpa tanda ini angka di
 * garis bisa disangka bacaan sungguhan. Nilai diberi satuan mm.
 */
function TipGabungan({
  active,
  payload,
  prisma,
  tampilRata,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: Record<string, unknown> }>;
  prisma: ReadonlyArray<{ kunci: string; nama: string }>;
  tampilRata: boolean;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const baris = payload[0]?.payload ?? {};
  const ts = typeof baris.ts === "number" ? baris.ts : undefined;
  const nilai = (kunci: string) => (typeof baris[kunci] === "number" ? (baris[kunci] as number) : null);
  const item = [
    ...prisma.map((p, i) => ({ kunci: p.kunci, label: p.nama.replace(/_/g, " "), warna: warnaSeri(i), rata: false })),
    ...(tampilRata ? [{ kunci: "rata", label: "Rata-rata", warna: "#fff", rata: true }] : []),
  ];
  return (
    <div className="max-h-[320px] overflow-hidden rounded-[10px] bg-(--ink) px-3 py-2.5 text-[12px] text-white shadow-lg">
      {ts !== undefined && (
        <p className="font-mono tabular-nums text-white/65">{fmtWaktuPenuh(ts, { detik: false })}</p>
      )}
      <ul className="mt-1.5 space-y-0.5">
        {item.map((d) => {
          const v = nilai(d.kunci);
          return (
            <li key={d.kunci} className="flex items-center gap-2">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: d.warna, opacity: v === null ? 0.35 : 1 }} />
              <span className={cn("min-w-0 truncate", d.rata ? "font-semibold" : "text-white/80")}>{d.label}</span>
              <span className={cn("ml-auto pl-3 font-mono tabular-nums", v === null && "text-white/45")}>
                {v === null ? "—" : `${fmt(v)} mm`}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ─── Tampilan ────────────────────────────────────────────────────────────────

const TH =
  "sticky top-0 z-10 border-b border-(--line) bg-white px-3 py-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ink-3)";
const TD_ANGKA =
  "border-b border-(--line) px-3 py-2.5 text-right font-mono text-[12.5px] tabular-nums text-(--ink)";

export function Angka({
  label,
  nilai,
  satuan,
  sub,
  tebal,
}: {
  label: string;
  nilai: string;
  satuan?: string;
  sub?: string;
  tebal?: boolean;
}) {
  return (
    <div className="min-w-0 py-2.5">
      <p className="text-[11.5px] text-(--ink-2)">{label}</p>
      <p className="mt-0.5 flex items-baseline gap-1.5">
        <span className={cn("font-mono tabular-nums text-(--ink)", tebal ? "text-[20px] font-bold" : "text-[16px] font-semibold")}>
          {nilai}
        </span>
        {satuan && <span className="text-[11.5px] text-(--ink-3)">{satuan}</span>}
      </p>
      {sub && <p className="mt-0.5 text-[11px] leading-snug text-(--ink-3)">{sub}</p>}
    </div>
  );
}

export function AnalisaGabungan({
  prisma,
  ambang,
  kunci,
  loading,
  kosong,
  interval,
  namaSite,
  rentangTeks,
  r0Teks,
  onBukaPrisma,
}: {
  prisma: PrismaRentang[];
  ambang: AmbangSite | null;
  /** Berganti saat site berganti — memicu pemilihan ulang seluruh prisma. */
  kunci: string;
  loading: boolean;
  /** Belum ada rentang yang dimuat sama sekali. */
  kosong: boolean;
  /** Serapat apa pembacaan dirapatkan — yang BERLAKU, bukan yang diminta. */
  interval: IntervalRapat;
  /** Dipakai judul & nama berkas Excel. */
  namaSite: string;
  rentangTeks: string;
  r0Teks: string | null;
  onBukaPrisma?: (nama: string) => void;
}) {
  const refGrafik = useRef<HTMLDivElement>(null);
  const [mengunduh, setMengunduh] = useState(false);
  const [unduhError, setUnduhError] = useState("");
  const [basis, setBasis] = useState<BasisGabungan>("akhir");
  /** Garis rata-rata antar-prisma di grafik sepanjang rentang. Bawaan tampil. */
  const [tampilRata, setTampilRata] = useState(true);
  const {
    ringkas,
    seri: seriBasis,
    acuanBaru,
    takWajar,
    batasTakWajarMm: batasTakWajar,
  } = useMemo(() => olahRentang(prisma, basis, ambang), [prisma, basis, ambang]);
  const bisa = useMemo(() => ringkas.filter((p) => p.tertembak), [ringkas]);

  const [pilih, setPilih] = useState<ReadonlySet<string>>(() => new Set(bisa.map((p) => p.id)));
  const [kunciTerakhir, setKunciTerakhir] = useState(kunci);

  // Pilihan DITURUNKAN ulang saat SITE-nya berganti, disetel saat render alih-alih
  // lewat effect. Sengaja tidak ikut berganti saat rentangnya diubah: operator
  // yang menggeser jendela waktu sedang memeriksa kelompok yang sama, dan
  // pilihannya hilang tiap geser akan membuat halaman ini tidak bisa dipakai.
  if (kunciTerakhir !== kunci) {
    setKunciTerakhir(kunci);
    setPilih(new Set(bisa.map((p) => p.id)));
  }

  const terpilih = useMemo(() => ringkas.filter((p) => pilih.has(p.id)), [ringkas, pilih]);
  const hasil = useMemo(() => gabungkanPrisma(terpilih), [terpilih]);

  const seri = useMemo(() => {
    const dipakai = hasil?.dipakai ?? [];
    const peta = new Map(seriBasis.map((s) => [s.id, s.seri]));
    return seriGabungan(dipakai.map((p) => ({ id: p.id, nama: p.nama, seri: peta.get(p.id) ?? [] })));
  }, [hasil, seriBasis]);
  /** Baris grafik: nilai asli + kunci garis utuh/putus-putus (siapkanGaris). */
  const barisGrafik = useMemo(() => siapkanGaris(seri), [seri]);
  // Zoom lewat penggeser di bawah grafik (zoom-grafik.ts); kembali penuh
  // begitu rentang, interval, atau prisma terpilih berganti.
  const zoom = useZoomGrafik(
    barisGrafik.length,
    `${barisGrafik.length}|${barisGrafik[0]?.ts ?? ""}|${barisGrafik[barisGrafik.length - 1]?.ts ?? ""}|${seri.prisma
      .map((p) => p.kunci)
      .join(",")}`
  );
  const tengahGrafik =
    barisGrafik.length > 0
      ? ((barisGrafik[0].ts as number) + (barisGrafik[barisGrafik.length - 1].ts as number)) / 2
      : 0;
  const adaPutus = useMemo(
    () => seri.prisma.some((p) => barisGrafik.some((b) => typeof b[kunciGaris(p.kunci).putus] === "number")),
    [seri, barisGrafik]
  );

  // Acuan baru prisma TERPILIH yang dipakai di rentang ini: catatan di bawah
  // grafik, dan garis penanda bagi yang acuannya berganti di dalam rentang.
  const acuanTerpilih = useMemo(() => {
    const dipakai = new Set((hasil?.dipakai ?? []).map((p) => p.id));
    return acuanBaru
      .filter((a) => dipakai.has(a.idPrisma))
      .map((a) => ({ ...a, ts: keMs(a.waktuTembakan) }));
  }, [acuanBaru, hasil]);

  // Garis Waspada di grafik mengikuti aturan alarm: ambang site ditambah
  // toleransi alat tiap prisma (makin jauh prismanya, makin besar). Satu prisma
  // dipilih = satu garis di ambang prisma itu. Beberapa prisma dengan toleransi
  // = satu garis per prisma, berwarna sama dengan garis prismanya, supaya tiap
  // prisma dibandingkan dengan ambangnya sendiri — bukan dengan ambang dasar
  // site yang tidak berlaku bagi prisma mana pun (diminta 4 Des 2026).
  const garisWaspada = useMemo(() => {
    if (!ambang) return null;
    const dasar = ambang.geser.normalMax;
    const dipakai = hasil?.dipakai ?? [];
    if (dipakai.length === 1) {
      const tol = dipakai[0].toleransiMm ?? 0;
      return {
        y: dasar + tol,
        label: tol > 0 ? `Waspada ${fmt(dasar + tol, 1)} mm (${fmt(dasar, 0)} + toleransi ${fmt(tol, 1)})` : `Waspada ${fmt(dasar, 0)} mm`,
        perPrisma: null,
      };
    }
    if (!dipakai.some((p) => (p.toleransiMm ?? 0) > 0)) {
      return { y: dasar, label: `Waspada ${fmt(dasar, 0)} mm`, perPrisma: null };
    }
    // Warna mengikuti urutan seri.prisma — urutan yang sama dengan garis prismanya.
    const urutan = new Map(seri.prisma.map((p, i) => [p.id, i]));
    const perPrisma: GarisWaspadaPrisma[] = dipakai.map((p, i) => {
      const ke = urutan.get(p.id) ?? i;
      return { kunci: `waspada-${ke}`, nama: p.nama, mm: dasar + (p.toleransiMm ?? 0), warna: warnaSeri(ke) };
    });
    return { y: null, label: null, perPrisma };
  }, [ambang, hasil, seri]);

  const semua = () => setPilih(new Set(bisa.map((p) => p.id)));
  const kosongkan = () => setPilih(new Set());
  const alih = (id: string) =>
    setPilih((s) => {
      const baru = new Set(s);
      if (baru.has(id)) baru.delete(id);
      else baru.add(id);
      return baru;
    });

  const unduhExcel = async () => {
    if (!hasil) return;
    setMengunduh(true);
    setUnduhError("");
    try {
      // Grafiknya diambil dari SVG yang sedang tampil, jadi gambar di berkas
      // persis sama dengan yang dilihat operator saat menekan Unduh — termasuk
      // prisma mana yang sedang dipilih dan basis mana yang sedang aktif.
      //
      // Kegagalannya SENGAJA tidak membatalkan unduhan. Merasterkan SVG
      // bergantung pada canvas dan pada SVG yang bisa dimuat sebagai gambar —
      // hal yang bisa gagal karena peramban, kebijakan keamanan, atau satu
      // atribut yang tak terduga. Angka di tiga lembar lain tidak ikut
      // bermasalah, dan berkas tanpa gambar jauh lebih berguna daripada tidak
      // ada berkas sama sekali.
      let grafik = null as Awaited<ReturnType<typeof svgKePng>> | null;
      try {
        const svg = cariSvgRecharts(refGrafik.current);
        if (svg) grafik = await svgKePng(svg);
      } catch (e) {
        console.error("[grafik ke PNG]", e);
      }
      const blob = await buatExcelAnalisaGabungan({
        namaSite,
        rentangTeks,
        basis,
        labelBasis: BASIS.find((b) => b.id === basis)?.label ?? basis,
        r0Teks,
        interval,
        hasil,
        seri,
        grafik,
        waktuBaris: seri.baris.map((b) => fmtWaktuPenuh(b.ts, { detik: false })),
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = namaBerkasGabungan(kunci || namaSite, rentangTeks);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error("[unduh Excel gabungan]", e);
      // Pesannya ikut ditampilkan, bukan diganti kalimat umum: "coba lagi"
      // pada galat yang berulang setiap kali hanya menyuruh operator
      // mengulang hal yang sama, dan tidak menyisakan apa pun untuk dilaporkan.
      const sebab = e instanceof Error ? e.message : String(e);
      setUnduhError(`Berkas Excel gagal dibuat — ${sebab}`);
    } finally {
      setMengunduh(false);
    }
  };

  if (loading && prisma.length === 0) {
    return (
      <div className="flex min-h-[280px] flex-1 items-center justify-center">
        <Loader2 className="size-5 animate-spin text-(--navy)" aria-label="Memuat analisa gabungan" />
      </div>
    );
  }

  if (kosong || prisma.length === 0) {
    return (
      <div className="flex min-h-[280px] flex-1 items-center justify-center px-6 py-16 text-center text-[13px] text-(--ink-3)">
        {kosong
          ? "Pilih site dan rentang waktu, lalu tekan Tampilkan."
          : "Tidak ada prisma terdaftar di site ini."}
      </div>
    );
  }

  const akhir = basis === "akhir";
  const kataBesar = akhir ? "Pergeseran" : "Gerak";

  return (
    <div className={cn("flex-1", loading && "opacity-50 transition-opacity")}>
      {/* ── Pemilih prisma ── */}
      <div className="border-b border-(--line) px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <p className="text-[12px] font-semibold text-(--ink-2)">
            Prisma yang digabung
            <span className="ml-1.5 font-mono font-normal tabular-nums text-(--ink-3)">
              {terpilih.length}/{ringkas.length}
            </span>
          </p>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={semua}
              className="cursor-pointer rounded-[7px] px-2 py-1 text-[12px] font-semibold text-(--navy) outline-none hover:bg-(--paper) focus-visible:ring-2 focus-visible:ring-(--navy)/40"
            >
              Pilih semua
            </button>
            <button
              type="button"
              onClick={kosongkan}
              className="cursor-pointer rounded-[7px] px-2 py-1 text-[12px] font-medium text-(--ink-3) outline-none hover:bg-(--paper) hover:text-(--ink-2) focus-visible:ring-2 focus-visible:ring-(--navy)/40"
            >
              Kosongkan
            </button>
          </div>
        </div>
        <div className="mt-2.5 flex max-h-[104px] flex-wrap gap-1.5 overflow-y-auto">
          {ringkas.map((p) => {
            const aktif = pilih.has(p.id);
            return (
              <button
                key={p.id}
                type="button"
                role="checkbox"
                aria-checked={aktif}
                disabled={!p.tertembak}
                onClick={() => alih(p.id)}
                title={
                  p.tertembak
                    ? `${p.nama.replace(/_/g, " ")} · ${fmt(p.geserMm)} mm`
                    : `${p.nama.replace(/_/g, " ")} tidak terbaca pada rentang ini, atau acuan R0-nya tidak sah`
                }
                className={cn(
                  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--navy)/40",
                  !p.tertembak
                    ? "cursor-not-allowed bg-(--paper) text-(--ink-3) line-through opacity-60"
                    : aktif
                      ? "cursor-pointer bg-(--navy) text-white"
                      : "cursor-pointer bg-white text-(--ink-2) ring-1 ring-(--line) hover:text-(--ink)"
                )}
              >
                {p.tertembak && p.status && (
                  <span aria-hidden="true" className="size-1.5 rounded-full" style={{ background: WARNA_STATUS[p.status] }} />
                )}
                {p.nama.replace(/_/g, " ")}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Pengalih basis ── */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-(--line) px-5 py-3">
        <div
          role="tablist"
          aria-label="Dasar perhitungan"
          className="inline-flex gap-1 rounded-[10px] bg-(--paper) p-1 ring-1 ring-(--line)"
        >
          {BASIS.map(({ id, label, judul }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={basis === id}
              title={judul}
              onClick={() => setBasis(id)}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center rounded-[7px] px-3 text-[12.5px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--navy)/40",
                basis === id ? "bg-white text-(--ink) shadow-sm" : "text-(--ink-3) hover:text-(--ink-2)"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={unduhExcel}
          disabled={!hasil || mengunduh}
          title={
            hasil
              ? "Unduh ringkasan, grafik, dan deret angkanya sebagai Excel"
              : "Tidak ada yang bisa diunduh"
          }
          className="order-last ml-auto inline-flex h-9 cursor-pointer items-center gap-2 rounded-[9px] bg-white px-3.5 text-[13px] font-semibold text-(--ink-2) outline-none ring-1 ring-(--line) transition-colors hover:text-(--ink) focus-visible:ring-2 focus-visible:ring-(--navy)/50 disabled:cursor-not-allowed disabled:opacity-50 sm:order-none"
        >
          {mengunduh ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
          Unduh Excel
        </button>
        <p className="min-w-0 flex-1 text-[11.5px] leading-snug text-(--ink-3)">
          {akhir
            ? "Diukur dari acuan R0 (atau acuan baru prisma itu), jadi sebanding dengan ambang bahaya site."
            : "Selisih posisi antara awal dan akhir rentang. Ambang pergeseran TIDAK dipakai di sini — ambang itu untuk jarak total dari R0, bukan untuk gerak dalam satu jendela. Yang dinilai hanya lajunya."}
        </p>
      </div>

      {unduhError && (
        <p className="mx-5 mt-3 rounded-[10px] border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12.5px] text-red-800">
          {unduhError}
        </p>
      )}

      {!hasil ? (
        <p className="px-6 py-16 text-center text-[13px] text-(--ink-3)">
          {terpilih.length === 0
            ? "Pilih sedikitnya satu prisma untuk digabung."
            : "Prisma yang dipilih tidak ada yang terbaca pada rentang ini, jadi tidak ada yang bisa dihitung."}
        </p>
      ) : (
        <>
          {/* ── Bacaan & angka pokok ── */}
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_248px]">
            <div className="min-w-0">
              {/* Kartu bacaan pola dihapus atas permintaan — kalimatnya menerangkan
                  angka yang sudah ada di bawahnya. Peringatan prisma yang tidak ikut
                  dihitung TIDAK ikut dihapus: itu bukan tafsir, melainkan keterangan
                  bahwa angka di halaman ini mewakili sebagian kelompok saja. */}
              {hasil.diabaikan.length > 0 && (
                <p className="rounded-[10px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12px] leading-relaxed text-amber-900">
                  {hasil.diabaikan.length} prisma terpilih tidak ikut dihitung karena tidak terbaca
                  pada rentang ini: {hasil.diabaikan.map((n) => n.replace(/_/g, " ")).join(", ")}.
                </p>
              )}

              <div className="grid grid-cols-2 gap-x-6 sm:grid-cols-3">
                <Angka
                  label={`${kataBesar} resultan`}
                  nilai={fmt(hasil.vektorRata.besarMm)}
                  satuan="mm"
                  sub={
                    hasil.vektorRata.bearing !== null
                      ? `arah ${fmt(hasil.vektorRata.bearing, 1)}°`
                      : "arah tidak terbaca"
                  }
                  tebal
                />
                <Angka
                  label={`${kataBesar} terbesar`}
                  nilai={fmt(hasil.sebaran.maksMm)}
                  satuan="mm"
                  sub={`median ${fmt(hasil.sebaran.medianMm)} · terkecil ${fmt(hasil.sebaran.minMm)}`}
                  tebal
                />
                <Angka
                  label={akhir ? "Status terburuk" : "Status laju terburuk"}
                  nilai={
                    (akhir
                      ? hasil.status
                      : statusTerburuk(hasil.dipakai.map((p) => p.statusLaju))) ?? "—"
                  }
                  sub={
                    akhir
                      ? Object.entries(hasil.hitunganStatus)
                          .map(([s, n]) => `${n} ${s.toLowerCase()}`)
                          .join(" · ") || undefined
                      : "dari ambang laju site"
                  }
                  tebal
                />
                <Angka
                  label="Keseragaman arah"
                  nilai={hasil.keseragaman === null ? "—" : `${(hasil.keseragaman * 100).toFixed(0)}%`}
                  sub="100% = semua prisma searah; rendah = rata-rata tidak mewakili"
                />
                <Angka
                  label="Beda gerak antar prisma"
                  nilai={fmt(hasil.diferensialMm)}
                  satuan="mm"
                  sub="pasangan prisma yang paling berbeda"
                />
                <Angka
                  label="Simpangan arah"
                  nilai={hasil.simpangArahDeg === null ? "—" : `±${fmt(hasil.simpangArahDeg, 0)}`}
                  satuan={hasil.simpangArahDeg === null ? undefined : "°"}
                  sub={`sebaran besar ±${fmt(hasil.sebaran.sdMm)} mm`}
                />
                <Angka
                  label="Kecepatan rata-rata"
                  nilai={fmt(hasil.lajuRataMmd)}
                  satuan="mm/hari"
                  sub={
                    hasil.lajuMaksMmd !== null
                      ? `tertinggi ${fmt(hasil.lajuMaksMmd)} mm/hari`
                      : "lama rentang tidak terbaca"
                  }
                />
              </div>
            </div>

            <div className="flex flex-col items-center lg:items-start">
              <p className="self-start font-display text-[11px] font-semibold uppercase tracking-[0.14em] text-(--ink-3)">
                Arah gerak kelompok
              </p>
              <div className="mt-1.5">
                <DenahVektor dipakai={hasil.dipakai} ringkasan={hasil} ambang={ambang} pakaiAmbang={akhir} />
              </div>
            </div>
          </div>

          {/* ── Grafik sepanjang rentang ── */}
          <div className="border-t border-(--line) px-5 py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="font-display text-[11px] font-semibold uppercase tracking-[0.14em] text-(--ink-3)">
                {/* Satuan tidak ikut huruf kapital: "MM" bukan milimeter. */}
                Pergeseran sepanjang rentang <span className="normal-case">(mm)</span>
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="text-[11.5px] text-(--ink-3)">
                  {seri.baris.length} titik ·{" "}
                  {akhir
                    ? acuanTerpilih.length
                      ? "jarak dari acuan (R0 / acuan baru)"
                      : "jarak dari acuan R0"
                    : acuanTerpilih.some((a) => a.gantiDiRentang)
                      ? "gerak dari awal rentang / acuan baru"
                      : "gerak dari awal rentang"}
                  , mm
                  {` · ${KETERANGAN_RAPAT[interval]}`}
                </p>
                {/* Garis rata-rata bisa disembunyikan supaya garis tiap prisma
                    terbaca tanpa tertutup ringkasannya. */}
                <label
                  title="Tampilkan atau sembunyikan garis rata-rata prisma terpilih"
                  className="inline-flex shrink-0 cursor-pointer select-none items-center gap-1.5 text-[12px] font-medium text-(--ink-2) hover:text-(--ink)"
                >
                  <input
                    type="checkbox"
                    checked={tampilRata}
                    onChange={(e) => setTampilRata(e.target.checked)}
                    className="size-3.5 cursor-pointer accent-(--navy)"
                  />
                  Tampilkan rata-rata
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
            {seri.baris.length === 0 ? (
              <p className="py-10 text-center text-[12.5px] text-(--ink-3)">
                Prisma terpilih tidak punya pembacaan pada rentang ini.
              </p>
            ) : (
              <>
                <div className="mt-2" ref={refGrafik}>
                  <ResponsiveContainer width="100%" height={zoom.bisa ? 328 : 288}>
                    <LineChart data={barisGrafik} margin={{ top: 12, right: 16, left: 0, bottom: 4 }}>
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
                        tickFormatter={(v: number) => v.toFixed(1)}
                        tick={{ fontSize: 11, fill: "var(--ink-3)", fontFamily: FONT_MONO }}
                        axisLine={false}
                        tickLine={false}
                        width={56}
                      />
                      <Tooltip
                        content={<TipGabungan prisma={seri.prisma} tampilRata={tampilRata} />}
                        cursor={{ stroke: "var(--ink-3)", strokeDasharray: "3 3" }}
                        isAnimationActive={false}
                      />
                      {/* Garis ambang hanya digambar pada basis yang memang
                          diukur dari R0 — pada basis "selama" ia akan
                          membandingkan gerak sejendela dengan batas jarak total. */}
                      {garisWaspada && akhir && garisWaspada.y !== null && (
                        <ReferenceLine
                          y={garisWaspada.y}
                          // Ambang prisma jauh bisa di atas data tertinggi;
                          // sumbunya dilebarkan supaya garisnya tetap terlihat.
                          ifOverflow="extendDomain"
                          stroke="var(--st-waspada)"
                          strokeDasharray="4 4"
                          label={{
                            value: garisWaspada.label,
                            position: "insideTopRight",
                            fill: "var(--st-waspada)",
                            fontSize: 11,
                            fontFamily: FONT_MONO,
                          }}
                        />
                      )}
                      {/* Satu garis Waspada per prisma (ambang + toleransinya),
                          warna prismanya; labelnya ditulis LabelWaspadaPrisma. */}
                      {akhir &&
                        garisWaspada?.perPrisma?.map((g) => (
                          <ReferenceLine
                            key={g.kunci}
                            y={g.mm}
                            ifOverflow="extendDomain"
                            stroke={g.warna}
                            strokeOpacity={0.9}
                            strokeDasharray={POLA_WASPADA_PRISMA}
                          />
                        ))}
                      {akhir && garisWaspada?.perPrisma && <LabelWaspadaPrisma garis={garisWaspada.perPrisma} />}
                      {/* Penanda acuan baru: titik SESUDAH garis ini diukur dari
                          posisi baru prisma itu (Perbarui arah bidik), bukan
                          dari R0 — lompatan garisnya di sini pergantian acuan,
                          bukan gerakan. */}
                      {acuanTerpilih
                        .filter((a) => a.gantiDiRentang && a.ts !== null)
                        .map((a) => (
                          <ReferenceLine
                            key={`acuan-${a.idAcuan}`}
                            x={a.ts!}
                            stroke="var(--ink-3)"
                            strokeDasharray="2 3"
                            label={{
                              value: `Acuan baru ${a.nama.replace(/_/g, " ")}`,
                              // Teksnya di sisi yang lebih lapang, supaya
                              // penanda dekat tepi grafik tidak terpotong.
                              position: a.ts! > tengahGrafik ? "insideTopRight" : "insideTopLeft",
                              fill: "var(--ink-2)",
                              fontSize: 10.5,
                              fontFamily: FONT_MONO,
                            }}
                          />
                        ))}
                      {/* Tiap prisma = tiga garis (siapkanGaris): dua kunci utuh
                          yang bergantian per potongan, dan satu putus-putus
                          untuk celah panjang dan pergantian acuan. Celah pendek
                          tetap disambung utuh — garis yang terputus-putus
                          menyisakan potongan pendek yang terbaca seperti
                          lonjakan (diminta 29 Nov 2026). */}
                      {seri.prisma.flatMap((p, i) => {
                        const k = kunciGaris(p.kunci);
                        const umum = {
                          stroke: warnaSeri(i),
                          strokeWidth: 1.25,
                          dot: false,
                          isAnimationActive: false,
                          connectNulls: false,
                          legendType: "none" as const,
                        };
                        return [
                          <Line key={k.utuhA} {...umum} type="monotone" dataKey={k.utuhA} strokeOpacity={0.85} activeDot={{ r: 3.5 }} />,
                          <Line key={k.utuhB} {...umum} type="monotone" dataKey={k.utuhB} strokeOpacity={0.85} activeDot={{ r: 3.5 }} />,
                          <Line key={k.putus} {...umum} type="linear" dataKey={k.putus} strokeOpacity={0.6} strokeDasharray="3 4" activeDot={false} />,
                        ];
                      })}
                      {/* Rata-rata digambar terakhir supaya berada di atas seri
                          prisma, dan tebal supaya terbaca sebagai ringkasan —
                          bukan sebagai prisma kesekian. */}
                      {tampilRata &&
                        (() => {
                          const k = kunciGaris("rata");
                          const umum = {
                            stroke: "var(--ink)",
                            strokeWidth: 2.5,
                            dot: false,
                            isAnimationActive: false,
                            connectNulls: false,
                            legendType: "none" as const,
                          };
                          return [
                            <Line key={k.utuhA} {...umum} type="monotone" dataKey={k.utuhA} activeDot={{ r: 4.5 }} />,
                            <Line key={k.utuhB} {...umum} type="monotone" dataKey={k.utuhB} activeDot={{ r: 4.5 }} />,
                            <Line key={k.putus} {...umum} type="linear" dataKey={k.putus} strokeWidth={1.75} strokeOpacity={0.6} strokeDasharray="4 4" activeDot={false} />,
                          ];
                        })()}
                      {zoom.bisa && (
                        <Brush
                          dataKey="ts"
                          {...PROPS_BATANG_ZOOM}
                          startIndex={zoom.awal}
                          endIndex={zoom.akhir}
                          onChange={zoom.onChange}
                        >
                          {/* Gambaran seluruh rentang (rata-rata) di dalam batang. */}
                          <LineChart data={barisGrafik}>
                            {(() => {
                              const k = kunciGaris("rata");
                              return [k.utuhA, k.utuhB].map((kunci) => (
                                <Line
                                  key={kunci}
                                  type="monotone"
                                  dataKey={kunci}
                                  stroke="var(--navy)"
                                  strokeOpacity={0.45}
                                  strokeWidth={1}
                                  dot={false}
                                  isAnimationActive={false}
                                  connectNulls={false}
                                />
                              ));
                            })()}
                          </LineChart>
                        </Brush>
                      )}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                {zoom.bisa && (
                  <KetZoom
                    awal={(barisGrafik[zoom.awal]?.ts as number | undefined) ?? null}
                    akhir={(barisGrafik[zoom.akhir]?.ts as number | undefined) ?? null}
                    aktif={zoom.aktif}
                    format={(v) => fmtTick(v, { tanggal: true })}
                    kiri={56}
                    kanan={16}
                  />
                )}
                {acuanTerpilih.length > 0 && (
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-(--ink-3)">
                    Acuan baru (arah bidik diperbarui):{" "}
                    {acuanTerpilih.map((a, i) => (
                      <span key={a.idAcuan}>
                        {i > 0 && " · "}
                        <span className="font-medium text-(--ink-2)">{a.nama.replace(/_/g, " ")}</span>
                        {a.ts !== null && <> sejak {fmtWaktuPenuh(a.ts, { detik: false })}</>}
                        {a.geserDiterimaMm !== null && <> (pergeseran {fmt(a.geserDiterimaMm, 1)} mm diterima)</>}
                      </span>
                    ))}
                    . Running sebelumnya diukur dari R0, sesudahnya dari posisi baru itu — sama dengan alarm.
                    {!akhir && " Pada gerak dari awal rentang, gerak sesudah acuan baru dihitung dari acuan baru itu."}
                  </p>
                )}
                {adaPutus && (
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-(--ink-3)">
                    Garis putus-putus: prisma tidak terbaca {MIN_TERLEWAT_PUTUS} running berturut-turut atau
                    lebih, atau acuannya berganti. Tidak ada bacaan di sepanjang garis itu.
                  </p>
                )}
                {/* Bacaan yang dibuang disebut, tidak dihilangkan diam-diam:
                    grafik yang berlubang tanpa keterangan terbaca sebagai alat
                    yang mati, padahal alatnya menembak — ke tempat lain. */}
                {takWajar.length > 0 && (
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-(--ink-3)">
                    {takWajar.length} bacaan tidak digambar: jaraknya dari acuan melebihi{" "}
                    {fmt(batasTakWajar / 1000, 1)} m, jadi itu salah tembak dan bukan gerakan —
                    peringatan pun memperlakukannya sebagai tidak terbaca.{" "}
                    <span className="text-(--ink-2)">
                      {takWajar.slice(0, BATAS_SEBUT_TAK_WAJAR).map((b, i) => {
                        const ms = keMs(b.t);
                        return (
                          <span key={`${b.idPrisma}-${i}`}>
                            {i > 0 && " · "}
                            <span className="font-medium">{b.nama.replace(/_/g, " ")}</span>
                            {ms !== null && ` ${fmtWaktuPenuh(ms, { detik: false })}`}{" "}
                            <span className="font-mono tabular-nums">{fmt(b.mm / 1000, 1)} m</span>
                          </span>
                        );
                      })}
                      {takWajar.length > BATAS_SEBUT_TAK_WAJAR &&
                        ` · ${takWajar.length - BATAS_SEBUT_TAK_WAJAR} lainnya`}
                    </span>
                    .
                  </p>
                )}
                {akhir && garisWaspada?.perPrisma && (
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-(--ink-3)">
                    Garis titik-strip = ambang Waspada tiap prisma, warnanya sama dengan garis prismanya (ambang
                    site {fmt(ambang?.geser.normalMax ?? null, 0)} mm + toleransi alat menurut jaraknya, mm):{" "}
                    <span className="font-mono tabular-nums text-(--ink-2)">
                      {garisWaspada.perPrisma.map((g) => `${g.nama.replace(/_/g, " ")} ${fmt(g.mm, 1)}`).join(" · ")}
                    </span>
                  </p>
                )}
                {tampilRata && seri.tidakLengkap > 0 && (
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-(--ink-3)">
                    {seri.tidakLengkap} dari {seri.baris.length} titik tidak memuat seluruh prisma
                    terpilih. Garis rata-rata di titik itu dihitung dari prisma yang terbaca saja,
                    jadi lompatannya bisa berasal dari anggotanya yang berubah — bukan dari gerakan.
                  </p>
                )}
              </>
            )}
          </div>

          {/* ── Sumbangan tiap prisma ── */}
          {/* Gulir mendatarnya milik tabel sendiri, bukan milik seluruh halaman:
              kalau min-w tabel yang memaksa gulir di wadah luar, grafik dan
              pemilih prisma ikut bergeser keluar layar saat tabelnya digeser. */}
          <div className="overflow-x-auto border-t border-(--line)">
            <table className="w-full min-w-[680px] border-separate border-spacing-0 text-left">
              <thead>
                <tr>
                  <th scope="col" className={cn(TH, "pl-5")}>Prisma</th>
                  <th scope="col" className={cn(TH, "text-right")}>
                    {kataBesar} <span className="font-normal normal-case tracking-normal">mm</span>
                  </th>
                  <th scope="col" className={cn(TH, "text-right")}>Arah</th>
                  <th
                    scope="col"
                    className={cn(TH, "text-right")}
                    title="Selisih arah prisma ini terhadap arah resultan kelompok"
                  >
                    Beda arah
                  </th>
                  <th scope="col" className={cn(TH, "text-right")}>
                    Laju <span className="font-normal normal-case tracking-normal">mm/hari</span>
                  </th>
                  <th
                    scope="col"
                    className={cn(TH, "pr-5")}
                    title={
                      akhir
                        ? "Tingkat pergeseran terhadap ambang site"
                        : "Ambang pergeseran tidak berlaku untuk gerak dalam rentang"
                    }
                  >
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {hasil.dipakai.map((p, i) => {
                  const beda = selisihArah(p, hasil.vektorRata);
                  const mag = Math.hypot(p.dxMm as number, p.dyMm as number);
                  return (
                    <tr key={p.id} className="transition-colors hover:bg-(--paper)">
                      <td className="border-b border-(--line) py-2.5 pr-3 pl-5 whitespace-nowrap">
                        <span className="flex items-center gap-2">
                          {/* Warna seri grafik dipetakan di sini supaya garis di
                              atas selalu bisa dilacak ke nama prismanya. */}
                          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px]" style={{ background: warnaSeri(i) }} />
                          {onBukaPrisma ? (
                            <button
                              type="button"
                              onClick={() => onBukaPrisma(p.nama)}
                              className="cursor-pointer rounded text-[13px] font-semibold text-(--navy) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-(--navy)/40"
                              title={`Buka riwayat ${p.nama.replace(/_/g, " ")}`}
                            >
                              {p.nama.replace(/_/g, " ")}
                            </button>
                          ) : (
                            <span className="text-[13px] font-semibold text-(--ink)">
                              {p.nama.replace(/_/g, " ")}
                            </span>
                          )}
                        </span>
                      </td>
                      <td className={cn(TD_ANGKA, "font-semibold")}>{fmt(mag)}</td>
                      <td className={TD_ANGKA}>{p.bearing === null ? "—" : `${fmt(p.bearing, 1)}°`}</td>
                      <td className={TD_ANGKA}>{beda === null ? "—" : `${fmtSelisih(beda, 0)}°`}</td>
                      <td className={TD_ANGKA}>
                        <span className="inline-flex items-center justify-end gap-1.5">
                          {p.statusLaju && <StatusDot status={p.statusLaju} />}
                          {fmt(p.lajuMmd)}
                        </span>
                      </td>
                      <td className="border-b border-(--line) px-3 py-2.5 pr-5">
                        {p.status ? (
                          <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-(--ink)">
                            <StatusDot status={p.status} />
                            {p.status}
                          </span>
                        ) : (
                          <span className="text-[12.5px] text-(--ink-3)">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="px-5 py-3 text-[11.5px] leading-relaxed text-(--ink-3)">
            Angka gabungan di halaman ini alat bantu baca pola, bukan dasar penilaian bahaya.
            Penilaian tetap per prisma terhadap ambang site, dan itulah yang dipakai peringatan.
          </p>
        </>
      )}
    </div>
  );
}
