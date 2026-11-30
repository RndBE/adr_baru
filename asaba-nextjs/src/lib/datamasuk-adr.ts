/**
 * Pemrosesan data masuk ADR, dipakai bersama dua pintu masuk:
 *
 *   POST /api/datamasuk/adr       format lama (form/JSON datar) langsung dari bridge MQTT
 *   POST /api/datamasuk/adr-json  format Beacon yang diteruskan Integration be-stesy.cloud
 *
 * Isinya dipindahkan apa adanya dari route `adr` supaya kedua pintu menulis
 * `rts`, `temp_rts`, sesi, prisma, dan siaran MQTT dengan logika yang persis
 * sama. Pintu masuk hanya bertugas mengubah request menjadi PayloadMap datar
 * (id_alat, tanggal, jam, sensor1..sensor25, sn).
 */
import { NextResponse, after } from "next/server";
import { waktuDbLokal, waktuMsLokal } from "@/components/monitoring/format";
import { prisma } from "@/lib/prisma";
import { publishMqtt } from "@/lib/mqtt";
import { getSite, offsetLogger } from "@/lib/sites";
import { bacaSudut, sudutKosong, perbaikiTembakan, tulisKoordinat } from "@/lib/koreksi-azimut";
import { jenisKiriman, pilihSudut } from "@/lib/kiriman-adr";
import { buatSesiKontrol, sesiTerakhirLogger, sesiUntukSiklus } from "@/lib/log-kontrol";
import { awalSiklus, langkahKontrol, paketTerlambat, putaranBaru } from "@/lib/sesi-kontrol";
import { evaluasiBilaSesiLengkap, evaluasiSiklus } from "@/lib/evaluasi-siklus";
import { sensorBerisiTeksObjek } from "@/lib/payload-sensor";

export type PayloadMap = Record<string, string>;

async function getWaktu(payload: PayloadMap, idLogger: string): Promise<string> {
  if (payload.waktu) {
    return payload.waktu;
  }

  if (payload.tanggal && payload.jam) {
    return `${payload.tanggal} ${payload.jam}`.trim();
  }

  // Jam server dipakai HANYA kalau logger tidak menyertakan waktunya sendiri.
  // Lewat waktuDbLokal supaya hasilnya tetap jam dinding walau zona proses lain
  // — getHours() dulu diam-diam ikut zona sistem.
  //
  // Zonanya zona LOGGER, bukan WIB mati: baris cadangan ini masuk ke kolom yang
  // sama dengan cap waktu kiriman alat, dan dua jam berbeda di satu kolom
  // membuat selisih waktu apa pun di atasnya tidak bisa dipercaya.
  //
  // offsetLogger() baru dipanggil di sini, sesudah dua cabang di atas gagal,
  // supaya payload normal tidak membayar satu kueri.
  return waktuDbLokal(new Date(), await offsetLogger(idLogger));
}

// Sensor yang kolom-nya FLOAT di MySQL — tidak boleh string kosong.
//
// Batasnya di sensor14: sensor1–sensor13 varchar (nama target, sudut DMS,
// koordinat), sensor14–sensor25 float. Lihat model Rts/TempRts di
// prisma/schema.prisma.
//
// Daftar ini sebelumnya berhenti di 19, padahal payload boleh tidak memuat
// sensor20–sensor25 sama sekali — termasuk tilt yang tidak terbaca. Slot yang
// hilang jadi "" dan MySQL menolaknya di kolom float.
const NUMERIC_SENSORS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25,
]);

function buildSensorPayload(payload: PayloadMap) {
  const data: Record<string, string | number> = {};

  for (let i = 1; i <= 25; i += 1) {
    const val = payload[`sensor${i}`];
    if (NUMERIC_SENSORS.has(i)) {
      // Kolom float: pakai 0 jika tidak ada atau kosong
      data[`sensor${i}`] = (val !== undefined && val !== "") ? val : "0";
    } else {
      // Kolom varchar/text: pakai string kosong jika tidak ada
      data[`sensor${i}`] = val ?? "";
    }
  }

  return data;
}

function buildInsertStatement(table: string, data: PayloadMap) {
  const columns = Object.keys(data);
  const values = Object.values(data);
  const placeholders = columns.map(() => "?").join(", ");
  const sql = `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${placeholders})`;

  return { sql, values };
}

function buildUpdateStatement(
  table: string,
  data: PayloadMap,
  whereColumn: string,
  whereValue: string
) {
  const columns = Object.keys(data);
  const values = Object.values(data);
  const assignments = columns.map((column) => `${column} = ?`).join(", ");
  const sql = `UPDATE ${table} SET ${assignments} WHERE ${whereColumn} = ?`;

  return { sql, values: [...values, whereValue] };
}

/**
 * Port of CI3 Datamasuk::add_adr().
 *
 * `sumber` hanya label log ("adr" atau "adr-json") supaya kiriman dari dua
 * pintu masuk bisa dibedakan di log pm2.
 */
export async function prosesDataMasukAdr(
  payload: PayloadMap,
  sumber: string
): Promise<NextResponse> {
  try {
    const idAlat = payload.id_alat;

    if (!idAlat) {
      return NextResponse.json(
        { success: false, error: "id_alat is required" },
        { status: 400 }
      );
    }

    // Pengirim yang mengubah objek sensor menjadi teks ("map[nama:… nilai:…]")
    // menimpa baris `temp_rts` data asli dengan sampah. Lihat lib/payload-sensor.ts.
    // Dicek sebelum getWaktu, yang bisa menyentuh database.
    const sensorRusak = sensorBerisiTeksObjek(payload);
    if (sensorRusak) {
      console.warn(`[datamasuk/${sumber}] payload ditolak: ${sensorRusak} berisi teks objek (id_alat ${idAlat})`);
      return NextResponse.json(
        {
          success: false,
          error: `${sensorRusak} berisi teks objek, bukan nilai sensor. Kirim nilainya saja.`,
        },
        { status: 422 }
      );
    }

    const waktu = await getWaktu(payload, idAlat);
    const sensorData = buildSensorPayload(payload);
    // Tembakan, tembakan gagal (SD 0), atau bukan tembakan (ID "0": laporan
    // menit). Lihat kiriman-adr.ts — firmware BL1100-v2.9.1 tidak lagi
    // mengulang tembakan di laporan menit.
    const jenis = jenisKiriman(sensorData.sensor1, sensorData.sensor7);
    let idLog = "";
    let mqttPrismaSent = false;
    let mqttKontrolSent = false;
    const mqttPrismaTopic = `Logger_${idAlat}`;
    const mqttKontrolTopic = "kontrol-asaba";

    // DEBUG: log apa yang diterima dari logger
    console.log(`[datamasuk/${sumber}] payload.id_alat:`, idAlat);
    console.log(`[datamasuk/${sumber}] payload.tanggal:`, payload.tanggal);
    console.log(`[datamasuk/${sumber}] payload.jam:`, payload.jam);
    console.log(`[datamasuk/${sumber}] payload.waktu (raw):`, payload.waktu);
    console.log(`[datamasuk/${sumber}] waktu (computed):`, waktu);

    // ── Sesi running ────────────────────────────────────────────────────────
    //
    // Dikerjakan SEBELUM apa pun yang menyentuh `rts` atau `temp_rts`, karena
    // dua hal di bawah bergantung padanya:
    //
    //   1. `id_kontrol` tiap baris `rts` harus menunjuk sesi siklus INI.
    //   2. Tepi naik sensor16 dibaca dari `temp_rts`, dan tabel itu ditimpa
    //      payload ini beberapa baris lagi.
    //
    // Sebelumnya tidak ada langkah ini sama sekali: sesi hanya lahir dari
    // tombol Mulai, dan tiap payload ditempelkan ke sesi TERAKHIR logger apa
    // pun keadaannya. Siklus yang dijalankan jadwal AutoTracking berjalan
    // langsung di firmware tanpa melewati aplikasi, jadi hasilnya menumpuk di
    // sesi lama yang sudah selesai — sesi 101109 dibuka 21-11-2025 dan masih
    // menerima baris bertanggal 26-08-2026. Di riwayat running tidak ada satu
    // pun sesi baru sejak 2025, padahal pengukurannya jalan terus.
    const rtsSebelumnya = await prisma.$queryRaw<Array<{ sensor16: number | string | null; waktu: string | Date | null }>>`
      SELECT sensor16, waktu FROM temp_rts WHERE code_logger = ${idAlat} LIMIT 1
    `;

    // Paket yang jamnya lebih tua dari paket terakhir logger ini tiba terlambat:
    // disimpan di rts, tetapi tidak menentukan awal/akhir running dan tidak
    // menimpa temp_rts. Lihat paketTerlambat().
    const terlambat = paketTerlambat(waktuMsLokal(waktu), waktuMsLokal(rtsSebelumnya[0]?.waktu));
    if (terlambat) {
      console.warn(
        `[datamasuk/${sumber}] ${idAlat}: paket ${waktu} (sensor1 ${sensorData.sensor1}, sensor16 ${sensorData.sensor16}) ` +
          `lebih tua dari paket terakhir — disimpan, tidak dipakai untuk awal/akhir running`
      );
    }

    // Payload yang TIDAK menyebut sensor16 tidak dipakai menyimpulkan apa pun.
    // buildSensorPayload mengisi medan float yang hilang dengan "0" supaya
    // MySQL menerimanya, dan nol itu tidak bisa dibedakan dari "instrumen
    // berhenti" — dibaca sebagai berhenti, ia akan memecah satu siklus yang
    // sedang berjalan menjadi dua sesi begitu payload berikutnya menyebut 1
    // lagi. Keadaan sebelumnya dibiarkan berlaku sampai ada laporan sungguhan.
    const sensor16Dilaporkan =
      !terlambat && payload.sensor16 !== undefined && payload.sensor16 !== "";
    const siklusMulai =
      sensor16Dilaporkan && awalSiklus(sensorData.sensor16, rtsSebelumnya[0]?.sensor16);

    let sesi: { idLog: string; site: string | null } | null = siklusMulai
      ? await sesiUntukSiklus({ idLogger: idAlat, waktuDb: waktu })
      : await sesiTerakhirLogger(idAlat);

    // ── Putaran menyambung ──────────────────────────────────────────────────
    //
    // RTS yang jadwalnya tidak lebih panjang dari satu putaran langsung mulai
    // lagi dari slot awal, dan sensor16 tidak pernah turun. Tanpa langkah ini
    // seluruh putaran menumpuk di satu sesi yang tidak pernah berakhir, dan
    // alarm tidak pernah dinilai lagi (29 Nov 2026, sesi 155122). Aturannya di
    // putaranBaru(). Sesi lama dinilai sekarang — tepi turun sensor16 yang
    // biasanya menilainya tidak akan datang.
    if (
      !siklusMulai &&
      sesi &&
      jenis !== "bukan-tembakan" &&
      sensor16Dilaporkan &&
      sensorData.sensor16 === "1"
    ) {
      const slot = String(sensorData.sensor1 ?? "").trim();
      const tembakanSesi = await prisma.$queryRaw<Array<{ sensor1: string | null }>>`
        SELECT sensor1 FROM rts
        WHERE id_kontrol = ${sesi.idLog} AND sensor1 NOT IN ('0', '')
        ORDER BY id ASC
      `;
      const slotSesi = tembakanSesi.map((r) => String(r.sensor1 ?? ""));
      if (putaranBaru(slot, slotSesi)) {
        const lama = sesi;
        sesi = await buatSesiKontrol({ idLogger: idAlat, site: lama.site, waktuDb: waktu, asal: "logger" });
        console.log(
          `[datamasuk/${sumber}] ${idAlat}: putaran baru tanpa sensor16 turun ` +
            `(${slot} sesudah ${slotSesi[slotSesi.length - 1]}) — sesi ${lama.idLog} ditutup, sesi ${sesi.idLog} dibuka`
        );
        after(() => evaluasiSiklus({ site: lama.site, idLog: lama.idLog, waktuDb: waktu }));
      }
    }

    // Site sesi yang sedang berjalan. Dipakai untuk membatasi update prisma —
    // `id_prisma` cuma nomor slot RTS yang dipakai ulang tiap site, jadi
    // meng-update berdasarkan id_prisma saja akan menimpa baris milik site lain.
    const siteAktif = sesi?.site ?? null;
    idLog = sesi?.idLog ?? "";

    // ── Perbaikan koordinat ─────────────────────────────────────────────────
    //
    // Koordinat kiriman logger untuk kolam_bpp lahir dari HA dan VA yang salah
    // satuan — keduanya gon, dipakai seolah derajat — dan HA-nya juga salah
    // tanda. Akibatnya prisma mendarat di sisi yang salah dari alat (sampai
    // 1.824 m), jaraknya 0,7-2% terlalu pendek, dan elevasinya ngawur: DF_7
    // dilaporkan di −176,7 m padahal seluruh area ini berada di 11-43 m.
    // Alatnya tidak bisa diperbaiki di lapangan. Lihat src/lib/koreksi-azimut.ts.
    //
    // E/N/Z disusun ULANG dari HA/VA/SD, bukan ditambal dari koordinat kiriman
    // alat — koordinat itu memuat kesalahan yang justru sedang dibetulkan.
    //
    // Dikerjakan DI SINI, tepat sesudah site diketahui dan sebelum apa pun
    // memakai sensor8/9/10 — temp_prisma, siaran MQTT, `rts`, dan `temp_rts`
    // semuanya di bawah. Mengoreksinya belakangan berarti sebagian tabel
    // menyimpan angka lama dan sebagian angka baru.
    //
    // Site tanpa parameter koreksi lewat tanpa tersentuh, begitu juga tembakan
    // gagal yang sudut atau jaraknya nol.
    if (siteAktif && jenis === "tembakan") {
      const cfg = await getSite(siteAktif);
      if (cfg.koreksiAzimut && cfg.rts) {
        // Sebagian kiriman adalah SALINAN tembakan yang sama tanpa membawa
        // sudutnya: jarak miringnya sah tapi sensor5/sensor6 berisi "0".
        // Sekitar 3% baris kolam_bpp berbentuk begitu. Sudutnya dipinjam dari
        // baris saudara yang sudah masuk lebih dulu di sesi dan slot prisma
        // yang sama. Query tambahan ini hanya jalan pada kiriman tanpa sudut.
        // Sudut desimal ADR.HA_des / ADR.VA_des (gon) lebih dulu; teks HA/VA
        // cadangan untuk firmware lama. Lihat kiriman-adr.ts.
        const pHa = pilihSudut(sensorData.sensor5, payload.ha_des, bacaSudut);
        const pVa = pilihSudut(sensorData.sensor6, payload.va_des, bacaSudut);
        if (pHa.beda !== null || pVa.beda !== null) {
          console.warn(
            `[datamasuk/${sumber}] ${idAlat} ${sensorData.sensor1}: teks sudut beda dari desimal ` +
              `(HA ${sensorData.sensor5} vs ${payload.ha_des}, VA ${sensorData.sensor6} vs ${payload.va_des}) — desimal dipakai`
          );
        }
        let ha: unknown = pHa.nilai;
        let va: unknown = pVa.nilai;
        if ((sudutKosong(ha) || sudutKosong(va)) && idLog && sensorData.sensor1) {
          const saudara = await prisma.$queryRaw<Array<{ sensor5: string; sensor6: string }>>`
            SELECT sensor5, sensor6 FROM rts
            WHERE id_kontrol = ${idLog}
              AND sensor1 = ${String(sensorData.sensor1)}
              AND sensor5 NOT IN ('0', '000,00,00', '')
              AND sensor6 NOT IN ('0', '000,00,00', '')
            ORDER BY id DESC LIMIT 1
          `;
          if (saudara[0]) {
            if (sudutKosong(ha)) ha = saudara[0].sensor5;
            if (sudutKosong(va)) va = saudara[0].sensor6;
          }
        }

        const baru = perbaikiTembakan(ha, va, sensorData.sensor7, {
          faktorDerajat: cfg.koreksiAzimut.faktorDerajat,
          orientasiDeg: cfg.koreksiAzimut.orientasiDeg,
          tinggiAlat: cfg.koreksiAzimut.tinggiAlat,
          stasiunE: cfg.rts.E,
          stasiunN: cfg.rts.N,
          stasiunZ: cfg.rts.Z,
        });
        if (baru) {
          sensorData.sensor8 = tulisKoordinat(baru.E);
          sensorData.sensor9 = tulisKoordinat(baru.N);
          sensorData.sensor10 = tulisKoordinat(baru.Z);
        }
      }
    }

    // Target gagal (SD 0) tidak boleh membawa koordinat: seluruh pembaca
    // (penilaian, deformasi, 3D) mengenali gagal dari N/E/Z nol. Firmware yang
    // berhenti mengirim E/N/Z (MAP_DATA s8-s10 "none") meninggalkan slot
    // kosong; kosong juga dibakukan jadi "0".
    for (const k of ["sensor8", "sensor9", "sensor10"] as const) {
      if (jenis === "gagal" || String(sensorData[k] ?? "").trim() === "") sensorData[k] = "0";
    }

    // Laporan menit (ID "0") bukan tembakan: tidak menyentuh prisma maupun sesi.
    if (jenis !== "bukan-tembakan") {
      if (idLog) {
        await prisma.$executeRaw`
          UPDATE log_kontrol
          SET prisma = ${sensorData.sensor1}
          WHERE id_log = ${idLog}
        `;
      }

      const prismaUpdate: PayloadMap = {
        id_prisma: String(sensorData.sensor1),
        waktu,
        N1: String(sensorData.sensor8),
        E1: String(sensorData.sensor9),
        Z1: String(sensorData.sensor10),
        N0: String(sensorData.sensor11),
        E0: String(sensorData.sensor12),
        Z0: String(sensorData.sensor13),
        status_get: "1",
      };

      const tempPrismaUpdate = buildUpdateStatement(
        "temp_prisma",
        prismaUpdate,
        "id_prisma",
        String(sensorData.sensor1)
      );

      if (siteAktif) {
        // Batasi ke site sesi berjalan.
        await prisma.$executeRawUnsafe(
          `${tempPrismaUpdate.sql} AND site = ?`,
          ...tempPrismaUpdate.values,
          siteAktif
        );
        // `sensor3` = nama titik. PROTOKOL_MQTT_ADR revisi 6 bagian F
        // menyebutnya "konstanta prisma" — itu keliru, sudah dikonfirmasi ke
        // sisi firmware, dan data historis di `rts` juga berisi nama (`TS_1`,
        // `TS_2`). Jangan diikutkan ke dokumen: kalau slot ini dianggap
        // konstanta, setiap payload masuk akan menimpa `nama_prisma` seluruh
        // prisma dengan angka seperti "-30".
        await prisma.$executeRaw`
          UPDATE t_prisma
          SET nama_prisma = ${sensorData.sensor3}
          WHERE id_prisma = ${sensorData.sensor1} AND site = ${siteAktif}
        `;
      } else {
        // Tidak ada sesi aktif untuk logger ini — tanpa site, update apa pun
        // berisiko mengenai baris site yang salah. Lewati dan catat.
        console.warn(
          `[datamasuk/${sumber}] Tidak ada sesi log_kontrol untuk logger ${idAlat}; ` +
            `update prisma "${sensorData.sensor1}" dilewati agar tidak menimpa site lain.`
        );
      }

      mqttPrismaSent = await publishMqtt(mqttPrismaTopic, prismaUpdate);
    }

    const rtsPayload: PayloadMap = {
      code_logger: idAlat,
      id_kontrol: idLog,
      waktu,
      ...sensorData,
    };

    const rtsInsert = buildInsertStatement("rts", rtsPayload);
    await prisma.$executeRawUnsafe(rtsInsert.sql, ...rtsInsert.values);

    // UPDATE temp_rts: hapus baris lama lalu insert baru
    // - Tidak bergantung pada UNIQUE KEY di code_logger
    // - Menjamin hanya 1 baris per logger yang tersimpan
    if (!terlambat) {
      await prisma.$executeRaw`DELETE FROM temp_rts WHERE code_logger = ${idAlat}`;
      const tempRtsInsert = buildInsertStatement("temp_rts", rtsPayload);
      await prisma.$executeRawUnsafe(tempRtsInsert.sql, ...tempRtsInsert.values);
    }

    // ── Sesi lengkap: nilai sekarang ────────────────────────────────────────
    //
    // Begitu tembakan terakhir sesi masuk, sesi bisa dinilai tanpa menunggu
    // tepi turun sensor16 di bawah, yang baru datang setelah RTS pulang ke
    // posisi awal dan laporan menit berikutnya (±45 detik). Lihat
    // evaluasiBilaSesiLengkap(). Hanya payload tembakan dalam sesi yang
    // berjalan; laporan menit di luar sesi berisi sensor1 = 0 dan sensor16 = 0.
    // Barisnya sudah ditulis ke `rts` di atas, jadi tembakan ini ikut terhitung.
    if (siteAktif && idLog && jenis !== "bukan-tembakan" && sensorData.sensor16 === "1") {
      after(() => evaluasiBilaSesiLengkap({ site: siteAktif, idLog, waktuDb: waktu }));
    }

    const kontrolRows = await prisma.$queryRaw<
      Array<{ status: unknown; status_manual: unknown; mulai: string | null }>
    >`
      SELECT status, status_manual, DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS mulai
      FROM set_tempkontrol
      WHERE id_logger = ${idAlat}
      LIMIT 1
    `;

    const kontrol = kontrolRows[0];

    // `set_tempkontrol.status` dan `status_manual` bertipe INT(11) di MySQL, jadi
    // $queryRaw mengembalikannya sebagai NUMBER — bukan string. Sebelum baris ini
    // ada, ketiga cabang di bawah membandingkannya dengan `=== "1"`, yang tidak
    // pernah benar untuk angka 1. Akibatnya seluruh mesin-status ini mati diam:
    // `set_tempkontrol` membeku (terlihat di lapangan 16 September 2026, baris
    // logger 30002 tidak berubah sejak 14.12 walau 196 siklus lewat), pengumuman
    // MQTT "siklus selesai" tidak pernah terbit, dan evaluasiSiklus() tidak
    // pernah dipanggil sekali pun — jadi peringatan pergeseran tidak mungkin
    // berangkat, tanpa satu baris galat pun sebagai petunjuk.
    //
    // Anotasi tipe `string | null` yang lama ikut menyesatkan: ia klaim tanpa
    // pemeriksaan, dan TypeScript dengan patuh menyetujui perbandingan yang
    // selalu salah itu. Sekarang `unknown`, supaya tipenya harus dipersempit.
    //
    // Pola yang sama sudah dipakai di /api/kontrol/dashboard dan halaman
    // Kontrol ADR (`=== "1" || === 1`); rute ini satu-satunya yang terlewat.
    const bit = (v: unknown): string => String(v ?? "");

    // Aturan transisinya di langkahKontrol() (sesi-kontrol.ts, dikunci tesnya):
    // "selesai" hanya pada tepi turun sensor16 yang sungguhan.
    const langkah = kontrol
      ? langkahKontrol({
          status: bit(kontrol.status),
          statusManual: bit(kontrol.status_manual),
          sensor16Dilaporkan,
          sensor16: sensorData.sensor16,
          sensor16Sebelumnya: rtsSebelumnya[0]?.sensor16,
          umurMulaiMs: (() => {
            const a = waktuMsLokal(waktu);
            const b = waktuMsLokal(kontrol.mulai);
            return a === null || b === null ? null : a - b;
          })(),
        })
      : "tetap";

    if (kontrol) {
      if (langkah === "mulai-terkonfirmasi") {
        await prisma.$executeRaw`
          UPDATE set_tempkontrol
          SET status = '0', status_manual = '1'
          WHERE id_logger = ${idAlat}
        `;
      } else if (langkah === "mulai-sendiri") {
        await prisma.$executeRaw`
          UPDATE set_tempkontrol
          SET status_manual = '1'
          WHERE id_logger = ${idAlat}
        `;
      } else if (langkah === "batal") {
        // Mulai yang tidak pernah dijalankan instrumen. Tanda dibereskan tanpa
        // penilaian: sesinya tidak punya satu tembakan pun untuk dinilai.
        await prisma.$executeRaw`
          UPDATE set_tempkontrol
          SET status = '0', status_manual = '0'
          WHERE id_logger = ${idAlat}
        `;
        mqttKontrolSent = await publishMqtt(mqttKontrolTopic, {
          status: 0,
          status_manual: 0,
          site: siteAktif,
          id_logger: idAlat,
        });
        console.log(`[datamasuk/adr] ${idAlat}: Mulai tidak dijalankan instrumen dalam 10 menit, tanda direset`);
      } else if (langkah === "selesai") {
        // `site` dan `id_logger` ikut dikirim dengan alasan yang sama seperti
        // pada pengumuman "mulai": topik ini dipakai bersama semua perangkat,
        // jadi tanpa keduanya halaman yang sedang membuka site lain ikut
        // menganggap pengukurannya selesai.
        const kontrolPayload = {
          status: 0,
          status_manual: 0,
          site: siteAktif,
          id_logger: idAlat,
        };

        await prisma.$executeRaw`
          UPDATE set_tempkontrol
          SET status = '0', status_manual = '0'
          WHERE id_logger = ${idAlat}
        `;

        mqttKontrolSent = await publishMqtt(mqttKontrolTopic, kontrolPayload);

        // Siklus tuntas — seluruh prisma sudah ditembak sekali putar. Biasanya
        // sesi ini SUDAH dinilai saat tembakan terakhirnya masuk (lihat "Sesi
        // lengkap" di atas) dan panggilan ini dilewati evaluasiSiklus() sendiri.
        // Ia tetap ada untuk sesi yang tidak pernah lengkap — putaran terhenti
        // sebelum semua prisma ditembak — yang hanya bisa dinilai setelah
        // logger menyatakan putarannya selesai. Tetap satu penilaian per putaran, bukan per
        // payload: menilai tiap payload akan memberi sepuluh pemeriksaan
        // terpisah untuk satu putaran yang sama.
        //
        // after() supaya logger tidak menunggu: evaluasi menyentuh basis data
        // dan bisa berakhir dengan panggilan HTTP ke Telegram. Respons ke
        // perangkat tidak boleh bergantung pada keduanya.
        //
        // Tidak di-await dan tidak dibungkus try/catch di sini — evaluasiSiklus
        // sudah menelan galatnya sendiri, dengan alasan yang sama.
        after(() => evaluasiSiklus({ site: siteAktif, idLog, waktuDb: waktu }));
      }
    }

    if (payload.sn) {
      const infoRows = await prisma.$queryRaw<Array<{ serial_number: string | null }>>`
        SELECT serial_number
        FROM t_informasi
        WHERE logger_id = ${idAlat}
        LIMIT 1
      `;

      const serialNumber = infoRows[0]?.serial_number || "";
      if (serialNumber !== payload.sn) {
        await prisma.$executeRaw`
          UPDATE t_informasi
          SET serial_number = ${payload.sn}
          WHERE logger_id = ${idAlat}
        `;
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        id_alat: idAlat,
        id_log: idLog,
        waktu,
        prisma: jenis !== "bukan-tembakan" ? sensorData.sensor1 : null,
        mqtt_prisma_sent: mqttPrismaSent,
        mqtt_prisma_topic: mqttPrismaTopic,
        mqtt_kontrol_sent: mqttKontrolSent,
        mqtt_kontrol_topic: mqttKontrolTopic,
      },
    });
  } catch (error) {
    return responsGagalAdr(sumber, error);
  }
}

/** Respons 500 yang sama dengan yang selalu dikirim route `adr`. */
export function responsGagalAdr(sumber: string, error: unknown): NextResponse {
  console.error(`[POST /api/datamasuk/${sumber}]`, error);
  return NextResponse.json(
    {
      success: false,
      error: "Failed to process ADR payload",
      detail: error instanceof Error ? error.message : String(error),
    },
    { status: 500 }
  );
}
