import { batasMasuk, type StatusLabel } from "@/lib/ambang";
import type { HarianLaporan, LaporanPemantauan, RataPrisma, SiklusLaporan } from "@/lib/laporan-pemantauan";
import { potongKeKotak, type KonturLaporan, type KotakEn } from "@/lib/kontur-garis";

/**
 * PDF "Laporan Pemantauan Pergeseran Prisma" — mengikuti mockup laporan
 * pemantauan RTS (Des 2026): sampul berisi status terburuk, angka kunci,
 * informasi pengukuran dan kolom tanda tangan; lalu rata-rata harian, grafik,
 * denah + tampak 3D, dan tabel tiap siklus.
 *
 * Tabel tiap siklus sengaja di bagian terakhir: panjangnya ±24 halaman per
 * hari, jadi ringkasan, grafik dan denah tetap di depan.
 *
 * Grafik digambar sebagai SVG di dalam PDF (vektor, tajam saat dicetak), dari
 * angka yang sama dengan tabel. Tampak 3D digambar dari koordinat prisma, bukan
 * tangkapan layar halaman Visualisasi 3D.
 *
 * Dokumennya disusun sebagai objek biasa (susunDokumenLaporan) supaya bisa
 * diuji tanpa pdfmake. pdfmake beserta fontnya baru di-import saat Unduh ditekan.
 */

/** Batas rentang laporan PDF, hari. Tabel tiap siklus ±24 halaman per hari. */
export const MAKS_HARI_PDF = 14;

// ── Gaya ────────────────────────────────────────────────────────────────────

const NAVY = "#123a5e";
const INK = "#1d2733";
const INK2 = "#4a5563";
const INK3 = "#7a8594";
const GARIS = "#dfe4ea";
const KERTAS = "#f2f5f8";

/** Warna teks dan latar status; selaras dengan token --st-* di globals.css. */
const WARNA: Record<StatusLabel, { teks: string; latar: string; garis: string }> = {
  Normal: { teks: "#11721a", latar: "#e7f5e8", garis: "#8fcf95" },
  Waspada: { teks: "#8a5300", latar: "#fff3d9", garis: "#f2c46b" },
  Siaga: { teks: "#a3431c", latar: "#fde9df", garis: "#ef9f7c" },
  Awas: { teks: "#a52222", latar: "#fbe4e4", garis: "#e48b8b" },
};

/** Warna seri per prisma (Okabe-Ito + ungu + abu-abu), berulang bila lebih dari 8. */
const SERI = ["#0072B2", "#56B4E9", "#009E73", "#D55E00", "#E69F00", "#CC79A7", "#6A3D9A", "#6B7280"];
const warnaSeri = (i: number) => SERI[i % SERI.length];

const LEBAR_ISI = 595.28 - 2 * 40;

// ── Format angka dan tanggal (gaya Indonesia) ───────────────────────────────

const MINUS = "−";

/** 412.210,701 — titik ribuan, koma desimal, tanda minus sungguhan. */
export function fmtAngka(v: number | null | undefined, desimal: number, ribuan = true): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  const bulat = Math.abs(v) < 0.5 * 10 ** -desimal ? 0 : v;
  const [utuh, pecahan] = Math.abs(bulat).toFixed(desimal).split(".");
  const u = ribuan ? utuh.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : utuh;
  return `${bulat < 0 ? MINUS : ""}${u}${pecahan ? `,${pecahan}` : ""}`;
}

const mm = (v: number | null | undefined) => fmtAngka(v, 1);

/** "2026-12-04..." → "04/12/2026". */
export function fmtTgl(waktu: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(waktu);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : waktu;
}

/** "2026-12-04 23:30:00" → "04/12/2026 23:30". */
export function fmtWaktu(waktu: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(waktu);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : waktu;
}

/** "Periode 21/11/2026 – 04/12/2026 (14 hari)" tanpa kata Periode. */
export function teksPeriode(lap: Pick<LaporanPemantauan, "dari" | "sampai" | "jumlahHari">): string {
  if (lap.dari === lap.sampai) return fmtWaktu(lap.dari);
  const hariPenuh = lap.dari.slice(11, 16) === "00:00" && lap.sampai.slice(11, 16) >= "23:59";
  const a = hariPenuh ? fmtTgl(lap.dari) : fmtWaktu(lap.dari);
  const b = hariPenuh ? fmtTgl(lap.sampai) : fmtWaktu(lap.sampai);
  return a === b ? a : `${a} – ${b}`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Langkah sumbu yang enak dibaca: 1, 2, 5 × 10^k. */
export function langkahRapi(rentang: number, target = 5): number {
  if (!(rentang > 0)) return 1;
  const kasar = rentang / target;
  const pangkat = 10 ** Math.floor(Math.log10(kasar));
  const r = kasar / pangkat;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * pangkat;
}

const atasRapi = (v: number, langkah: number) => Math.max(langkah, Math.ceil(v / langkah - 1e-9) * langkah);

// ── Grafik SVG ──────────────────────────────────────────────────────────────

const svgBuka = (w: number, h: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Roboto">`;

function panah(x1: number, y1: number, x2: number, y2: number, warna: string, tebal = 1.4, kepala = 5): string {
  const d = Math.hypot(x2 - x1, y2 - y1);
  if (d < 0.5) return "";
  const ux = (x2 - x1) / d;
  const uy = (y2 - y1) / d;
  const k = Math.min(kepala, d * 0.6);
  const bx = x2 - ux * k;
  const by = y2 - uy * k;
  const px = -uy * k * 0.45;
  const py = ux * k * 0.45;
  return (
    `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="${warna}" stroke-width="${tebal}"/>` +
    `<polygon points="${x2.toFixed(1)},${y2.toFixed(1)} ${(bx + px).toFixed(1)},${(by + py).toFixed(1)} ${(bx - px).toFixed(1)},${(by - py).toFixed(1)}" fill="${warna}"/>`
  );
}

/** Label di ujung kanan garis, didorong supaya tidak saling menimpa. */
function labelUjung(items: Array<{ y: number; teks: string; warna: string }>, x: number, atas: number, bawah: number, jarak = 9): string {
  const urut = [...items].sort((a, b) => a.y - b.y);
  for (let i = 1; i < urut.length; i++) urut[i].y = Math.max(urut[i].y, urut[i - 1].y + jarak);
  const lebih = urut.length ? urut[urut.length - 1].y - bawah : 0;
  if (lebih > 0) for (const u of urut) u.y = Math.max(atas, u.y - lebih);
  return urut
    .map((u) => `<text x="${x}" y="${(u.y + 3).toFixed(1)}" font-size="7.5" font-weight="bold" fill="${u.warna}">${esc(u.teks)}</text>`)
    .join("");
}

/**
 * Nama di samping tiap titik. Dicoba kanan, kiri, atas, bawah lalu sudut-sudut;
 * dipakai posisi pertama yang tidak menimpa titik lain, label lain, atau
 * titik halangan (mis. panah resultan). Bila semua menimpa, yang paling sedikit.
 */
function labelTitik(
  titik: Array<{ nama: string; warna: string; x: number; y: number }>,
  halangan: Array<{ x: number; y: number }> = [],
  ukuran = 6.4,
  tebal = false,
  /** Jarak label dari pusat titik; sebesar jari-jari titik + sedikit. */
  jarak = 4,
  /** Warna kotak di belakang teks, untuk label di atas foto. */
  latar: string | null = null
): string {
  const tinggi = ukuran;
  const j = jarak, js = jarak * 0.75;
  const kotak: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  let s = "";
  titik.forEach((t, i) => {
    const lebar = t.nama.length * ukuran * (tebal ? 0.6 : 0.56);
    const calon: Array<[number, number]> = [
      [t.x + j, t.y - tinggi / 2],
      [t.x - j - lebar, t.y - tinggi / 2],
      [t.x - lebar / 2, t.y - j - tinggi],
      [t.x - lebar / 2, t.y + j],
      [t.x + js, t.y - js - tinggi],
      [t.x + js, t.y + js],
      [t.x - js - lebar, t.y - js - tinggi],
      [t.x - js - lebar, t.y + js],
    ];
    const titikLain = [...titik.filter((_, j) => j !== i), ...halangan];
    const nilai = ([x0, y0]: [number, number]) => {
      const x1 = x0 + lebar, y1 = y0 + tinggi;
      let n = 0;
      for (const p of titikLain) if (p.x > x0 - 3 && p.x < x1 + 3 && p.y > y0 - 3 && p.y < y1 + 3) n++;
      for (const b of kotak) if (x0 < b.x1 && x1 > b.x0 && y0 < b.y1 && y1 > b.y0) n++;
      return n;
    };
    let pilih = calon[0];
    let terbaik = Infinity;
    for (const c of calon) {
      const n = nilai(c);
      if (n < terbaik) { terbaik = n; pilih = c; }
      if (n === 0) break;
    }
    kotak.push({ x0: pilih[0], y0: pilih[1], x1: pilih[0] + lebar, y1: pilih[1] + tinggi });
    if (latar) {
      s += `<rect x="${(pilih[0] - 1.6).toFixed(1)}" y="${(pilih[1] - 0.9).toFixed(1)}" width="${(lebar + 3.2).toFixed(1)}" height="${(tinggi + 1.8).toFixed(1)}" rx="1.6" fill="${latar}" fill-opacity="0.88"/>`;
    }
    s += `<text x="${pilih[0].toFixed(1)}" y="${(pilih[1] + tinggi * 0.82).toFixed(1)}" font-size="${ukuran}"${tebal ? ` font-weight="bold"` : ""} fill="${t.warna}">${esc(t.nama)}</text>`;
  });
  return s;
}

export interface TitikSeri {
  /** ms sejak epoch, jam dinding sebagai UTC. */
  t: number;
  mm: number;
}

/** Gambar 1: Δh tiap prisma terhadap waktu, dengan garis ambang site. */
export function svgGrafikGeser(
  seri: Array<{ nama: string; titik: TitikSeri[] }>,
  ambang: { waspada: number | null; siaga: number | null },
  perJam: boolean
): string {
  const W = 515, H = 225, kiri = 38, kanan = 34, atas = 10, bawah = 22;
  const lebar = W - kiri - kanan, tinggi = H - atas - bawah;
  const semua = seri.flatMap((s) => s.titik);
  let t0 = Math.min(...semua.map((p) => p.t));
  let t1 = Math.max(...semua.map((p) => p.t));
  if (!(t1 > t0)) { t0 -= 43200000; t1 += 43200000; }
  const maks = Math.max(0, ...semua.map((p) => p.mm));
  const acuanY = Math.max(maks, ambang.waspada ?? 0) * 1.12;
  const langkah = langkahRapi(acuanY || 1);
  const yMaks = atasRapi(acuanY || 1, langkah);
  const sx = (t: number) => kiri + ((t - t0) / (t1 - t0)) * lebar;
  const sy = (v: number) => atas + tinggi - (v / yMaks) * tinggi;

  let s = svgBuka(W, H);
  for (let v = 0; v <= yMaks + 1e-9; v += langkah) {
    const y = sy(v);
    s += `<line x1="${kiri}" y1="${y.toFixed(1)}" x2="${kiri + lebar}" y2="${y.toFixed(1)}" stroke="${v === 0 ? "#b8c0ca" : "#edf0f3"}" stroke-width="0.6"/>`;
    s += `<text x="${kiri - 5}" y="${(y + 2.5).toFixed(1)}" font-size="7" fill="${INK3}" text-anchor="end">${fmtAngka(v, langkah < 1 ? 1 : 0)}</text>`;
  }
  // Sumbu waktu: tiap hari (atau tiap jam bila rentangnya satu hari).
  const satuan = perJam ? 3600000 : 86400000;
  const jumlah = Math.max(1, Math.round((t1 - t0) / satuan));
  const loncat = Math.max(1, Math.ceil(jumlah / 8));
  for (let t = Math.ceil(t0 / satuan) * satuan; t <= t1 + 1; t += satuan * loncat) {
    const d = new Date(t);
    const p = (n: number) => String(n).padStart(2, "0");
    const teks = perJam ? `${p(d.getUTCHours())}:00` : `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}`;
    s += `<text x="${sx(t).toFixed(1)}" y="${H - 8}" font-size="7" fill="${INK3}" text-anchor="middle">${teks}</text>`;
  }
  s += `<text x="9" y="${atas + tinggi / 2}" font-size="7" fill="${INK3}" text-anchor="middle" transform="rotate(-90 9 ${atas + tinggi / 2})">Δh terhadap acuan (mm)</text>`;

  const garisAmbang = (v: number | null, label: string, warna: string) => {
    if (v === null || v > yMaks) return "";
    const y = sy(v).toFixed(1);
    return (
      `<line x1="${kiri}" y1="${y}" x2="${kiri + lebar}" y2="${y}" stroke="${warna}" stroke-width="0.8" stroke-dasharray="4 3"/>` +
      `<text x="${kiri + 4}" y="${(Number(y) - 3).toFixed(1)}" font-size="7" fill="${warna}">${label} ${fmtAngka(v, v % 1 ? 1 : 0)} mm</text>`
    );
  };
  s += garisAmbang(ambang.waspada, "Ambang Waspada", "#c27c0e");
  s += garisAmbang(ambang.siaga, "Ambang Siaga", "#c0392b");

  const ujung: Array<{ y: number; teks: string; warna: string }> = [];
  seri.forEach((ser, i) => {
    if (ser.titik.length === 0) return;
    const pts = ser.titik.map((p) => `${sx(p.t).toFixed(1)},${sy(p.mm).toFixed(1)}`).join(" ");
    s += `<polyline points="${pts}" fill="none" stroke="${warnaSeri(i)}" stroke-width="1.6" stroke-linejoin="round"/>`;
    if (ser.titik.length === 1) {
      const p = ser.titik[0];
      s += `<circle cx="${sx(p.t).toFixed(1)}" cy="${sy(p.mm).toFixed(1)}" r="2" fill="${warnaSeri(i)}"/>`;
    }
    ujung.push({ y: sy(ser.titik[ser.titik.length - 1].mm), teks: ser.nama, warna: warnaSeri(i) });
  });
  s += labelUjung(ujung, kiri + lebar + 5, atas, atas + tinggi);
  return s + "</svg>";
}

/** Gambar 2: kecepatan rata-rata per prisma. */
export function svgGrafikKecepatan(akhir: RataPrisma[]): string {
  const W = 250, H = 185, kiri = 30, kanan = 6, atas = 14, bawah = 20;
  const lebar = W - kiri - kanan, tinggi = H - atas - bawah;
  const nilai = akhir.map((x) => x.kec ?? 0);
  const langkah = langkahRapi(Math.max(...nilai, 0.1) * 1.1, 4);
  const yMaks = atasRapi(Math.max(...nilai, 0.1) * 1.1, langkah);
  const sy = (v: number) => atas + tinggi - (v / yMaks) * tinggi;
  const slot = lebar / Math.max(1, akhir.length);
  let s = svgBuka(W, H);
  for (let v = 0; v <= yMaks + 1e-9; v += langkah) {
    const y = sy(v);
    s += `<line x1="${kiri}" y1="${y.toFixed(1)}" x2="${W - kanan}" y2="${y.toFixed(1)}" stroke="${v === 0 ? "#b8c0ca" : "#edf0f3"}" stroke-width="0.6"/>`;
    s += `<text x="${kiri - 4}" y="${(y + 2.5).toFixed(1)}" font-size="7" fill="${INK3}" text-anchor="end">${fmtAngka(v, langkah < 1 ? 1 : 0)}</text>`;
  }
  akhir.forEach((x, i) => {
    const cx = kiri + slot * (i + 0.5);
    const lb = Math.min(22, slot * 0.62);
    if (x.kec !== null) {
      const y = sy(x.kec);
      s += `<rect x="${(cx - lb / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${lb.toFixed(1)}" height="${(atas + tinggi - y).toFixed(1)}" rx="1.5" fill="${warnaSeri(i)}"/>`;
      s += `<text x="${cx.toFixed(1)}" y="${(y - 3).toFixed(1)}" font-size="6.8" fill="${INK2}" text-anchor="middle">${fmtAngka(x.kec, 2)}</text>`;
    }
    s += `<text x="${cx.toFixed(1)}" y="${H - 7}" font-size="7" fill="${INK3}" text-anchor="middle">${esc(x.nama)}</text>`;
  });
  return s + "</svg>";
}

/** Gambar 3: arah gerak tiap prisma (titik) dan resultan kelompok (panah hitam). */
export function svgGrafikArah(akhir: RataPrisma[], resultan: { dE: number; dN: number }): { svg: string; cincinMm: number } {
  const W = 250, H = 185, cx = 125, cy = 92, R = 72;
  const maks = Math.max(...akhir.map((x) => x.dh), 1);
  const langkah = langkahRapi(maks, 2);
  const luar = atasRapi(maks * 1.05, langkah);
  const cincin = luar / 2;
  const k = R / luar;
  let s = svgBuka(W, H);
  s += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="#fbfcfd" stroke="#d3d9e0" stroke-width="0.8"/>`;
  s += `<circle cx="${cx}" cy="${cy}" r="${(cincin * k).toFixed(1)}" fill="none" stroke="#e1a43a" stroke-width="0.8" stroke-dasharray="3 2.5"/>`;
  s += `<line x1="${cx - R}" y1="${cy}" x2="${cx + R}" y2="${cy}" stroke="#e6eaee" stroke-width="0.6"/>`;
  s += `<line x1="${cx}" y1="${cy - R}" x2="${cx}" y2="${cy + R}" stroke="#e6eaee" stroke-width="0.6"/>`;
  s += `<text x="${cx}" y="${cy - R - 4}" font-size="7.5" fill="${INK2}" text-anchor="middle">U</text>`;
  s += `<text x="${cx}" y="${cy + R + 10}" font-size="7.5" fill="${INK2}" text-anchor="middle">S</text>`;
  s += `<text x="${cx + R + 6}" y="${cy + 2.5}" font-size="7.5" fill="${INK2}">T</text>`;
  s += `<text x="${cx - R - 12}" y="${cy + 2.5}" font-size="7.5" fill="${INK2}">B</text>`;
  s += `<text x="${(cx + cincin * k * 0.72 + 3).toFixed(1)}" y="${(cy - cincin * k * 0.72 - 2).toFixed(1)}" font-size="6.8" fill="#b07613">${fmtAngka(cincin, cincin % 1 ? 1 : 0)} mm</text>`;
  const titik = akhir.map((x, i) => ({ nama: x.nama, warna: warnaSeri(i), x: cx + x.dE * k, y: cy - x.dN * k }));
  for (const t of titik) {
    s += `<circle cx="${t.x.toFixed(1)}" cy="${t.y.toFixed(1)}" r="2.6" fill="${t.warna}" stroke="#fff" stroke-width="0.6"/>`;
  }
  s += labelTitik(titik, [{ x: cx, y: cy }, { x: cx + resultan.dE * k * 0.5, y: cy - resultan.dN * k * 0.5 }, { x: cx + resultan.dE * k, y: cy - resultan.dN * k }]);
  s += panah(cx, cy, cx + resultan.dE * k, cy - resultan.dN * k, "#111", 1.6, 5.5);
  s += `<circle cx="${cx}" cy="${cy}" r="1.6" fill="#111"/>`;
  return { svg: s + "</svg>", cincinMm: cincin };
}

interface TitikDenah {
  nama: string;
  e: number;
  n: number;
  h: number;
  dE: number;
  dN: number;
  status: StatusLabel | null;
  warna: string;
}

/** Pembesaran panah: 1, 2, 5 × 10^k terdekat di bawah target. */
function faktorRapi(target: number): number {
  if (!(target > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(target));
  const r = target / p;
  return (r >= 5 ? 5 : r >= 2 ? 2 : 1) * p;
}

const warnaPanah = (s: StatusLabel | null) => (s === "Awas" || s === "Siaga" ? "#c0392b" : s === "Waspada" ? "#c96a12" : "#1e8a3c");

const WARNA_KONTUR = { biasa: "#d5c8a8", utama: "#a8915f" };
/** Di atas ortofoto: keemasan tembus pandang — terbaca di foto dan di tepi putih tanpa foto. */
const WARNA_KONTUR_FOTO = { biasa: "#f5dc8f", utama: "#eebd3a" };

/**
 * Angka tinggi di garis kontur utama: satu per potongan yang cukup panjang,
 * di titik tengahnya, dengan latar terang. Dilewati bila dekat prisma, dekat
 * label lain, atau terlalu dekat tepi bingkai. Paling banyak 6.
 */
function labelKontur(
  garis: Array<{ z: number; utama: boolean; titik: Array<[number, number]> }>,
  ke: (e: number, n: number) => { x: number; y: number },
  hindari: Array<{ x: number; y: number }>,
  W: number,
  H: number
): string {
  const dipasang: Array<{ x: number; y: number }> = [];
  const calon = garis
    .filter((g) => g.utama && g.titik.length >= 2)
    .map((g) => {
      const p = g.titik.map(([e, n]) => ke(e, n));
      let L = 0;
      for (let i = 1; i < p.length; i++) L += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
      return { z: g.z, p, L };
    })
    .filter((c) => c.L >= 40)
    .sort((a, b) => b.L - a.L);
  let s = "";
  for (const c of calon) {
    if (dipasang.length >= 6) break;
    // Titik di separuh panjang garis.
    let sisa = c.L / 2, x = c.p[0].x, y = c.p[0].y;
    for (let i = 1; i < c.p.length; i++) {
      const d = Math.hypot(c.p[i].x - c.p[i - 1].x, c.p[i].y - c.p[i - 1].y);
      if (d >= sisa) {
        const t = d ? sisa / d : 0;
        x = c.p[i - 1].x + (c.p[i].x - c.p[i - 1].x) * t;
        y = c.p[i - 1].y + (c.p[i].y - c.p[i - 1].y) * t;
        break;
      }
      sisa -= d;
    }
    if (x < 14 || x > W - 14 || y < 10 || y > H - 14) continue;
    if (hindari.some((h) => Math.hypot(h.x - x, h.y - y) < 16)) continue;
    if (dipasang.some((h) => Math.hypot(h.x - x, h.y - y) < 45)) continue;
    dipasang.push({ x, y });
    const teks = fmtAngka(c.z, c.z % 1 ? 1 : 0);
    const lb = teks.length * 3.4 + 3;
    s += `<rect x="${(x - lb / 2).toFixed(1)}" y="${(y - 3.6).toFixed(1)}" width="${lb.toFixed(1)}" height="7" rx="1" fill="#fafbfc"/>`;
    s += `<text x="${x.toFixed(1)}" y="${(y + 2).toFixed(1)}" font-size="5.8" fill="#8a744a" text-anchor="middle">${teks}</text>`;
  }
  return s;
}

/** Garis kontur yang sudah dipotong ke `kotak`. */
function potongKontur(kontur: KonturLaporan | null, kotak: KotakEn) {
  const hasil: Array<{ z: number; utama: boolean; titik: Array<[number, number]> }> = [];
  for (const g of kontur?.garis ?? []) {
    for (const t of potongKeKotak(g.titik, kotak)) hasil.push({ z: g.z, utama: g.utama, titik: t });
  }
  return hasil;
}

/** Satu <path> per jenis garis kontur, supaya SVG-nya tidak beribu elemen. */
function svgKontur(
  garis: Array<{ utama: boolean; titik: Array<[number, number]> }>,
  ke: (e: number, n: number) => { x: number; y: number },
  foto = false
): string {
  let s = "";
  for (const utama of [false, true]) {
    const d = garis
      .filter((g) => g.utama === utama)
      .map((g) =>
        g.titik
          .map(([e, n], i) => {
            const p = ke(e, n);
            return `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
          })
          .join("")
      )
      .join("");
    if (d) {
      const w = foto ? WARNA_KONTUR_FOTO : WARNA_KONTUR;
      const tembus = foto ? ` stroke-opacity="${utama ? 0.9 : 0.6}"` : "";
      s += `<path d="${d}" fill="none" stroke="${utama ? w.utama : w.biasa}" stroke-width="${utama ? 0.7 : 0.4}"${tembus} stroke-linejoin="round"/>`;
    }
  }
  return s;
}

/** Ukuran tampak atas (pt) dan tepi kosong di sekeliling prisma. */
const DENAH_W = 250, DENAH_H = 230, DENAH_PAD = 22;

export interface BingkaiDenah {
  ce: number;
  cn: number;
  /** Bentang terbesar prisma + RTS (m), paling kecil 10. */
  bentang: number;
  /** pt per meter di tampak atas. */
  skala: number;
  /** Kotak UTM yang tampil di tampak atas — juga potongan ortofotonya. */
  atas: KotakEn;
}

/** Bingkai tampak atas dari posisi prisma dan RTS; dipakai svgDenah dan pemotong ortofoto. */
export function bingkaiDenah(titik: Array<{ e: number; n: number }>, rts: { E: number; N: number } | null): BingkaiDenah {
  const semuaE = [...titik.map((t) => t.e), ...(rts ? [rts.E] : [])];
  const semuaN = [...titik.map((t) => t.n), ...(rts ? [rts.N] : [])];
  const e0 = Math.min(...semuaE), e1 = Math.max(...semuaE);
  const n0 = Math.min(...semuaN), n1 = Math.max(...semuaN);
  const ce = (e0 + e1) / 2, cn = (n0 + n1) / 2;
  const bentang = Math.max(e1 - e0, n1 - n0, 10);
  const skala = (Math.min(DENAH_W, DENAH_H) - 2 * DENAH_PAD) / bentang;
  return {
    ce,
    cn,
    bentang,
    skala,
    atas: {
      minE: ce - DENAH_W / 2 / skala,
      maxE: ce + DENAH_W / 2 / skala,
      minN: cn - DENAH_H / 2 / skala,
      maxN: cn + DENAH_H / 2 / skala,
    },
  };
}

/** Potongan ortofoto (JPEG data URI) dan kotak UTM yang ditutupnya. */
export interface OrtofotoDenah {
  href: string;
  kotak: KotakEn;
}

/** Relief bertekstur tampak miring (JPEG data URI selebar MIRING_W × MIRING_H) dan rentang tinggi DEM-nya. */
export interface ReliefMiring {
  href: string;
  zMin: number;
  zMax: number;
}

/** Ukuran tampak miring (pt). */
export const MIRING_W = 515, MIRING_H = 250;

export interface ProyeksiMiring {
  ce: number;
  cn: number;
  bentang: number;
  /** Lantai = bujur sangkar bentang × bentang di tengah prisma + RTS. */
  lantai: KotakEn;
  tinggiMin: number;
  tinggiKali: number;
  /** Titik UTM + tinggi (m) ke koordinat tampak miring (pt). */
  ke: (e: number, n: number, h: number) => { x: number; y: number };
}

/**
 * Proyeksi tampak miring dari barat daya: putar 45°, miringkan, tinggi
 * diperbesar. Dipakai bersama oleh svgDenah dan gambarReliefMiring supaya
 * relief raster dan prisma vektor di atasnya jatuh di tempat yang sama.
 * `zLain` = tinggi lain yang harus muat (kontur, rentang relief).
 */
export function proyeksiMiring(
  titik: Array<{ e: number; n: number; h: number }>,
  rts: { E: number; N: number; Z: number } | null,
  zLain: number[] = []
): ProyeksiMiring {
  const { ce, cn, bentang } = bingkaiDenah(titik, rts);
  const W2 = MIRING_W, H2 = MIRING_H;
  const tinggiMin = Math.min(...titik.map((t) => t.h), rts?.Z ?? Infinity, ...zLain);
  const tinggiMaks = Math.max(...titik.map((t) => t.h), rts?.Z ?? -Infinity, ...zLain);
  const proj0 = (x: number, y: number) => ({ u: (x - y) * Math.SQRT1_2, w: (x + y) * Math.SQRT1_2 });
  const sudut = [proj0(-bentang / 2, -bentang / 2), proj0(bentang / 2, -bentang / 2), proj0(-bentang / 2, bentang / 2), proj0(bentang / 2, bentang / 2)];
  const uMaks = Math.max(...sudut.map((p) => Math.abs(p.u)));
  const wMaks = Math.max(...sudut.map((p) => Math.abs(p.w)));
  const miring = 0.42;
  const skala2 = Math.min((W2 / 2 - 30) / uMaks, (H2 / 2 - 34) / (wMaks * miring));
  const rentangH = Math.max(tinggiMaks - tinggiMin, 0.5);
  const tinggiKali = Math.max(1, faktorRapi((H2 * 0.22) / (rentangH * skala2)));
  const ke = (e: number, n: number, h: number) => {
    const p = proj0(e - ce, n - cn);
    return { x: W2 / 2 + p.u * skala2, y: H2 / 2 + 18 - p.w * miring * skala2 - (h - tinggiMin) * tinggiKali * skala2 };
  };
  return {
    ce,
    cn,
    bentang,
    lantai: { minE: ce - bentang / 2, maxE: ce + bentang / 2, minN: cn - bentang / 2, maxN: cn + bentang / 2 },
    tinggiMin,
    tinggiKali,
    ke,
  };
}

/**
 * Denah tampak atas dan tampak miring dari barat daya. `kontur` (opsional) =
 * garis kontur relief Peta 3D: di tampak atas digambar datar, di tampak miring
 * diangkat ke tingginya dengan pembesaran tinggi yang sama dengan prisma.
 * `ortofoto` (opsional) = latar tampak atas, juga dihamparkan di lantai
 * tampak miring (yang lalu tidak menggambar kontur). `relief` (opsional) =
 * gambar relief bertekstur dari gambarReliefMiring: jadi latar tampak miring
 * menggantikan lantai datar, prisma duduk di atasnya tanpa tiang.
 */
export function svgDenah(
  titik: TitikDenah[],
  rts: { E: number; N: number; Z: number } | null,
  kontur: KonturLaporan | null = null,
  ortofoto: OrtofotoDenah | null = null,
  relief: ReliefMiring | null = null
): {
  atas: string;
  miring: string;
  faktor: number;
  tinggiKali: number;
  adaKontur: boolean;
  adaFoto: boolean;
  adaRelief: boolean;
} {
  const { ce, cn, bentang, skala } = bingkaiDenah(titik, rts);
  const maksGeserM = Math.max(...titik.map((t) => Math.hypot(t.dE, t.dN) / 1000), 1e-6);
  const faktor = faktorRapi((bentang * 0.12) / maksGeserM);
  const foto = ortofoto !== null;

  // Tampak atas.
  const W = DENAH_W, H = DENAH_H;
  const px = (e: number) => W / 2 + (e - ce) * skala;
  const py = (n: number) => H / 2 - (n - cn) * skala;
  let a = svgBuka(W, H);
  a += `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="#fafbfc"/>`;
  const kisi = langkahRapi(bentang, 5);
  if (ortofoto) {
    const k = ortofoto.kotak;
    a += `<image x="${px(k.minE).toFixed(2)}" y="${py(k.maxN).toFixed(2)}" width="${((k.maxE - k.minE) * skala).toFixed(2)}" height="${((k.maxN - k.minN) * skala).toFixed(2)}" preserveAspectRatio="none" href="${ortofoto.href}"/>`;
  } else {
    for (let e = Math.ceil((ce - W / 2 / skala) / kisi) * kisi; e <= ce + W / 2 / skala; e += kisi) {
      a += `<line x1="${px(e).toFixed(1)}" y1="1" x2="${px(e).toFixed(1)}" y2="${H - 1}" stroke="#eceff3" stroke-width="0.5"/>`;
    }
    for (let n = Math.ceil((cn - H / 2 / skala) / kisi) * kisi; n <= cn + H / 2 / skala; n += kisi) {
      a += `<line x1="1" y1="${py(n).toFixed(1)}" x2="${W - 1}" y2="${py(n).toFixed(1)}" stroke="#eceff3" stroke-width="0.5"/>`;
    }
  }
  const konturAtas = potongKontur(kontur, {
    minE: ce - (W / 2 - 1) / skala,
    maxE: ce + (W / 2 - 1) / skala,
    minN: cn - (H / 2 - 1) / skala,
    maxN: cn + (H / 2 - 1) / skala,
  });
  const keAtas = (e: number, n: number) => ({ x: px(e), y: py(n) });
  a += svgKontur(konturAtas, keAtas, foto);
  a += labelKontur(konturAtas, keAtas, titik.map((t) => keAtas(t.e, t.n)), W, H);
  if (foto) {
    // Di atas foto: penunjuk utara dan skala batang di atas keping putih.
    a += `<rect x="${W - 25}" y="4" width="20" height="27" rx="2" fill="#ffffff" fill-opacity="0.88"/>`;
    const batang = kisi * skala;
    a += `<rect x="5" y="${H - 19}" width="${(batang + 34).toFixed(1)}" height="14" rx="2" fill="#ffffff" fill-opacity="0.88"/>`;
    a += `<rect x="10" y="${H - 11}" width="${(batang / 2).toFixed(1)}" height="2.6" fill="${INK}"/>`;
    a += `<rect x="${(10 + batang / 2).toFixed(1)}" y="${H - 11}" width="${(batang / 2).toFixed(1)}" height="2.6" fill="#ffffff" stroke="${INK}" stroke-width="0.5"/>`;
    a += `<text x="${(13 + batang).toFixed(1)}" y="${H - 8.2}" font-size="6.5" fill="${INK}">${fmtAngka(kisi, 0)} m</text>`;
  } else {
    a += `<text x="8" y="${H - 7}" font-size="6.5" fill="${INK3}">kisi ${fmtAngka(kisi, 0)} m</text>`;
  }
  a += panah(W - 12, 26, W - 12, 9, INK2, 1.1, 4);
  a += `<text x="${W - 17}" y="17" font-size="7.5" font-weight="bold" fill="${INK2}" text-anchor="end">U</text>`;
  const halanganAtas: Array<{ x: number; y: number }> = [];
  const labelAtas: Array<{ nama: string; warna: string; x: number; y: number }> = [];
  if (rts) {
    const x = px(rts.E), y = py(rts.N);
    if (foto) a += `<polygon points="${x},${y - 6.5} ${x - 6},${y + 4.6} ${x + 6},${y + 4.6}" fill="#ffffff"/>`;
    a += `<polygon points="${x},${y - 5} ${x - 4.5},${y + 3.5} ${x + 4.5},${y + 3.5}" fill="${INK}"/>`;
    labelAtas.push({ nama: "RTS", warna: INK, x, y });
    halanganAtas.push({ x, y: y - 3 });
  }
  for (const t of titik) {
    const x = px(t.e), y = py(t.n);
    const ux = x + (t.dE / 1000) * faktor * skala, uy = y - (t.dN / 1000) * faktor * skala;
    if (foto) a += panah(x, y, ux, uy, "#ffffff", 2.8, 6);
    a += panah(x, y, ux, uy, warnaPanah(t.status), 1.3, 4.5);
    a += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.8" fill="${t.warna}" stroke="#fff" stroke-width="${foto ? 0.9 : 0.6}"/>`;
    halanganAtas.push({ x: (x + ux) / 2, y: (y + uy) / 2 }, { x: ux, y: uy });
    labelAtas.push({ nama: t.nama, warna: INK, x, y });
  }
  a += labelTitik(labelAtas, halanganAtas, 6.8, true, 4.5, foto ? "#ffffff" : null);
  a += `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="#d3d9e0" stroke-width="0.8"/>`;
  a += "</svg>";

  // Tampak miring dari barat daya: putar 45°, miringkan, tinggi diperbesar.
  const W2 = MIRING_W, H2 = MIRING_H;
  const lantaiKotak = { minE: ce - bentang / 2, maxE: ce + bentang / 2, minN: cn - bentang / 2, maxN: cn + bentang / 2 };
  // Dengan foto di lantai, kontur yang diangkat ke tingginya melayang di atas
  // gambar tanggul yang sama dan malah membingungkan — cukup fotonya.
  const konturMiring = potongKontur(ortofoto || relief ? null : kontur, lantaiKotak);
  const { tinggiMin, tinggiKali, ke } = proyeksiMiring(
    titik,
    rts,
    relief ? [relief.zMin, relief.zMax] : konturMiring.map((g) => g.z)
  );
  // Di atas relief dan foto, tanda dan label diberi alas putih supaya terbaca.
  const latar = foto || relief !== null;
  let m = svgBuka(W2, H2);
  const lantai = [ke(ce - bentang / 2, cn - bentang / 2, tinggiMin), ke(ce + bentang / 2, cn - bentang / 2, tinggiMin), ke(ce + bentang / 2, cn + bentang / 2, tinggiMin), ke(ce - bentang / 2, cn + bentang / 2, tinggiMin)];
  const titikLantai = lantai.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  if (relief) {
    // Relief raster sudah berisi lantai dan dindingnya, dengan proyeksi yang sama.
    m += `<image x="0" y="0" width="${W2}" height="${H2}" preserveAspectRatio="none" href="${relief.href}"/>`;
  } else {
    m += `<polygon points="${titikLantai}" fill="#f4f6f8" stroke="#cfd6de" stroke-width="0.8"/>`;
  }
  if (ortofoto && !relief) {
    // Lantai = bidang datar, jadi proyeksinya afin: foto cukup diberi satu matriks.
    const k = ortofoto.kotak;
    const p00 = ke(k.minE, k.maxN, tinggiMin), p10 = ke(k.maxE, k.maxN, tinggiMin), p01 = ke(k.minE, k.minN, tinggiMin);
    const mat = [(p10.x - p00.x) / 100, (p10.y - p00.y) / 100, (p01.x - p00.x) / 100, (p01.y - p00.y) / 100, p00.x, p00.y];
    m += `<defs><clipPath id="lantai-foto"><polygon points="${titikLantai}"/></clipPath></defs>`;
    m += `<g clip-path="url(#lantai-foto)"><image x="0" y="0" width="100" height="100" preserveAspectRatio="none" transform="matrix(${mat.map((v) => v.toFixed(4)).join(" ")})" href="${ortofoto.href}"/></g>`;
    m += `<polygon points="${titikLantai}" fill="none" stroke="#cfd6de" stroke-width="0.8"/>`;
  }
  // Kisi lantai hanya tanpa foto.
  const garisKisi = latar ? 0 : 8;
  for (let i = 1; i < garisKisi; i++) {
    const f = -bentang / 2 + (bentang * i) / 8;
    const p1 = ke(ce + f, cn - bentang / 2, tinggiMin), p2 = ke(ce + f, cn + bentang / 2, tinggiMin);
    const p3 = ke(ce - bentang / 2, cn + f, tinggiMin), p4 = ke(ce + bentang / 2, cn + f, tinggiMin);
    m += `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="#e3e7ec" stroke-width="0.5"/>`;
    m += `<line x1="${p3.x.toFixed(1)}" y1="${p3.y.toFixed(1)}" x2="${p4.x.toFixed(1)}" y2="${p4.y.toFixed(1)}" stroke="#e3e7ec" stroke-width="0.5"/>`;
  }
  // Kontur diangkat ke tingginya, jadi medannya terbaca sebagai bentuk.
  for (const utama of [false, true]) {
    const d = konturMiring
      .filter((g) => g.utama === utama)
      .map((g) =>
        g.titik
          .map(([e, n], i) => {
            const p = ke(e, n, g.z);
            return `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
          })
          .join("")
      )
      .join("");
    if (d) {
      m += `<path d="${d}" fill="none" stroke="${utama ? WARNA_KONTUR.utama : "#e3dac6"}" stroke-width="${utama ? 0.75 : 0.4}" stroke-linejoin="round"/>`;
    }
  }
  // Penunjuk utara di sudut lantai.
  const u0 = ke(ce - bentang / 2, cn + bentang / 2, tinggiMin);
  const u1 = ke(ce - bentang / 2, cn + bentang / 2 - bentang * 0.12, tinggiMin);
  if (relief) m += panah(u1.x, u1.y, u0.x, u0.y, "#ffffff", 2.6, 5.5);
  m += panah(u1.x, u1.y, u0.x, u0.y, INK, 1.1, 4);
  if (relief) {
    m += `<rect x="${(u0.x - 11.5).toFixed(1)}" y="${(u0.y - 10).toFixed(1)}" width="8.5" height="9" rx="1.5" fill="#ffffff" fill-opacity="0.88"/>`;
  }
  m += `<text x="${(u0.x - 4).toFixed(1)}" y="${(u0.y - 3).toFixed(1)}" font-size="7.5" font-weight="bold" fill="${INK}" text-anchor="end">U</text>`;
  // Gambar dari belakang (timur laut) ke depan supaya yang dekat menimpa yang jauh.
  const urut = [...titik].sort((p, q) => (q.e - ce + (q.n - cn)) - (p.e - ce + (p.n - cn)));
  const labelMiring: Array<{ nama: string; warna: string; x: number; y: number }> = [];
  const halanganMiring: Array<{ x: number; y: number }> = [];
  if (rts) {
    const g = ke(rts.E, rts.N, tinggiMin), t = ke(rts.E, rts.N, rts.Z);
    // Di atas relief, RTS dan prisma duduk di permukaannya: tanpa tiang ke lantai.
    if (!relief) {
      m += `<line x1="${g.x.toFixed(1)}" y1="${g.y.toFixed(1)}" x2="${t.x.toFixed(1)}" y2="${t.y.toFixed(1)}" stroke="${INK3}" stroke-width="0.8" stroke-dasharray="2 2"/>`;
    } else {
      m += `<polygon points="${t.x},${t.y - 7.6} ${t.x - 6.6},${t.y + 4.2} ${t.x + 6.6},${t.y + 4.2}" fill="#ffffff"/>`;
    }
    m += `<polygon points="${t.x},${t.y - 6} ${t.x - 5},${t.y + 3} ${t.x + 5},${t.y + 3}" fill="${INK}"/>`;
  }
  for (const t of urut) {
    const g = ke(t.e, t.n, tinggiMin), p = ke(t.e, t.n, t.h);
    const ujung = ke(t.e + (t.dE / 1000) * faktor, t.n + (t.dN / 1000) * faktor, t.h);
    if (!relief) {
      m += `<ellipse cx="${g.x.toFixed(1)}" cy="${g.y.toFixed(1)}" rx="3" ry="1.2" fill="${foto ? "#ffffff" : "#c3cad3"}"${foto ? ` stroke="${INK}" stroke-width="0.4"` : ""}/>`;
      m += `<line x1="${g.x.toFixed(1)}" y1="${g.y.toFixed(1)}" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}" stroke="#9aa4b0" stroke-width="0.7" stroke-dasharray="1.6 1.6"/>`;
    }
    if (latar) m += panah(p.x, p.y, ujung.x, ujung.y, "#ffffff", 3, 6.5);
    m += panah(p.x, p.y, ujung.x, ujung.y, warnaPanah(t.status), 1.5, 5);
    m += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.6" fill="${t.warna}" stroke="#fff" stroke-width="${relief ? 1.1 : 0.8}"/>`;
    labelMiring.push({ nama: t.nama, warna: INK, x: p.x, y: p.y });
    halanganMiring.push({ x: (p.x + ujung.x) / 2, y: (p.y + ujung.y) / 2 }, { x: ujung.x, y: ujung.y });
  }
  // RTS dulu supaya labelnya mendapat tempat terbaik di bawah segitiganya.
  if (rts) {
    const t = ke(rts.E, rts.N, rts.Z);
    labelMiring.unshift({ nama: "RTS", warna: INK, x: t.x, y: t.y + 2 });
    halanganMiring.push({ x: t.x, y: t.y - 4 }, { x: t.x, y: t.y });
  }
  m += labelTitik(labelMiring, halanganMiring, 7.2, true, 5.5, latar ? "#ffffff" : null);
  m += "</svg>";
  return { atas: a, miring: m, faktor, tinggiKali, adaKontur: konturAtas.length > 0, adaFoto: foto, adaRelief: relief !== null };
}

// ── Potongan dokumen ────────────────────────────────────────────────────────

type Isi = Record<string, unknown>;

const selStatus = (s: StatusLabel | null, extra: Isi = {}): Isi =>
  s
    ? { text: s, color: WARNA[s].teks, fillColor: WARNA[s].latar, bold: true, alignment: "center", ...extra }
    : { text: "–", color: INK3, alignment: "center", ...extra };

/** Tata letak tabel: kepala navy, garis datar tipis, tanpa garis tegak. */
const tataTabel = (barisKepala = 1) => ({
  hLineWidth: (i: number, node: { table: { body: unknown[] } }) =>
    i === 0 || i === barisKepala ? 0 : i === node.table.body.length ? 0.8 : 0.5,
  vLineWidth: () => 0,
  hLineColor: (i: number, node: { table: { body: unknown[] } }) => (i === node.table.body.length ? "#c9d1da" : "#e6eaef"),
  paddingLeft: () => 5,
  paddingRight: () => 5,
  paddingTop: () => 3.2,
  paddingBottom: () => 3.2,
});

const kepala = (teks: string, rata: "left" | "right" | "center" = "right"): Isi => ({
  text: teks,
  bold: true,
  color: "#ffffff",
  fillColor: NAVY,
  alignment: rata,
  fontSize: 7.8,
});

const judulBagian = (teks: string, pengantar: string): Isi[] => [
  { text: teks, style: "judulBagian" },
  { text: pengantar, style: "pengantar" },
];

const subjudul = (teks: string, marginAtas = 10): Isi => ({ text: teks, style: "subjudul", margin: [0, marginAtas, 0, 5] });

function kartu(label: string, nilai: string, satuan: string, catatan: string): Isi {
  return {
    stack: [
      { text: label, fontSize: 7.8, bold: true, color: INK2 },
      { text: [{ text: nilai, fontSize: 19, bold: true, color: INK }, { text: satuan ? ` ${satuan}` : "", fontSize: 8.5, color: INK2 }], margin: [0, 3, 0, 2] },
      { text: catatan, fontSize: 7.3, color: INK3, lineHeight: 1.15 },
    ],
  };
}

function kalimatStatus(lap: LaporanPemantauan): Isi[] {
  const p = lap.penentu;
  const s = lap.statusTerburuk;
  if (!p || !s) return [{ text: "Belum ada bacaan sah pada rentang ini, jadi status belum bisa dinilai." }];
  const pr = lap.prisma.find((x) => x.id === p.id);
  const lain = lap.akhir.filter((x) => x.id !== p.id);
  const hitung = new Map<string, number>();
  for (const x of lain) hitung.set(x.status ?? "tanpa status", (hitung.get(x.status ?? "tanpa status") ?? 0) + 1);
  const ringkasLain =
    hitung.size === 1
      ? `${lain.length} prisma lain berstatus ${[...hitung.keys()][0]}`
      : `${lain.length} prisma lain: ${[...hitung.entries()].map(([st, n]) => `${n} ${st}`).join(", ")}`;
  const tanggal = lap.tanggalAkhir ? ` (rata-rata ${fmtTgl(lap.tanggalAkhir)})` : "";
  if (s === "Normal") {
    const batas = pr?.ambang ? batasMasuk("Waspada", pr.ambang) : null;
    return [
      { text: `Semua ${lap.akhir.length} prisma pantau berstatus Normal${tanggal}. ` },
      { text: "Pergeseran terbesar " },
      { text: `${mm(p.dh)} mm`, bold: true },
      { text: ` di ${p.nama}${batas !== null ? `, ambang Waspada prisma itu ${mm(batas)} mm` : ""}.` },
    ];
  }
  const batas = pr?.ambang ? batasMasuk(s, pr.ambang) : null;
  const batasSite = lap.ambangSite ? batasMasuk(s, lap.ambangSite) : null;
  const jarak = p.jarakM ? ` di jarak ${fmtAngka(p.jarakM, 0)} m` : "";
  return [
    { text: p.nama, bold: true },
    { text: " bergeser " },
    { text: `${mm(p.dh)} mm`, bold: true },
    {
      text:
        ` terhadap acuan${tanggal}, melewati ambang ${s} ${mm(batas)} mm` +
        (batasSite !== null ? ` (${fmtAngka(batasSite, batasSite % 1 ? 1 : 0)} mm + toleransi alat${jarak})` : "") +
        ".",
    },
    { text: lain.length ? `\n${ringkasLain}.` : "", color: INK2 },
  ];
}

function sampul(lap: LaporanPemantauan, logo: string | null): Isi[] {
  const st = lap.statistik;
  const s = lap.statusTerburuk;
  const w = s ? WARNA[s] : { teks: INK2, latar: KERTAS, garis: GARIS };
  const persenValid = lap.siklusTercatat ? (lap.siklusValid / lap.siklusTercatat) * 100 : null;
  const satuSiklus = lap.siklusTercatat === 1;

  const info: Array<[string, string]> = [
    [
      "Konfigurasi",
      `${lap.jumlahPantau} prisma pantau${lap.jumlahBacksight ? `, ${lap.jumlahBacksight} backsight` : ""}, 1 RTS`,
    ],
    [
      "Alat",
      lap.akurasi
        ? `Robotic Total Station · akurasi ${fmtAngka(lap.akurasi.sudutDetik, lap.akurasi.sudutDetik % 1 ? 1 : 0)}″ · ${fmtAngka(lap.akurasi.jarakMm, lap.akurasi.jarakMm % 1 ? 1 : 0)} mm + ${fmtAngka(lap.akurasi.jarakPpm, lap.akurasi.jarakPpm % 1 ? 1 : 0)} ppm`
        : "Robotic Total Station",
    ],
    ["Interval siklus", lap.intervalMenit ? `${lap.intervalMenit} menit, otomatis` : "Tidak terjadwal (diukur manual)"],
    ["Acuan", lap.r0Waktu ? `Sesi R0 ${fmtWaktu(lap.r0Waktu)}, atau acuan baru prisma sesudah arah bidik diperbarui` : "Sesi R0 site"],
    [
      "Orientasi alat",
      lap.jumlahBacksight
        ? `Dari ${lap.jumlahBacksight} backsight, dicek tiap siklus (ambang ±15 m${lap.satuanSudut})`
        : "Tidak dicek (site tanpa backsight)",
    ],
    ["Sistem koordinat", lap.utm ? `UTM zona ${lap.utm.zone}${lap.utm.north ? "N" : "S"} · tinggi dalam meter` : "Koordinat alat · meter"],
    ["Dibuat otomatis", lap.dibuat],
  ];

  return [
    {
      columns: [
        logo ? { image: logo, width: 132 } : { text: "", width: 132 },
        { text: "", width: "*" },
        {
          width: "auto",
          stack: [
            { text: "LAPORAN OTOMATIS", fontSize: 7.5, bold: true, color: NAVY, characterSpacing: 1, alignment: "right" },
            { text: `Dibuat ${lap.dibuat}`, fontSize: 7.5, color: INK3, alignment: "right", margin: [0, 2, 0, 0] },
          ],
        },
      ],
    },
    { canvas: [{ type: "rect", x: 0, y: 0, w: LEBAR_ISI, h: 2.4, color: NAVY }], margin: [0, 16, 0, 22] },
    { text: "LAPORAN PEMANTAUAN OTOMATIS", fontSize: 8.5, bold: true, color: NAVY, characterSpacing: 1.6 },
    { text: "Pemantauan\nPergeseran Prisma", fontSize: 31, bold: true, color: INK, lineHeight: 1.02, margin: [0, 8, 0, 8] },
    { text: `${lap.site.nama} · Robotic Total Station`, fontSize: 13, color: INK2 },
    {
      text: [
        { text: satuSiklus ? "Siklus " : "Periode ", color: INK2 },
        { text: teksPeriode(lap), bold: true, color: INK },
        { text: satuSiklus ? "" : ` (${lap.jumlahHari} hari)`, color: INK2 },
      ],
      fontSize: 11,
      margin: [0, 6, 0, 16],
    },
    {
      table: {
        widths: [118, "*"],
        body: [
          [
            {
              stack: [
                { text: "STATUS TERBURUK", fontSize: 7.5, bold: true, color: w.teks, characterSpacing: 1 },
                { text: (s ?? "–").toUpperCase(), fontSize: 20, bold: true, color: w.teks, margin: [0, 2, 0, 0] },
              ],
              margin: [6, 6, 0, 6],
            },
            { text: kalimatStatus(lap), fontSize: 9.5, color: INK, lineHeight: 1.3, margin: [4, 6, 6, 6] },
          ],
        ],
      },
      layout: {
        fillColor: () => w.latar,
        hLineWidth: () => 0.8,
        vLineWidth: (i: number) => (i === 1 ? 0 : 0.8),
        hLineColor: () => w.garis,
        vLineColor: () => w.garis,
        paddingLeft: () => 8,
        paddingRight: () => 8,
        paddingTop: () => 6,
        paddingBottom: () => 6,
      },
    },
    {
      table: {
        widths: ["*", "*", "*", "*"],
        body: [
          [
            kartu(
              "Gerak resultan",
              fmtAngka(st.resultanMm, 1),
              "mm",
              st.arahDeg !== null ? `arah ${fmtAngka(st.arahDeg, 0)}° dari Utara (${st.arahTeks})` : "belum ada gerak"
            ),
            kartu(
              "Gerak terbesar",
              st.terbesar ? fmtAngka(st.terbesar.mm, 1) : "–",
              "mm",
              st.terbesar ? `${st.terbesar.nama} · median ${mm(st.medianMm)} · terkecil ${mm(st.terkecilMm)}` : ""
            ),
            kartu(
              "Kecepatan rata-rata",
              st.kecRata !== null ? fmtAngka(st.kecRata, 2) : "–",
              st.kecRata !== null ? "mm/hari" : "",
              st.kecTertinggi ? `tertinggi ${fmtAngka(st.kecTertinggi.nilai, 2)} (${st.kecTertinggi.nama})` : "perlu data minimal 2 hari"
            ),
            kartu(
              "Siklus valid",
              persenValid !== null ? fmtAngka(persenValid, 1) : "–",
              "%",
              `${fmtAngka(lap.siklusValid, 0)} dari ${fmtAngka(lap.siklusTercatat, 0)} siklus tercatat` +
                (lap.jumlahBacksight ? ` · ${fmtAngka(lap.siklusOrientasiLewat, 0)} orientasi tidak normal` : " · tanpa cek backsight")
            ),
          ],
        ],
      },
      layout: {
        hLineWidth: () => 0.8,
        vLineWidth: () => 0.8,
        hLineColor: () => "#d3d9e0",
        vLineColor: () => "#d3d9e0",
        paddingLeft: () => 9,
        paddingRight: () => 9,
        paddingTop: () => 8,
        paddingBottom: () => 9,
      },
      margin: [0, 14, 0, 0],
    },
    { text: "INFORMASI PENGUKURAN", fontSize: 8.5, bold: true, color: NAVY, characterSpacing: 1.2, margin: [0, 20, 0, 4] },
    {
      table: {
        widths: [150, "*"],
        body: info.map(([k, v]) => [{ text: k, color: INK2 }, { text: v, color: INK }]),
      },
      layout: {
        hLineWidth: (i: number) => (i === 0 ? 1.2 : 0.5),
        vLineWidth: () => 0,
        hLineColor: (i: number) => (i === 0 ? NAVY : "#e1e6eb"),
        paddingLeft: () => 0,
        paddingRight: () => 4,
        paddingTop: () => 5.5,
        paddingBottom: () => 5.5,
      },
      fontSize: 9.2,
    },
    {
      text: [
        { text: "Isi laporan: ", bold: true },
        "2 Rata-rata harian · 3 Grafik pergeseran · 4 Denah dan tampak 3D · 5 Hasil tiap siklus",
      ],
      fontSize: 7.8,
      color: INK2,
      margin: [0, 12, 0, 0],
    },
    {
      columns: ["Disusun oleh", "Diperiksa oleh", "Disetujui oleh"].map((judul) => ({
        stack: [
          { canvas: [{ type: "line", x1: 0, y1: 0, x2: 150, y2: 0, lineWidth: 0.8, lineColor: "#9aa5b1" }] },
          { text: judul, fontSize: 8, bold: true, color: INK, margin: [0, 5, 0, 30] },
          { text: "Nama · tanggal", fontSize: 7.5, color: INK3 },
        ],
      })),
      columnGap: 16,
      margin: [0, 16, 0, 0],
    },
  ];
}

function bagianHarian(lap: LaporanPemantauan): Isi[] {
  const pengantar =
    `Rata-rata semua siklus valid dalam satu hari. Pergeseran dihitung terhadap acuan` +
    (lap.r0Waktu ? ` (sesi R0 ${fmtWaktu(lap.r0Waktu)})` : "") +
    `. Kecepatan = perubahan rata-rata harian dibanding hari sebelumnya.`;
  const kelompok = [
    [
      kepala("Tanggal", "left"),
      kepala("Siklus valid"),
      kepala("Resultan (mm)"),
      kepala("Arah (°)"),
      kepala("Terbesar (mm)"),
      kepala("Prisma", "left"),
      kepala("Kec. rata-rata (mm/hari)"),
      kepala("Status", "center"),
    ],
    ...lap.harian.map((h: HarianLaporan) => [
      { text: fmtTgl(h.tanggal), bold: true },
      { text: `${fmtAngka(h.siklusValid, 0)}/${fmtAngka(h.siklusTercatat, 0)}`, alignment: "right" },
      { text: mm(h.resultanMm), alignment: "right" },
      { text: h.arahDeg === null ? "–" : fmtAngka(h.arahDeg, 0), alignment: "right" },
      { text: mm(h.terbesarMm), alignment: "right", bold: true },
      { text: h.terbesarNama ?? "–" },
      { text: h.kecRata === null ? "–" : fmtAngka(h.kecRata, 2), alignment: "right" },
      selStatus(h.status),
    ]),
  ];
  const akhir = [
    [
      kepala("Prisma", "left"),
      kepala("Jarak (m)"),
      kepala("E (m)"),
      kepala("N (m)"),
      kepala("H (m)"),
      kepala("ΔE"),
      kepala("ΔN"),
      kepala("ΔH"),
      kepala("Δh"),
      kepala("Kec."),
      kepala("Status", "center"),
    ],
    ...lap.akhir.map((x) => {
      const sorot = x.status && x.status !== "Normal" ? WARNA[x.status].latar : undefined;
      const sel = (text: string, extra: Isi = {}) => ({ text, alignment: "right", fillColor: sorot, ...extra });
      return [
        { text: x.nama, bold: true, fillColor: sorot },
        sel(x.jarakM ? fmtAngka(x.jarakM, 0) : "–"),
        sel(fmtAngka(x.E, 3)),
        sel(fmtAngka(x.N, 3)),
        sel(fmtAngka(x.H, 3)),
        sel(mm(x.dE)),
        sel(mm(x.dN)),
        sel(mm(x.dH)),
        sel(mm(x.dh), { bold: true }),
        sel(x.kec === null ? "–" : fmtAngka(x.kec, 2)),
        selStatus(x.status),
      ];
    }),
  ];
  const ambangTeks = lap.akhir
    .filter((x) => x.ambangWaspadaMm !== null)
    .map((x) => `${x.nama} ${mm(x.ambangWaspadaMm)}`)
    .join(" · ");
  const ambangSite = lap.ambangSite ? fmtAngka(lap.ambangSite.geser.normalMax, lap.ambangSite.geser.normalMax % 1 ? 1 : 0) : null;
  return [
    ...judulBagian("2. Hasil pengukuran rata-rata harian", pengantar),
    subjudul("Ringkasan kelompok per hari", 4),
    { table: { headerRows: 1, widths: [60, 48, 52, 38, 52, "*", 80, 54], body: kelompok }, layout: tataTabel(), fontSize: 8.3 },
    subjudul(
      lap.tanggalAkhir
        ? `Rata-rata per prisma, ${fmtTgl(lap.tanggalAkhir)} (${fmtAngka(lap.harian.find((h) => h.tanggal === lap.tanggalAkhir)?.siklusValid ?? 0, 0)} siklus valid)`
        : "Rata-rata per prisma",
      14
    ),
    {
      table: { headerRows: 1, widths: [34, 34, 62, 66, 40, 30, 30, 30, 30, 30, "*"], body: akhir },
      layout: tataTabel(),
      fontSize: 8,
    },
    {
      text:
        "ΔE, ΔN, ΔH, Δh dalam mm. Kec. = kecepatan rata-rata dalam rentang (mm/hari)." +
        (ambangTeks ? ` Ambang Waspada per prisma (${ambangSite ?? "ambang site"} mm + toleransi alat, mm): ${ambangTeks}.` : ""),
      style: "catatan",
    },
  ];
}

function bagianGrafik(lap: LaporanPemantauan): Isi[] {
  const st = lap.statistik;
  const isi: Isi[] = [];
  const multiHari = lap.harian.length >= 2;
  const waktuMs = (w: string) => Date.parse(`${w.slice(0, 10)}T${w.length > 10 ? w.slice(11, 19) : "12:00:00"}Z`);
  const seri = lap.prisma.map((p) => ({
    nama: p.nama,
    titik: multiHari
      ? lap.harian
          .map((h) => ({ h, x: h.perPrisma.find((y) => y.id === p.id) }))
          .filter((v) => v.x)
          .map((v) => ({ t: waktuMs(v.h.tanggal), mm: (v.x as RataPrisma).dh }))
      : lap.siklus
          .filter((s) => s.valid)
          .map((s) => ({ s, b: s.bacaan.find((y) => y.id === p.id) }))
          .filter((v) => v.b && v.b.dh !== null)
          .map((v) => ({ t: waktuMs(v.s.waktu), mm: v.b?.dh as number })),
  }));
  isi.push(
    ...judulBagian(
      "3. Grafik pergeseran dalam rentang",
      `Keadaan di akhir rentang (${lap.tanggalAkhir ? fmtTgl(lap.tanggalAkhir) : "–"}) dibandingkan acuan. Garis ambang = ambang site tanpa toleransi alat; status tiap prisma memakai ambang site + toleransinya.`
    )
  );
  if (seri.some((s) => s.titik.length >= 2)) {
    isi.push(subjudul(`Gambar 1. Pergeseran horizontal tiap prisma terhadap acuan, ${multiHari ? "rata-rata harian" : "tiap siklus"}`, 2));
    isi.push({
      svg: svgGrafikGeser(
        seri,
        { waspada: lap.ambangSite?.geser.normalMax ?? null, siaga: lap.ambangSite?.geser.waspadaMax ?? null },
        !multiHari
      ),
      width: LEBAR_ISI,
    });
  }
  const arah = svgGrafikArah(lap.akhir, {
    dE: lap.akhir.length ? lap.akhir.reduce((a, x) => a + x.dE, 0) / lap.akhir.length : 0,
    dN: lap.akhir.length ? lap.akhir.reduce((a, x) => a + x.dN, 0) / lap.akhir.length : 0,
  });
  const adaKec = lap.akhir.some((x) => x.kec !== null);
  isi.push({
    columns: [
      {
        width: "*",
        stack: [
          subjudul("Gambar 2. Kecepatan rata-rata per prisma (mm/hari)", 12),
          adaKec
            ? { svg: svgGrafikKecepatan(lap.akhir), width: 250 }
            : { text: "Kecepatan perlu rata-rata minimal dua hari.", style: "catatan", margin: [0, 30, 0, 0] },
        ],
      },
      {
        width: "*",
        stack: [
          subjudul("Gambar 3. Arah gerak kelompok", 12),
          { svg: arah.svg, width: 250 },
          {
            text: `Panah hitam = resultan. Titik berwarna = prisma. Lingkaran putus-putus = ${fmtAngka(arah.cincinMm, arah.cincinMm % 1 ? 1 : 0)} mm.`,
            style: "catatan",
          },
        ],
      },
    ],
    columnGap: 14,
    unbreakable: true,
  });
  isi.push(subjudul("Ringkasan statistik kelompok", 12));
  const sel = (label: string, nilai: string, satuan: string, catatan: string): Isi => kartu(label, nilai, satuan, catatan);
  isi.push({
    table: {
      widths: ["*", "*", "*", "*"],
      body: [
        [
          sel("Gerak resultan", fmtAngka(st.resultanMm, 1), "mm", st.arahDeg !== null ? `arah ${fmtAngka(st.arahDeg, 0)}° dari Utara` : "belum ada gerak"),
          sel("Gerak terbesar", st.terbesar ? fmtAngka(st.terbesar.mm, 1) : "–", "mm", st.terbesar ? `${st.terbesar.nama} · median ${mm(st.medianMm)} · terkecil ${mm(st.terkecilMm)}` : ""),
          sel("Status terburuk", lap.statusTerburuk ?? "–", "", lap.penentu ? `${lap.penentu.nama}, Δh ${mm(lap.penentu.dh)} mm` : ""),
          sel("Keseragaman arah", st.keseragamanPct === null ? "–" : fmtAngka(st.keseragamanPct, 0), st.keseragamanPct === null ? "" : "%", "100% = semua searah"),
        ],
        [
          sel("Beda gerak antar prisma", st.bedaGerakMm === null ? "–" : fmtAngka(st.bedaGerakMm, 1), "mm", "selisih terbesar dua prisma"),
          sel("Simpangan arah", st.simpanganArahDeg === null ? "–" : fmtAngka(st.simpanganArahDeg, 0), st.simpanganArahDeg === null ? "" : "°", "simpangan baku sirkular"),
          sel("Sebaran besar", st.sebaranMm === null ? "–" : fmtAngka(st.sebaranMm, 1), "mm", "simpangan baku besar geser"),
          sel("Kecepatan rata-rata", st.kecRata === null ? "–" : fmtAngka(st.kecRata, 2), st.kecRata === null ? "" : "mm/hari", st.kecTertinggi ? `tertinggi ${fmtAngka(st.kecTertinggi.nilai, 2)} (${st.kecTertinggi.nama})` : "perlu data minimal 2 hari"),
        ],
      ],
    },
    layout: {
      hLineWidth: (i: number) => (i === 0 ? 1.2 : 0.6),
      vLineWidth: (i: number) => (i === 0 || i === 4 ? 0.6 : 0.6),
      hLineColor: (i: number) => (i === 0 ? NAVY : "#d3d9e0"),
      vLineColor: () => "#d3d9e0",
      paddingLeft: () => 8,
      paddingRight: () => 8,
      paddingTop: () => 7,
      paddingBottom: () => 8,
    },
    unbreakable: true,
  });
  return isi;
}

function bagianVisual(lap: LaporanPemantauan, ortofoto: OrtofotoDenah | null, relief: ReliefMiring | null): Isi[] {
  const titik = lap.akhir.map((x, i) => ({
    nama: x.nama,
    e: x.E,
    n: x.N,
    h: x.H,
    dE: x.dE,
    dN: x.dN,
    status: x.status,
    warna: warnaSeri(lap.prisma.findIndex((p) => p.id === x.id) >= 0 ? lap.prisma.findIndex((p) => p.id === x.id) : i),
  }));
  if (titik.length === 0) return [];
  const d = svgDenah(titik, lap.rts, lap.kontur, ortofoto, relief);
  const tabel = [
    [kepala("Prisma", "left"), kepala("Δh"), kepala("ΔH"), kepala("Δ3D"), kepala("Status", "center")],
    ...lap.akhir.map((x) => {
      const sorot = x.status && x.status !== "Normal" ? WARNA[x.status].latar : undefined;
      return [
        { text: x.nama, bold: true, fillColor: sorot },
        { text: mm(x.dh), alignment: "right", fillColor: sorot },
        { text: mm(x.dH), alignment: "right", fillColor: sorot },
        { text: mm(x.d3), alignment: "right", bold: true, fillColor: sorot },
        selStatus(x.status),
      ];
    }),
  ];
  const legenda = (warna: string, teks: string): Isi => ({
    columns: [
      { canvas: [{ type: "line", x1: 0, y1: 5, x2: 18, y2: 5, lineWidth: 2.4, lineColor: warna }], width: 22 },
      { text: teks, fontSize: 8, color: INK2, width: "auto" },
    ],
    columnGap: 2,
  });
  return [
    ...judulBagian(
      "4. Denah dan tampak 3D",
      `Posisi prisma rata-rata ${lap.tanggalAkhir ? fmtTgl(lap.tanggalAkhir) : ""} dan vektor pergeserannya terhadap acuan, digambar dari koordinat hasil ukur${
        d.adaFoto && d.adaKontur
          ? " di atas ortofoto dan kontur relief Peta 3D"
          : d.adaFoto
            ? " di atas ortofoto Peta 3D"
            : d.adaKontur
              ? " di atas kontur relief Peta 3D"
              : ""
      }.${d.adaRelief ? " Tampak miring memakai relief Peta 3D berbalut ortofoto." : ""}`
    ),
    subjudul("Gambar 4. Tampak miring dari arah barat daya", 2),
    { svg: d.miring, width: LEBAR_ISI },
    {
      columns: [
        {
          width: 250,
          stack: [
            subjudul("Gambar 5. Denah (tampak atas)", 10),
            { svg: d.atas, width: 250 },
            {
              text:
                `Panjang panah = pergeseran × ${fmtAngka(d.faktor, 0)}. Tinggi ${d.adaRelief ? "relief dan prisma " : ""}pada Gambar 4 diperbesar ${fmtAngka(d.tinggiKali, 0)}×.` +
                (d.adaKontur && lap.kontur
                  ? ` Kontur tiap ${fmtAngka(lap.kontur.interval, lap.kontur.interval % 1 ? 1 : 0)} m, garis tebal tiap ${fmtAngka(lap.kontur.interval * lap.kontur.utamaTiap, 0)} m.`
                  : ""),
              style: "catatan",
            },
          ],
        },
        {
          width: "*",
          stack: [
            { text: "Warna panah", style: "subjudul", margin: [0, 10, 0, 5] },
            {
              columns: [legenda("#1e8a3c", "Normal"), legenda("#c96a12", "Waspada"), legenda("#c0392b", "Siaga/Awas")],
              columnGap: 8,
            },
            { text: `Pergeseran akhir rentang (mm)`, style: "subjudul", margin: [0, 12, 0, 5] },
            { table: { headerRows: 1, widths: ["*", 40, 40, 40, 58], body: tabel }, layout: tataTabel(), fontSize: 8.3 },
            { text: "Δh = horizontal, ΔH = vertikal (negatif = turun), Δ3D = resultan tiga sumbu.", style: "catatan" },
          ],
        },
      ],
      columnGap: 16,
    },
  ];
}

function teksOrientasi(s: SiklusLaporan, satuan: string): Isi {
  const o = s.orientasi;
  if (!o || o.dZMili === null) return { text: "Orientasi: tidak ada backsight terbaca", color: INK3, alignment: "right" };
  const rinci = o.perBs.map((b) => `${b.nama} ${fmtAngka(b.dZMili, 1)}`).join(" · ");
  return {
    text: [
      { text: `Orientasi: ${rinci}${o.perBs.length > 1 ? ` · rata-rata ${fmtAngka(o.dZMili, 1)}` : ""} m${satuan} · `, color: INK2 },
      o.lewat ? { text: "tidak normal, tidak dirata-rata", bold: true, color: "#a52222" } : { text: "normal", bold: true, color: "#11721a" },
    ],
    alignment: "right",
  };
}

function bagianSiklus(lap: LaporanPemantauan): Isi[] {
  const body: Isi[][] = [
    [
      kepala("Prisma", "left"),
      kepala("E (m)"),
      kepala("N (m)"),
      kepala("H (m)"),
      kepala("ΔE"),
      kepala("ΔN"),
      kepala("ΔH"),
      kepala("Δh"),
      kepala("Status", "center"),
    ],
  ];
  const kosong: Isi = {};
  for (const s of lap.siklus) {
    body.push([
      {
        colSpan: 9,
        fillColor: s.valid ? "#eaf0f6" : "#fbe9e9",
        columns: [
          { text: `Siklus ${fmtWaktu(s.waktu)}`, bold: true, color: INK, width: "auto" },
          { ...teksOrientasi(s, lap.satuanSudut), width: "*" },
        ],
        fontSize: 7.6,
      },
      ...Array.from({ length: 8 }, () => kosong),
    ]);
    for (const b of s.bacaan) {
      if (b.E === null) {
        body.push([
          { text: b.nama, bold: true },
          { text: "tidak terbaca pada siklus ini", colSpan: 8, color: INK3, italics: true },
          ...Array.from({ length: 7 }, () => kosong),
        ]);
        continue;
      }
      body.push([
        { text: b.nama, bold: true },
        { text: fmtAngka(b.E, 3), alignment: "right" },
        { text: fmtAngka(b.N, 3), alignment: "right" },
        { text: fmtAngka(b.H, 3), alignment: "right" },
        { text: mm(b.dE), alignment: "right" },
        { text: mm(b.dN), alignment: "right" },
        { text: mm(b.dH), alignment: "right" },
        { text: mm(b.dh), alignment: "right", bold: true },
        selStatus(b.status),
      ]);
    }
  }
  return [
    ...judulBagian(
      "5. Hasil pengukuran tiap siklus",
      "E, N, H dalam meter. ΔE, ΔN, ΔH, Δh dalam mm terhadap acuan (Δh = pergeseran horizontal, √(ΔE² + ΔN²)). Status memakai ambang site + toleransi alat tiap prisma."
    ),
    {
      table: { headerRows: 1, dontBreakRows: true, widths: [34, 70, 76, 44, 36, 36, 36, 36, "*"], body },
      layout: {
        ...tataTabel(),
        paddingTop: () => 2.4,
        paddingBottom: () => 2.4,
      },
      fontSize: 7.9,
    },
  ];
}

/** Definisi dokumen pdfmake lengkap. */
export function susunDokumenLaporan(
  lap: LaporanPemantauan,
  opsi: { logo?: string | null; ortofoto?: OrtofotoDenah | null; relief?: ReliefMiring | null } = {}
) {
  const judulPendek = `Pemantauan Pergeseran Prisma · ${lap.site.nama}`;
  const periode = `${lap.siklusTercatat === 1 ? "Siklus" : "Periode"} ${teksPeriode(lap)}`;
  const content: Isi[] = [
    ...sampul(lap, opsi.logo ?? null),
    { text: "", pageBreak: "after" },
    ...bagianHarian(lap),
    { text: "", pageBreak: "after" },
    ...bagianGrafik(lap),
    { text: "", pageBreak: "after" },
    ...bagianVisual(lap, opsi.ortofoto ?? null, opsi.relief ?? null),
    { text: "", pageBreak: "after" },
    ...bagianSiklus(lap),
  ];
  return {
    pageSize: "A4",
    pageOrientation: "portrait",
    pageMargins: [40, 58, 40, 46],
    info: { title: `Laporan Pemantauan Pergeseran Prisma — ${lap.site.nama}`, subject: periode, creator: "ADR Monitoring" },
    defaultStyle: { font: "Roboto", fontSize: 8.6, color: INK, lineHeight: 1.12 },
    styles: {
      judulBagian: { fontSize: 17, bold: true, color: INK, margin: [0, 0, 0, 4] },
      pengantar: { fontSize: 8.6, color: INK2, margin: [0, 0, 0, 10], lineHeight: 1.25 },
      subjudul: { fontSize: 8.8, bold: true, color: NAVY },
      catatan: { fontSize: 7.6, color: INK2, margin: [0, 6, 0, 0], lineHeight: 1.25 },
    },
    content,
    header: (halaman: number) =>
      halaman === 1
        ? { text: "" }
        : {
            margin: [40, 24, 40, 0],
            stack: [
              {
                columns: [
                  { text: judulPendek, bold: true, color: NAVY, fontSize: 8.2 },
                  { text: periode, color: INK3, fontSize: 8.2, alignment: "right", width: "auto" },
                ],
              },
              { canvas: [{ type: "line", x1: 0, y1: 5, x2: LEBAR_ISI, y2: 5, lineWidth: 1, lineColor: NAVY }] },
            ],
          },
    footer: (halaman: number, total: number) =>
      halaman === 1
        ? { text: "" }
        : {
            margin: [40, 14, 40, 0],
            stack: [
              { canvas: [{ type: "line", x1: 0, y1: 0, x2: LEBAR_ISI, y2: 0, lineWidth: 0.5, lineColor: GARIS }] },
              {
                columns: [
                  { text: `Laporan otomatis · dibuat ${lap.dibuat}`, color: INK3, fontSize: 7.5 },
                  { text: `Halaman ${halaman} dari ${total}`, color: INK3, fontSize: 7.5, alignment: "right", width: "auto" },
                ],
                margin: [0, 6, 0, 0],
              },
            ],
          },
  };
}

/** "06/12/2026 09:15" dari jam perangkat yang mencetak. */
export function stempelDibuat(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Logo untuk sampul sebagai data URL; null bila gagal dimuat (laporan tetap jadi). */
export async function muatLogo(url = "/logo_asaba.png"): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(typeof r.result === "string" ? r.result : null);
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** Ortofoto (dan relief) Peta 3D site (t_site.basemap_*), seperti dikirim /api/hasil-pengukuran/rentang. */
export interface BasemapLaporan {
  url: string;
  nodataUrl: string | null;
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
  demUrl?: string | null;
  demMinZ?: number | null;
  demMaxZ?: number | null;
}

function muatGambar(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Gagal memuat ${url}`));
    img.src = url;
  });
}

/**
 * Potong ortofoto ke `kotak` (bingkaiDenah(...).atas) di kanvas peramban,
 * bagian tanpa foto (topeng hitam atau di luar ortofoto) diisi warna kertas,
 * lalu JPEG. Paling lebar `lebarPx` piksel, tidak lebih tajam dari aslinya.
 * Null bila gagal atau tidak bersinggungan — laporannya tetap jadi, tanpa foto.
 */
export async function muatOrtofoto(bm: BasemapLaporan, kotak: KotakEn, lebarPx = 1100): Promise<OrtofotoDenah | null> {
  if (typeof document === "undefined") return null;
  if (kotak.maxE <= bm.minE || kotak.minE >= bm.maxE || kotak.maxN <= bm.minN || kotak.minN >= bm.maxN) return null;
  try {
    const [foto, topeng] = await Promise.all([
      muatGambar(bm.url),
      bm.nodataUrl ? muatGambar(bm.nodataUrl).catch(() => null) : Promise.resolve(null),
    ]);
    const lebarM = bm.maxE - bm.minE, tinggiM = bm.maxN - bm.minN;
    const mPerPx = lebarM / foto.naturalWidth;
    const lebar = Math.max(64, Math.min(lebarPx, Math.round((kotak.maxE - kotak.minE) / mPerPx)));
    const tinggi = Math.max(1, Math.round((lebar * (kotak.maxN - kotak.minN)) / (kotak.maxE - kotak.minE)));
    // Kotak tujuan bagian ortofoto di kanvas (bisa melewati tepi; kanvas memotongnya).
    const dx = ((bm.minE - kotak.minE) / (kotak.maxE - kotak.minE)) * lebar;
    const dy = ((kotak.maxN - bm.maxN) / (kotak.maxN - kotak.minN)) * tinggi;
    const dw = (lebarM / (kotak.maxE - kotak.minE)) * lebar;
    const dh = (tinggiM / (kotak.maxN - kotak.minN)) * tinggi;
    const kanvas = (isi: string) => {
      const c = document.createElement("canvas");
      c.width = lebar;
      c.height = tinggi;
      const ctx = c.getContext("2d");
      if (!ctx) throw new Error("Kanvas 2D tidak tersedia");
      ctx.fillStyle = isi;
      ctx.fillRect(0, 0, lebar, tinggi);
      return { c, ctx };
    };
    const utama = kanvas("#fafbfc");
    utama.ctx.drawImage(foto, dx, dy, dw, dh);
    const piksel = utama.ctx.getImageData(0, 0, lebar, tinggi);
    const d = piksel.data;
    const tutup = kanvas("#000000");
    if (topeng) tutup.ctx.drawImage(topeng, dx, dy, dw, dh);
    else {
      tutup.ctx.fillStyle = "#ffffff";
      tutup.ctx.fillRect(dx, dy, dw, dh);
    }
    const t = tutup.ctx.getImageData(0, 0, lebar, tinggi).data;
    for (let i = 0; i < d.length; i += 4) {
      if (t[i] < 128) {
        d[i] = 0xfa;
        d[i + 1] = 0xfb;
        d[i + 2] = 0xfc;
      }
    }
    utama.ctx.putImageData(piksel, 0, 0);
    return { href: utama.c.toDataURL("image/jpeg", 0.85), kotak };
  } catch (e) {
    console.warn("[muatOrtofoto]", e);
    return null;
  }
}

/** Warna relief yang berdata tinggi tapi tidak berfoto (di luar topeng ortofoto). */
const WARNA_TANPA_FOTO = [228, 224, 216] as const;

/**
 * Relief bertekstur untuk tampak miring, digambar di kanvas peramban: tinggi
 * dari DEM Peta 3D, warna dari ortofoto, bayangan lereng, dinding tanah di tepi
 * depan. Proyeksinya proyeksiMiring yang sama dengan svgDenah, jadi prisma
 * vektornya jatuh tepat di atas gambar ini. Null bila site tanpa relief atau
 * gagal — laporannya tetap jadi dengan lantai datar.
 */
export async function gambarReliefMiring(
  bm: BasemapLaporan,
  titik: Array<{ e: number; n: number; h: number }>,
  rts: { E: number; N: number; Z: number } | null,
  maksSel = 400
): Promise<ReliefMiring | null> {
  if (typeof document === "undefined" || titik.length === 0) return null;
  const { demUrl, demMinZ, demMaxZ } = bm;
  if (!demUrl || demMinZ === null || demMinZ === undefined || demMaxZ === null || demMaxZ === undefined) return null;
  try {
    const { ce, cn, bentang } = bingkaiDenah(titik, rts);
    const lantai = { minE: ce - bentang / 2, maxE: ce + bentang / 2, minN: cn - bentang / 2, maxN: cn + bentang / 2 };
    if (lantai.maxE <= bm.minE || lantai.minE >= bm.maxE || lantai.maxN <= bm.minN || lantai.minN >= bm.maxN) return null;
    // Dimuat saat dipakai saja: kode relief dan pemuat DEM tidak perlu ikut di halaman.
    const [{ muatDem }, { tinggiGrid, rentangTinggi, poligonRelief }] = await Promise.all([
      import("@/components/visualisasi-3d/basemap"),
      import("@/lib/relief-miring"),
    ]);
    const [dem, foto, topeng] = await Promise.all([
      muatDem(demUrl, demMinZ, demMaxZ, bm),
      muatGambar(bm.url),
      bm.nodataUrl ? muatGambar(bm.nodataUrl).catch(() => null) : Promise.resolve(null),
    ]);
    // Sel tidak lebih rapat dari piksel ortofoto.
    const pxFoto = (bentang / (bm.maxE - bm.minE)) * foto.naturalWidth;
    const n = Math.max(40, Math.min(maksSel, Math.round(pxFoto)));
    const h = tinggiGrid(dem, lantai, n);
    const rentang = rentangTinggi(h);
    if (!rentang) return null;

    // Warna tiap sel: ortofoto (dan topengnya) dikecilkan ke n × n di atas lantai.
    const dx = ((bm.minE - lantai.minE) / bentang) * n;
    const dy = ((lantai.maxN - bm.maxN) / bentang) * n;
    const dw = ((bm.maxE - bm.minE) / bentang) * n;
    const dh = ((bm.maxN - bm.minN) / bentang) * n;
    const petak = (gambar: HTMLImageElement | null) => {
      const c = document.createElement("canvas");
      c.width = n;
      c.height = n;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("Kanvas 2D tidak tersedia");
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, n, n);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      if (gambar) ctx.drawImage(gambar, dx, dy, dw, dh);
      else {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(dx, dy, dw, dh);
      }
      return ctx.getImageData(0, 0, n, n).data;
    };
    const rgba = petak(foto);
    const tutup = petak(topeng);
    for (let i = 0; i < rgba.length; i += 4) {
      if (tutup[i] < 128) {
        rgba[i] = WARNA_TANPA_FOTO[0];
        rgba[i + 1] = WARNA_TANPA_FOTO[1];
        rgba[i + 2] = WARNA_TANPA_FOTO[2];
      }
      rgba[i + 3] = 255;
    }

    const { ke, tinggiMin, tinggiKali } = proyeksiMiring(titik, rts, [rentang.zMin, rentang.zMax]);
    const sel = poligonRelief(h, rgba, n, lantai, ke, Math.min(Math.max(tinggiKali, 2), 4));

    const KALI = 3;
    const c = document.createElement("canvas");
    c.width = MIRING_W * KALI;
    c.height = MIRING_H * KALI;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("Kanvas 2D tidak tersedia");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.scale(KALI, KALI);
    ctx.lineJoin = "round";
    const poligon = (t: ArrayLike<number>) => {
      ctx.beginPath();
      ctx.moveTo(t[0], t[1]);
      for (let i = 2; i < t.length; i += 2) ctx.lineTo(t[i], t[i + 1]);
      ctx.closePath();
    };
    // Lantai datar di bawah bagian tanpa data tinggi.
    const sudutLantai = [
      ke(lantai.minE, lantai.minN, tinggiMin),
      ke(lantai.maxE, lantai.minN, tinggiMin),
      ke(lantai.maxE, lantai.maxN, tinggiMin),
      ke(lantai.minE, lantai.maxN, tinggiMin),
    ].flatMap((p) => [p.x, p.y]);
    poligon(sudutLantai);
    ctx.fillStyle = "#f4f6f8";
    ctx.fill();
    ctx.strokeStyle = "#cfd6de";
    ctx.lineWidth = 0.8;
    ctx.stroke();
    // Sel relief; garis tepi selebar sepertiga titik dengan warna yang sama
    // menutup celah rambut antar-sel akibat antialias.
    ctx.lineWidth = 0.35;
    for (const p of sel) {
      const w = `rgb(${p.warna[0]},${p.warna[1]},${p.warna[2]})`;
      poligon(p.titik);
      ctx.fillStyle = w;
      ctx.strokeStyle = w;
      ctx.fill();
      ctx.stroke();
    }
    // Dinding tanah di tepi barat dan selatan (yang menghadap kamera), dari
    // permukaan turun ke lantai, supaya relief terbaca sebagai balok tanah.
    const m = n + 1;
    const s = bentang / n;
    const dinding = (warna: string, ambil: (i: number) => { e: number; n: number; h: number }) => {
      ctx.fillStyle = warna;
      ctx.strokeStyle = warna;
      for (let i = 0; i < n; i++) {
        const a = ambil(i), b = ambil(i + 1);
        if (Number.isNaN(a.h) || Number.isNaN(b.h)) continue;
        const p = [ke(a.e, a.n, a.h), ke(b.e, b.n, b.h), ke(b.e, b.n, tinggiMin), ke(a.e, a.n, tinggiMin)];
        poligon(p.flatMap((q) => [q.x, q.y]));
        ctx.fill();
        ctx.stroke();
      }
    };
    dinding("#a8977a", (i) => ({ e: lantai.minE, n: lantai.maxN - i * s, h: h[i * m] }));
    dinding("#8c7c62", (i) => ({ e: lantai.minE + i * s, n: lantai.minN, h: h[n * m + i] }));
    return { href: c.toDataURL("image/jpeg", 0.88), zMin: rentang.zMin, zMax: rentang.zMax };
  } catch (e) {
    console.warn("[gambarReliefMiring]", e);
    return null;
  }
}

export async function buatPdfLaporan(
  lap: LaporanPemantauan,
  logo: string | null,
  ortofoto: OrtofotoDenah | null = null,
  relief: ReliefMiring | null = null
): Promise<Blob> {
  const [modPdf, modFont] = await Promise.all([import("pdfmake/build/pdfmake"), import("pdfmake/build/vfs_fonts")]);
  // Modul UMD: tergantung bundler isinya ada di `default` atau di modulnya sendiri.
  const pdfMake = (modPdf.default ?? modPdf) as typeof modPdf.default;
  const vfs = (modFont.default ?? modFont) as typeof modFont.default;
  pdfMake.addVirtualFileSystem(vfs);
  const dokumen = susunDokumenLaporan(lap, { logo, ortofoto, relief });
  return new Promise((resolve) => pdfMake.createPdf(dokumen).getBlob(resolve));
}

const bersih = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "");

/** "Laporan_Pemantauan_Kolam_BPP_1_4_01_12_2026_09_11.pdf". */
export function namaBerkasLaporan(namaSite: string, dari: string, sampai: string): string {
  const a = bersih(fmtWaktu(dari));
  if (dari === sampai) return `Laporan_Pemantauan_${bersih(namaSite)}_${a}.pdf`;
  return `Laporan_Pemantauan_${bersih(namaSite)}_${bersih(fmtTgl(dari))}_sd_${bersih(fmtTgl(sampai))}.pdf`;
}
