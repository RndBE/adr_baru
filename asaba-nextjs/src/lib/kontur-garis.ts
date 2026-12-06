/**
 * Garis kontur dari DEM Peta 3D, untuk denah dan tampak 3D di laporan PDF.
 *
 * DEM-nya PNG abu-abu + alfa hasil kontur-dem.ts: 0–255 dipetakan linier dari
 * demMinZ..demMaxZ, alfa 0 = tidak ada data tinggi. Kotaknya sama dengan kotak
 * ortofoto (t_site.basemap_*), sel (i, j) berpusat di
 * (minE + (i + ½)·selE, maxN − (j + ½)·selN).
 *
 * Langkahnya: potong DEM ke sekitar prisma, haluskan 3×3 (abu 8-bit membuat
 * kontur bertangga, ±0,17 m per anak tangga untuk 0–43,6 m), marching squares
 * per tingkat, sambung ruas jadi polyline, sederhanakan (Douglas–Peucker),
 * buang lingkaran kecil yang hanya bintik derau.
 */

export interface GarisKontur {
  /** Tinggi garis, meter. */
  z: number;
  /** Garis tebal: kelipatan `interval × UTAMA_TIAP`. */
  utama: boolean;
  /** [E, N] dalam meter UTM, dibulatkan 0,1 m. */
  titik: Array<[number, number]>;
}

export interface KonturLaporan {
  interval: number;
  utamaTiap: number;
  garis: GarisKontur[];
}

export interface KotakEn {
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
}

/** Garis tebal tiap sekian interval. */
export const UTAMA_TIAP = 5;

/** Interval rapi terkecil yang menghasilkan paling banyak `maksTingkat` garis. */
export function pilihInterval(rentangZ: number, maksTingkat = 25): number {
  for (const c of [0.5, 1, 2, 5, 10, 20, 50]) if (rentangZ / c <= maksTingkat) return c;
  return 100;
}

/**
 * Marching squares satu tingkat pada grid `z` (NaN = kosong). Hasilnya polyline
 * dalam koordinat grid (pusat sel = bilangan bulat). Sel yang salah satu
 * sudutnya kosong dilewati, jadi garis berhenti di tepi data.
 */
export function garisTingkat(z: Float64Array, lebar: number, tinggi: number, tingkat: number): Array<Array<[number, number]>> {
  // Kunci tepi: tepi datar (i,j)–(i+1,j) = 2·(j·lebar+i), tepi tegak (i,j)–(i,j+1) = 2·(j·lebar+i)+1.
  const titik = new Map<number, [number, number]>();
  const ruas: Array<[number, number]> = [];
  const potong = (k: number, i0: number, j0: number, v0: number, i1: number, j1: number, v1: number) => {
    if (!titik.has(k)) {
      const t = v1 === v0 ? 0.5 : (tingkat - v0) / (v1 - v0);
      titik.set(k, [i0 + (i1 - i0) * t, j0 + (j1 - j0) * t]);
    }
    return k;
  };
  for (let j = 0; j < tinggi - 1; j++) {
    for (let i = 0; i < lebar - 1; i++) {
      const a = z[j * lebar + i], b = z[j * lebar + i + 1];
      const c = z[(j + 1) * lebar + i + 1], d = z[(j + 1) * lebar + i];
      if (Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(c) || Number.isNaN(d)) continue;
      const idx = (a >= tingkat ? 8 : 0) | (b >= tingkat ? 4 : 0) | (c >= tingkat ? 2 : 0) | (d >= tingkat ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const atas = () => potong(2 * (j * lebar + i), i, j, a, i + 1, j, b);
      const bawah = () => potong(2 * ((j + 1) * lebar + i), i, j + 1, d, i + 1, j + 1, c);
      const kiri = () => potong(2 * (j * lebar + i) + 1, i, j, a, i, j + 1, d);
      const kanan = () => potong(2 * (j * lebar + i + 1) + 1, i + 1, j, b, i + 1, j + 1, c);
      const tengahTinggi = (a + b + c + d) / 4 >= tingkat;
      switch (idx) {
        case 1: case 14: ruas.push([kiri(), bawah()]); break;
        case 2: case 13: ruas.push([bawah(), kanan()]); break;
        case 3: case 12: ruas.push([kiri(), kanan()]); break;
        case 4: case 11: ruas.push([atas(), kanan()]); break;
        case 6: case 9: ruas.push([atas(), bawah()]); break;
        case 7: case 8: ruas.push([kiri(), atas()]); break;
        case 5: // a dan c rendah, b dan d tinggi
          if (tengahTinggi) { ruas.push([kiri(), atas()]); ruas.push([bawah(), kanan()]); }
          else { ruas.push([kiri(), bawah()]); ruas.push([atas(), kanan()]); }
          break;
        case 10: // a dan c tinggi, b dan d rendah
          if (tengahTinggi) { ruas.push([atas(), kanan()]); ruas.push([kiri(), bawah()]); }
          else { ruas.push([kiri(), atas()]); ruas.push([bawah(), kanan()]); }
          break;
      }
    }
  }

  // Sambung ruas yang berbagi tepi. Tiap tepi dipakai paling banyak dua ruas.
  const diTepi = new Map<number, number[]>();
  ruas.forEach(([p, q], n) => {
    for (const k of [p, q]) {
      const l = diTepi.get(k);
      if (l) l.push(n);
      else diTepi.set(k, [n]);
    }
  });
  const dipakai = new Uint8Array(ruas.length);
  const lanjut = (dari: number, ujung: number): number[] => {
    const hasil: number[] = [];
    let k = ujung;
    let n = dari;
    for (;;) {
      const berikut = diTepi.get(k)?.find((m) => m !== n && !dipakai[m]);
      if (berikut === undefined) break;
      dipakai[berikut] = 1;
      k = ruas[berikut][0] === k ? ruas[berikut][1] : ruas[berikut][0];
      hasil.push(k);
      n = berikut;
    }
    return hasil;
  };
  const garis: Array<Array<[number, number]>> = [];
  for (let n = 0; n < ruas.length; n++) {
    if (dipakai[n]) continue;
    dipakai[n] = 1;
    const maju = lanjut(n, ruas[n][1]);
    const mundur = lanjut(n, ruas[n][0]);
    const kunci = [...mundur.reverse(), ruas[n][0], ruas[n][1], ...maju];
    garis.push(kunci.map((k) => titik.get(k)!));
  }
  return garis;
}

/** Douglas–Peucker; titik awal dan akhir selalu tinggal. */
export function sederhanakan(titik: Array<[number, number]>, toleransi: number): Array<[number, number]> {
  if (titik.length <= 2) return titik.slice();
  const simpan = new Uint8Array(titik.length);
  simpan[0] = simpan[titik.length - 1] = 1;
  const tumpuk: Array<[number, number]> = [[0, titik.length - 1]];
  const t2 = toleransi * toleransi;
  while (tumpuk.length) {
    const [i0, i1] = tumpuk.pop()!;
    const [x0, y0] = titik[i0];
    const [x1, y1] = titik[i1];
    const dx = x1 - x0, dy = y1 - y0;
    const L2 = dx * dx + dy * dy;
    let terjauh = -1, jarak2 = t2;
    for (let i = i0 + 1; i < i1; i++) {
      const [x, y] = titik[i];
      let d2: number;
      if (L2 === 0) d2 = (x - x0) ** 2 + (y - y0) ** 2;
      else {
        const u = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / L2));
        d2 = (x - x0 - u * dx) ** 2 + (y - y0 - u * dy) ** 2;
      }
      if (d2 > jarak2) { jarak2 = d2; terjauh = i; }
    }
    if (terjauh >= 0) {
      simpan[terjauh] = 1;
      tumpuk.push([i0, terjauh], [terjauh, i1]);
    }
  }
  return titik.filter((_, i) => simpan[i]);
}

const panjang = (t: Array<[number, number]>) => {
  let s = 0;
  for (let i = 1; i < t.length; i++) s += Math.hypot(t[i][0] - t[i - 1][0], t[i][1] - t[i - 1][1]);
  return s;
};

/**
 * Kontur DEM di dalam `area` (meter UTM). `abu`/`alfa` = isi PNG (bacaPngAbuAlfa),
 * `kotak` = kotak DEM. Null bila area tidak bersinggungan dengan data tinggi.
 */
export function konturDariDem(
  dem: { lebar: number; tinggi: number; abu: Uint8Array; alfa: Uint8Array },
  kotak: KotakEn,
  minZ: number,
  maxZ: number,
  area: KotakEn
): KonturLaporan | null {
  const { lebar: W, tinggi: H } = dem;
  const selE = (kotak.maxE - kotak.minE) / W;
  const selN = (kotak.maxN - kotak.minN) / H;
  const i0 = Math.max(0, Math.floor((area.minE - kotak.minE) / selE) - 1);
  const i1 = Math.min(W - 1, Math.ceil((area.maxE - kotak.minE) / selE) + 1);
  const j0 = Math.max(0, Math.floor((kotak.maxN - area.maxN) / selN) - 1);
  const j1 = Math.min(H - 1, Math.ceil((kotak.maxN - area.minN) / selN) + 1);
  const w = i1 - i0 + 1, h = j1 - j0 + 1;
  if (w < 3 || h < 3) return null;

  const skalaZ = (maxZ - minZ) / 255;
  const mentah = new Float64Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const p = (j + j0) * W + (i + i0);
      mentah[j * w + i] = dem.alfa[p] > 0 ? minZ + dem.abu[p] * skalaZ : Number.NaN;
    }
  }
  // Haluskan 3×3, hanya dari tetangga yang berdata.
  const z = new Float64Array(w * h);
  let zMin = Infinity, zMaks = -Infinity;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (Number.isNaN(mentah[j * w + i])) { z[j * w + i] = Number.NaN; continue; }
      let s = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const x = i + di, y = j + dj;
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const v = mentah[y * w + x];
          if (!Number.isNaN(v)) { s += v; n++; }
        }
      }
      const v = s / n;
      z[j * w + i] = v;
      if (v < zMin) zMin = v;
      if (v > zMaks) zMaks = v;
    }
  }
  if (!(zMaks > zMin)) return null;

  const interval = pilihInterval(zMaks - zMin);
  const keUtm = ([x, y]: [number, number]): [number, number] => [
    Math.round((kotak.minE + (x + i0 + 0.5) * selE) * 10) / 10,
    Math.round((kotak.maxN - (y + j0 + 0.5) * selN) * 10) / 10,
  ];
  const sel = Math.max(selE, selN);
  const garis: GarisKontur[] = [];
  for (let t = Math.ceil(zMin / interval) * interval; t <= zMaks; t += interval) {
    const tingkat = Math.round(t * 1000) / 1000;
    const utama = Math.abs(tingkat / (interval * UTAMA_TIAP) - Math.round(tingkat / (interval * UTAMA_TIAP))) < 1e-6;
    for (const g of garisTingkat(z, w, h, tingkat)) {
      const tutup = Math.hypot(g[0][0] - g[g.length - 1][0], g[0][1] - g[g.length - 1][1]) < 1e-6;
      // Lingkaran kecil (keliling < 12 sel, ±45 m) = bintik derau, bukan bentuk medan.
      if (g.length < 3 || (tutup && panjang(g) < 12)) continue;
      const titik = sederhanakan(g, 0.45).map(keUtm);
      if (titik.length >= 2 && panjang(titik) >= sel * 2) garis.push({ z: tingkat, utama, titik });
    }
  }
  return { interval, utamaTiap: UTAMA_TIAP, garis };
}

/**
 * Potong polyline ke persegi (Liang–Barsky per ruas). Bagian yang keluar
 * memutus garis, jadi hasilnya bisa beberapa potongan.
 */
export function potongKeKotak(titik: Array<[number, number]>, k: KotakEn): Array<Array<[number, number]>> {
  const hasil: Array<Array<[number, number]>> = [];
  let kini: Array<[number, number]> = [];
  const sama = (p: [number, number], q: [number, number]) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
  for (let i = 1; i < titik.length; i++) {
    const [x0, y0] = titik[i - 1];
    const [x1, y1] = titik[i];
    const dx = x1 - x0, dy = y1 - y0;
    let t0 = 0, t1 = 1, masuk = true;
    for (const [p, q] of [[-dx, x0 - k.minE], [dx, k.maxE - x0], [-dy, y0 - k.minN], [dy, k.maxN - y0]] as const) {
      if (p === 0) { if (q < 0) { masuk = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { masuk = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { masuk = false; break; } if (r < t1) t1 = r; }
    }
    if (!masuk) {
      if (kini.length >= 2) hasil.push(kini);
      kini = [];
      continue;
    }
    const a: [number, number] = [x0 + dx * t0, y0 + dy * t0];
    const b: [number, number] = [x0 + dx * t1, y0 + dy * t1];
    if (kini.length && !sama(kini[kini.length - 1], a)) {
      if (kini.length >= 2) hasil.push(kini);
      kini = [];
    }
    if (!kini.length) kini.push(a);
    kini.push(b);
    if (t1 < 1) {
      if (kini.length >= 2) hasil.push(kini);
      kini = [];
    }
  }
  if (kini.length >= 2) hasil.push(kini);
  return hasil;
}
