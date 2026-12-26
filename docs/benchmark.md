# Export benchmark

The export has a target: **one minute of film in 10 minutes at most on a phone, 30 minutes at most on a computer**. To see whether the export gets closer, each release
measures the same two projects the same way, and the figures go in the table at the end of this page and in the
release notes.

## The reference projects

Both are in [`bench/`](../bench/). They are real project files (`.opnflvr`, the format of « Enregistrer »), opened with
« Ouvrir un projet ». They use the same track: the first day of the Tour du Mont-Blanc
(`src/import/__fixtures__/tour-du-mont-blanc-j1.gpx`, 351 points, dated 12 July 2025, so the weather asked for is
always the one of that day).

| | `phone.opnflvr` | `computer.opnflvr` |
|---|---|---|
| Format | 9:16, 1080 × 1920, 24 images per second | 16:9, 1080p (1920 × 1080), 30 images per second |
| Export quality | « Haute » | « Haute » |
| Clouds | by hand, medium quality, 55 % cover | none |
| Shadows | on (with the shadows of the clouds) | on |
| Water | on | on |
| Forests | off | on (density 60) |
| Landmarks | off | on (default kinds) |
| Overlay | title, figures, profile, map | title, figures, profile, map |
| Length of the film | 60 s | 60 s |

The weather of the outing and the tiles (terrain, photos, forests, landmarks) are downloaded when the project is
opened and exported, so a run needs a network and the figures depend a little on the servers. Run it twice if a figure
looks odd.

The files are built by `bench/projects.ts` with the app's own serializer, and
`src/project/bench.test.ts` fails when a file no longer matches (for instance after a new `PROJECT_VERSION`) or does not
open. To write them again:

```bash
BENCH_WRITE=1 npx vitest run src/project/bench.test.ts
```

## Measuring

Do the same on every device, in this order.

1. **Open the app.**
   - iPhone: Safari, <https://openflyover.github.io/openflyover/>. Get the project onto the phone first: open
     `https://github.com/OpenFlyOver/openflyover/raw/master/bench/phone.opnflvr` (or the file of the version being
     tested, from the repository), choose « Enregistrer dans Fichiers ». Then, in the app, « Ouvrir un projet »
     and pick the file.
   - Computer, website: the same address in Chrome or Edge, then « Ouvrir un projet » and pick `bench/computer.opnflvr`
     from a checkout of the repository.
   - Computer, desktop application: install the version from the
     [Releases](https://github.com/OpenFlyOver/openflyover/releases) page, then « Ouvrir un projet » (or double click
     the file).
2. **Reload once** (close and open the tab, or restart the application) and open the project again, so the first run
   does not pay for the start-up of the page.
3. **Warm up once**: « Réglages » › « Diagnostic » › « Mesurer le coût des couches », and wait until it ends (a few
   minutes, more on a phone). Keep the screen on and the app in front.
4. **Run it again and keep this second run.** Open « Afficher le rapport » and read the section « Coût des couches »
   (and « Attente de la carte graphique » in the export lines).
5. Write down the figures, with the date, the version shown in « À propos » and the device.

## Reading the report

| Line | Meaning |
|---|---|
| `référence` | Milliseconds per image of the project as it is: this is the figure to keep. |
| `référence refaite à la fin` | The same measure again after all the layers. A gap with the first one means the device slowed down on the way (heat): the run is not comparable, let the device cool down and start again. |
| each layer (« sans nuages », « sans ombres »…) | Milliseconds per image without that layer, and what it saves: where the time goes. |

**The wait for the graphics card.** A phone or a tablet waits for the graphics card before composing each frame, a
computer does not. To compare both settings on a phone (it has no console), add `?export-gpu-wait=off` (or `=on`) to
the address of the page, for example `https://openflyover.github.io/openflyover/?export-gpu-wait=off`. The choice is kept
for that tab only (session storage): open a new tab to go back to the default, or use `?export-gpu-wait=default`. The
report says what the tab asks for in « Attente de la carte graphique ». The figures below say which setting each used.

## From milliseconds per image to minutes per minute of film

One minute of film has `fps × 60` images, so:

```
minutes per minute of film = ms per image × fps × 60 / 60000 = ms per image × fps / 1000
```

For instance 1 572 ms at 24 images per second: 1 572 × 24 / 1000 = 37.7 minutes. The targets are therefore, in
milliseconds per image:

| | Target | At 24 i/s | At 30 i/s |
|---|---|---|---|
| Phone (10 min) | 600 000 / (60 × fps) | 417 ms | 333 ms |
| Computer (30 min) | 1 800 000 / (60 × fps) | 1 250 ms | 1 000 ms |

The measure leaves out the encoding and the start-up of the export (tiles, forests), a few percent of a real export:
the real time is a little above the figure.

## Export speed: what the measurements found

A log of the problems found on 1080p exports of the sample, how each was measured and what was changed. The text does
not date the measurements, except one figure taken « on master ».

**Method.**

- Real exports through the e2e harness (`e2e/run.mjs`), with temporary probes around the fetcher, the preload and the
  tile selection.
- Chrome performance traces (CPU sampler).
- Pixel comparisons of rendered stills (PSNR, SSIM, Laplacian energy).
- The software GPU makes GPU times meaningless: only the network and main-thread parts were compared, from a cold cache.

| Problem | Measured | Solution and where |
|---|---|---|
| The split did not add up to the total | The history's wall time starts at the click, so it includes the tile preload, but the entry never stored `preloadMs`: 42 % of a 1080p export looked unaccounted. | The entry keeps `preloadMs`; `timingsSummary(timings, wallMs)` ends with « autre », the total minus every line (`export/history.ts`). In a dev build the rest is mostly the page working between frames (React re-rendering the export panel); it is small in production. |
| Esri is the slowest source, and cannot be sped up from outside | Esri World Imagery answers in HTTP/1.1 only: a browser opens 6 connections to it, about 80 to 230 ms per tile. Mapterhorn (Cloudflare) and IGN (`data.geopf.fr`) speak HTTP/2, without that limit. | Never work around a service's limit (no host sharding over `server.` / `services.arcgisonline.com`): ask for fewer tiles and queue better on our side. |
| « Fin » imagery cost 4 times the Esri tiles | A tile that can still split is drawn only while its 64 grid cells look under 3 px, so its own 256 px give at least 4/3 image pixels per screen pixel: a finer level is averaged away by the mipmaps. Only tiles stuck at the relief's deepest zoom (`zoomLimit`) show it. Three 1080p stills: Normal vs Fine PSNR 28 to 37 dB (Fine sharper), adaptive vs Fine 49 dB to identical. | `imageryOffsetOf` in `terrain/engine.ts` applies « Détail de l'imagerie » only at `zoomLimit`; `planOfflineTiles` asks for the same levels. 59 % fewer Esri tiles over a 1080p export, the same image. |
| The relief waited behind Esri in the preload | 8 shared places: Esri requests waiting for a browser connection held them while Mapterhorn tiles queued behind. 8 places: preload 31 to 36 s; 24 places: 21 s. | `preloadTiles` runs 24 at a time in film order, each server within `maxRequests` of its source (`maxRequestsFor`; Esri 6, what the browser gives it anyway). Network part of the 1080p export: 63 s → 39 s on master. |
| The preload did not fetch what the engine asks for, and made the film wait | The preload used the offline planner (a fixed 2 km corridor, the plain area, no higher shot, the sides of a landscape frame in a portrait film): 34 % of the render's tile requests found in the cache. A list that follows the camera covered 92 %, but fetched before the first frame it cost 157 s of waiting: 276 s in all against 142 s (sample, 1080×1920, 12 s, cold cache, GTX 1060, responses counted with puppeteer's `fromCache`). | `planFilmTiles` (`export/filmTilePlan.ts`) samples the camera of the film every 0.4 s and at every cut and walks a scratch tree with the engine's rules, each tile sized with the relief already loaded (`heightRange`). `preloadTiles` runs alongside the frames at low priority and half of each server's connections, passing over the tiles the render is past: 118 and 121 s in all. The page cannot count its cache hits (cross-origin timings are hidden): measure from outside. |
| Matching IGN colours to Esri's looked wrong | A least-squares colour map IGN → Esri on the same view matched the averages but painted rocks and scree green and lost contrast (0.15 → 0.08): the two photos were taken in different seasons, which no colour map can undo. | Up to 1.7, the look of the former « Couleurs vives » on the sliders of « Couleurs de l’imagerie ». Since 1.8, a fixed correction fitted by kind of ground, before the sliders (method in `docs/architecture/atmosphere.md`, « Imagery colours »). In the terrain shader after `map_fragment` (`terrain/imageryGradingShader.ts`), uniforms only, nothing runs at 0. Same speed as Esri once the imagery is adaptive: IGN is a look, not a speed fix. |
| An IGN tile beyond the border stopped the export | IGN answers 404 for detailed tiles outside France (z13 and up); not retryable, the tile failed 8 times and the export stopped (« Tuiles introuvables »). | A 404 of a regional or dated source is a missing tile, climbed to the nearest coarser one like a white tile (`loadImageryTexture`). The IGN z12 mosaic covers the world: blurry there, never grey. |
| Steep streams showed in broken bits | Stream ribbons were draped every 60 m; on a convex steep slope the straight 60 m piece goes under the relief. The track uses 10 m. | `STRIP_STEP_M` = 10 m in `scene/riverStrip.ts`; only the middle vertex of each sample reads the relief. |
| Place names covered the times of the ruler | The passes, summits and records were drawn at the bottom of the 20 px ruler, over the tick labels. | A 16 px row of their own under the times, only when the track has places; the lane heads follow the same height (`rulerHeight` in `ui/Timeline.tsx`). |
| A fast, low film exported at 7 s a frame | A raid flown at 7 km/s, Esri « Très fin », high-resolution relief (z17), 1080×1920. Every tile at the deepest zoom fetched its 16 finest photos as soon as it appeared, 20 km away: 880 photos a frame from a server that takes 6 requests at once (about 45 photos a second). The look-ahead had stopped for good at 80 % of the texture budget. While a frame waited, the page's main thread was 4 % idle: every tile that arrived draped the water, the tracks and the labels again. | The imagery level follows the screen like the relief (`imageryLevels`, `upgradeImagery` in `terrain/engine.ts`); the budget keeps what the film needs soonest (`neededAt`, `evictTextures`); one request queue per server (`terrain/fetch.ts`); drapes held until the end of a frame's wait (`holdDrapes`). The whole film: 26 min 52, half of it the photos at the server's pace. What is left is the number of photos the film asks for, not our side. |

**Measured and dropped.**

- One render for two resolutions: render and GPU wait were 25 % of the 1080p film.
- The overlay in a worker: composing took 0.6 s out of 6 min 24 s.
- Another encoder or a native renderer: the encoder wait is 4 to 5 % of an export.
- IGN as a speed fix: no gain over adaptive Esri.

**Still open**: the engine's own queue during the render (12 places on a computer).

## Results

One row per measure and device, labelled by the date it was measured. Add a row after a measure that changes the figures.

| Measured | Device | Project | ms per image | Minutes per minute of film | Notes |
|---|---|---|---|---|---|
| November 2026 | iPhone | 1080 × 1920, « Haute », medium clouds | 1 572 | 37.7 (at 24 i/s) | Layer cost run, GPU wait off for the second run. Before the reference projects existed. |
| November 2026 | iPhone | 1080 × 1080, « Standard », fast clouds at 55 % cover, forests, motion blur 10 % | 388 | 9.3 (at 24 i/s) | Layer cost run, GPU wait off for the second run. The frame rate was not noted: 24 i/s assumed. |
