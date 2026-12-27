# Terrain

The terrain engine: elevation and imagery tiles, levels of detail, the mesh and its shading.

## Terrain engine — design

1. **Sources** (`sources.ts`): Mapterhorn elevation `https://tiles.mapterhorn.com/{z}/{x}/{y}.webp` (Terrarium, webp),
   AWS Terrain Tiles `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` (Terrarium, z ≤ 15).
   Imagery: IGN BD ORTHO (Géoplateforme WMTS, PM; metropolitan France in `coverage`, the overseas territories in `alsoCovers`, one box each), swisstopo SWISSIMAGE, the national aerial photos `pnoa-es` (Spain, z19), `cuzk-ortofoto` (Czechia, z20), `pdok-luchtfoto` (Netherlands, z20), `lu-ortho` (Luxembourg, z19), `nrw-dop` (North Rhine-Westphalia, z20; `{z-5}` in its URL), `bayern-dop` (Bavaria, z19), `basemap-at` (Austria, z1–19), `gsi-photo` (Japan, z2–18) and `usgs-imagery` (United States, z0–16, Alaska left out of the automatic pick), picked by the country of the first track (`defaultImageryFor`), then ArcGIS World Imagery for the rest of the world (its terms do not grant keyless use, docs/sources.md § Esri: a caution shows in the settings), and `eox-s2cloudless` (Sentinel-2 cloudless 2016, CC BY 4.0, z14, 3 requests at once), chosen by hand only for distant views (10 m per pixel: a hint under the picker says it is blurry up close; `chooseImagerySource`, `project/imageryChoice.ts`, applies the `satellite` camera preset in the same undo step when the user picks it in the panel, never when a project opens or an undo runs).
   The catalog also holds non-photographic base maps: topographic maps `ign-plan` (Plan IGN, France, z19), `swisstopo-carte` (Swiss national
   map, z19; blank outside Switzerland beyond z15), `mtn-es` (the topographic map of the IGN Spain, z17) and `opentopomap` (worldwide, z17, CC BY-SA, volunteer server: offline
   packs allowed for personal use only, capped at 2,000 tiles per day, see "Offline packs"). The three
   dated IGN orthophotos are not offered (`REMOVED_IMAGERY_SOURCES` of `project/document.ts` opens a saved project that used one
   with IGN BD ORTHO); EOX Sentinel-2 is the 2016 layer. Rejected sources (key required: Stadia,
   Thunderforest, SCAN 25): `docs/sources.md`.
   « Date des photos » (`settings.imageryDate`, `imageryDates.ts`): '' = the latest, `ign:<year>` = the IGN layer
   `ORTHOIMAGERY.ORTHOPHOTOS<year>` (2000–2024, each only the departments flown that year, white elsewhere at every zoom:
   the dated source's `fallback`, the latest photos, is drawn instead in `loadImageryTexture`), `esri:<release>` = the
   World Imagery Wayback release (`wayback.maptiles.arcgis.com`; no photos over the sea from z14, where it answers a 404
   without `Access-Control-Allow-Origin` that the browser reports as a network error: a dated source retries a network error once only
   (`retryNetworkErrors: false`, so a brief glitch does not swap in the latest photos), and draws its `fallback`, the latest photos, on a network error or a 404; when
   the fallback fails too, the tile is incomplete and the engine retries it). `datedImagerySource` gives the engine a source with its own
   id (`ign-ortho@ign:2020`), so a date change reloads the imagery. The dates offered are found on demand at the centre of the
   first track: for IGN the mosaic graphs (WFS `ORTHOIMAGERY.ORTHOPHOTOS.GRAPHE.<period>:graphe_bdortho` for 2000–2023 and
   `…GRAPHE-MOSAIQUAGE:graphe_bdortho` for the latest, 6 requests in a 20 m box: `pva` year and `date_vol` day of the
   flight; « YYYY-01-01 » = year only; a dated layer may also answer 404 where the year did not fly: the fallback too), and for Esri the tilemap of the newest release, whose `select` names the
   release the tile last changed in, walked back (about 20 requests of 116 B in the Alps) plus one metadata query per
   version for the day the photo was taken (`SRC_DATE2`, layer « 1.2m Resolution Metadata »). Kept for the session. The
   poster's flat map keeps the latest photos; an offline pack keeps the photos of the date (see "Offline packs").
   The picker groups them (`groupImagerySources`): photos, then maps (`map: true`), the sources covering the centre of the first
   track first (regional before worldwide), then « Ne couvrent pas la trace ». Covering = inside the `coverage` box and, for the sources picked by country,
   inside their `outline` (`geo/countryOutlines.ts`, by source id: Natural Earth simplified to 1.5–4 km, 1.5 km of margin; loaded on
   demand by `loadCountryOutlines`, 16 kB gzip, to stay out of the 600 kB first screen): the boxes overlap (Chamonix is in swisstopo's,
   Geneva in IGN's).
   Exact URLs, max zooms, encoding and CORS support are checked empirically (`docs/sources.md`); `sources.ts` is the single source of truth.
   A source without CORS goes through the Vite proxy (`/tiles/<id>/...`, see `vite.config.ts`).
2. **Fetch** (`fetch.ts`): `fetch()` + `createImageBitmap`, priority queue, concurrency ~12, deduplication of in-flight requests,
   LRU ~600 bitmaps (200 on a phone or tablet, "Device budget"), `AbortSignal` support, each request given up after 30 s (`TILE_REQUEST_TIMEOUT_MS`, `TileTimeoutError`: a stalled connection would hold its slot for minutes), 3 retries (250 ms, 1 s, 4 s, bypassing the HTTP cache) on network error, timeout, 5xx, 429
   and 400 (the IGN Géoplateforme returned bursts of "Layer … unknown" as 400 for valid tiles, with a
   `max-age` of 21 days): a sub-tile that still fails makes its terrain tile's imagery incomplete (next item). Before the
   network, the copy from an offline pack when a pack contains the URL's source (see "Offline packs").
   **Per-server cap in the live fetcher**: its queue skips a request whose server already has `maxRequestsFor(url)` requests in flight (Esri 6, OpenTopoMap 2 to each of its three names; the dated Wayback server is not known to it) and starts the next one of another server, so a busy server no longer takes the 12 slots; never more connections than before. **Exaggeration change**: the meshes are made again in the tile workers (`buildMeshOffThread`, from the grid the node keeps), 8 at a time, and the page only attaches the buffers; without workers (or after one fails) the page rebuilds 4 a frame as before. A mesh that comes back after the exaggeration changed again is dropped and made again.
   **One fetcher for the session** (`sessionTileFetcher`, `terrain/fetch.ts`, used by `TerrainLayer`): the engine is rebuilt when the tracks or the
   « Depuis la région » shot change, and the decoded tiles outlive it; emptied when no track is left. The export uses
   the preview's engine, so it starts from the tiles the preview loaded (only the finer levels of a film taller than the
   preview canvas are new). Below it, the browser's HTTP cache under each server's rules (Mapterhorn and OpenTopoMap
   7 days, IGN 21 days, Esri 1 day, swisstopo 1 h then an ETag check): no tile store of our own outside the offline packs,
   which the providers' terms govern (`docs/sources.md`).
3. **DEM** (`dem.ts`): Terrarium `h = (R*256 + G + B/256) - 32768`; Mapbox `h = -10000 + (R*65536 + G*256 + B) * 0.1`.
   Decoding through `OffscreenCanvas` (fallback `HTMLCanvasElement`). Bilinear sampling.
   **Relief read from higher up** (`demSourceTile`): a mesh only uses one height per cell, so a tile of 64 cells reads
   its relief from the elevation tile `log2(tileSize / segments)` levels up (3 for Mapterhorn's 512 px), whose 64 × 64
   pixels of that tile are exactly one per cell. One request serves 64 tiles: on the sample film the relief went from
   327 MB (88 % of the export's bytes) to about 11 MB. `decodeDemCrop` decodes only the tile's pixels and one of margin;
   `cropGrids` gives the height field the tile's pixels and the mesh the mean of the pixels around each vertex, so two
   neighbours cut from the same pixels meet exactly. The worker gets only that window of the bitmap. The preload
   (`filmTilePlan`) and the offline packs (`offline/plan.ts`) ask for the same tiles; a pack built from the old relief tiles holds the old
   ones, so its relief comes from the network again.
   **Off the main thread** (`tileWorker.ts`, `tile.worker.ts`, `tileJob.ts`): a tile arriving during the film no longer costs
   a frame. A pool of module workers (`min(4, hardwareConcurrency − 1)`, made on the first tile, kept) runs `runTileJob`
   for each tile: `decodeDem` (read-back, decoding, `cleanDem`) then `buildTileMesh` (item 5), the very functions of the
   main-thread path, so the grid and the mesh are bit for bit the same. The page sends the job (the engine's bitmap,
   copied with `createImageBitmap` and handed over: the fetcher keeps its own, which its cache and the imagery may need
   again; the encoding, cleaning, tile key, origin of the local frame, which the worker makes again with
   `createLocalFrame`, and the `segments`, exaggeration and skirt depth of the mesh) and gets back the height grid and the
   position and normal arrays, transferred, not copied (the triangle list and the texture coordinates depend on `segments`
   only: each thread makes them once per size). The page keeps the grid (`sampleHeight`, height field)
   and only builds the `BufferGeometry` from the arrays (`geometryFromArrays`) and its bounds. A tile loaded before the
   exaggeration changed comes back with the old mesh: the page then builds it again (as it always did for loaded tiles).
   **Self-check**: the first tile a worker builds in a session is also built by the page and the two are compared (every
   height, `NaN` in the same places, min and max); a difference (a WebView that reads pixels back differently: WebKit was
   never verified) drops the pool for good, keeps the page's tile and leaves one `[terrain]` `console.warn`; once, ~5 ms.
   The tile is « ready » when the worker's answer is attached, so the export's waits (`pendingVisibleTiles`) and its
   retries are unchanged. **Fallback**: where `Worker`, `OffscreenCanvas` or `ImageBitmap` are missing (jsdom, a test, an old
   WebView), where a bitmap is an `<img>` (`decodeWithImageElement`), where the worker cannot read pixels back
   (`unsupported`: the pool is dropped for good), where it errors or dies, or when a test injects `decodeDem`,
   `buildTileOffThread` resolves undefined and the engine decodes and meshes on the main thread as before (a bad tile
   throws there, with its usual message). A worker that holds a request for `WORKER_ANSWER_TIMEOUT_MS` (30 s; a tile
   takes well under a second) is taken for dead (iOS can kill one without an `error` event): it is terminated and
   replaced, and the tiles it held resolve undefined, so the page builds them. The worker script comes from the page's own origin (`worker-src 'self'` of the
   desktop CSP). The rebuild after an exaggeration change stays on the main thread, 4 tiles a frame.
4. **Imagery** (`imagery.ts`): for the terrain tile (z,x,y) and `zoomOffset = k`, fetch the `2^k × 2^k` sub-tiles
   at z+k and draw them into a `tileSize·2^k` canvas → `CanvasTexture` (sRGB, mipmaps, anisotropy of the device budget: 16 on a computer, 4 on a phone or tablet; three clamps it to the graphics card's maximum). A cached bitmap is probed for a blank tile once (`WeakMap`), and a tile with nothing to draw gets no texture (grey colour, no canvas).
   If z+k > the source's maxZoom: take the deepest available tile and crop it.
   The engine asks for `k` = « Détail de l'imagerie » only on a tile at the deepest zoom of the relief (`maxZoom`), `k` = 0 on the
   others (`imageryOffsetOf`), including the landscape of a « situation » view held at `OUTER_MAX_ZOOM` (seen from afar, its
   finer imagery made each of those tiles 4 or 16 times heavier for nothing): a tile that can still split is drawn only while its 64 grid cells look under 3 px, so its
   own 256 px give at least 4/3 image pixels per screen pixel and a finer level is averaged away by the mipmaps; at the
   deepest zoom the cells grow as the camera comes closer and the finer level shows. Measured on the sample, three 1080p
   views: the same image as `k` on every tile (PSNR 49 dB to identical, same fine detail), 59 % fewer Esri tiles over a
   1080p export; « Normal » (`k` = 0 everywhere) loses 15–39 % of the fine detail. A finer level is asked only past `IMAGERY_CELL_PX`
   (4 px a cell, where the tile's own image gives exactly one texel a screen pixel), not past the relief's 3 px: between the
   two the finer level (four photos for one) was averaged away. Replayed on the sample: 8.6 % fewer requests, frames within
   the difference between two runs of the same code (PSNR 38–46 dB against 38–42 dB), identical in a 1:1 crop.
   **Memory of the loaded tiles** (a 400 km « situation » opening once stalled an export on a 6 GB graphics card:
   about 3,000 tiles, 2,600 textures, 5 GB of buffers in the page). A loaded tile keeps only the heights of its mesh
   vertices (`meshVertexGrid`: 65 × 65 doubles, 33 kB, instead of its 512 × 512 elevation tile, 1 MB; `HeightGrid.vertices`,
   which `sampleGrid` reads as they are, so the mesh and `sampleTileMeshAt` give exactly the same values); the full tile goes
   to the bounded height field. All tile meshes of the same size share one triangle list and one set of texture
   coordinates (`geometryFromArrays`, `disposeTileGeometry` keeps them when a tile goes). On a computer the imagery
   textures have a budget (`tileTextureBytes`: 1 GB from 8 GB of memory, 600 MB at 6, 400 MB at 4 or less, from
   `navigator.deviceMemory`): past it `enforceTextureBudget` unloads the tiles this frame does not draw, those no coming
   frame keeps (`keepUntil`) first, and prefetches stop at 80 %; the view itself is never coarsened. Measured on that raid,
   1080×1920 at 30 i/s, GTX 1060: without these limits the page peaked at 5.1 GB of memory and crawled through the opening; with them
   the whole film (2,325 frames) is exported in 24 min 52 at 1.5 GB at most, and in 28 min 14 at 743 MB at most with the
   budget of a 4 GB computer, no frame at the timeout. The offline and preload plan
   (`planOfflineTiles`) asks for the same levels.
   Each sub-tile is drawn as soon as it arrives (the fetcher's LRU closes evicted bitmaps: one that waited for its
   siblings could no longer be drawn; a closed one is asked for once more). A **plain white sub-tile** of a regional source
   (`source.coverage`: IGN answers one, HTTP 200, outside France from z13, `docs/sources.md`; 8 × 8 samples of the
   decoded bitmap all ≥ 250) is replaced by the same ground from the nearest coarser tile that is not white (up to 6
   levels, z12 mosaic for IGN): the terrain no longer turns white, and no longer flips to the coarse colours and back when
   the level of detail changes. A **404** of a regional or dated source (IGN beyond the border: the sample's Spanish side)
   is a missing tile, climbed the same way, not a failure: before, its 8 attempts stopped the export. If a sub-tile fails: the area is gray and
   the texture carries `userData.incomplete`; the engine tries the tile again (below). Rejects only if all fail.
5. **Mesh** (`mesh.ts`): `(segments+1)²` grid; for each vertex, fractional Mercator position → lon/lat →
   bilinear height (DEM grid, height × exaggeration) → ECEF → local through `frame.toLocal`. UV (0,0) = NW corner... careful:
   in Three.js `uv.y = 1` is the top of the image; row 0 of the image tile is the north → `uv.y = 1 - v`.
   Normals computed from the grid (before adding the skirts). Skirts: a copy of the outline lowered by `skirtDepthM`.
6. **Quadtree / LOD** (`quadtree.ts`, `engine.ts`):
   - Roots: all tiles of the root zoom covering `area` (root zoom chosen for ≤ 16 tiles, ≥ terrain.minZoom).
   - Geometric error of a tile ≈ `tileGroundSizeM / segments`.
     Screen error `sse = geometricError * viewportH / (2 * distance * tan(fov/2))`, distance = camera → bounding sphere.
   - Refinement by **replacement**: the parent stays displayed until its 4 children are ready (no holes).
     A child outside the frustum counts as ready for replacement (but is loaded at low priority).
   - Loading priority: decreasing sse. A tile is "ready" when DEM + texture are loaded: it is never drawn before its
     imagery is composed. Imagery that failed (or `incomplete`) fails the node like a DEM failure, so the parent keeps
     its own imagery meanwhile; the last attempt keeps what arrived (gray material or patches, `node.imageryMissing`).
   - Transient DEM failure (network, 5xx, corrupt tile): 3 attempts 5 s apart (`retryDelayMs`, engine clock `deps.now`),
     counted in `failedTiles`. In the preview a retry is fetched after every first attempt and prefetch, and the view does
     not wait for it (`pendingVisibleTiles`): unreachable tile hosts would otherwise hold every frame. During a video
     export (`engine.setExporting(true)`) the view waits for every retry: up to `exportMaxLoadAttempts` (8) attempts,
     `exportRetryDelayMs` (1 s) apart, doubling up to `exportMaxRetryDelayMs` (30 s) (1, 2, 4, 8, 16, 30, 30 s: ~1.5 min
     of waits plus the fetcher's own retries, ~2.2 min per tile), fetched at once, counted in `pendingVisibleTiles` until
     the last attempt; tiles that had given up are tried again at the start, and so are the tiles the preview kept with
     grey patches (`imageryMissing`, unloaded then loaded again: left as they were, the first frame showing one stopped the
     export without a new try). **A network outage does not use up the attempts**: while `navigator.onLine === false`, a failure that is not an answer of the server (not a `TileFetchError`,
     not an abort) leaves `failedAttempts` as it was and tries the tile again after `exportRetryDelayMs`, at once on the
     browser's `online` event (`onOnline`). Nothing waits for ever: the frame's own timeout (`DEFAULT_SETTLE`, 5 min in
     `export/capture.ts`) ends the wait with « Images de carte toujours en chargement après {min} min… » and the tiles still pending, so a long outage
     fails the export with that message instead of « Images de carte introuvables… ». Each failed node keeps why (`node.failure`:
     host, layer relief / imagerie, cause such as « HTTP 503 », « erreur réseau (…) », « imagerie incomplète »); the
     selection lists the visible nodes given up on (`missing`) and those still retried (`retrying`), read by
     `viewTileFailures(engine)` for the export's error. A visible tile given up on (or drawn with imagery missing) is
     counted in `stats.missingVisibleTiles`.
     **Optional cleaning** (`demClean` engine option, setting `demClean { enabled, seaToZero }`, off by default): the source
     DEMs (Mapterhorn and AWS alike) contain isolated spikes over the sea (seen off Corsica), and the 3D track follows the
     DEM. A pixel is replaced by the median of its 8 neighbours when it differs from it by more than 150 m, the median is
     below 20 m and at most one neighbour is within 150 m of it (isolated: capes, cliffs and mountains are never touched).
     `seaToZero` then brings heights below 0 m to 0 m (flattens real depressions, hence a separate option). A change
     rebuilds the tiles like a source change. `removeSeaPillars` (also part of the cleaning) lowers to the surrounding sea the islands that are too steep to be real (off Capo Rosso, a blade 1100 m high and about 300 m wide). The elevation computed for a track (`terrain/elevation.ts`) is not cleaned.
     DEM **4xx or outside coverage = "no data" leaf** (Mapterhorn stops at z12 outside high-resolution areas):
     never retried, not counted as an error, the parent stays displayed at its resolution.
   - Unloading: nodes not visited for > 2 s (`unloadAfterMs`; 30 s after a prefetch, `prefetchKeepMs`, so the export's
     tiles for the next frames outlast a slow frame; the export waits up to 5 min per frame) and not ancestors of a visible node → dispose geometry/texture; the `HeightField`
     keeps ~400 grids at 256 px equivalent (LRU, i.e. ~100 MB; a 512 px grid counts as four; 160 on a phone or tablet).
     The texture's retained 2D canvas is released with it (`width = height = 0`: WebKit keeps a canvas's backing store until a GC).
   - **Tile retention during an export.** On a computer too it counts film frames (`exportTileKeepFrames` = 12 for the
     views, the look-ahead 50 frames: farthest prefetched frame + 2 × 5), memory not being capped there: with the wall clock
     alone (30 s), a frame lasting more than a second unloaded the tiles prefetched 40 frames ahead before their turn and
     they were decoded and composed again. The rest of this passage describes the phone and tablet numbers and the cap. Wall time is the wrong clock there: an export renders a few
     frames a second, so 30 s keep hundreds of film frames of tiles (measured on an iPhone 12: +1.2 tiles per frame,
     68 → 244 loaded tiles in 100 frames, no plateau, tab killed). The export (`ExportController`) calls
     `engine.setRetention({ frame, keepFrames, prefetchKeepFrames })` before every film frame when
     `budget.exportTileKeepFrames > 0` and `setRetention(null)` at the end: `keepUntil` is then a film frame (views
     `exportTileKeepFrames` = 6, prefetches the farthest prefetched frame + 2 × 5 = 30; `keepUntil` is reset when the clock
     changes), so the export's tile waits (updates without a frame) neither hurry nor stretch it. A phone prefetches the
     frames +5, +10, +20 (`exportPrefetchAhead`) instead of +5…+40. Behind it a **hard cap**, `maxResidentTiles`
     (`DEFAULT_TUNING`, from the device budget: 120 phone, 160 tablet, 90 with ≤ 2 GB, unbounded on a computer; also in the
     preview): past it `enforceCap` (every update) unloads the ready tiles the current selection did not visit, least
     recently visited first (a prefetch counts half a frame after the update, so a tile ahead outlasts one behind; deeper first on
     a tie; roots stay), and `prefetch` starts nothing. The tiles of the current selection (drawn, shadow casters, their
     ancestors) are never evicted. A computer counts frames the same way but sets no cap. Estimate behind 120:
     ~2.6 MB a tile (imagery texture 512² with mipmaps ~1.4 MB, its canvas ~1 MB, DEM grid, geometry) = ~310 MB at the cap.
   - **Tiles of the film fetched alongside its frames** (`export/filmTilePlan.ts` and `export/tilePreload.ts`).
    Before the first frame, `planFilmTiles` lists the terrain and imagery tiles the engine will ask for, from the camera
    of the film. `sampleFilmPoses` places the camera without terrain (`filmViewAt(…, null, aspect)`, as the shutter does)
    every `POSE_STEP_S` (0.4 s) of film time, at the first and last frame and at every cut (`sameShot`). For each pose the
    plan walks a scratch tree (`createRootNodes` of the engine's area, `TileNode`) with the engine's own rules:
    `engineAreaFor` (the larger area and `detailArea` of an opening or closing « situation », beyond which zoom stops at
    `OUTER_MAX_ZOOM`), the frustum of the real aspect and lens, `screenSpaceError` at the export's LOD height against
    `ERROR_TARGET_PX`, and the imagery detail offset only on a tile at the deepest zoom of the relief (as `imageryOffsetOf`);
    the imagery is the one of the « Date des photos » chosen (`engineOptionsFromSettings`), `planImagerySubtiles` gives its
    URLs. A tile's bounding sphere spans the heights the preview already loaded under it (`heightRange` over
    `engine.sampleHeight` at 9 points, ± 60 m + 10 % of its width), where the engine has tight spheres too; where no height
    is known yet, the track's range (300 m below, 1500 m above). A tile is needed at the first pose that sees it
    (`FilmTiles.times`); the list is ordered by that film time, the coarser tile first, cut at `PRELOAD_MAX_BYTES`
    (estimated with each source's typical tile size: 250 MB phone, 400 MB tablet, 1 GB computer). Not modelled: the
    coarser level of detail a phone takes under its tile cap, the camera raised over the relief, the culled siblings the
    engine loads at low priority, an engine area kept from an earlier, larger track (`resolveEngineArea`). 0.4 to 0.7 s
    for 450 poses on a 100 km track in Node.
    `preloadTiles` fetches the list **while the frames render**, not before: `PRELOAD_ALONGSIDE_CONCURRENCY` (12) at once,
    each server at half of its `maxRequests` (`maxRequestsFor`, the dated source given as `extra`: Esri and Wayback 6, so
    3), `fetchTileBlob` at the `low` network priority, so the engine's requests for the frame go first; a URL whose film
    time the render is past is passed over (`skip`), a URL more than `PRELOAD_AHEAD_TILES` (3,000, about 50 MB of photos) ahead of the frame being rendered waits (`hold`: the HTTP cache drops the entries read longest ago, the tiles fetched far ahead before those already rendered; 7,100 of 27,000 tiles were downloaded twice on a 90 s film), and the run stops with the film (`tiles.done`). The plan also says, for each tile, the first and last time of the film that use it and whether it is shown or only casts a shadow (`tiles`, checked against the engine's own selection in `filmTilePlan.test.ts`). The tiles fetched ahead are kept by the export itself (`filmTileStore.ts`), which the fetcher reads before the network: a tile stays until the last frame that uses it, then goes, under a ceiling by device (`FILM_STORE_MAX_BYTES`: 100 MB on a phone, 200 on a tablet, 500 on a computer; the tile read longest ago goes first). The browser's cache is no longer what carries a tile from the preload to its frame. A request without an answer is asked a second time after `hedgeDelayMs`: four times the median of the server's last answers, between `TILE_HEDGE_MIN_MS` (0.5 s) and `TILE_HEDGE_MAX_MS` (2 s), so a slow moment of the server cannot lengthen the wait without limit. A tile of an offline
    pack is not fetched. A dated tile that fails (a 404 the browser cannot read, or a network error) is asked for from the
    latest photos (`FilmTiles.fallbacks`), as the engine draws it; the failures are asked once more at the end, those left
    are counted by server in the breadcrumbs (« échecs hôte ×n »). The preload asks through the view's fetcher
    (`sessionTileFetcher().fetchBlob`): a tile the render asks for meanwhile joins the same request, and the two together
    stay within each server's limit. The bytes wait in the film's store (`filmTileStore.ts`), which the engine reads
    before the network; a tile the store dropped is fetched again. `timings.preloadMs` is the planning time.
    Measured (a script outside the repository: headless Chrome on the GTX 1060, cold profile, the sample in 1080×1920, 12 s at
    10 i/s, 120 renders, responses counted with `fromCache`): fetched before the first frame, the full list covered 92 % of
    the render's requests but cost 157 s of waiting, 276 s in all; the old corridor list 35 s and 34 % covered, 142 s in
    all; alongside the frames, 118 and 121 s in all. The page cannot tell a cached tile from a fetched one: the timing of a
    cross-origin resource (`deliveryType`, `transferSize`) is hidden without `Timing-Allow-Origin`, and the time to headers
    is unreliable while the page renders (a count tried that way said 35 % where the browser said 92 %).
  - **Data saver**: with `navigator.connection.saveData` (`dataSaverOn`: Android Chrome, Edge; Safari, hence an iPhone and
     Chrome on it, does not tell) the preload is skipped, the frames fetch the tiles they need (breadcrumb « préchargement
     ignoré »).
   - **The cap is hard: the level of detail gives way** (phone, tablet). A low view looking at the horizon in a portrait
     film needs 220–390 tiles by itself (iPhone 12: 147 → 224 loaded during the « descente », tab killed), so the
     selection is made to fit: `solveLodLevel` multiplies `errorTargetPx` by `LOD_STEP` (1.1) per level, 0 to
     `MAX_LOD_LEVEL` (28, ×14.4), and keeps the finest level whose selection fits `maxResidentTiles` (bisection: a
     selection only gets smaller with the level). The step is small because the level hovers around the budget (the count
     moves with the tiles loaded, whose bounding spheres are tight, and with the camera): at ×1.25 it flipped between two
     levels every few frames of a zoom and each flip redrew a third of the view (simulated dive of 150 frames: 8 frames redraw
     8 tiles or more, up to 43 % of those in view), at ×1.1 a few tiles at a time (2 frames, 29 % at most). The count is
     `countSelection` (`quadtree.ts`): the nodes the selection visits once everything it asks for is loaded (drawn
     tiles, their ancestors, the culled children of refined nodes, i.e. the shadow casters), readiness ignored, stopped
     past the budget; a few passes over at most ~120 nodes per update. A larger error target coarsens the distant tiles
     first: the ground under the camera stays at the deepest zoom. The cap counts the tiles **loaded or loading**
     (pending loads hold fetches and decode copies): `enforceCap` runs before the loads start and makes room for them,
     cancelling unvisited loads too, and a phone loads 6 tiles at a time (`maxTileLoads`, 12 tablet, 24 computer).
     The preview keeps its level and goes one level finer only when that selection holds within `LOD_RELAX_SHARE`
     (90 %) of the budget, one step per update: no back and forth on a still or slow view. An export (frame retention
     set) keeps its level the same way and goes as many steps finer as fit that share within one update, so the frame it
     waits for gets its level before it is drawn. It used to solve the level from scratch at every update: on the test
     dive the level then changed 18 times over 150 frames, 12 of them back and forth, and the ground changed definition
     in the film; kept, it changes 3 times, one level coarser on average. A frame now depends on the frames before it:
     an export resumed after a stop may change level once at that place. The level still
     reads the tiles' bounding spheres, tight once loaded, like the selection itself. `stats.lodFactor` gives the
     multiplier (1 = full detail). Simulated (fake tiles, 720 px portrait, 300 m, 2° below the horizon, z15): 376–393
     tiles without the cap, 120 at most with it (loaded + loading, every update), level 5–6 once settled (×3.1–3.8),
     about ten one-step changes over 150 frames; the nearest tile stays z15, the farthest drops from z11 to z9, and
     ~40 tiles are drawn in view instead of ~137. Computer: budget unbounded, level 0, selections bit-identical.
     Not done: not loading the culled children on a phone (~45 % of the budget in
     that view goes to tiles out of the frustum, but they are the shadow casters).
   - Bounding sphere: from the geometry if loaded, otherwise from the tile bounds with a height range: [-500, 9000] m for a root, and for a child the relief of the nearest loaded ancestor (`setHeightRangeFromGrid`: min and max of its DEM, plus 60 m and 10 % of the tile's width, as `heightRange` of the export's tile plan). The wide range made a far, unloaded child count as visible (radius of 4.7 km or more even for a 1 km tile), block the replacement of its parent and load early. On the sample export (1080×1920, 12 s, cold cache) the preload asked for 994 to 1,026 different tiles instead of 1,174.
   - Material: `MeshStandardMaterial({ map, roughness: 1, metalness: 0 })`, `side: FrontSide`.
   - `sampleHeight` allocates nothing (scratch tile fractions, no closures; the labels' lines of sight call it ~6000 times a frame) and keeps the tile coordinates at zoom 0 to derive those of every level exactly (`sampleTileMeshAt`).
   - `sampleHeight` = the terrain **as drawn**: the triangles of the tile drawn at the point (`sampleTileMeshAt`), else
     (off the view) the deepest loaded tile there, else the `HeightField` (tree rebuilt after a change of imagery).
     The track, the marker and the labels therefore lie on the visible mesh: never on a finer grid the mesh does not
     show yet (or no longer), never on a coarser one or at sea level because the LRU evicted the grid of a drawn tile.
     Reading only the LRU `HeightField` (100 grids of 512 px on a computer, for up to ~390 drawn tiles in a chase view)
     left a 540 km track without elevation with thousands of points on screen at 0 m in most re-drapes and jumps of
     200 to 500 m (p95) between them (simulated flight in Corsica, 0.1.0 included).
   - `onChange` fired (coalesced per frame) when a tile becomes ready or is removed, or the drawn tiles change (a
     refinement from loaded children, a return to the parent) → the track re-drapes.
7. **Scene** (`scene/`):
   - `FlyoverCanvas`: `<Canvas gl={{ antialias: true, logarithmicDepthBuffer: true, alpha: true }} camera={{ fov: 50, near: 1, far: 5e6 }} flat>` (the film is always shot with this 50° vertical field of view, `CAMERA_FOV_DEG`)
     (no tone mapping: orthophotos are already displayable images), `HemisphereLight` 1.2 + `DirectionalLight` 2.0 (fixed SE sun;
     with three's 1/π shading a flat ground renders ~0.88 of the albedo), glacier sky `#A9CCD9` → paper `#F5F2EA` background as a CSS gradient behind the transparent canvas.
   - `TerrainLayer`: creates the engine in a `useEffect` and disposes it in the cleanup (StrictMode-safe; never in a useMemo), recreates it
     only if the frame changes or if the tracks leave the current `area` (area = `expandBounds(bounds, 25 km, min 40 km)`, sticky; with a region view, that area becomes the
     `detailArea` of a 500 km wider one, where tiles stop at `OUTER_MAX_ZOOM` = 11: `engineAreaFor`),
     adds `engine.group` to the scene through `<primitive dispose={null}>`, `useFrame` → `engine.update(camera, size.height)`,
     pushes a copy of `stats` to the store at ~4 Hz (only if changed), `setOptions` with only the changed keys when the settings change.
     Exposes `{ engine, frame }` through a context to `TrackLines` and `CameraRig` (which must be rendered inside it).
   - `TrackLines` (component; the line objects, draping, colours and styles in `trackLineSet.ts`, no React, so the
     component file keeps React fast refresh): for each track, `Line2` (three/addons/lines) 4 px wide, color `track.color`, densified points (step ≤ 10 m),
     height = `(engine.sampleHeight(lon,lat) ?? pt.ele ?? 0) * exaggeration + 3` (the drawn surface, see above); on a
     flight (`track.flights`) `max(terrain, pt.ele − offsetM) * exaggeration + 3` (`trackHeightM`, `src/flyover/flights.ts`,
     the one rule of the line, the marker, the camera aim, the ghost racers and the track picking). A flight also gets a
     curtain (translucent strip from the line down to the terrain, stopping on a pass of the flight under it, `passUnder`:
     the turns of a thermal read as stacked bands; « Longueur du rideau » `trackStyle.flightCurtainM`, 20–1000 m, 150 m by default, its
     maximum down to the ground, re-drapes; `CURTAIN_TOP_ALPHA` 0.2 at the line) and a ground shadow (ribbon widened in screen space),
     `FlightPiece`s built per flight in `trackLineSet.ts` (materials in `trackLineStyle.ts`, cut at the marker per pixel),
     and its line width follows the depth (`flightWidthFactor`, ×0.6 to ×1.6, eased by `flightEase`). Re-draped on
     `engine.onChange` (150 ms debounce, 600 ms at most while the drawn tiles keep changing).
     Depth-tested only: the relief hides the parts behind it. (A translucent pass without the depth test, meant as a
     faint hint, was dropped: the round caps of the 10 m pieces overlap by several pixels and its alpha piled up into
     an opaque line from a few km away.)
     No start / finish mesh: `Labels` pins them (see "Climbs and labels").
   - `CameraRig`: `OrbitControls` (drei) with damping, `maxPolarAngle = 85°`, `minDistance = 30`, `maxDistance = 400 km`;
     `computeFitView(bounds, frame, groundHeightM)` (`scene/CameraRig.tsx`): target = center, camera to the south-east, pitch 40°, distance = 1.4 × box diagonal (min 2 km).
     On each `change` of the controls (orbit, pan, zoom, damping, fit; not while playing or exporting), `liftAboveGround` raises the
     camera to `FREE_CAMERA_CLEARANCE_M` = 30 m above the exaggerated terrain under it (`engine.sampleHeight`): the tile mesh cuts the
     corners of the elevation grid by a few tens of metres on steep relief; below the flyover's 80 m, so a flyover view is never moved.
     Also when the ground changes under a camera sitting still: on `engine.onChange` (finer tiles, at most once per frame) and on
     a change of the exaggeration, one sample, `wakeScene` only if the camera was lifted (same conditions).
8. **State** (`store.ts`): `tracks: Track[]`, `addTracks`, `removeTrack`, `clearTracks`, `settings { terrainSourceId, imagerySourceId,
   imageryZoomOffset, exaggeration, … }` (the terrain keys; the other groups are described in their own sections), `setSetting`, `terrainStats`, `bounds` (union of the tracks) and `frameOrigin` (centroid of the
   first batch rounded to 0.01°, fixed as long as a track remains); the engine `area` is derived in the scene (`TerrainLayer`).
   `fitRequest` (counter incremented to request a reframing), `loading` (import failures go through the messages, see "Interface"). On the first import, the imagery switches automatically to
   the source of the country of the track (`defaultImageryFor`, once the outlines are loaded; regions before countries), or to Esri World Imagery (never to EOX), unless the user has already picked a source by hand.
9. **UI** (`ui/`): see "Interface" (shell, tabs, top bar, export drawer, status bar). Labels in
   French or English (see "Internationalisation"). Design system: `src/ui/theme.css`.
