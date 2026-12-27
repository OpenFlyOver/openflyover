# Video export and poster

The video export (encoders, render queue, quality) and the poster.

## Video export

- Since the flyover is a pure function of `playback.progress` and the film time, a film is a list of film times
  (`buildFrameTimes`: ramp 0 → duration over `duration × fps` frames, plus 1 s held at the start and 2 s at the end) and the matching
  progress values (`buildFrameSchedule`); each frame sets both (`setProgress(progress, time)`). `ExportController` (in `TerrainLayer`) runs the
  request placed in the export store (`src/export/store.ts`, separate from the application store). `runExport` is one
  function per stage: `prepareRun`, `createFixedView` and `createFrameDriver` set the run up, then `renderStill`, or
  `openEncoder`, `startTilePreload`, `renderFilm` and `finishFilm`; `failRun` on a failure, `restoreScene` always. During the run: playback paused,
  `frameloop 'never'`, renderer and camera at the video size with a pixel ratio of 1 (reapplied before each render;
  canvas shown letterboxed during the export), pointer disabled.
- The schedule follows the film clock (see "Film and timeline"): the ramp lasts `clock.totalTime()` (opening and closing
  included) and frame k shows `clock.progressAtTime(k / (n − 1) × duration)` at that film time (speed sections and stops as in
  the preview; held frames reuse the already composited image, except when the view moves with time: opening
  and closing shots, orbit stops, orbit and cinematic styles, or when the timed overlay changes (`overlayTimedState`:
  opacities of the cards, the texts, the photos and the videos of the timeline, plus the film time while a full-screen
  photo moves or a video is visible; a text that appears during a fixed stop is therefore rendered, and so is a video
  during a stop); the images of the visible photos and videos are decoded before the frame is rendered
  (`loadFrameMedia`, since composition must follow rendering in the same task; `releaseFrameMedia` at the end of the export).
  **Views not rendered again**: a frame whose overlay alone changed over a view that stays (same sub-frame progresses,
  and the view does not move with time or the film time stands still) is composed over `sceneCopy`, a copy of the view
  and its sky taken when the hold starts (only then: `schedule[i + 1] === progress`, so the flight pays no copy); and a
  frame covered by a full-screen photo or clip at full opacity, its picture or frame decoded (`sceneHiddenAt` →
  `mediaCoversFrame`: the crop fills the frame, a photo is a JPEG and the export's `CanvasSink` decodes clips without
  alpha, over black, so the image is the same bit for bit) renders no view at all, the next frame rendering again
  (`previous` reset). `timings.rendered` counts the
  views rendered, so « n images (m rendues) » shows the gain.
  Videos: exact and reproducible frame, never real-time playback; `createExportVideos` opens each visible
  video with mediabunny (`CanvasSink`, rotation applied, 3 rotating canvases) and `createClipReader` gives the last
  frame that starts no later than the requested time in the file, reading forward (each frame decoded once);
  going back or jumping more than 2 s: reopened at the keyframe; an unreadable video stops the export with a
  message; the frames held at the start and the end stay frozen at
  times 0 and duration).
- For each progress value (`renderSettledFrame`, `src/export/capture.ts`), the frame **settles** (`settle`) until the **view is final**,
  then it is drawn once. A settle pass is an R3F `advance(false)` that draws nothing: the layers update (the flyover rig
  places the camera, TerrainLayer selects the tiles for it) but neither the renderer nor the post-processing composers
  render (`withoutDrawing`: `gl.render` and `EffectComposer.prototype.render` are no-ops for its duration). The view is
  final when `stats.pendingVisibleTiles === 0` right after an `engine.update` of the camera that will be captured, i.e. the selection
  of that update asks for no tile that is loading (DEM and imagery together: a tile is `ready`, hence drawable, only with
  its texture), queued or waiting for its retry (export), and has no child left to request after its parent loaded (the
  update that finds a parent ready queues the children, so the count is not 0 until the finest level is in). Limit 5 min
  per frame (`DEFAULT_SETTLE.timeoutMs`, shared by the settles of one frame, longer than two retry chains of the engine in
  a row). `renderSettledFrame` resolves `'complete'`, `'timeout'` or `'missing'` (`stats.missingVisibleTiles > 0` at the
  capture). Anything but complete **stops the export like a cancel** (file removed) with an error naming up to three
  tiles: host, z/x/y, layer, cause, attempts (`tileFailureMessage`); counted as `timeouts` or `givenUp` in the timings,
  the console line and the history, logged with `console.error` and a breadcrumb. The same applies to a 3D still and the
  3D poster. While tiles load, nothing is drawn: every 16 ms only `engine.update` runs for the camera of the pass
  (`updateTiles`; the other layers load their data per track, not per view). Once the view has its tiles the pending
  re-drapes of the track and labels run right away (`flushDrapes`, instead of their delay), the camera is placed again if
  the final terrain moved it, and the frame is **drawn once** (`advance(true)`, with the clouds' noise slices): a frame costs
  one render whatever the tiles take. That render selects the tiles once more: if its selection asks for any (the view moved
  since the last check), the frame settles again and is drawn again (rare). Why the passes need no draw: what a draw leaves
  behind (matrices, uploads, the shadow fit, the effects' state) is recomputed by the next draw from the scene as the layers
  left it, and the camera's matrices are refreshed by `engine.update` itself (`updateCameraState`), so the captured render
  is the one the old intermediate renders led to. Without it, a frame waiting for tiles costs 3 renders with clouds (one to
  place the camera and select, one once the tiles came, the final one) (an iPhone 12 export averaged 2.33 renders per
  image, and trying the final render first wastes a whole
  render, clouds included, whenever it asks for tiles). Here: 1 (« rendus par image » 1.00, plus the rare redraw), and a
  pass costs a few milliseconds of main thread, no GPU time. `timings.renders` counts the draws only (the GPU timer too).
  The camera is repositioned (progress shifted by 1e-9) only if the final terrain moves it
  by more than 1 m, never after a timeout. Every 5 rendered frames, the tiles for frames +5 to +40 are
  requested ahead of time (`engine.prefetch`), and again at most every 100 ms while a frame waits for its tiles
  (`PREFETCH_WAIT_MS`), and those of the next frame (+1, `NEXT_FRAME`) right after each frame is drawn, before the
  wait for the GPU (`waitForGpu` reads a pixel, which blocks the page but not the network nor the tile workers: about
  0.2 s per image on an iPhone 12, during which the next frame's tiles now load): the network is mostly idle during those waits (one load in flight out of 24 was typical), and
  a prefetch only reaches one level deeper per call (children are selected once their parent is loaded). Prefetches (and the preview's retries) are fetched at a low network priority (`priority: 'low'`, Priority Hints, `BACKGROUND_PRIORITY` in `terrain/fetch.ts`; ignored where unsupported): the browser serves the tiles the frame waits for first. During an export the look-ahead has **its own share** of
  `maxConcurrentLoads × prefetchLoadShare` loads, counted apart from the view's (`prefetchLoadsInFlight`): the view's loads
  counted before, and a frame waiting for tiles left it nothing to start. The engine may then have more loads open than
  `maxConcurrentLoads`, but the fetcher's own limit on connections is unchanged and serves the ranks in order. Also during an
  export the view's off-screen children (priority < 0) are fetched after the look-ahead (`CULLED_RANK`), not before it. The
  preview keeps the former rules.
- The WebGL image is composited in the same task as the render onto an `OffscreenCanvas` (sky gradient, image, then overlay
  `DrawOverlay(ctx, { progress, time }, w, h)` after loading its fonts, `time` = `overlayTime(clock, progress,
  frame time)`; still image: current playback time), then encoded by mediabunny (WebCodecs): MP4 H.264,
  otherwise MP4 HEVC, WebM VP9, WebM VP8, the first one accepted by `VideoEncoder.isConfigSupported`; bitrate = pixels × 24 × (fps / 24)^0.7 × 0.16 /
  0.28 / 0.44 bit depending on quality (1080p24 « Haute »: 13.9 Mbit/s), corrected per codec, bounded to 1–80 Mbit/s; keyframe every 2 s.
- **Direct write to disk** when `capabilities.canStreamToDisk` (desktop, or a browser with `showSaveFilePicker`:
  Chrome, Edge): the "Exporter la vidéo" click first asks where to save (`chooseVideoDestination`, called before any
  `await` because the browser picker requires a user gesture; dialog closed = no export; picker
  failure = in-memory fallback) and the export request carries the resulting `WritableFile` (`request.destination`). The encoder
  then writes through mediabunny's `StreamTarget`, in 4 MiB chunks written at their position (`STREAM_CHUNK_BYTES`); MP4
  without "fast start" (`fastStart: false`: `moov` after the frames, `mdat` size patched at the end), read by all
  players and editing software, whereas fragmented MP4 is less widely supported; WebM as is. The codec follows the extension of the
  chosen name (`candidatesFor`: ".webm" typed → VP9 / VP8). Cancel, error or write failure: mediabunny closes its
  stream even on cancel, so the encoder's intermediate stream calls `discard` (not `close`) when the session
  is canceled; `cancel` still calls `discard` afterwards (case of a stream in error) and so does `ExportController` when
  the export fails before the encoder; a request canceled before being picked up, or refused (export already running), deletes its
  file in the store. Result: `url: null`, the toast says "Vidéo enregistrée dans <nom>" and the drawer
  "Enregistrée dans <nom>", without a new download. The drawer shows "Enregistrement direct sur le disque";
  otherwise, above an estimate of 1.5 GB (`MEMORY_WARN_BYTES`, `warnsInMemory`), it warns that the film kept in
  memory may saturate the tab.
- Otherwise an in-memory file (MP4 with its index at the start), downloaded at the end. Written through the same chunked
  `StreamTarget` as the disk, collected as `Blob` parts (about 1× the file in memory at the end, not 3×).
- **Sound** (music and video sound): before the first frame, `mixFilmAudio(film, …)` (`src/film/audio.ts`) mixes the
  film's sound in an `OfflineAudioContext` (48 kHz, stereo) over the exact length of the video (`frame count / fps`,
  held frames included), each music track placed at its film time + the frames held at the start (`round(1 s × fps) / fps`:
  it starts with the film, not during the still waiting frame), read from `inS` over its played duration, gain automated by
  the `musicEnvelope` points (`musicMixPlan`, pure), then a shared bus whose gain follows the ducking under the videos
  (`filmMixPlan`, pure: `music`, `clips`, `duck`). The sound of each heard video (see "Video sound") is decoded
  once by mediabunny (`decodeClipSound` in `film/video.ts`: `AudioBufferSink` on WebCodecs, chunks placed at their
  sample position by `joinSoundChunks`, pure and tested, a single `AudioBuffer` from `inS` over its played duration) and placed
  at the same film time + held frames, directly on the output (never ducked), 20 ms fades at the edges. Rendering
  identical from one export to the next, never in real time; an unreadable file stops the export with a message (for a
  video: "coupez-le dans l'inspecteur"), a video without a sound track stays silent; nothing to hear: no sound track.
  **Once per batch**: `filmSoundtrack` (`export/soundtrack.ts`, imported by the export only: the batch module stays free of the audio code) keeps the last mix, loudness applied, while the batch store is
  `running` (« Plusieurs formats », « Un film par trace », the render queue); the next export with the same film and media
  table objects, the same start offset, length and target loudness gets a copy of it (the loudness pass and the encoders
  may change the samples they get) instead of decoding and mixing again; the end of the batch drops it. The encoder (`createVideoEncoder(…, { audio })`) picks AAC in MP4,
  otherwise Opus (`AUDIO_CANDIDATES`, `canEncodeAudio`, 192 kbit/s; Opus only in WebM), adds the sound track
  (`AudioSampleSource`) and feeds it samples as the frames go, 1 s ahead (`AUDIO_LEAD_S`, chunks of at most
  1 s, separate `f32-planar` planes) so the two tracks interleave, the rest at the end; same path in memory and
  on disk. No audio codec: silent film, `audioCodec` null and note "sans le son : ce navigateur ne sait pas
  l'encoder" next to the result (`ExportResult.note`, "avec le son (AAC)" otherwise). The panel says it before the render, under its settings, when the film has music or a clip with sound
  (`soundCodecFor`, the same question as the encoder; « Le film sera exporté sans le son »). Drift between picture and sound:
  at most one and a half frames at the end of the film (the ramp has `round(duration × fps)` frames). Memory: about 23 MB per minute
  of film for the mix, plus the decoded sound of the heard videos (about 23 MB per minute of video in 48 kHz stereo).
- Everything is restored at the end of the export, on error or on cancel (size, pixel ratio, frameloop, pointer,
  progress). Setting `settings.video { aspect, resolution, fps, quality, manualBitrate, bitrateMbps, codec,
  keyframeIntervalS, audioKbps }` in the project document (old `video.format` converted and missing fields filled by
  `withVideoDefaults`). `quality` drives the render tier and, unless `manualBitrate`, the bitrate; `bitrateMbps` (1–80)
  overrides it for every codec (`targetBitrate`, still bounded by the device cap); `codec` 'auto' (H.264 › HEVC › VP9 ›
  VP8) or 'avc' / 'hevc' / 'vp9' (only those the device encodes are offered: `encodableCodecs`); key frame interval
  0.5 / 1 / 2 / 5 / 10 s; audio 96–320 kbit/s; passed to the encoder as `request.encoding` (`videoEncoding`). The Vidéo
  panel groups them in « Image », « Encodage » and « Rendu ». formats 16:9, 9:16, 1:1, 4:5, 21:9 × short side 720p, 1080p, 1440p, 4K
  (`videoSize`); 24 / 30 / 60 fps.
  **Platform presets** (`PLATFORM_PRESETS`, chips of « Image »): YouTube 4K (16:9, 4K, 30 i/s, H.264, 40 Mbit/s), YouTube HD
  (1080p, 12), Reels / TikTok / Shorts (9:16, 1080p, 10), Instagram / Facebook (4:5, 1080p, 8) and square (1:1, 8): one click sets
  aspect, resolution, fps, `codec: 'avc'` and a bitrate by hand (`withPlatformPreset`, one undo step; the quality, key frames, sound
  and name stay; `platformPresetOf` lights the chip the settings match exactly), and `margins: true`.
  **Safety margins** (`video.margins`, « Marges de sécurité », false by default): the overlay keeps `SAFE_MARGIN` (5 %) from each
  edge and, in 9:16 / 4:5, out of `phoneInterfaceFor`; off, `EDGE_MARGIN` (2 %) and no interface areas. `overlayExtras` passes it to
  `drawOverlay` (`OverlayExtras.margins`), which sets `Painter.margin` for the widgets and the style structures. `withVideoDefaults`:
  a setting saved without it gets `true` when it matches a platform preset (its film was made for one), else `false`. A phone or tablet still caps the size
  (`exportResolutionNote`). **File name template** (`video.nameTemplate`, `''` = the track's name, ≤ `NAME_TEMPLATE_MAX` = 120):
  `expandNameTemplate` with `{project}` `{track}` `{format}` `{resolution}` `{fps}` `{date}` (the recording's date, else today), an
  unknown word left as typed; for a single film (the batches keep « projet – format »). **Time before the first film**:
  `rateFromHistory` reads the last film rendered to the end from the history (the same rate as `filmRate`, per frame and
  megapixel) when none was measured this session, and `estimateRenderSeconds` gives « ≈ … d’export » in the summary (cold tiles make
  a first film slower: it is an estimate, which the summary's tooltip says). **Forests and snow in the estimate**: the rate is
  that of the last film (`lastFilm`, the one `rateFromHistory` reads; every film of a session is in the history), and the
  estimate multiplies it by `layersRatio(that film's layers, the layers to render)`, from `layersCost` = 1 + forests
  (`FOREST_COST_AT_60` = 0.15 × density / 60, when on) + snow (`SNOW_COST` = 0.03, unless « Aucune »). The 15 % comes from a
  measurement (« Forests »: +16 % triangles at 60 trees per hectare, assumed proportional to the density), the 3 % is the
  extra term of the terrain's fragment shader; both are rough, and tile waiting and encoding do not change with them. A film
  recorded without its layers (`RenderSettings.snow` / `forest` absent): no correction, the rate as it is.
  The batch estimate (`estimateBatch`) does not use it. **The length, said before the start** (`export/renderTarget.ts`, pure, tested): the target is `targetMinutesPerFilmMinute(kind)` = 10 minutes of rendering per minute of film on a phone or a tablet, 30 on a computer; when the estimate is known and above it (`exceedsTarget`; no history, no estimate, no warning) the panel says so in one sentence and `speedUps` lists the buttons, each a normal setting change (`video.quality` one step down, `video.resolution` one step down, `clouds.quality` one step below the effective one), only those that change what is rendered in the current state (not at the floor, not above the device's size limit, clouds shown, a sub-frame cap lowered with motion blur on). **Where it goes**: the website's save dialog has an `id`, so Chrome / Edge reopen on the
  last folder; the desktop one is opened on the folder of the last film (`openflyover.lastFilmFolder`) and, after the export,
  « Ouvrir le dossier » shows the file in the system's file manager (`Platform.revealFile`, the opener plugin's
  `reveal_item_in_dir`, permission `opener:allow-reveal-item-in-dir`; `ExportResult.path`). The website cannot reveal a file.
  **Loudness** (`src/film/loudness.ts`, « Volume » in « Encodage », `video.normalizeLoudness` off by
  default and `loudnessLufs` −14 / −16 / −23, → `VideoEncoding.loudnessLufs`, null when off): `ExportController` runs
  `normaliseLoudness` on the mixed soundtrack in place before the encoder gets it: `measureLoudness` is ITU-R BS.1770-4 (the two
  K-weighting biquads at 48 kHz, 400 ms blocks at 75 % overlap, absolute gate −70 LUFS, relative gate −10 LU; null for silence or
  another sample rate), the gain is the target minus it (at most `MAX_GAIN_DB` = +15 dB up) and `limitPeaks` is a look-ahead
  limiter (5 ms: the minimum gain needed over the next 5 ms, averaged over as long, so it never exceeds what a sample needs) on
  a 4× oversampled (Catmull-Rom) peak, ceiling −1 dBTP. Pure functions; tests on a 997 Hz stereo sine (−23 dBFS reads −23.0 LUFS,
  as EBU TECH 3341 gives). The preview is not normalised.
  **AV1** (`video.codec: 'av1'`, MP4): offered only where the device encodes it (`encodableCodecs`)
  and used only when chosen (`AV1_CANDIDATE` is not in `CODEC_CANDIDATES`, so « Automatique » never lands on a slow software
  encoder), bitrate factor 0.5 of H.264; the native ffmpeg path does not assume an AV1 encoder (null, like HEVC). **Image
  sequence** (`src/export/sequenceEncoder.ts`, « Séquence d'images PNG », `ExportRequest.sequence = { folder }`): a
  `VideoEncodeSession` that writes frame `i` as `<name>_00001.png` through `canvas.convertToBlob` into the folder picked on the
  click (`pickFolder`: `showDirectoryPicker` on Chrome / Edge, the folder dialog on the desktop; written flat, no subfolder), no
  sound (`mixFilmAudio` skipped), no held frames (holds 0), a frame the controller repeats (`composed === null`: a hold) is written again with the bytes of the previous PNG (`repeatFrame(index)`, optional on `VideoEncodeSession`) instead of a new `convertToBlob`, `ExportResult.fileName` the pattern `<name>_#####.png`; a cancel keeps
  the images already written (a closed file cannot be removed through a folder). `VideoEncodeSession.codec` is a `SessionCodec`
  (container and codec as strings) so that `png/png` fits. **ProRes** is not offered: WebCodecs cannot encode it (mediabunny only
  muxes it), and the desktop route would be the system's ffmpeg (`prores_ks`, `.mov`) with a new choice of the native encoder.
- Render scale `exportRenderScale` = short side / 1080 (1 outside export): track width and label size, in
  pixels, are multiplied so that a 4K film looks like the 1080p one. Markers do not need it (their size is a fraction of the
  flight camera's distance, hence a constant fraction of the frame).
- Still image ("Image fixe" button in the « Affiche » mode, `startStill` in `src/poster/export.ts`, type from `settings.poster.type`): same request with `still { progress, type }`, the current playback
  progress, at the video's format × resolution size. Same path as the film (size, pixel ratio 1,
  render scale, `renderSettledFrame`, `composeFrame` with the overlay if it is shown), a single frame rendered at the
  progress shifted by 1e-9 so that the camera is placed by the current style (and not the hand-orbited view), then
  `OffscreenCanvas.convertToBlob` (JPEG quality 0.92; extension based on the type obtained). Name: `<trace> <progress> %` (`stillBaseName`).
  Restoration identical to the film.
- Overview still image (poster): `still.overview` and `still.compose` (see "Poster").
- Motion blur (`settings.lens.shutter`): up to 8 renders per frame across the open shutter (fewer when the view barely
  moves), averaged by the composer (see "Lens").
- **Overlay only** ("Habillage seul (fond transparent)" (overlay only, transparent background) checkbox in the drawer, drawer state, not saved): to lay
  the overlay over your own footage in editing software. `overlayOnly` request: same `buildFrameSchedule` /
  `buildFrameTimes` as the film, hence the same frames, at the same instants, frame for frame; `runOverlayOnly`
  (`ExportController`) does not touch the scene (no size, no `frameloop`, no waiting for tiles, no WebGL image) and does not
  mix the sound. Each frame is redrawn (`composeOverlayFrame`: canvas cleared, transparent, then `DrawOverlay`
  with `loadFrameMedia` before), then encoded as WebM / VP9 with transparency (`createExportEncoder(…, { transparent })`,
  sole candidate `ALPHA_CANDIDATES`; on the Linux desktop, ffmpeg: see "Video export without WebCodecs"): mediabunny (`alpha: 'keep'`) splits color and alpha in a worker and encodes
  the alpha with a second VP9 encoder, stored next to each frame (`BlockAdditional`, `AlphaMode` header). The
  browser therefore only needs an ordinary VP9 encoder, checked by `isConfigSupported` (`pickCodec`); without VP9,
  the drawer says so and disables the button (no fallback to a PNG image sequence: thousands of images in memory, and
  of little use). Same destination as the film (disk or memory, desktop included), same cancel (`abandon`: file
  deleted). Name: `<trace> habillage.webm`. No size estimate (nearly empty frames, well below the target
  bitrate); times not counted in `secondsPerMegapixel`.
- **Quick draft** ("Brouillon rapide" button next to "Exporter la vidéo", video output only, disabled like it): the same
  film, made cheap to check the framing, the pacing and the texts. `draftRequest` (`store.ts`) holds the list of overrides
  in one place: 360 px on the short side in the same aspect, at most 15 frames per second, quality "Standard", bitrate
  from the quality, nothing kept to resume, name `<trace> brouillon`. The `draft` flag also makes the clouds take the
  tier's quality even when chosen by hand (`CloudsLayer`) and one render per frame (`ExportController`); a draft is not
  in the render history nor in `secondsPerMegapixel`, and the user's settings are never changed.
- **Extract** (« Étendue » at the top of the drawer, shared by "Vidéo" and "Plusieurs formats": "Film entier" or "Zone
  de lecture", the work area of the timeline, `film/workArea.ts`). The choice is `exportWorkArea` in the app store,
  false again as soon as the area is removed; "Exporter l'extrait" of the timeline (its bar and "Options du film") sets it and opens the drawer on "Vidéo"
  (`askExportZone`).
  `filmExtent(extract)` (`schedule.ts`) gives the request its `window` (the in and out points, film seconds) and no
  hold, so `buildFrameTimes` keeps only the frames inside; the one video, the batch (`BatchContext.film`) and the render
  queue (`QueueItem.extract`, kept with the item since the work area is not in the project) all go through it. The
  soundtrack is mixed from the start of the film and its part before the first frame is dropped (`filmSoundtrack`,
  `skipS`), so music, fades and ducking fall where they do in the whole film. Nothing is kept to resume; name
  `<trace> extrait`. "Un film par trace" always makes whole films (each track has its own length); the still image and
  the poster are not concerned.
- **Batch rendering** (`src/export/batch.ts`, "Plusieurs formats" mode of the drawer): `buildBatchJobs(selection, still
  image format)` gives the checked films (format × resolution, in the order of `VIDEO_ASPECTS` then `VIDEO_RESOLUTIONS`,
  keys `16:9@1080p`), then the still image (playback position, PNG, in the "Vidéo" mode format) and the poster (its
  settings, `startPoster`). Frames per second and quality: those of `settings.video`. Names: `batchBaseName` →
  "<projet> – 16x9-1080p", "<projet> – image 16x9-1080p", "<projet> – affiche" (`effectiveProjectName`).
  `runBatch` runs the jobs one by one (a failure does not stop the next ones; a canceled job, or a cancel
  requested between two jobs, cancels all the remaining ones), each through `exportJob`: the same request and the same
  `ExportController` as a single export (view restored after each one, shared tile cache), waiting for the end through
  `settledExport` (store subscription), then `takeResult` (the store returns the result without revoking its URL: the batch
  keeps each file). "Annuler" in the top bar cancels the current job, hence the whole batch; "Tout annuler" (cancel all)
  does too (`useBatchStore.cancel`). The "Vidéo" drawer neither downloads nor announces anything during a batch: the batch does it.
- Batch destination: with direct writing and a folder picker (`canPickFolder`: desktop, or
  `showDirectoryPicker` in Chrome / Edge), a folder is requested on the "Tout exporter" click (before any `await`);
  each film is written there as it is encoded (`WritableFolder.createFile` → `WritableFile`, extension based on
  `pickCodec`), still images and poster copied at the end (a file with the same name is replaced). Folder refused = no export;
  picker failure or no picker = each file kept in memory and saved as soon as it is ready (download,
  `saveUrl` on the desktop), its URL kept for "Enregistrer à nouveau" (save again) until the next batch.
- **One film per track** ("Un film par trace" source of the "Plusieurs formats" mode, only with a folder picker
  and direct writing): "Choisir le dossier des traces…" (choose the tracks folder) reads a folder (`pickReadableFolder`:
  `showDirectoryPicker` in read mode, or the desktop folder dialog, which adds the folder and its files to the fs
  scope, `read-dir` / `read-file` permissions already granted); `trackFiles` keeps the GPX / FIT files, sorted by name ("Sortie 2"
  before "Sortie 10"). "Tout exporter" asks for the output folder, then `useBatchStore.runTracks` → `runTrackFilms`:
  for each file, `show` imports it alone (`importFile`) and displays it in place of the tracks (`clearTracks` +
  `addTracks`, like opening a project) with the automatic film (`trackFilm`: shots, options and music from the user's
  film; its stops when they are generated; speeds, framings, texts, media and points of interest removed), starts the track's landmarks and
  weather and waits for them (`TRACK_DATA_WAIT_MS`, 30 s at most); then the checked
  jobs go through `runBatch` / `exportJob`, request derived from this track's clock (`shownFilm`), names
  "<fichier sans extension> – 16x9-1080p.mp4" (`trackFilmName`). Unreadable file or failed film: track flagged,
  move on to the next one; track without timestamps: film without weather or time, as if loaded by hand. Progress
  "3 / 12 · Sortie 3.gpx · 42 %" (`trackProgressLabel`), "Tout annuler" as for the batch. At the end, whatever happens,
  `restore` puts back the same objects (tracks, settings, frame origin, playback): "Enregistré" remains, and the undo
  history, suspended for the whole run (`History.suspend`), keeps no step from the batch.
- Batch estimate (`estimateBatch`): files, frames to render (each film counted), size of the films whose codec is
  known, and render time = frames × megapixels × `secondsPerMegapixel`, the speed of the last film exported in the
  session (`filmRate`, measured by the store at the end of a film; nothing before the first).
- **Main thread**: once per frame the loop yields (`yieldToEventLoop`: `scheduler.yield()`, else a message port); the
  progress reaches the store at most every 250 ms (`throttledReporter`, last frame forced), and the remaining time leaves out
  the frames held at both ends and weighs the latest frames most (`framePace`); the overlay preview
  (`OverlayCanvas`) is emptied while an export or a batch runs (the view shows its frames, a frozen overlay beside
  it would confuse) and drawn again at its end; the timeline is frozen and redrawn at its end.
- **Encoding pipeline**: the encoder takes the canvas synchronously in `addFrame` (`VideoSampleSource` +
  `new VideoSample(canvas)` before any await; ffmpeg path: `getImageData`), so frame i is encoded while frame i+1
  settles and renders (one `addFrame` in flight). **On a phone or tablet** (`budget.kind`), right after the last render of
  an image the loop waits for the GPU (`waitForGpu`: a 1×1 `readPixels` of the default framebuffer, synchronous
  everywhere, timed as `gpuWaitMs`), so that `composeMs` and `frameMs` are not charged for the render (on WebKit the
  drawing of the WebGL canvas into a 2D canvas is deferred, and the render was paid for when the `VideoFrame` was
  made). **On a computer it does not wait** (`RunDeps.waitsForGpu`, default `waitsForGpuFor(kind, gpuWaitSetting())`):
  the composition is queued behind the render in the GPU's command order, so the image is complete when it is read, and
  the page prepares the next frame while the GPU draws this one. Measured on the 29 s sample film (1080p, 30 i/s,
  « standard », GTX 1060, Chrome): 404 ms an image with the wait, 139 ms without, for a GPU time of about 115 ms an image
  (`gpuMs`): the GPU is then the limit. `gpuWaitMs` stays 0, the wait of the GPU goes into `encodeWaitMs`, and `gpuMs`
  still gives the GPU's time. Session flag `openflyover.export.gpuWait` = `'1'` (`GPU_WAIT_KEY`, this tab) brings the
  wait back to time the GPU.
- **« Mesurer le coût des couches »** (Réglages › Diagnostic; `export/layerCost.ts` pure and tested, `layerCostRun.ts` the
  run on the device, loaded when the button is pressed): the time of an image with each layer off in turn (clouds, shadows,
  atmosphere, forest, water, 3D labels, overlay) and with half the pixels on each side, as a « Coût des
  couches » section added to the report (French, copied like the rest). It exists because Safari has no GPU timer
  (`hasGpuTimer`), so on an iPhone this is the only way to know which layer to lighten. Each measure is
  `WINDOW_FRAMES` (12) frames in the middle of the flight (`ExportRequest.window`, `ScheduleOptions.window`: the schedule keeps
  the frames whose film time is inside, never fewer than two), exported without encoding (the tab flag « Export de test
  sans encodage » set for the run) with `ExportRequest.probe`: no tile fetched ahead, no soundtrack, nothing in the render
  history. The ms per image count the frames after `WARM_FRAMES` (3) of warm-up, drawn after each change of the layers: the first
  ones compile the shaders and fill the caches of the new settings. The reference is run twice (the first only warms the tiles and
  the shaders up) and once more at the end (`REFERENCE_END_LABEL`): a gap between the two means the device slowed down during the
  run (heat, on a phone), so its rows do not compare. The « Export » section tells « Nuages de l'export » (the resolution of the
  cloud pass and how often its shadow map is drawn, lowered on a phone: `exportCloudResolutionScale`, `exportCloudShadowEvery`): two reports compare only when it is the same.
  A layer that is off already is not measured. The run holds the batch store `running` (no autosave, no edit),
  suspends the undo history, and puts the same `settings` object, the flag and the export store back whatever happens (a
  cancel keeps what was measured, a failure throws after that). Nothing runs at start-up and nothing changes on a computer
  unless the button is pressed.
  **A line to remember**: the volumetric clouds are about 37 % of an exported frame on an iPhone (« sans nuages » saves
  about 130 ms of 345), not the 96 % a coarser measure suggests; a WebGPU port of their march, shadow map and slice mix
  was 4 × slower than the WebGL pass on that phone, so the clouds stay on WebGL.
- **What the report tells a phone, which has no console** (`diagnostic.ts`, « Appareil » and « Export » sections): the
  terrain workers (`terrain/tileWorkerStatus.ts`, noted by `tileWorker.ts`: `untried`, `active` with the number of
  workers and of tiles they built, `unsupported`, `dropped`; the status module is apart so that reading it loads no worker),
  whether the GPU time can be measured (`hasGpuTimer` in diagnostic.ts, which is on the first screen: `EXT_disjoint_timer_query_webgl2`, absent on Safari, hence on an
  iPhone, where only the wait for the GPU tells its share), and whether the export waits for the GPU (`waitsForGpuFor`).
  **`?export-gpu-wait=on|off|default`** in the page address (`applyGpuWaitParam`, called by `main.tsx`) sets
  `GPU_WAIT_KEY` for this tab: two exports of the same film on the same build, one with the wait and one without, compare
  on a phone without a console. Nothing changes without the parameter.
- **Frame handover** (`handover.ts`, WebCodecs sessions only: `session.acceptsSource`): three ways to get the composed
  frame to the encoder, all with the same pixels (same `composeFrame`, sRGB, no alpha; checked in Chrome: byte-identical
  `VideoFrame`s, same colour space): `offscreen` (OffscreenCanvas → `VideoSample(canvas)`, the reference), `canvas` (a
  canvas of the page, not attached, accelerated in Safari → `VideoSample(canvas)`), `bitmap` (OffscreenCanvas →
  `createImageBitmap` → `VideoSample(bitmap)`, closed once handed over). `createChooser` times each available method on
  3 composed frames (composing + handing over, after one warm-up frame; holds are not timed) and keeps the one with the
  lowest median for the rest of the export, the reference unless another is at least 10 % faster; a bitmap that cannot be
  made drops that method. The choice is in `timings.handover`, the breadcrumb (« image vidéo <méthode> ; offscreen … ms »),
  the history row and the diagnostic « Image vidéo ». The ffmpeg path, the PNG sequence and the overlay-only film keep
  the OffscreenCanvas. `pickCodec` asks `hardwareAcceleration: 'prefer-hardware'` over all the candidates first (H.264,
  HEVC, VP9, VP8: a hardware HEVC wins over a software H.264), then `'no-preference'` over them
  (`CodecCandidate.hardware`). On the native path the compositor's 2D context is created with
  `willReadFrequently` (`compositorAttributes`).
- **Timings** (`ExportTimings`): `rendered`, `renders` (advance calls), `renderMs` (main thread), `gpuMs` / `gpuRenders`
  (GPU timer queries `EXT_disjoint_timer_query_webgl2`, `gpuTimer.ts`; 0 where unavailable, e.g. Safari / iOS: only
  `gpuWaitMs` then tells the GPU's share), `waitMs`, `gpuWaitMs` (waiting for the GPU to finish the last render,
  « attente de la carte graphique »; 0 and absent from the summary on a computer, which does not wait; absent from the
  summary of older entries), `composeMs`, `frameMs` (VideoFrame /
  readback), `encodeWaitMs` (back-pressure), `encodeMs` = the last four, `timeouts`, `givenUp`, and `handover` (the
  method kept, a string; stored in the history entry as `handover`), `preloadMs` (the tiles of the film fetched before the
  first frame, stored in the history entry too). `timingsSummary` writes them on one line for the
  console `[export]` line, the history « Répartition » and the diagnostic « Résultat » (added to the stored report when
  an export ends, shown in « Dernier export »); given the total time, it ends with « autre », what no line counts (preparing
  the film, the page updated between two images, the prefetch of the coming frames' tiles), so that the lines add up to
  the total. The history keeps the preload, so that a third of the time does not look unaccounted.
- **Shadow pass count**: `shadowTiles`, `shadowTriangles` and their `shadowOffscreen…` share, summed over the renders. `TerrainShadow`
  counts them after fitting its camera and selecting the casters (`lastShadowPass`: the tiles that cast and that three's
  shadow culling keeps, the off-screen casters apart: those out of the view that can still shade it); `ExportController` adds them after each `advance`. `shadowSummary` writes « ombres : N tuiles (M hors
  champ), K triangles (… hors champ) par rendu » in the console `[export]` line and the diagnostic « Ombres » row (not in
  the history). Measure before changing which tiles cast.
- Limits: without direct writing (Firefox, Safari), file kept in memory (~1× its size at the end); the tab must stay open, speed depends on the GPU (to be measured on a
  machine with a GPU, see the manual checks of `docs/handbook/index.html`).
- **Command line** (desktop, `src-tauri/src/cli.rs` + `src/export/cliRender.ts`): `openflyover --rendu <dossier>
  [--sortie <dossier>] [--prereglage <nom>] [--formats 16:9@1080p,…]`. Rust reads the arguments at startup (`parse_cli`,
  tested; unknown option, missing value, options without `--rendu`: message and exit code 2), makes the paths absolute
  (`prepare`: existing tracks folder, output folder created), adds these two folders, and only these, to the fs scope, and
  keeps the request. The application asks for it once at startup (`cli_render`, which consumes it: a reload does not
  restart anything), applies the named preset (`presetSettings`), checks the formats (`cliFormats`; default: the one from
  "Vidéo"), reads the tracks in the folder (`readableFolderAt`), runs the same `runTracks` as the drawer with
  `writableFolderAt(output)`, writes `rendu-en-lot.txt` (`cliReport`: one line per track) and quits through `cli_exit`
  (0: all films done; 1: a failure; 2: impossible request). The window opens (WebGL needs it).
- **Render history** (« Historique des exports », last section of the export drawer; `src/export/history.ts` pure and
  tested, `historyStore.ts`, `src/ui/ExportHistory.tsx`): `installExportHistory` (called in `main.tsx`, so also in the
  command-line batch) watches the export store; the run starts at `begin` (phase `rendering`, after the save and
  confirmation dialogs) and ends on done / error / canceled, so `wallMs` is the real render time, with the frames,
  the distinct images rendered, the `ExportTimings` split and the encoder kind (`webcodecs` / `native`). Every film is
  recorded, each file of a batch too; still images and posters are not. An entry (`HistoryEntry`) is flat and small:
  name, outcome and short error, output (size, fps, quality, codec, bytes), and `RenderSettings`, the curated summary
  of the settings that change the render time (atmosphere, shadows, sun, clouds mode / quality, lens, imagery and
  terrain source ids, water on / off, snow mode, forests on / off and density, camera style; no track, coordinate or project.
  `snow` and `forest` came without a new version: `parseHistory` leaves them out of an older entry, whose detail rows
  show « — »; a value out of range drops the field, not the entry. Stored as
  `{ v: 1, entries }` under `openflyover.exportHistory.v1` in the platform `storage`, newest first, at most
  `HISTORY_LIMIT` (20) entries and `HISTORY_MAX_BYTES`; `parseHistory` never throws and drops corrupted entries or
  fields. « Réutiliser ces réglages » (`reuseSettings` + `applySettings` in one history transaction, toast with
  « Annuler ») puts back the export options and these fields only (the snow's mode, not its manual line; the forests' switch and density),
  ignoring unknown source ids.

### « Boucle »

A 12 s clip that repeats without a cut (`request.loop`, `src/export/dayLoop.ts`): the camera turns once around the outing while the sun goes from dawn
to evening. It goes through `renderFilm` like a film: progress, cancel, history, frames kept to resume. The project keeps its framing alone (`settings.loop`; a preset leaves it as it is).

- **Join**: `buildFrameTimes` with `loop` stops one frame before the end, which is frame 0. `loopLight` and `loopView` are pure functions of the share
  of the turn, the same at 0 and 1. The evening dissolves into the dawn over 10 % of the turn: those frames are rendered twice, in both lights. The
  night is left out: a dark hole in the middle. 30 frames per second at least.
- **Framing** (`loopOrbit`, `src/export/dayView.ts`): around the high point, the middle of the track or half-way, whichever lets the camera come nearest with
  the whole track in the frame at every bearing; 16° to 32° over it, the lowest that shows 80 % of the track on average and 50 % at worst, and
  80 m over the relief. The camera never looks down by more than 20°: the horizon stays in. A track too long for the frame (the camera stops at 30 km)
  is turned around at its high point. Chosen once, after one render of the overview: it loads the relief the lines of sight are read on.
- **« Distance » and « Inclinaison »** (`framedLoop`): the words, units and ranges of the camera panel. The distance is a multiple of the automatic one, along the
  line of sight; the tilt is in degrees above the horizon, 0 in the project for automatic. The sliders stop where the turn does (`LoopLimits`): the lowest tilt
  that clears the relief at every bearing, and the distance (×2 at most) past which the edge of the loaded relief would show more than 8° under the camera.
- **Preview** (`createLoopPreview`, called by the panel through `currentLoopPreview`): while the mode is open and the film paused, the 3D view shows the first frame
  of the loop with the whole track, in the light of the film. It is placed once per change, so the view can still be turned by hand. The automatic turn is
  chosen as in the export, but on the relief the preview has loaded: the two may differ by a step.
- **Scene**: clear sky as for « Journée entière » (`showsFullDay`): clouds move with the time of day, would hide the track and would double in the
  dissolve. Whole track, no marker, no photo pins, no sound; of the overlay, the credits alone (`drawLoopCredits`).
- **Labels** fade by the time of the turn (`exportLoopTime`). Which names show depends on those before, so over the last second they go back to
  those of the first frame (`LOOP_CLOSING_S`).
- **Resume**: the key of the stored frames also holds the turn (`fixed.key`); « Reprendre » is offered in « Boucle » after a failure, not after the app was closed
  (`ResumeOffer` knows the film alone). « Plusieurs formats » and the queue do not offer the loop.

### Render queue and rendering in the background

- **In the background** (`wait` in `capture.ts`): the export loop never uses `requestAnimationFrame` (frames are drawn by R3F
  `advance`, `frameloop 'never'`) and yields through `scheduler.yield()` or a `MessageChannel`, none of which is a timer.
  The only timers were the tile polls (`wait(pollMs)`, 16 ms) and the data wait of `trackFilms.ts`: a hidden page
  (`document.visibilityState`, which is also what a minimised window reports) fires timers once a second, once a minute after
  five minutes, so each poll cost a second. `wait` now takes a `WaitHost` (`hidden()`, `now()`, `sleep()`): shown, a timer; hidden,
  the timer of a dedicated Web Worker (`createWorkerSleep`: an inline `Blob` URL running `setTimeout` and posting the id
  back, made once and kept; the desktop CSP has `worker-src 'self' blob:`). Chrome and Edge throttle the timers of a hidden
  page, not those of its dedicated workers, and a message to the page is not delayed (what `turn` already relies on), so the
  wait costs no processor time. Where the worker cannot be made (no `Worker`, a CSP, a test) `sleep` returns null and `wait`
  falls back to message-port turns until the deadline (one processor core kept busy while waiting for tiles); a worker that
  fails later frees its pending waits early (the callers poll again) and the fallback takes over. WebGL keeps drawing into its
  buffer in a hidden page and `drawImage` reads it synchronously, the encoder is event driven, and the wake lock
  (`guard.ts`) is unchanged (screen on; the browser drops it when the page is hidden and it is asked again on return). What
  no code can change: a page suspended by the system (device asleep, a phone's app in the background) does not run.
- **The queue** (`src/export/queue.ts`, `src/ui/RenderQueue.tsx`, a section of the « Plusieurs formats » mode): a `QueueItem`
  is the exact `serializeProject` text of the project when it was added (media included), its name, the `formatKey`s ticked
  in « Plusieurs formats », optionally `still` and `poster` (the still image and the poster of the batch, with the
  playback `progress` of the moment they were added, which a project file does not hold) and a status (`pending`, `running`,
  `done`, `error`). `buildBatchJobs` gives the films, then the still image (PNG, at the « Vidéo » format), then the poster
  (`startPoster`, after the progress is put back), each with the statuses and file names of the batch (`jobCount` is the
  « élément 2 / 3 » total). **Reorder**: `moveItem` / `canMove` (pure) swap a `pending` item with the nearest `pending` one,
  the finished ones staying where they are; two buttons per waiting item (`move` of the store), allowed during a run since
  `runQueue` reads the live list. The export request is not stored: it is built from the snapshot when the item runs (`shownFilm()`, `buildBatchJobs`), since a request holds
  functions (`progressAt`). `runQueue` (pure, tested) takes the next `pending` item of the live list, a failure marks the item
  and goes on, a cancel puts the item back to `pending` and stops. `runRenderQueue` keeps the project open
  (`keepOpenProject`: the store fields and the media table, put back as the same objects, so « Enregistré » stays), holds
  the batch store `running` (`hold` / `release`: no autosave, no edit, same « Annuler » button), then for each item applies
  the snapshot as « Ouvrir » does (`parseProject` + `applyProject`, no toast, no « Mes projets » entry), waits for the
  landmarks and weather (`loadTrackData`) and renders its films with `runBatch` + `exportJob` (before each job `settings.video` takes the job's aspect and resolution, so the film is composed for the format ticked for the queue, not the project's: stage frame, overlay layout; the poster gets the project's own; `keepOpenProject` puts the open project's settings back), each into the folder asked at the
  start (`pickFolder`; without a folder API the films are downloaded). Before starting, `confirmClose` asks to save if the open
  project has changes kept nowhere.
- **Persistence**: `{ v: 1, items }` under `openflyover.renderQueue.v1` in the platform `storage`, rewritten at each change;
  `parseQueue` never throws, an item stored `running` comes back `pending` and `interrupted` (« Reprendre »), the film starts
  again from its first image. A snapshot is stored only for an item still to render, under `MAX_SNAPSHOT_CHARS` (1 M) and
  `MAX_STORED_CHARS` (3 M) in all; the others come back as failed (« projet trop gros pour être gardé »). **The folder**
  (`chooseQueueFolder`): on the web it is asked at each « Lancer la file » / « Reprendre » (a handle cannot be stored). On
  the desktop its path (`WritableFolder.path`) is kept under `openflyover.renderQueue.folder` and reused (`reuseFolder`: the
  Tauri `exists` check) when it is still there; the fs scope given by the dialog is kept across launches (`tauri-plugin-persisted-scope`,
  `src-tauri/src/lib.rs`). When `exists` is refused all the same, the dialog opens again, in the old folder
  (`pickFolder(…, startIn)`). « Changer de dossier » forgets the path.
- **Desktop: rendered in a window of its own** (`src/export/renderWindow.ts`, `src/ui/RenderWindowBar.tsx`). « Lancer la
  file » picks or reuses the folder (its path is then in the app's fs scope, shared by every window), waits for the
  snapshot files (`snapshotsWritten`) and opens a second window of the same app, label `file-de-rendus`, 480 × 340,
  loading `index.html?file-de-rendus` (`openRenderWindow`; an open one is brought to the front). That page
  (`isRenderWindow`, read once in `ui/shellEnv.ts`) mounts the whole app as usual, so the export is exactly the one of the main window (same
  `ExportController`, same speed), but shows only the 3D view under `RenderWindowBar` (project, film n / N, %, « Annuler »);
  it skips what belongs to the edited project: the command-line batch, files opened by the
  system, the autosave to « Mes projets », the close guard, the tour, the remembered tab. `runInRenderWindow` reuses the
  folder kept under `openflyover.renderQueue.folder`, runs `runRenderQueue({ sharesProgress: true })` (the projects of the
  queue never replace the one edited in the main window, so no `confirmClose`), then closes the window after
  `CLOSE_AFTER_MS`. If the window cannot be made, the queue runs in the main window as before. **Snapshots**: on the
  desktop each one is also written to `<app data>/projects/queue-<id>.snapshot.json` (`createQueueSnapshots`, `stored`
  items: not copied into the storage, so no size limit and kept across launches), read by `renderItem`, deleted once the
  item is rendered or removed. **Two windows, one queue** (`installQueueSync`, the `storage` event, which only the other
  windows receive): the main window takes the stored queue as it is (`mergeQueue`, keeping its snapshots in memory), read
  « live » (`parseQueue(raw, true)`: an item `running` stays `running`, with `step` and `percent`); the render window keeps
  the status of what it renders or rendered and takes the rest (items added, removed, moved: one added during a run is
  rendered next, `runQueue` reads the live list). A list received is not written back (`fromOtherWindow`). The render
  window writes `percent` at most once a second (`PERCENT_EVERY_MS`); the main window's « Annuler » sets
  `openflyover.renderQueue.cancel`, and the end message (`openflyover.renderQueue.done`) is shown in the main window too.
  While an item runs elsewhere the main preview stays light (`useRenderElsewhere`, `previewRung(…, elsewhere)`: rung 1 at
  least, the export's own budget untouched), so the graphics card goes to the film. Capability: the window label in
  `windows`, `core:webview:allow-create-webview-window`, `core:window:allow-close`, `allow-set-focus`, `allow-unminimize`.
  Closing the main window leaves the render window running (the app exits once both are closed).
- **Notification**: at the end of a run `notifyWhenAway` uses the web Notification API when the window is hidden or not
  focused (permission asked at « Lancer la file »). The desktop app has no notification plugin (`@tauri-apps/plugin-notification`
  is not a dependency): it shows the toast only. `--rendu` is unchanged.

## Poster

- **Principle**: a PNG poster of the outing, in one click from the export drawer ("Affiche" mode, next to "Vidéo").
  The 3D view is rendered through the still-image path (`ExportController`) at the size of the layout's view box,
  then drawn with the text onto an `OffscreenCanvas` the size of the poster by `drawPoster`.
- **Settings**: `settings.poster` (`src/poster/settings.ts`): `format` (A4 2,480 × 3,508, A3 3,508 × 4,960, portrait or
  landscape, at 300 dpi; square 2,160 × 2,160), `style` (the seven styles of the overlay, with its labels), `title`
  (empty = project name, `effectiveProjectName`), `subtitle` (followed by the track date), `figures` (distance, elevation gain, duration,
  max. elevation, number of climbs), `weather`, `flat` ("Carte à plat" (flat map), missing from an old project: `false` through
  `withPosterDefaults`, `SETTING_UPGRADES`). Validation `isValidPoster` (`SETTING_CHECKS`). A preset keeps only
  its style (`presetSettings`, like the film reduced to its shots): the title belongs to the project.
- **Content** (`content.ts`, pure): title, "sous-titre · date" (subtitle · date) line (`formatDate`, `i18n/format.ts`), figures that the track records
  (a missing figure is not drawn, its chip is grayed out), 400-point profile (`elevationProfile`), weather line
  (`weatherSummaryLine`, only if the weather of the first track is loaded), credits (`overlayCredits`, the same
  strings as the status bar), read from the stores by `currentPosterContent` (`export.ts`). Several tracks: a series of
  outings is summed (`totalStats`: distances, elevation gains, durations and climbs added, highest max. elevation; a
  sum that one outing does not record is omitted), "3 sorties" (3 outings) and the dates from the first to the last in the
  subtitle, without a single day's weather; a ghost race (`race.enabled`) keeps the figures and the weather of the
  first track (the same route), "3 traces" (3 tracks). In both cases, no profile: up to `POSTER_LIST_MAX` (6)
  tracks, a list (color chip, name, distance, elevation gain, short date "12/07/2026", `trackLine`) takes its
  place; beyond that, only the count and the totals.
- **Layout** (`layout.ts`, pure): 1 u = 1% of the short side. The boxes depend only on the size, the style and the
  rows present, never on a measured text: the size of the view to render is known before any measurement, and a text cannot
  spill over onto its neighbor. Portrait and square: text below the view (one row of figures); landscape (ratio
  > 1.15): 40 u column on the right (two figures per row, credits at the foot of the column). Square: rows at 70%. Arrangements (`POSTER_LAYOUTS`, each style picks one): "Éditorial" (paper page, view inset by 6 u), "Diffusion" and "Néon nuit" (full-bleed view, ink band or column with a trail-marker red bar), "Application" (view across the whole poster, rounded and shadowed paper card on top), "Cinéma" (a thin black band over the view, the lower band carrying the text centred: title in capitals, the figures on one thin line, profile as a line; same on every format), "Journal de bord" (a paper column down the left edge, 30 % of the width, wider for a list of tracks, with the title on two lines, the figures as a list with dotted leaders, the map of the track in the room left — `PosterContent.outline`, `PosterRows.map`, `PosterLayout.map` — the profile, the weather and the credits at the foot; the view takes the rest over the whole height) and "Tableau sportif" (the view over a full-width dark band with an accent line: the title on an accent stripe, the figures big and spread evenly, the profile as an area behind them). `PosterLayout.bands` holds the black bands beyond the panel. The text is fitted to the drawing
  (`fitText`: size reduced down to a floor, then "…"; `fitLines`: credits on two lines at most, fixed size of
  1.15 u before reduction). Track list: 3 u rows, one column (two on the square, filled column after
  column); a single size for all rows (`fitTrackList`: figures in right-aligned columns as
  wide as their longest text, reduced until 40% of the row is left for the name, cut with "…"). Tests: all boxes within the page and its margins, within the panel, with no overlap between
  them or with the view (except the floating card and, in "Tableau sportif", the profile area behind the figures), view ≥ 38% of the poster, for each format × style × set of rows.
- **Drawing** (`draw.ts`): `POSTER_THEMES` themes in the "Carte alpine" design system (paper, ink, trail-marker red, glacier),
  fonts of the overlay styles of the same name (Fraunces, IBM Plex Sans, Plex Sans Condensed), all in `OVERLAY_FONTS`
  (bundled and loaded by `loadOverlayFonts`, tested). View cropped to cover its box (`coverCrop`).
- **View rendering**: `startPoster` loads the fonts, computes the layout and places a still-image request
  `still { overview: true, framing, compose }` the size of the view box (PNG); `framing` (`framingPath`: all
  the tracks as one path) makes the overview frame all the tracks, each drawn in its color by the
  scene. In `ExportController`, `overview` does not change
  the progress (so `FlyoverRig` does not move the camera): before each render the camera is placed on
  `overviewView` (framing of the overview shots, at the box ratio) seen from the south, north up, and the controls target
  follows; the progress marker (`flyover-marker`) moves to a layer that no camera renders; camera, target and
  layer are restored at the end. `compose` replaces the film overlay: it receives the composited image (sky + view) and renders
  the poster, encoded as PNG like a still image; render scale of labels and track = short side of the view
  / 1,080, like a film. The result follows the path of the other exports ("Vidéo" drawer always mounted: download,
  `saveUrl` on the desktop, toast); name "<projet> – affiche.png".
- **« Journée entière »** (`poster.fullDay`, off by default, missing from an old project: `false`): one view lit from dawn (left) to
  evening (right). `still.hours` holds the solar hours of the renders (`fullDayHours`, `src/export/dayMix.ts`: 5, from 0.6 h after sunrise to 0.6 h
  before sunset; 7, 9 and 13 showed no difference). `renderStill` renders the view at each, `setExportSunHour` replacing the sun of the film (read by
  `AtmosphereLayer`), and `DayMix` adds them up column by column with cubic B-spline shares: in 16 bits then dithered, since blending 8-bit canvases
  leaves streaks in a clear sky. 6 bytes per pixel of the view, whatever the number of renders. The view is held after the first render
  (`fixed.hold`): finer relief coming in would shift the next ones. Always under a clear sky (`showsFullDay`: no clouds, no weather veil): the clouds of
  one hour would show through those of the next, over the track and its labels. « Vue d'ensemble » then stands north of the track, east on the left, 18° to 24° above the
  horizon: the lowest that shows 80 % of the track, as near as the whole track fits (`posterDayView`, `src/export/dayView.ts`). `fullDayEv` (`src/scene/exposure.ts`) opens the exposure, more for a
  low sun: towards the sun the relief shows its shaded side. Unavailable on the flat map, without the atmosphere and in a polar night (`posterDay`).
  A4 in software rendering: 45 s instead of 16; A3: 78 s instead of 35, 11 % more memory at the peak.
- **Whole track**: the lines are drawn whole for a poster whatever « Trace qui se dessine » (`showsWholeTrack`); « Image fixe » keeps the cut.
- **Flat map** (`view.ts`): `still.drawView` replaces the 3D render (`runDrawnStill` in `ExportController`: neither
  scene nor camera touched, canceled through `AbortSignal`). Map drawn in 2D, simpler and safer than an
  orthographic camera (tile engine, aerial perspective and haze designed for a perspective camera):
  tiles of the current imagery (`settings.imagerySourceId`, Web Mercator, north up) framed on the box of all
  the tracks with an 8% margin (`planFlatMap`: never zoomed in further than the finest tiles, zoom rounded for
  tiles between × 0.7 and × 1.4, one level less as long as more than 300 are needed, tiles outside coverage omitted), loaded by
  a `createTileFetcher` with 6 requests (HTTP cache and offline packs first), gray where a tile is missing (failure if
  none), then each track in its color on an edging in the style's page color, width of the 3D track
  (`trackStyle.width` for 1,080 px).
- **Preview**: 2D thumbnail (≤ 260 × 220 CSS px) drawn by the same `drawPoster` under a transform, without 3D rendering:
  the last view rendered for these tracks and this view (`previewKey` includes flat / overview / camera and the full day, kept scaled
  down to 480 px, `usePosterPreview`), else an approximate flat map at low zoom (`previewMap`, ≤ 360 px, debounced
  400 ms, shared fetcher of 4 requests, 64 tiles), else a sky with the outline of the first track (`miniMapOutline`);
  a hint says the preview is approximate.
- **View, type and progress**: `poster.view` 'overview' | 'camera' (« Vue d'ensemble » / « Vue actuelle de la caméra »:
  `still.camera` keeps the camera's pose, put back before every render, marker hidden); `poster.type` 'image/png' |
  'image/jpeg' (quality 0.92; also for « Image fixe », now in this mode). `renderFlatMap` reports `onProgress(done,
  total)` and returns `{ view, missingTiles }` (`ExportResult.missingTiles`, shown in the panel);
  `exportStore.tiles { done, total }` (flat map: requests; 3D: most pending seen and how many came). The 3D poster
  waits for its tiles like a film frame and fails the same way.
- **Limits**: ghost race markers drawn at the current progress; an A3 view
  in the "Application" style is 17 Mpx in WebGL (GPU size limit not checked). Flat map: no shaded relief,
  no labels except a pin on each start and finish (the 3D one without text, one for a loop, one where racers start
  together); tiles at other zooms than those of the 3D view, so partly downloaded.
