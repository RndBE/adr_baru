# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository layout

- `asaba-nextjs/` — **the active application.** Next.js 16 + React 19, Prisma/MySQL, MQTT. All work happens here.
- `RTS ANIMATION ASSET/` — numbered PNG sprite frames for the RTS animation component.
- `tools/ecw/` — one-off Docker recipe for decoding a site's `.ecw` orthophoto into the base map assets. Never runs at runtime and is not part of `npm run build`.
- `tools/dxf/` — one-off script turning a site's survey contour `.dxf` into the DEM raster that gives the 3D scene its terrain. Same deal: never runs at runtime.

`db_demo (2).sql` at root is a dump of the legacy schema.

The legacy CodeIgniter 3 app (`asaba/`) was deleted; recover it from git history if needed. Many `src/lib/*.ts` files are ports of its controllers and helpers and still say so in their header comments — those references are historical, the PHP source is no longer in the working tree.

## Commands

Run everything from `asaba-nextjs/`.

```bash
npm run dev          # next dev (port 3000)
npm run build        # next build
npm run lint         # eslint
npm run db:generate  # prisma generate
npm run db:push      # prisma db push
npm run db:studio    # prisma studio
```

The dev server is also registered in `.claude/launch.json` as `asaba-dev` for the Browser pane.

### Tests

No test runner is installed and there is no `npm test`. Two different styles coexist:

```bash
npx tsx src/lib/status-rts.test.ts          # plain assert script, exits 1 on failure
npx tsx src/lib/kirim-peringatan.test.ts    # penerima, subjek, dan badan pesan peringatan
npx tsx src/components/monitoring/derive.test.ts  # "gagal ditembak" vs "tidak bergerak"
npx tsx src/components/monitoring/prism-history.test.ts  # sumbu riwayat prisma: N tetap N, E tetap E
npx tsx src/components/monitoring/gabungan.test.ts  # analisa gabungan beberapa prisma
npx tsx src/lib/interval-gabungan.test.ts    # pilihan interval: mentah / per jam / per hari
npx tsx src/lib/grafik-ke-png.test.ts        # var(--...) diselesaikan sebelum SVG dirasterkan
npx tsx src/components/visualisasi-3d/basemap.test.ts  # georeferensi ortofoto di scene 3D
npx tsx src/components/peta-arah.test.ts     # arah panah pergeseran di peta
npx tsx src/lib/koreksi-azimut.test.ts      # perbaikan azimut koordinat tembakan RTS
npx tsx src/lib/payload-sensor.test.ts      # tolak sensor berisi teks objek (map[...])
npx tsx src/lib/payload-beacon.test.ts      # format Beacon -> payload datar /api/datamasuk/adr-json
npx tsx src/lib/kunci-api.test.ts           # X-API-Key adr-json
npx tsx src/lib/step-record.test.ts         # stepRecord = jumlah slot terisi, lubang urutan
npx tsx scripts/regresi-protokol-rts.ts     # same style, protocol regression suite
npx tsx scripts/regresi-balasan-logger.ts
npx tsx scripts/regresi-site.ts
npx tsx --test src/lib/mine-network.test.ts # this one uses node:test — but still needs tsx
```

Every file carries its own run command in the header comment. `scripts/test-rts.ts` and `scripts/test-sites.ts` are DB probes, not tests — they need a live MySQL connection.

`scripts/uji-kirim-peringatan.ts [site]` is neither: it reports which alert channels are configured (and, for WhatsApp, whether the session is still linked) and then **actually sends** a sample alert to that site's real recipients (marked UJI COBA). It touches no tables. It exists because a real alert can't be provoked on demand — one only fires after a prism crosses Siaga and holds for three consecutive cycles.

### Database migrations

`prisma/migrations/*.sql` are **hand-written raw SQL applied manually** — not Prisma Migrate. `prisma db push` syncs `schema.prisma` to the DB; the `.sql` files are the record of intent and each one opens with a long comment explaining why the change was made. Keep both in sync: add the `.sql` file *and* update `schema.prisma`.

## Deployment

This repo is deployed to **`demo-adr.monitoring4system.com`** on Server 3 — pm2 app `demo-adr`, port 4179, app root in the `asaba-nextjs/` subfolder of the deploy path.

Git is handled by **Plesk**, not a `.git` in the docroot: `git log` there fails, which does *not* mean the deploy is untracked. The Plesk repo is named `adr_baru` (no `.git` suffix), branch `main`, mode **manual**, and post-deploy actions are **disabled** — so a pull syncs source only and `next build` is a separate, explicit step.

```bash
plesk ext git --async-deploy -domain demo-adr.monitoring4system.com -name adr_baru
```

Build as the vhost user (`monitoring4sys`), never root, and export `PATH=/opt/plesk/node/24/bin:$PATH` before any `pm2` command — `pm2 restart --update-env` inherits the calling shell's environment and will take the app down with `env: 'node': No such file or directory` if node isn't on it.

Full procedure and the pitfalls that have already bitten: `be-server/docs/servers/server-3-runtime.md` and `server-3-projects.md`.

## Architecture

### MQTT is the device control plane

`src/lib/mqtt.ts` owns the topic scheme, which is hard-coded in device firmware and deliberately not configurable:

- `sub_<idAlat>` — commands, published by the Next.js server (`topikPerintah()`).
- `pub_<idAlat>` — command replies, subscribed to **directly by the browser over WSS** (`topikBalasan()`). See `src/app/(dashboard)/kontrol-adr/page.tsx`.
- `Logger_<idAlat>` — periodic measurement data. A **separate bridge service** (`gomqtt-server` on the MQTT host, routed per logger by `t_logger` in `db_mqttserver`) subscribes and POSTs to `/api/datamasuk/adr`. This app never subscribes to it.

There are two ingest doors, sharing one processing function (`src/lib/datamasuk-adr.ts`):

- `/api/datamasuk/adr` — the legacy flat shape (`id_alat`, `tanggal`, `jam`, `sensor1`..`sensor25` as plain values), form or JSON, straight from the bridge. No auth.
- `/api/datamasuk/adr-json` — the Beacon shape (`hari`, `jam`, `sensorN: {nama, nilai, satuan}`), for a logger registered on be-stesy.cloud whose Integration forwards the device payload unchanged. `src/lib/payload-beacon.ts` takes `nilai` per slot 1–25 (same slot order as the legacy shape) and ignores 26+. Requires header `X-API-Key` = env `DATAMASUK_ADR_JSON_KEY`; an unset key rejects everything with 503 rather than leaving the door open.

So control commands are fire-and-forget on the server side; the UI learns the outcome from its own MQTT subscription, not from the HTTP response. Command payloads are always shaped `{ "set_<idLogger>": { command: "set_rts", ... } }`.

Server MQTT needs `MQTT_*` env vars; browser MQTT needs the `NEXT_PUBLIC_MQTT_*` pair.

### Reply parsing lives in `src/lib/protokol-rts.ts`

~1000 lines of pure functions that classify every RTS reply value against `PROTOKOL_MQTT_ADR` (the device protocol doc, not in this repo). It is pure and dependency-free specifically so the protocol tables can be locked down by `scripts/regresi-protokol-rts.ts` — the MQTT flow itself can't be tested without hardware.

Traps documented in that file and worth re-reading before touching it: `Success` is *progress*, not completion (`done` is completion); the string `done` appears at two different nesting levels meaning different things; firmware versions disagree on `value` vs `stage` vs `nilai` vs repeating the command name as the inner key. `src/lib/balasan-logger.ts` handles the flat-vs-nested variant of the same problem for a different set of replies.

### The wide sensor table

Measurement data lands in `rts` / `temp_rts` as 25 generic columns. The slot meanings are implicit and spread across query sites:

| slot | meaning |
|---|---|
| `sensor1` | id_prisma (slot number, reused per site) |
| `sensor3` | prism name |
| `sensor5` / `sensor6` / `sensor7` | HA / VA / SD |
| `sensor8` / `sensor9` / `sensor10` | labelled **N / E** / Z by the code — but see the warning below |
| `sensor14` | instrument powered on |
| `sensor16` | instrument mid-measurement |
| `sensor20`–`sensor23` | tilt readings |

`sensor1`–`sensor13` are VARCHAR; `sensor14`–`sensor25` are FLOAT and reject empty strings in MySQL — `/api/datamasuk/adr` coerces missing numeric slots to `"0"` for exactly this reason.

#### `sensor8` and `sensor9` are labelled backwards almost everywhere

Every row `kolam_bpp` has ever written holds **`sensor8` = Easting (~464 000), `sensor9` = Northing (~9 748 000)** — verified 17 Sep 2026 against the site's drone orthophoto, and against `t_site.rts_e`/`rts_n`, which a human filled in with the opposite convention. A UTM Easting is always 160 000–834 000, so a seven-digit `sensor9` cannot be one.

`PROTOKOL_MQTT_ADR` section F says the reverse, and eight read sites follow the doc rather than the data. **`/api/deformasi`, `/api/analisa-gabungan` and the Hasil Pengukuran detail page have been corrected** (Sep 2026). Still labelled backwards: `log-kontrol`, `kontrol/dashboard`, `export-excel`, `evaluasi-siklus`, `prism-config`, `rekap-data`, `lib/deformasi.ts`.

**Correcting one end of a subtraction and not the other is far worse than leaving both wrong.** The Hasil Pengukuran detail page took its R0 from `/api/deformasi` (corrected) and its time series straight from `/api/analisa` per sensor column (not corrected), so every point was differenced against the opposite axis: Northing − Easting ≈ 9 284 332 m, and a prism that had moved 76 mm was reported as having moved **13 130 028 523 mm**. Nobody reads that as "axes crossed" — it reads as a broken instrument. Pengukuran Harian and Analisa Gabungan were untouched because each takes series *and* reference from one consistent source. Locked down by `src/components/monitoring/prism-history.test.ts`, which reproduces the exact 13-billion figure from the swapped arrangement.

Displacement *magnitudes* are unaffected — `sqrt(DE²+DN²+DZ²)` is the same either way, so thresholds and alerts have always been right, and `kirim-peringatan.ts` never mentions a direction. What the swap corrupts is anything *directional*: the `N`/`E` column headers, `arah8ID()` bearings, and `utm2ll()` lat/lng. Before fixing another site, check which convention the swap has already been applied at — fixing it twice puts it back.

#### The coordinates the logger sends are computed from the angles **wrong**

**Both** angle columns are in **gon** (400 to a circle) and both are used as if degrees, and on top of that the horizontal angle's sign is flipped. Confirmed 17 Sep 2026 against two independent field sources — the survey map `Peta Prisma Robotik BPP 1-4.pdf` and the contour survey `Situasi_BPP_260731.dxf`.

```
what the logger records :  bearing = 89.70° − HA_gon         (spread 0.61°)
what is actually true   :  bearing = 0.9 × HA_gon + 302.35°  (spread 1.00°)
```

The damage: every prism lands on the wrong side of the instrument (DF_7 by 1 824 m), every distance is 0.7–2% short, and every elevation is nonsense — the logger put DF_7 at −176.7 m in an area the contours place at 11–43 m.

The instrument cannot be fixed in the field, so the correction lives in `src/lib/koreksi-azimut.ts`, parameterised per site by `t_site.ha_faktor_derajat` / `ha_orientasi_deg` (migrations `015`, `016`). `/api/datamasuk/adr` applies it before anything touches `sensor8`/`sensor9`/`sensor10`; `scripts/perbaiki-azimut-rts.ts` repairs history.

E, N and Z are **rebuilt from HA/VA/SD**, never patched from the logger's coordinates — those carry the very errors being corrected. Migration `015` originally patched only the bearing and kept the logger's distance, reasoning that distance never touches HA. True of HA, but distance comes from VA, which had the same unit bug; the 7–28 m residual that looked like orientation uncertainty was distance error. Patching part of a wrong number inherits the rest.

Because it recomputes rather than adjusts, the correction is **idempotent** — re-running it is a no-op, and the raw observations stay untouched so history can always be recomputed again.

`config_adr.ts_high` is deliberately **not** added to Z. It reads 10 for `kolam_bpp`, which would float every prism 9–12 m above the surveyed contours; `config_adr.coor_z` equals `t_site.rts_z` exactly, so `rts_z` is already the instrument's elevation (the shelter tower), not its ground mark. With nothing added the six prisms sit −0.7 … +1.8 m off the contour surface.

`ha_orientasi_deg` (302.351°) was derived by reading marker positions off the PDF, good to about ±0.5°. That error is a constant rotation applied to every epoch identically, so it cancels completely out of deformation — it only shifts absolute position. Replace the one number in `t_site` once a surveyed backsight azimuth exists; no code changes.

### Single sources of truth

Several modules exist because the same rule was previously duplicated and drifted. Route new code through them rather than recomputing:

- `src/lib/status-rts.ts` — `hitungStatusRts()`. "Logger connected" (fresh periodic data, 1-hour window) and "RTS powered on" (`sensor14`) are **two separate facts**; conflating them made Beranda, Kontrol ADR and Prism Config contradict each other for the same device.
- `src/lib/sites.ts` — per-site behaviour reads from the `t_site` table, replacing scattered `if (site === 'ccp')` branches. `t_site.id_logger` is the only place the site↔logger relation is modelled. `getLoggerForCommand()` falls back to "first ADR logger" with a non-deterministic `LIMIT 1` — always pass `site` or `id_logger` for commands that move hardware.
- `src/components/monitoring/format.ts` — DB timestamps are **WIB wall-clock**, displayed without timezone conversion. Use `waktuMsWib()` / `fmtDate()`.

### Base map 3D (orthophoto)

The Visualisasi 3D page can draw a site's drone orthophoto as the floor of the Plotly scene. Everything about *which* photo and *where* it sits comes from `t_site.basemap_*` (migration `014`), never from code — see `src/lib/sites.ts`. `src/components/visualisasi-3d/basemap.ts` turns the image into a `mesh3d` with one colour per vertex, because Plotly cannot texture a 3D scene: `layout.images` is 2D-only, and `surface` interpolates `surfacecolor` *before* the colorscale lookup, which turns palette indices into rainbows at every colour boundary.

Assets live in `public/basemap/`: a JPEG for colour plus a 1-bit PNG marking the photographed area. The mask exists because a drone orthophoto is an irregular polygon inside a rectangular frame — 36% of BPP 1-4 is empty margin, and drawing it makes the base map an opaque slab. Alpha inside a colour PNG would take the file from 448 KB to 4.3 MB; the separate mask is 8 KB.

**Terrain.** With `basemap_dem_*` set (migration `017`) the floor stops being a flat plane and takes its height from the site's survey contours — `tools/dxf/kontur-ke-dem.py` rasterises them into an 8-bit grey+alpha PNG, alpha marking where the survey has no data. `sampelDem()` rejects any sample touching a nodata cell rather than extrapolating, so the terrain ends where the survey does instead of inventing slopes. The vertical axis uses `aspectmode: "manual"` with a user multiplier, because 32 m of relief across 2.5 km is invisible at true scale; the multiplier stretches the *whole* Z axis — terrain, prisms and vectors together — so nothing appears to float.

**Regenerating the asset from an ECW** — full recipe and its traps in `tools/ecw/README.md`. The short version: ECW is proprietary, nothing here reads it without the Hexagon SDK, so `tools/ecw/` builds `libecwj2-3.3` in a container and drives it from a small C program. Bounding box comes from the ECW header (`fOriginX/Y` is the top-left *corner* of the top-left cell, not its centre) — never from eyeballing a map. Adding a second site's orthophoto needs no code change, only the assets plus a `t_site` row update.

**Uploading from the web (since 2 Dec 2026).** Admins replace the orthophoto (`.ecw`) and contours (`.dxf`) themselves in Master Data → Peta 3D. Uploads go in 4 MB chunks to `/api/peta-3d/unggah`; `src/lib/peta-3d-server.ts` decodes the ECW with the `ecwbasemap` binary (`tools/ecw/ecwbasemap.c`, installed at `/usr/local/bin/ecwbasemap` on server 3, override with `ECW_DEKODER`) and rasterises the DXF with `src/lib/kontur-dem.ts` (TypeScript port of `tools/dxf/kontur-ke-dem.py`). Results are versions in `peta_3d_versi` (migration `038`), files live OUTSIDE the app in `PETA_3D_DIR` (default `<cwd>/../../adr-data/peta-3d`) and are served by `/api/peta-3d/berkas/<name>` — `public/` cannot be used because Next only serves files that existed at build time. "Pasang" copies a version into `t_site.basemap_*`; the previous one becomes `arsip` and can be restored.

### Alert channels

`src/lib/kirim-peringatan.ts` fans one cycle summary out to three independent, individually optional channels — Telegram, email (SMTP), WhatsApp (wwebjs-api on Server 3, documented in `be-server/docs/servers/server-3-wwebjs-api.md`). They run concurrently and **one success is enough** to mark the alert delivered: what matters is whether anyone was told, not whether every path is healthy. Channels that failed while configured are still written to `log_peringatan.galat` even on success, so a silently broken path can't hide behind a working one. A channel that isn't configured at all is marked `mati` and never reported as a failure.

Two traps worth knowing. The WhatsApp API can answer **HTTP 200 with `success:false`** — checking the status code alone records an alert as sent when it never left. And whatsapp-web.js is an unofficial client whose account can be blocked without notice; as of 15 Sep 2026 that server's chat-reading endpoints are already broken upstream. `sendMessage` still works, which is why the channel is usable — but never as the only one.

### Auth

`src/proxy.ts` (Next.js 16 renamed `middleware.ts` → `proxy.ts`) is the only route guard. It tries **both** cookie names (`__Secure-authjs.session-token` and `authjs.session-token`) rather than deriving one from the request protocol, because `AUTH_URL` is http while the site is served over https in production. Open paths are `/login`, `/api/auth`, `/api/datamasuk` (loggers POST without cookies) and `/api/mobile` (its own token scheme). API routes get 401; pages get a redirect plus `Cache-Control: no-store` so browser Back doesn't resurrect the dashboard after logout.

`src/lib/auth.ts` accepts bcrypt and falls back to legacy CI3 MD5 hashes.

### Data fetching

SWR everywhere via `src/hooks/use-api.ts`; near-real-time panels poll with `refreshInterval` rather than streaming. API routes return `{ success: boolean, data?, error? }` consistently.

## Conventions

- **Comments explain why, not what**, and are written in Indonesian in newer code. Many carry a dated field observation ("terlihat di lapangan 31 Agustus 2026") or name the bug the code prevents. Preserve them — they encode hardware behaviour that is not otherwise recorded anywhere.
- Newer identifiers are Indonesian (`hitungStatusRts`, `bacaBalasanJog`, `nilaiRts`); code ported from CI3 kept its English names. Match whichever file you are in.
- Commit messages are Conventional Commits with Indonesian subjects, phrased as the behaviour change rather than the edit (`fix(auth): password di-hash, dan rute benar-benar dijaga`).
- `asaba-nextjs/AGENTS.md` warns that this Next.js version predates most training data — check `node_modules/next/dist/docs/` before relying on remembered API shapes.
