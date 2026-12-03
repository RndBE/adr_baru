"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import { hitungStatusRts } from "@/lib/status-rts";
import type { IntervalGabungan } from "@/lib/interval-gabungan";
import type { HasilBaterai } from "@/lib/baterai-gabungan";
import type { StatusLabel } from "@/lib/ambang";

const fetcher = (url: string) => fetch(url).then((r) => r.json());

/**
 * Fetch all loggers with location & category info.
 * GET /api/loggers
 */
export function useLoggers() {
  const { data, error, isLoading, mutate } = useSWR("/api/loggers", fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 30000,
  });
  return {
    loggers: data?.data || [],
    isLoading,
    isError: !!error || data?.success === false,
    mutate,
  };
}

/**
 * Fetch a single logger detail with prisms, temp data, parameters.
 * GET /api/loggers/[id]
 */
export function useLoggerDetail(id: string | null) {
  const { data, error, isLoading, mutate } = useSWR(
    id ? `/api/loggers/${id}` : null,
    fetcher,
    {
      revalidateOnFocus: true,
      dedupingInterval: 2000,
      refreshInterval: 1000,   // auto-refresh setiap 3 detik supaya kesan real-time
    }
  );
  return {
    detail: data?.data || null,
    isLoading,
    isError: !!error || data?.success === false,
    mutate,
  };
}

/**
 * Fetch log_kontrol entries (tanggal running).
 * GET /api/log-kontrol?site=xxx&limit=xxx
 */
/**
 * Sesi acuan R0 site ini (log_kontrol.r0 = 1), langsung dari server.
 *
 * Jangan mencarinya di hasil useLogKontrol: daftar itu hanya memuat sesi
 * terbaru (paling banyak 100), dan dengan running tiap 10 menit sesi R0 sudah
 * tergeser keluar dalam belasan jam — halaman lalu menulis "Acuan R0 belum
 * ditetapkan" padahal R0 ada dan dipakai perhitungan.
 */
/** R0 site dan R0 sendiri tiap prisma (GET /api/r0-prisma, aturan-r0-prisma.ts). */
export interface R0PrismaInfo {
  id_prisma: string;
  nama_prisma: string | null;
  r0: {
    id_log: string;
    waktu: string;
    ditetapkan: string;
    oleh: string | null;
    alasan: string | null;
    geser_dibuang_mm: number | null;
  } | null;
  /**
   * Acuan baru terbaru dari Perbarui arah bidik (aturan-acuan.ts): berlaku untuk
   * running sesudah tembakan `waktu`. Null bila tidak ada.
   */
  acuan_arah?: {
    id_log: string;
    waktu: string;
    waktu_sesi: string;
    ditetapkan: string;
    oleh: string | null;
    geser_diterima_mm: number | null;
  } | null;
}

export function useR0Prisma(site?: string | null) {
  const { data, error, isLoading, mutate } = useSWR(
    site ? `/api/r0-prisma?${new URLSearchParams({ site })}` : null,
    fetcher,
    { revalidateOnFocus: false }
  );
  return {
    r0Site: (data?.data?.r0_site ?? null) as { id_log: string; waktu: string } | null,
    prisma: (data?.data?.prisma ?? []) as R0PrismaInfo[],
    isLoading: !!site && isLoading,
    isError: !!error || data?.success === false,
    mutate,
  };
}

export function useAcuanR0(site?: string | null) {
  const { data, error, isLoading, mutate } = useSWR(
    site ? `/api/log-kontrol?${new URLSearchParams({ site, limit: "1", with_prisma: "false", r0: "1" })}` : null,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 15000 }
  );
  const baris = (data?.data ?? []) as Array<{ id_log: string; datetime?: string | Date | null; site?: string | null; r0?: number | string | null }>;
  return {
    r0Log: baris[0] ?? null,
    isLoading: !!site && isLoading,
    isError: !!error || data?.success === false,
    mutate,
  };
}

export function useLogKontrol(
  site?: string,
  limit = 50,
  opts: {
    /**
     * Sertakan rincian prisma per sesi (jumlah ditembak & berhasil). Default
     * true — perilaku lama. Matikan bila hanya butuh daftar tanggalnya: server
     * menjalankan satu query `rts` PER sesi, jadi pada limit besar ini mahal
     * sekali padahal hasilnya tidak dipakai.
     */
    withPrisma?: boolean;
  } = {}
) {
  const params = new URLSearchParams();
  if (site) params.set("site", site);
  params.set("limit", String(limit));
  if (opts.withPrisma === false) params.set("with_prisma", "false");

  const { data, error, isLoading, mutate } = useSWR(
    `/api/log-kontrol?${params.toString()}`,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 15000 }
  );
  return {
    logs: data?.data || [],
    isLoading,
    isError: !!error || data?.success === false,
    mutate,
  };
}

/**
 * Fetch deformation data for a specific log entry.
 * GET /api/deformasi?id_log=XXXX
 */
export function useDeformasi(
  idLog: string | null,
  opts: {
    /**
     * Saat `idLog` berganti, tetap kembalikan data sesi sebelumnya sampai yang
     * baru tiba (isLoading tetap true). Dipakai Beranda supaya tabel & grafik
     * tidak berkedip ke skeleton tiap kali sesi dipilih.
     */
    keepPreviousData?: boolean;
  } = {}
) {
  const { data, error, isLoading, mutate } = useSWR(
    idLog ? `/api/deformasi?id_log=${idLog}` : null,
    fetcher,
    {
      revalidateOnFocus: false,
      dedupingInterval: 30000,
      keepPreviousData: opts.keepPreviousData ?? false,
    }
  );
  return {
    deformasi: data?.data || null,
    isLoading,
    isError: !!error || data?.success === false,
    mutate,
  };
}

/** Kondisi prisma untuk panel Dashboard — lihat @/lib/status-prisma-dasbor. */
export interface StatusPrismaDasborInfo {
  idLog: string;
  waktu: string;
  konfirmasiNaik: number;
  konfirmasiPulih: number;
  prisma: Array<{
    idPrisma: string;
    nama: string;
    status: StatusLabel;
    sejak: string | null;
    tembakan: Array<{ idLog: string; waktu: string; mm: number; tingkat: StatusLabel | null }>;
    batasWaspadaMm: number | null;
    nonaktif: string | null;
  }>;
}

/** Status alarm resmi tiap prisma sesudah running `idLog`, dengan tembakan penentunya. */
export function useStatusPrismaDasbor(site: string | null, idLog: string | null) {
  const { data, error, isLoading } = useSWR(
    site && idLog ? `/api/status-prisma?${new URLSearchParams({ site, id_log: idLog })}` : null,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 30000, keepPreviousData: true }
  );
  return {
    status: (data?.data ?? null) as StatusPrismaDasborInfo | null,
    isLoading,
    isError: !!error || data?.success === false,
  };
}

/**
 * Fetch sensor data (awlr/ews/rts) for a specific logger.
 * GET /api/sensor-data?logger=xxx&table=xxx&from=xxx&to=xxx&limit=xxx
 */
export function useSensorData(
  logger: string | null,
  table: string | null,
  opts?: { from?: string; to?: string; limit?: number }
) {
  const params = new URLSearchParams();
  if (logger) params.set("logger", logger);
  if (table) params.set("table", table);
  if (opts?.from) params.set("from", opts.from);
  if (opts?.to) params.set("to", opts.to);
  if (opts?.limit) params.set("limit", String(opts.limit));

  const { data, error, isLoading, mutate } = useSWR(
    logger && table ? `/api/sensor-data?${params.toString()}` : null,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 15000 }
  );
  return {
    sensorData: data?.data || [],
    isLoading,
    isError: !!error || data?.success === false,
    mutate,
  };
}

/** Baris logger yang dibutuhkan untuk menemukan unit RTS. */
interface LoggerRingkas {
  id_logger?: string;
  temp_data?: string;
  utc_offset_menit?: number;
}

/**
 * Status koneksi RTS — terhubung bila data terakhir masuk dalam 1 jam terakhir.
 *
 * Ambang "1 jam" dihitung terhadap `nowMs` yang di-tick tiap menit, BUKAN
 * terhadap Date.now() saat render. Sebelumnya nilai itu dibaca saat render:
 * karena SWR tidak memuat ulang daftar logger (`revalidateOnFocus: false`,
 * `dedupingInterval: 30s`) selama tidak ada data baru, tidak ada yang memicu
 * render berikutnya — sehingga status "Terhubung" bertahan di layar meski
 * datanya sudah berhenti berjam-jam. Pola tick ini sama dengan yang dipakai
 * panel instrumen di Dashboard.
 */
/**
 * Status sambungan satu unit RTS.
 *
 * `idLoggerDiminta` menunjuk logger tertentu — dipakai halaman yang terikat
 * site, karena logger yang melayani sebuah site ditentukan t_site.id_logger.
 * Tanpa argumen, perilakunya seperti semula: logger RTS pertama yang ditemukan.
 *
 * Perbedaannya penting di Kontrol ADR. Dulu halaman itu SELALU memakai logger
 * RTS pertama apa pun site yang dipilih, sehingga site yang dilayani unit lain
 * menampilkan status milik unit yang salah — dan berlangganan topik MQTT yang
 * salah pula, sementara perintahnya dirutekan server ke unit yang benar.
 */
export function useRtsConnectionStatus(idLoggerDiminta?: string | null) {
  const { loggers } = useLoggers();
  const rtsLogger = (loggers as LoggerRingkas[] | undefined)?.find(
    (l) => l?.temp_data === "temp_rts"
  );
  // Yang diminta dipakai APA ADANYA, tidak dicari dulu di daftar: kalau logger
  // itu tidak ada, hasilnya harus kosong — bukan diam-diam jatuh ke unit lain.
  const idDipakai =
    idLoggerDiminta !== undefined ? idLoggerDiminta : rtsLogger?.id_logger || null;
  const { detail } = useLoggerDetail(idDipakai || null);

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const tempRts = detail?.tempData?.[0];

  // Rumusnya TIDAK dihitung di sini lagi. Dulu hook ini dan Beranda menghitung
  // sendiri-sendiri dengan cara yang sedikit berbeda, dan itulah yang membuat
  // dua halaman menjawab berbeda untuk perangkat yang sama.
  // Zona yang dilaporkan logger ini. Diambil dari daftar yang sudah di-fetch,
  // jadi tidak ada permintaan tambahan. Logger yang belum ada di daftar jatuh ke
  // bawaan WIB — sama dengan perilaku sebelum kolomnya ada.
  const offsetMenit =
    (loggers as LoggerRingkas[] | undefined)?.find((l) => l?.id_logger === idDipakai)
      ?.utc_offset_menit ?? undefined;

  const status = hitungStatusRts(
    tempRts?.waktu,
    tempRts?.sensor14,
    tempRts?.sensor16,
    nowMs,
    offsetMenit
  );

  return {
    /** Logger masih mengirim data. BUKAN berarti instrumennya menyala. */
    isConnected: status.loggerTerhubung,
    ...status,
    lastUpdate: tempRts?.waktu || null,
    idLogger: idDipakai ?? undefined,
    sensor14: tempRts?.sensor14 ?? 0,
    sensor16: tempRts?.sensor16 ?? 0,
    sensor17: tempRts?.sensor17 ?? 0,
    sensor5: tempRts?.sensor5 ?? 0,
    sensor6: tempRts?.sensor6 ?? 0,
    sensor7: tempRts?.sensor7 ?? 0,
  };
}

/**
 * Riwayat pergeseran beberapa prisma satu site pada satu rentang waktu.
 * GET /api/analisa-gabungan
 *
 * `dari`/`sampai` adalah jam dinding WIB berbentuk "YYYY-MM-DD HH:MM:SS" —
 * sama dengan yang tersimpan di `rts.waktu`, tanpa konversi zona.
 */
/** Baterai logger + daya RTS untuk tab Baterai di Analisa Gabungan. */
export function useBateraiGabungan(
  site: string | null,
  dari: string,
  sampai: string,
  interval: IntervalGabungan = "auto"
) {
  const url =
    site && dari && sampai
      ? `/api/analisa-gabungan/baterai?site=${encodeURIComponent(site)}&dari=${encodeURIComponent(
          dari
        )}&sampai=${encodeURIComponent(sampai)}&interval=${interval}`
      : null;
  const { data, error, isLoading } = useSWR(url, fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 30000,
    keepPreviousData: true,
  });
  return {
    hasil: (data?.data ?? null) as HasilBaterai | null,
    isLoading,
    isError: !!error || data?.success === false,
  };
}

export function useAnalisaGabungan(
  site: string | null,
  dari: string,
  sampai: string,
  interval: IntervalGabungan = "auto"
) {
  const url =
    site && dari && sampai
      ? `/api/analisa-gabungan?site=${encodeURIComponent(site)}&dari=${encodeURIComponent(
          dari
        )}&sampai=${encodeURIComponent(sampai)}&interval=${interval}`
      : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 30000,
    // Rentang yang baru dimuat menahan hasil sebelumnya supaya panel diredupkan,
    // bukan berkedip ke kerangka kosong lalu melompat.
    keepPreviousData: true,
  });
  return {
    hasil: data?.data || null,
    isLoading,
    isError: !!error || data?.success === false,
    mutate,
  };
}
