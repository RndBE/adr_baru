/*
 * ecwbasemap — ubah ortofoto ECW jadi aset base map Visualisasi 3D, dalam satu
 * langkah. Dipanggil server (src/lib/peta-3d-server.ts) saat admin mengunggah
 * ortofoto lewat Master Data → Peta 3D; resep manual lamanya (ecwdump + magick)
 * ada di README.md.
 *
 *   ecwbasemap info <in.ecw>
 *   ecwbasemap basemap <in.ecw> <out.jpg> <out-topeng.png> <lebar-maks>
 *
 * Keduanya mencetak baris key=value ke stdout. `basemap` juga mencetak kotak
 * batas UTM-nya (min_e/max_e/min_n/max_n) — dihitung dari header, bukan dari
 * mengira-ngira di atas peta. fOrigin* adalah sudut KIRI-ATAS sel kiri-atas.
 *
 * Tepi kosong ortofoto dicari dengan banjir-isi dari tepi gambar, bukan ambang
 * global: kompresi wavelet menyapu nilai 247–255 di tepi putih, sedangkan putih
 * terang di DALAM foto (jalan beton, atap) tidak boleh ikut hilang. Tepi hitam
 * juga dikenali — sebagian perangkat lunak drone mengisi tepinya dengan 0.
 *
 * Dua jebakan SDK (lihat README.md): nama fungsinya berawalan NCScbm, dan
 * NCSecwInit() wajib dipanggil lebih dulu.
 *
 * JPEG dan PNG ditulis lewat stb_image_write.h (domain publik), supaya biner ini
 * tidak butuh libjpeg/libpng di server.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "NCSECWClient.h"
#include "NCSErrors.h"
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"

/* Warna pengisi tepi kosong: cokelat netral, bukan hitam atau putih — JPEG
 * membuang bit paling banyak di batas berkontras tinggi. */
#define ISI_R 0x7a
#define ISI_G 0x6a
#define ISI_B 0x55

static int putih(const unsigned char *p) { return p[0] >= 242 && p[1] >= 242 && p[2] >= 242; }
static int hitam(const unsigned char *p) { return p[0] <= 13 && p[1] <= 13 && p[2] <= 13; }

static void cetak_info(NCSFileViewFileInfo *fi) {
    double cx = fi->fCellIncrementX, cy = fabs(fi->fCellIncrementY);
    printf("width=%u\n", (unsigned)fi->nSizeX);
    printf("height=%u\n", (unsigned)fi->nSizeY);
    printf("bands=%u\n", (unsigned)fi->nBands);
    printf("cell_units=%d\n", (int)fi->eCellSizeUnits);
    printf("cell_x=%.12f\n", fi->fCellIncrementX);
    printf("cell_y=%.12f\n", fi->fCellIncrementY);
    printf("origin_x=%.6f\n", fi->fOriginX);
    printf("origin_y=%.6f\n", fi->fOriginY);
    printf("datum=%s\n", fi->szDatum ? fi->szDatum : "");
    printf("projection=%s\n", fi->szProjection ? fi->szProjection : "");
    printf("min_e=%.4f\n", fi->fOriginX);
    printf("max_e=%.4f\n", fi->fOriginX + fi->nSizeX * cx);
    printf("max_n=%.4f\n", fi->fOriginY);
    printf("min_n=%.4f\n", fi->fOriginY - fi->nSizeY * cy);
}

int main(int argc, char **argv) {
    if (argc < 3) {
        fprintf(stderr, "pemakaian: ecwbasemap info <in.ecw> | basemap <in.ecw> <out.jpg> <out.png> <lebar-maks>\n");
        return 2;
    }
    const char *mode = argv[1];
    NCSecwInit();

    NCSFileView *view = NULL;
    NCSError e = NCScbmOpenFileView(argv[2], &view, NULL);
    if (e != NCS_SUCCESS) {
        fprintf(stderr, "berkas ECW tidak bisa dibuka: %s\n", NCSGetErrorText(e));
        return 1;
    }
    NCSFileViewFileInfo *fi = NULL;
    NCScbmGetViewFileInfo(view, &fi);
    cetak_info(fi);

    if (!strcmp(mode, "info")) {
        NCScbmCloseFileView(view);
        NCSecwShutdown();
        return 0;
    }
    if (strcmp(mode, "basemap") || argc < 6) {
        fprintf(stderr, "mode tidak dikenal atau argumen kurang\n");
        return 2;
    }

    unsigned maks = (unsigned)strtoul(argv[5], NULL, 10);
    if (maks < 16) maks = 2000;
    /* Lebar keluaran: lebar asli bila lebih kecil. Tinggi mengikuti rasio
     * METER, supaya piksel keluaran bujur sangkar di lapangan. */
    double lebarM = fi->nSizeX * fi->fCellIncrementX;
    double tinggiM = fi->nSizeY * fabs(fi->fCellIncrementY);
    unsigned ow = fi->nSizeX < maks ? fi->nSizeX : maks;
    unsigned oh = (unsigned)lround(ow * tinggiM / lebarM);
    if (oh < 2) oh = 2;
    if (oh > fi->nSizeY) oh = fi->nSizeY;

    UINT32 nb = fi->nBands < 3 ? fi->nBands : 3;
    UINT32 bandlist[3] = {0, 1, 2};
    e = NCScbmSetFileView(view, nb, bandlist, 0, 0, fi->nSizeX - 1, fi->nSizeY - 1, ow, oh);
    if (e != NCS_SUCCESS) {
        fprintf(stderr, "NCScbmSetFileView gagal: %s\n", NCSGetErrorText(e));
        return 1;
    }

    size_t n = (size_t)ow * oh;
    unsigned char *rgb = (unsigned char *)malloc(n * 3);
    unsigned char *b0 = (unsigned char *)malloc(ow);
    unsigned char *topeng = (unsigned char *)malloc(n);
    unsigned *antre = (unsigned *)malloc(n * sizeof(unsigned));
    if (!rgb || !b0 || !topeng || !antre) { fprintf(stderr, "memori tidak cukup\n"); return 1; }
    UINT8 *bands[1] = {b0};

    for (unsigned y = 0; y < oh; y++) {
        UINT8 *baris = rgb + (size_t)y * ow * 3;
        NCSEcwReadStatus st;
        if (nb >= 3) {
            st = NCScbmReadViewLineRGB(view, baris);
        } else {
            st = NCScbmReadViewLineBIL(view, bands);
            for (unsigned x = 0; x < ow; x++) baris[x * 3] = baris[x * 3 + 1] = baris[x * 3 + 2] = b0[x];
        }
        if (st != NCSECW_READ_OK) { fprintf(stderr, "baris %u gagal dibaca (status %d)\n", y, (int)st); return 1; }
    }
    NCScbmCloseFileView(view);

    /* Banjir-isi dari tepi: 255 = bergambar, 0 = kosong. Kelasnya (putih atau
     * hitam) ditentukan piksel benihnya, dan banjir hanya mengalir ke piksel
     * sekelas. */
    memset(topeng, 255, n);
    for (int kelas = 0; kelas < 2; kelas++) {
        int (*cocok)(const unsigned char *) = kelas == 0 ? putih : hitam;
        size_t kepala = 0, ekor = 0;
        for (unsigned x = 0; x < ow; x++) {
            unsigned a = x, b = (oh - 1) * ow + x;
            if (topeng[a] && cocok(rgb + a * 3)) { topeng[a] = 0; antre[ekor++] = a; }
            if (topeng[b] && cocok(rgb + (size_t)b * 3)) { topeng[b] = 0; antre[ekor++] = b; }
        }
        for (unsigned y = 0; y < oh; y++) {
            unsigned a = y * ow, b = y * ow + ow - 1;
            if (topeng[a] && cocok(rgb + (size_t)a * 3)) { topeng[a] = 0; antre[ekor++] = a; }
            if (topeng[b] && cocok(rgb + (size_t)b * 3)) { topeng[b] = 0; antre[ekor++] = b; }
        }
        while (kepala < ekor) {
            unsigned i = antre[kepala++], x = i % ow, y = i / ow;
            unsigned t[4]; int k = 0;
            if (x > 0) t[k++] = i - 1;
            if (x + 1 < ow) t[k++] = i + 1;
            if (y > 0) t[k++] = i - ow;
            if (y + 1 < oh) t[k++] = i + ow;
            for (int j = 0; j < k; j++) {
                if (topeng[t[j]] && cocok(rgb + (size_t)t[j] * 3)) { topeng[t[j]] = 0; antre[ekor++] = t[j]; }
            }
        }
    }

    size_t bergambar = 0;
    for (size_t i = 0; i < n; i++) {
        if (topeng[i]) { bergambar++; continue; }
        rgb[i * 3] = ISI_R; rgb[i * 3 + 1] = ISI_G; rgb[i * 3 + 2] = ISI_B;
    }
    if (!stbi_write_jpg(argv[3], (int)ow, (int)oh, 3, rgb, 78)) { fprintf(stderr, "JPEG gagal ditulis\n"); return 1; }
    if (!stbi_write_png(argv[4], (int)ow, (int)oh, 1, topeng, (int)ow)) { fprintf(stderr, "PNG gagal ditulis\n"); return 1; }

    printf("out_width=%u\n", ow);
    printf("out_height=%u\n", oh);
    printf("bergambar_persen=%.1f\n", 100.0 * bergambar / n);
    NCSecwShutdown();
    return 0;
}
