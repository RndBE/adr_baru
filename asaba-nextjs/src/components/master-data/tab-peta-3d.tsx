"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { AlertTriangle, CheckCircle2, FileUp, FolderOpen, Loader2, RotateCcw, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSites } from "@/hooks/use-sites";
import {
  MAKS_KONTUR,
  MAKS_ORTOFOTO,
  UKURAN_POTONGAN,
  ekstensiSah,
  type JenisUnggahan,
  type PrismaTitik,
  type VersiPeta3d,
} from "@/lib/aturan-peta-3d";
import { fmtWaktuPendek } from "@/lib/aturan-kejadian";

/**
 * Master Data → Peta 3D (diminta 2 Des 2026): admin mengganti ortofoto (ECW)
 * dan kontur (DXF) Visualisasi 3D sendiri. Berkas diunggah per potongan,
 * diolah di server (peta-3d-server.ts), dipratinjau — prisma harus mendarat di
 * tempatnya — lalu dipasang. Versi lama tetap ada dan bisa dikembalikan.
 */

type Data = { versi: VersiPeta3d[]; prisma: PrismaTitik[]; bolehUbah: boolean };
const fetcher = (url: string) =>
  fetch(url).then(async (r) => {
    const j = (await r.json().catch(() => null)) as { success?: boolean; data?: Data; error?: string } | null;
    if (!j?.success || !j.data) throw new Error(j?.error || `Gagal (HTTP ${r.status})`);
    return j.data;
  });

const LABEL_STATUS: Record<VersiPeta3d["status"], { teks: string; kelas: string }> = {
  proses: { teks: "Diolah…", kelas: "bg-blue-50 text-blue-700" },
  draf: { teks: "Siap dipasang", kelas: "bg-amber-50 text-amber-800" },
  terpasang: { teks: "Terpasang", kelas: "bg-green-50 text-green-700" },
  arsip: { teks: "Arsip", kelas: "bg-gray-100 text-gray-600" },
  gagal: { teks: "Gagal", kelas: "bg-red-50 text-red-700" },
  dibatalkan: { teks: "Dibuang", kelas: "bg-gray-100 text-gray-500" },
};

const fmtUkuran = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);

async function unggahBerkas(file: File, jenis: JenisUnggahan, progres: (p: number) => void): Promise<string> {
  const token = crypto.randomUUID();
  let offset = 0;
  while (offset < file.size) {
    const res = await fetch(`/api/peta-3d/unggah?token=${token}&jenis=${jenis}&offset=${offset}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file.slice(offset, offset + UKURAN_POTONGAN),
    });
    const j = (await res.json().catch(() => null)) as { success?: boolean; diterima?: number; error?: string } | null;
    if (!j?.success || typeof j.diterima !== "number") throw new Error(j?.error || `Unggah gagal (HTTP ${res.status})`);
    offset = j.diterima;
    progres(offset / file.size);
  }
  return token;
}

// ─── Pratinjau ──────────────────────────────────────────────────────────────

type Sampel = { diFoto: boolean | null; tanah: number | null };

/** Muat gambar ke canvas dan kembalikan pengambil piksel (x,y dalam 0..1). */
async function pengambilPiksel(url: string): Promise<(fx: number, fy: number) => [number, number, number, number] | null> {
  const img = new Image();
  await new Promise<void>((ok, gagal) => {
    img.onload = () => ok();
    img.onerror = () => gagal(new Error(url));
    img.src = url;
  });
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return () => null;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  return (fx, fy) => {
    const x = Math.floor(fx * c.width);
    const y = Math.floor(fy * c.height);
    if (x < 0 || y < 0 || x >= c.width || y >= c.height) return null;
    const i = (y * c.width + x) * 4;
    return [d[i], d[i + 1], d[i + 2], d[i + 3]];
  };
}

function Pratinjau({ v, prisma }: { v: VersiPeta3d; prisma: PrismaTitik[] }) {
  const [sampel, setSampel] = useState<Map<string, Sampel>>(new Map());
  const k = v.kotak;

  useEffect(() => {
    if (!k) return;
    let batal = false;
    (async () => {
      const [topeng, dem] = await Promise.all([
        v.nodataUrl ? pengambilPiksel(v.nodataUrl).catch(() => null) : Promise.resolve(null),
        v.demUrl ? pengambilPiksel(v.demUrl).catch(() => null) : Promise.resolve(null),
      ]);
      const hasil = new Map<string, Sampel>();
      for (const p of prisma) {
        const fx = (p.E - k.minE) / (k.maxE - k.minE);
        const fy = (k.maxN - p.N) / (k.maxN - k.minN);
        const dalam = fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1;
        const t = dalam && topeng ? topeng(fx, fy) : null;
        const z = dalam && dem ? dem(fx, fy) : null;
        hasil.set(p.idPrisma, {
          diFoto: !dalam ? false : t ? t[0] >= 128 : v.nodataUrl ? null : true,
          tanah:
            z && z[3] > 127 && v.demMinZ !== null && v.demMaxZ !== null
              ? v.demMinZ + (z[0] / 255) * (v.demMaxZ - v.demMinZ)
              : null,
        });
      }
      if (!batal) setSampel(hasil);
    })();
    return () => {
      batal = true;
    };
  }, [v.id, v.nodataUrl, v.demUrl, v.demMinZ, v.demMaxZ, k, prisma]);

  if (!k || !v.url) return null;
  const posisi = (p: PrismaTitik) => ({
    left: `${((p.E - k.minE) / (k.maxE - k.minE)) * 100}%`,
    top: `${((k.maxN - p.N) / (k.maxN - k.minN)) * 100}%`,
  });
  const titik = prisma.filter((p) => p.E >= k.minE && p.E <= k.maxE && p.N >= k.minN && p.N <= k.maxN);
  const gambar = (src: string, judul: string, latar: string) => (
    <figure className="min-w-0">
      <figcaption className="mb-1.5 text-[11.5px] font-semibold text-gray-500">{judul}</figcaption>
      <div className={`relative overflow-hidden rounded-lg border border-[#EAEAEA] ${latar}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={judul} className="block h-auto w-full" />
        {titik.map((p) => {
          const s = sampel.get(p.idPrisma);
          const luar = s?.diFoto === false;
          return (
            <span
              key={p.idPrisma}
              title={`${p.nama} (${p.idPrisma})`}
              className="absolute -translate-x-1/2 -translate-y-1/2"
              style={posisi(p)}
            >
              <span className={`block size-2.5 rounded-full ring-2 ring-white ${luar ? "bg-amber-500" : "bg-[#d03b3b]"}`} />
              <span className="absolute top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-white/85 px-1 text-[10px] font-semibold text-gray-900">
                {p.nama}
              </span>
            </span>
          );
        })}
      </div>
    </figure>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className={`grid gap-4 ${v.demUrl ? "md:grid-cols-2" : ""}`}>
        {gambar(v.url, "Ortofoto", "bg-[#7a6a55]")}
        {v.demUrl && gambar(v.demUrl, `Relief ${v.demMinZ?.toFixed(1)}–${v.demMaxZ?.toFixed(1)} m (terang = tinggi)`, "bg-[repeating-conic-gradient(#f3f4f6_0%_25%,#fff_0%_50%)] bg-[length:16px_16px]")}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-[12.5px]">
          <thead className="bg-[#F5F6FA] text-[11px] font-bold text-gray-500 uppercase">
            <tr>
              <th className="px-3 py-2">Prisma</th>
              <th className="px-3 py-2">Di foto</th>
              <th className="px-3 py-2 text-right">Tanah (relief)</th>
              <th className="px-3 py-2 text-right">Z prisma</th>
              <th className="px-3 py-2 text-right">Selisih</th>
            </tr>
          </thead>
          <tbody>
            {prisma.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-center text-gray-500">
                  Belum ada tembakan prisma untuk dibandingkan.
                </td>
              </tr>
            )}
            {prisma.map((p) => {
              const s = sampel.get(p.idPrisma);
              const selisih = s?.tanah != null ? p.Z - s.tanah : null;
              const janggal = selisih !== null && Math.abs(selisih) > 15;
              return (
                <tr key={p.idPrisma} className="border-t border-[#EAEAEA]">
                  <td className="px-3 py-2 font-semibold text-gray-900">
                    {p.nama} <span className="font-normal text-gray-500">({p.idPrisma})</span>
                  </td>
                  <td className="px-3 py-2">
                    {s?.diFoto === undefined || s.diFoto === null ? (
                      <span className="text-gray-400">—</span>
                    ) : s.diFoto ? (
                      <span className="text-green-700">Ya</span>
                    ) : (
                      <span className="font-semibold text-amber-700">Di luar foto</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{s?.tanah != null ? `${s.tanah.toFixed(1)} m` : "—"}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{p.Z.toFixed(1)} m</td>
                  <td className={`px-3 py-2 text-right font-mono tabular-nums ${janggal ? "font-semibold text-amber-700" : ""}`}>
                    {selisih !== null ? `${selisih >= 0 ? "+" : ""}${selisih.toFixed(1)} m` : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-2 text-[11.5px] leading-relaxed text-gray-500">
          Prisma biasanya duduk beberapa meter di atas tanah (tiang/patok). Selisih puluhan meter atau prisma yang jatuh di
          luar foto berarti ortofoto atau konturnya bergeser — jangan dipasang.
        </p>
      </div>
    </div>
  );
}

// ─── Kotak pilih berkas ─────────────────────────────────────────────────────

/**
 * Satu kotak unggahan (diminta 2 Des 2026: berkas yang dipilih harus terlihat,
 * dan harus ada tombol pilih yang jelas sebelum "Unggah dan olah"). Berkas bisa
 * dipilih lewat tombol atau ditarik ke kotak. Di bawahnya: berkas yang sedang
 * terpasang untuk site ini.
 */
function KotakBerkas({
  jenis,
  label,
  keterangan,
  berkas,
  ubah,
  progres,
  sibuk,
  terpasang,
}: {
  jenis: JenisUnggahan;
  label: string;
  keterangan: string;
  berkas: File | null;
  ubah: (f: File | null) => void;
  progres: number | undefined;
  sibuk: boolean;
  terpasang: string | null;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [tarik, setTarik] = useState(false);
  const ekstensi = jenis === "ortofoto" ? ".ecw" : ".dxf";
  const salah = berkas !== null && !ekstensiSah(jenis, berkas.name);
  const pilih = () => {
    if (!sibuk) ref.current?.click();
  };
  const hapus = () => {
    ubah(null);
    if (ref.current) ref.current.value = "";
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!sibuk) setTarik(true);
      }}
      onDragLeave={() => setTarik(false)}
      onDrop={(e) => {
        e.preventDefault();
        setTarik(false);
        const f = e.dataTransfer.files?.[0];
        if (f && !sibuk) ubah(f);
      }}
      className={`flex flex-col rounded-xl border border-dashed px-4 py-3.5 transition-colors ${
        tarik ? "border-[#303481] bg-[#EEF0FA]" : "border-[#C9CBE0] bg-[#F8F9FC]"
      }`}
    >
      <span className="flex items-center gap-2 text-[13px] font-semibold text-gray-900">
        <FileUp className="size-4 text-[#303481]" />
        {label}
      </span>
      <span className="mt-1 text-[11.5px] text-gray-500">{keterangan}</span>

      {berkas ? (
        <div className={`mt-3 rounded-lg border bg-white px-3 py-2.5 ${salah ? "border-red-300" : "border-[#E4E6F2]"}`}>
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12.5px] font-semibold text-gray-900" title={berkas.name}>
                {berkas.name}
              </p>
              <p className={`text-[11px] ${salah ? "font-semibold text-red-700" : "text-gray-500"}`}>
                {fmtUkuran(berkas.size)} ·{" "}
                {salah
                  ? `bukan berkas ${ekstensi}`
                  : progres === undefined
                    ? "siap diunggah"
                    : progres >= 1
                      ? "terunggah"
                      : `${Math.round(progres * 100)}% terunggah`}
              </p>
            </div>
            <button
              type="button"
              onClick={pilih}
              disabled={sibuk}
              className="h-8 cursor-pointer rounded-lg border border-[#EAEAEA] bg-white px-3 text-[12px] font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Ganti
            </button>
            <button
              type="button"
              onClick={hapus}
              disabled={sibuk}
              aria-label={`Hapus ${berkas.name}`}
              className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X className="size-4" />
            </button>
          </div>
          {progres !== undefined && !salah && (
            <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[#E4E6F2]">
              <span className="block h-full bg-[#303481] transition-[width]" style={{ width: `${Math.round(progres * 100)}%` }} />
            </span>
          )}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={pilih}
            disabled={sibuk}
            className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-[#303481]/40 bg-white px-3.5 text-[12.5px] font-semibold text-[#303481] hover:bg-[#303481]/5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FolderOpen className="size-4" />
            Pilih berkas {ekstensi}
          </button>
          <span className="text-[11.5px] text-gray-500">atau tarik berkasnya ke sini</span>
        </div>
      )}

      <p className="mt-2.5 text-[11px] text-gray-500">
        Terpasang sekarang:{" "}
        <span className="font-medium text-gray-700">{terpasang ?? "belum ada"}</span>
      </p>
      <input
        ref={ref}
        type="file"
        accept={ekstensi}
        className="sr-only"
        tabIndex={-1}
        disabled={sibuk}
        onChange={(e) => ubah(e.target.files?.[0] ?? null)}
      />
    </div>
  );
}

// ─── Tab ────────────────────────────────────────────────────────────────────

export function TabPeta3d() {
  const { sites } = useSites(true);
  const [site, setSite] = useState("");
  useEffect(() => {
    if (!site && sites.length) setSite(sites[0].slug);
  }, [site, sites]);

  const { data, error, isLoading, mutate } = useSWR<Data>(site ? `/api/peta-3d?site=${encodeURIComponent(site)}` : null, fetcher, {
    refreshInterval: (d) => (d?.versi.some((v) => v.status === "proses") ? 2000 : 0),
  });
  const versi = useMemo(() => data?.versi ?? [], [data]);
  const terpasang = versi.find((v) => v.status === "terpasang") ?? null;
  const [dilihat, setDilihat] = useState<number | null>(null);
  const lihat = versi.find((v) => v.id === dilihat) ?? versi.find((v) => v.status === "draf") ?? terpasang;

  const [ecw, setEcw] = useState<File | null>(null);
  const [dxf, setDxf] = useState<File | null>(null);
  const [progres, setProgres] = useState<{ ecw: number; dxf: number } | null>(null);
  const [galat, setGalat] = useState("");
  const [pesan, setPesan] = useState("");
  const [sibuk, setSibuk] = useState(false);
  const [yakin, setYakin] = useState<number | null>(null);

  const sedangOlah = versi.some((v) => v.status === "proses");
  const berkasSalah = (ecw !== null && !ekstensiSah("ortofoto", ecw.name)) || (dxf !== null && !ekstensiSah("kontur", dxf.name));
  const bolehUbah = data?.bolehUbah ?? false;

  const unggah = useCallback(async () => {
    if (!site || (!ecw && !dxf)) return;
    if (ecw && ecw.size > MAKS_ORTOFOTO) return setGalat(`Ortofoto lebih dari ${fmtUkuran(MAKS_ORTOFOTO)}`);
    if (dxf && dxf.size > MAKS_KONTUR) return setGalat(`Kontur lebih dari ${fmtUkuran(MAKS_KONTUR)}`);
    setGalat("");
    setSibuk(true);
    setProgres({ ecw: 0, dxf: 0 });
    try {
      const tokenEcw = ecw ? await unggahBerkas(ecw, "ortofoto", (p) => setProgres((x) => ({ ecw: p, dxf: x?.dxf ?? 0 }))) : null;
      const tokenDxf = dxf ? await unggahBerkas(dxf, "kontur", (p) => setProgres((x) => ({ ecw: x?.ecw ?? 0, dxf: p }))) : null;
      const res = await fetch("/api/peta-3d", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          site,
          ortofoto: ecw && tokenEcw ? { token: tokenEcw, nama: ecw.name } : null,
          kontur: dxf && tokenDxf ? { token: tokenDxf, nama: dxf.name } : null,
        }),
      });
      const j = (await res.json().catch(() => null)) as { success?: boolean; id?: number; error?: string } | null;
      if (!j?.success || !j.id) throw new Error(j?.error || `Gagal (HTTP ${res.status})`);
      setDilihat(j.id);
      setEcw(null);
      setDxf(null);
      await mutate();
    } catch (e) {
      setGalat(e instanceof Error ? e.message : "Unggah gagal");
    } finally {
      setSibuk(false);
      setProgres(null);
    }
  }, [site, ecw, dxf, mutate]);

  const aksi = async (id: number, a: "pasang" | "batal") => {
    setSibuk(true);
    setGalat("");
    setPesan("");
    try {
      const res = await fetch(`/api/peta-3d/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aksi: a }),
      });
      const j = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!j?.success) throw new Error(j?.error || `Gagal (HTTP ${res.status})`);
      setYakin(null);
      if (a === "batal") setDilihat(null);
      // Daftar site di server di-cache 60 detik per route, jadi halaman
      // Visualisasi 3D bisa masih memakai peta lama sebentar.
      setPesan(a === "pasang" ? "Peta terpasang. Visualisasi 3D memakainya paling lambat 1 menit lagi — muat ulang halamannya." : "");
      await mutate();
    } catch (e) {
      setGalat(e instanceof Error ? e.message : "Gagal");
    } finally {
      setSibuk(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem]">
          <label htmlFor="peta-site" className="mb-1 block text-xs font-semibold text-gray-600">
            Site
          </label>
          <select
            id="peta-site"
            value={site}
            onChange={(e) => {
              setSite(e.target.value);
              setDilihat(null);
              setYakin(null);
            }}
            className="h-9 w-full cursor-pointer rounded-lg border border-[#EAEAEA] bg-white px-3 text-sm"
          >
            {sites.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.nama} ({s.slug})
              </option>
            ))}
          </select>
        </div>
        <p className="pb-2 text-[12px] text-gray-500">
          Peta ini jadi lantai halaman Visualisasi 3D: ortofoto drone (ECW) dan relief dari kontur survei (DXF).
        </p>
      </div>

      {galat && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12.5px] text-red-800">
          <AlertTriangle className="mt-0.5 size-4 flex-shrink-0" />
          {galat}
        </div>
      )}

      {pesan && (
        <div className="flex items-start gap-2.5 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-[12.5px] text-green-800">
          <CheckCircle2 className="mt-0.5 size-4 flex-shrink-0" />
          {pesan}
        </div>
      )}

      {bolehUbah ? (
        <div className="overflow-hidden rounded-xl border border-[#EAEAEA] bg-white shadow-sm">
          <div className="border-b border-[#EAEAEA] px-5 py-4">
            <h2 className="text-[14.5px] font-bold text-gray-900">Unggah peta baru</h2>
            <p className="mt-0.5 text-[11.5px] text-gray-500">
              Boleh salah satu saja — bagian yang tidak diunggah diambil dari peta yang terpasang. Tidak langsung dipakai:
              periksa pratinjaunya dulu, lalu Pasang.
            </p>
          </div>
          <div className="grid gap-3 px-5 py-4 md:grid-cols-2">
            <KotakBerkas
              jenis="ortofoto"
              label="Ortofoto (.ecw)"
              keterangan="Ortofoto drone ber-georeferensi UTM, maks 2 GB"
              berkas={ecw}
              ubah={setEcw}
              progres={progres && ecw ? progres.ecw : undefined}
              sibuk={sibuk}
              terpasang={terpasang?.sumberOrtofoto ?? null}
            />
            <KotakBerkas
              jenis="kontur"
              label="Kontur (.dxf)"
              keterangan="Garis kontur bertinggi (POLYLINE / LWPOLYLINE), DXF ASCII, maks 1 GB"
              berkas={dxf}
              ubah={setDxf}
              progres={progres && dxf ? progres.dxf : undefined}
              sibuk={sibuk}
              terpasang={terpasang ? (terpasang.sumberKontur ?? (terpasang.demUrl ? "dari versi sebelumnya" : "tidak ada (lantai datar)")) : null}
            />
          </div>
          <div className="flex items-center justify-end gap-3 border-t border-[#EAEAEA] px-5 py-3">
            {sedangOlah && (
              <span className="flex items-center gap-2 text-[12px] text-gray-500">
                <Loader2 className="size-4 animate-spin" /> Sedang diolah…
              </span>
            )}
            <Button
              onClick={unggah}
              disabled={sibuk || sedangOlah || (!ecw && !dxf) || berkasSalah}
              className="flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-[#303481] px-4 text-sm text-white hover:bg-[#1f2259]"
            >
              {sibuk && progres ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              {sibuk && progres
                ? "Mengunggah…"
                : `Unggah dan olah${ecw || dxf ? ` (${[ecw, dxf].filter(Boolean).length} berkas)` : ""}`}
            </Button>
          </div>
        </div>
      ) : (
        data && (
          <p className="rounded-xl border border-[#EAEAEA] bg-[#F8F9FC] px-4 py-3 text-[12.5px] text-gray-600">
            Hanya akun admin yang bisa mengganti peta 3D.
          </p>
        )
      )}

      <div className="overflow-hidden rounded-xl border border-[#EAEAEA] bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAEAEA] px-5 py-4">
          <div>
            <h2 className="text-[14.5px] font-bold text-gray-900">
              {lihat ? (lihat.status === "terpasang" ? "Peta terpasang" : `Pratinjau versi ${lihat.id}`) : "Peta"}
            </h2>
            {lihat && (
              <p className="mt-0.5 text-[11.5px] text-gray-500">
                Ortofoto: {lihat.sumberOrtofoto ?? "—"} · Kontur: {lihat.sumberKontur ?? (lihat.demUrl ? "dari versi sebelumnya" : "tidak ada (lantai datar)")}
              </p>
            )}
          </div>
          {lihat && bolehUbah && (lihat.status === "draf" || lihat.status === "arsip") && (
            <div className="flex items-center gap-2">
              {yakin === lihat.id ? (
                <>
                  <span className="text-[12px] text-gray-600">Peta Visualisasi 3D semua pengguna akan berganti.</span>
                  <Button
                    onClick={() => aksi(lihat.id, "pasang")}
                    disabled={sibuk}
                    className="h-9 cursor-pointer rounded-lg bg-[#303481] px-4 text-sm text-white hover:bg-[#1f2259]"
                  >
                    {sibuk ? <Loader2 className="size-4 animate-spin" /> : "Ya, pasang"}
                  </Button>
                  <Button variant="outline" onClick={() => setYakin(null)} disabled={sibuk} className="h-9 cursor-pointer rounded-lg px-4 text-sm">
                    Batal
                  </Button>
                </>
              ) : (
                <>
                  {lihat.status === "draf" && (
                    <Button
                      variant="outline"
                      onClick={() => aksi(lihat.id, "batal")}
                      disabled={sibuk}
                      className="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm"
                    >
                      <Trash2 className="size-4" /> Buang
                    </Button>
                  )}
                  <Button
                    onClick={() => setYakin(lihat.id)}
                    disabled={sibuk}
                    className="flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-[#303481] px-4 text-sm text-white hover:bg-[#1f2259]"
                  >
                    {lihat.status === "arsip" ? <RotateCcw className="size-4" /> : <CheckCircle2 className="size-4" />}
                    {lihat.status === "arsip" ? "Kembalikan versi ini" : "Pasang peta ini"}
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
        <div className="px-5 py-4">
          {isLoading && (
            <div className="flex justify-center py-12">
              <Loader2 className="size-6 animate-spin text-[#303481]" />
            </div>
          )}
          {error && <p className="text-[12.5px] text-red-700">{error.message}</p>}
          {!isLoading && data && !lihat && <p className="text-[12.5px] text-gray-500">Site ini belum punya peta 3D.</p>}
          {lihat?.status === "proses" && (
            <p className="flex items-center gap-2 py-6 text-[12.5px] text-gray-600">
              <Loader2 className="size-4 animate-spin" /> Mengolah ortofoto dan kontur — biasanya kurang dari satu menit.
            </p>
          )}
          {lihat?.status === "gagal" && <p className="text-[12.5px] text-red-700">{lihat.galat}</p>}
          {lihat && (lihat.laporan?.peringatan?.length ?? 0) > 0 && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[12.5px] text-amber-900">
              <AlertTriangle className="mt-0.5 size-4 flex-shrink-0 text-amber-600" />
              <ul className="flex flex-col gap-0.5">
                {lihat.laporan!.peringatan!.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          {lihat?.laporan && (lihat.laporan.ortofoto || lihat.laporan.kontur || lihat.laporan.reliefDari) && (
            <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg bg-[#F8F9FC] px-4 py-3 text-[12px]">
              {lihat.laporan.ortofoto && (
                <>
                  <dt className="text-gray-500">Ortofoto</dt>
                  <dd className="text-gray-900">
                    {lihat.laporan.ortofoto.ukuranAsli}, sel {lihat.laporan.ortofoto.sel}, {lihat.laporan.ortofoto.proyeksi} ·{" "}
                    {lihat.laporan.ortofoto.persenBergambar ?? "—"}% bergambar
                  </dd>
                </>
              )}
              {lihat.laporan.kontur && (
                <>
                  <dt className="text-gray-500">Kontur</dt>
                  <dd className="text-gray-900">
                    {lihat.laporan.kontur.garis.toLocaleString("id-ID")} garis, elevasi {lihat.laporan.kontur.rentang}, menutupi{" "}
                    {lihat.laporan.kontur.persenBerdata}% area
                    {lihat.laporan.kontur.dibuang > 0 && ` · ${lihat.laporan.kontur.dibuang} garis bertinggi 0 diabaikan`}
                  </dd>
                </>
              )}
              {lihat.laporan.reliefDari && (
                <>
                  <dt className="text-gray-500">Relief</dt>
                  <dd className="text-gray-900">{lihat.laporan.reliefDari}</dd>
                </>
              )}
            </dl>
          )}
          {lihat && (lihat.status === "draf" || lihat.status === "terpasang" || lihat.status === "arsip") && (
            <Pratinjau v={lihat} prisma={data?.prisma ?? []} />
          )}
        </div>
      </div>

      {versi.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-[#EAEAEA] bg-white shadow-sm">
          <div className="border-b border-[#EAEAEA] px-5 py-4">
            <h2 className="text-[14.5px] font-bold text-gray-900">Riwayat versi</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[12.5px]">
              <thead className="bg-[#F5F6FA] text-[11px] font-bold text-gray-500 uppercase">
                <tr>
                  <th className="px-4 py-2">Versi</th>
                  <th className="px-4 py-2">Dibuat</th>
                  <th className="px-4 py-2">Sumber</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {versi.map((v) => (
                  <tr key={v.id} className={`border-t border-[#EAEAEA] ${lihat?.id === v.id ? "bg-[#F8F9FC]" : ""}`}>
                    <td className="px-4 py-2.5 font-semibold text-gray-900">#{v.id}</td>
                    <td className="px-4 py-2.5 text-gray-700">
                      {fmtWaktuPendek(v.dibuat)}
                      <span className="block text-[11px] text-gray-500">{v.dibuatOleh ?? "—"}</span>
                    </td>
                    <td className="max-w-[18rem] px-4 py-2.5 text-gray-700">
                      <span className="block truncate" title={v.sumberOrtofoto ?? undefined}>
                        {v.sumberOrtofoto ?? "—"}
                      </span>
                      <span className="block truncate text-[11px] text-gray-500" title={v.sumberKontur ?? undefined}>
                        {v.sumberKontur ?? "tanpa kontur baru"}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${LABEL_STATUS[v.status].kelas}`}>
                        {LABEL_STATUS[v.status].teks}
                      </span>
                      {v.status === "terpasang" && v.dipasang && (
                        <span className="mt-1 block text-[11px] text-gray-500">
                          {fmtWaktuPendek(v.dipasang)} · {v.dipasangOleh}
                        </span>
                      )}
                      {v.status === "gagal" && v.galat && (
                        <span className="mt-1 block max-w-[16rem] text-[11px] text-red-700">{v.galat}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {v.status !== "gagal" && v.status !== "proses" && (
                        <button
                          type="button"
                          onClick={() => {
                            setDilihat(v.id);
                            setYakin(null);
                          }}
                          className="cursor-pointer text-[12px] font-semibold text-[#303481] hover:underline"
                        >
                          Lihat
                        </button>
                      )}
                      {v.status === "gagal" && bolehUbah && (
                        <button
                          type="button"
                          onClick={() => aksi(v.id, "batal")}
                          className="cursor-pointer text-[12px] font-semibold text-gray-500 hover:underline"
                        >
                          Hapus
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
