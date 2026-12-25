# Desktop application, web app and mobile

The Tauri desktop application and the installable web app on phones and tablets.

## Desktop application

Two targets, one codebase: the static website and the Tauri 2 application (`src-tauri/`), which loads the same `dist/`. What
differs goes through `src/platform/`.

- **Contract** (`platform.ts`): `Platform` = `capabilities { isDesktop, videoEncoder, canStreamToDisk, sharesFiles? }`, `storage` (synchronous
  key / value: `get`, `set` → false when the storage refuses (full, blocked; the value then stays in memory for the
  session and `get` returns it), `remove`, `keys(prefix)`, which lists the keys stored or kept in memory), `openFiles({ filters, multiple })` → `File[]` (empty if the dialog is closed),
  `saveFile(blob, { fileName, filters? })` and `saveUrl(objectUrl, …)` → `{ saved: true, fileName } | { saved: false }`, `saveDocument` (save in place, see "Project"),
  `createWritableFile({ fileName, filters? })` → `WritableFile { fileName, path?, write(data, position), close, discard }` or null
  (dialog closed; `discard` stops and deletes the partial file, no effect after `close`, can be called several times),
  `droppedFiles(dataTransfer)`, `windowControls?` (desktop except macOS: the buttons of the window, see « Title bar »). Filters are those of native dialogs (`{ name, extensions }` without a dot); the website
  derives the `accept` attribute from them.
- **Selection** (`index.ts`): `getPlatform()` (singleton) calls `selectPlatform(globalThis)`: desktop if Tauri has set
  `isTauri` / `__TAURI_INTERNALS__` on the window, website otherwise. `videoEncoder`: `'webcodecs'` if `VideoEncoder` exists, otherwise `'native'` on the desktop (ffmpeg, see
  "Video export without WebCodecs (Linux)"), otherwise null.
- **Website** (`web.ts`): the previous behavior. `<input type="file">` created on the fly (synchronous up to the click, to keep
  the user gesture; `cancel` removes it), download through a link and an object URL, `localStorage`.
  `createWritableFile`: `showSaveFilePicker` (types derived from the filters, `pickerTypes`) then `createWritable()` (Chrome
  writes to a temporary `.crswap` file moved on close); `discard` = `abort()` then `handle.remove()`
  (Chrome 110+), because the picker has already created the file; `AbortError` (dialog closed) → null.
- **Folder** (`folder.ts`, batch rendering): `pickFolder` → `WritableFolder { name, createFile(fileName) }` or null. Website:
  `showDirectoryPicker({ mode: 'readwrite' })`, then `getFileHandle(name, { create: true })` and the same stream as
  `createWritableFile` (`writableOf`); `discard` = `removeEntry`. Desktop: `open({ directory: true, recursive:
  false })` dialog (the dialog plugin adds the folder to the fs scope, direct files only), then `openWritablePath(path)`
  from `desktop.ts`, shared with `createWritableFile`.
- **Desktop** (`desktop.ts`): `@tauri-apps/plugin-dialog` (`open`, `save`) and `@tauri-apps/plugin-fs` (`readFile`,
  `writeFile`), imported dynamically on first call: the website bundles them in separate chunks that are never loaded.
  A file that is read becomes a `File` (name, type derived from the extension), so `openFiles`, `openProject`, `readPhoto` and the
  imports need nothing special. `createWritableFile`: `save` dialog then plugin-fs `open(path, { write, create, truncate })`;
  each write `seek`s only if its position is not that of the cursor (header patches), then
  `write`s in a loop up to the last byte (one IPC call per 4 MiB chunk, bytes as JSON); `discard` closes and
  `remove`s. Storage stays `localStorage`, which the webview keeps in the application folder.
- **Wired up**: "Ouvrir" and Ctrl+O (`chooseFilesToOpen`), "Enregistrer" (`saveProject`, marked as saved only if
  the file is written), drop on the window (`droppedFiles`), export result on the desktop (`saveExportedFile`, one
  call in `ExportPanel`'s `download`; on the desktop the "Télécharger …" (download) link becomes an "Enregistrer …" button and
  the toast action "Enregistrer…"; a film streamed to disk does not need it), film streamed to disk
  (`createWritableFile`, see "Video export"), "pas d'encodeur" (no encoder) message in `ExportPanel` (`videoEncoderMissingHint`). All
  file choices go through `openFiles`: welcome screen ("Choisir un fichier" → `chooseTracksToImport`, "Ouvrir un
  projet…" → `chooseProjectToOpen`), "Ajouter" in the track list, overlay logo (png, jpg, webp, svg),
  timeline "Média" (jpg, png, webp, mp4, m4v, mov, webm: the types the desktop recognizes, `mimeTypeOf`; GIF,
  AVIF… remain possible by dropping on the website). Storage through `getPlatform().storage`, same keys as before (data
  already saved remains): interface preferences (`ui/useShell.ts`, `openflyover.shell.v1`), presets
  (`presets.ts`, `openflyover.presets.v1`), weather cache (`openMeteo.ts`, `openflyover.weather.v1`); the last two
  through a `getItem` / `setItem` adapter to the `KeyValueStore`, and Overpass cache (`overpass.ts`,
  `openflyover.osm.v1.<fingerprint>`; the preferred server is in `openflyover.osm.server`): when `set` returns false, it deletes its own entries (`keys(CACHE_PREFIX)`,
  never the other keys) and retries once; otherwise the memory cache avoids repeated requests within the session.
- **Tauri** (`src-tauri/`): `lib.rs` registers the dialog, fs, oauth and opener plugins (the last two for the Strava
  import, and for the links of the app that open in a new tab), the six native encoder commands
  (`video.rs`), the two command-line commands (`cli.rs`), `opened_files` (`opened.rs`) and `system_stats` (`system.rs`), ten in all,
  declared in `build.rs` (`AppManifest::commands`):
  a command missing from this list or from `capabilities/default.json` is refused. `main` window
  1440 × 900 (at least 1024 × 700). `dragDropEnabled: false`: otherwise Tauri intercepts drops and the HTML no longer receives
  `drop`. Permissions (`capabilities/default.json`): `core:window:allow-destroy` and `dialog:allow-message` (closing, see
  "Mes projets"), `core:window:allow-minimize`, `allow-toggle-maximize` and `allow-start-dragging` (title bar, below), `dialog:allow-open`, `dialog:allow-save`, `fs:allow-read-file`,
  `fs:allow-write-file`, `fs:allow-open`, `fs:allow-seek`, `fs:allow-write`, `fs:allow-remove` (film streamed
  to disk), `fs:allow-mkdir`, `fs:allow-read-dir`, `fs:allow-exists`, `fs:allow-rename` (offline packs, "Mes projets": a project is written to a `.tmp` file, then renamed), `allow-video-available`, `allow-video-sound`, `allow-video-open`,
  `allow-video-frame`, `allow-video-finish`, `allow-video-cancel` (native encoder), `allow-cli-render`, `allow-cli-exit`
  (command line), `allow-opened-files` (project files opened by the system), `allow-system-stats` (status bar), `oauth:allow-start`,
  `oauth:allow-cancel`, `updater:default` and `process:allow-restart` (see « Updates »), and `opener:allow-open-url` limited to `https://*` (the Strava authorization page, and the links of the app
  that open in a new tab, `src/platform/externalLinks.ts`); two fixed
  scopes, `$APPDATA/tiles` and `$APPDATA/projects` with their contents (`fs:scope`), in addition to the paths the dialog plugin adds for each
  chosen file and the two folders of a command-line render: nothing else is readable. CSP: `connect-src` /
  `img-src` list the tile hosts (`src/terrain/sources.ts`), Open-Meteo (archive and forecast), the two Overpass servers,
  plus `https://www.strava.com` (`connect-src` only, Strava import), `ipc:` and `blob:`; `script-src 'wasm-unsafe-eval'`
  for the WebAssembly decoder of the compressed 3D models (`markerGlbKit.ts`), which `'self'` alone refuses; `style-src 'unsafe-inline'` with `dangerousDisableAssetCspModification:
  ["style-src"]` (Tauri would otherwise add a nonce that cancels `unsafe-inline`). **Any new source must also be added
  to the CSP in `tauri.conf.json`.**
- **Title bar** (desktop only): the `main` window has no system title bar (`decorations: false` in `tauri.conf.json`; Tauri's `shadow` is on by
  default, so the window keeps its shadow on Windows) and the top bar takes its place. `Platform.windowControls` (`WindowControls`: `minimize`,
  `toggleMaximize`, `close`, `watchMaximized`) is set in `desktop.ts` except on macOS, so the website never shows the buttons. `close` calls the
  window's `close()`, not `destroy()`: it raises the same close request as Alt+F4, which `guardClose` answers (last write, question about unsaved
  changes or an export under way), so the button cannot skip it. The maximise icon follows `isMaximized`, read at start and at each `onResized`.
  The three permissions above are the only additions: `is-maximized`, `internal-toggle-maximize` (the double click on a drag region) and the
  events are in `core:default`. **macOS** keeps its traffic lights: `src-tauri/tauri.macos.conf.json` replaces the `windows` list (Tauri merges a
  per-system file into `tauri.conf.json` as a JSON merge patch, so an array is replaced whole, hence the repeated window) with
  `titleBarStyle: "Overlay"` and `hiddenTitle: true`, and the top bar leaves 5 rem on its left (`pl-20`) for them. The « File d’exports » window
  (`renderWindow.ts`) is created at run time and keeps its native bar. Not possible without the native bar: the Windows 11 snap layouts shown on
  the maximise button (Win+Z and dragging to a screen edge still work).
- **Updates** (OpenFlyover menu › « À propos et mises à jour », desktop only, on demand only: no check at start-up, no polling, no silent install).
  Contract: two optional `Platform` methods, `checkForUpdate()` → `UpdateCheck` (never throws: `current`, `available { update:
  { version, date, notes } }`, `offline`, `unavailable`, `error { message }`) and `installUpdate(onProgress?)` (download, signature check,
  install, then `relaunch`); absent on the website, where `AboutDialog` does not show the section. `desktop.ts` imports
  `@tauri-apps/plugin-updater` and `@tauri-apps/plugin-process` dynamically (the web bundle never loads them) and keeps the `Update` of the last check
  for `installUpdate`. The pure part (`updater.ts`, tested with the plugins mocked in `updater.test.ts`) maps results and failures to the state of
  `UpdatesSection.tsx`: a rejection `plugin updater not found` (Tauri's answer for a plugin that is not registered) is `unavailable`, a network failure
  `offline`. The section refuses to install during an export or a batch (the restart does not go through `installCloseGuard`), writes the waiting autosave,
  and asks through `Platform.ask` first, naming unsaved changes of the open project. **Configuration is an overlay**: the base `tauri.conf.json` has neither
  `plugins.updater` nor `bundle.createUpdaterArtifacts`; `src-tauri/updater.conf.json` adds them (`createUpdaterArtifacts: true`, the public key,
  the endpoint `https://github.com/OpenFlyOver/openflyover/releases/latest/download/latest.json`, `windows.installMode: "passive"`) and is merged by
  `desktop.yml` (`--config`) only when the secret `TAURI_SIGNING_PRIVATE_KEY` exists, since a build with `createUpdaterArtifacts` fails without the key.
  **Conditional registration** (`lib.rs`, `setup`, `#[cfg(desktop)]`): `tauri_plugin_updater` and `tauri_plugin_process` are registered only when
  `app.config().plugins.0.contains_key("updater")`; the updater plugin requires `pubkey` in its configuration and would fail to initialise without it, so
  an app built without the overlay starts normally and the button says the updates are not available in this build. The two crates are desktop-only
  dependencies (`Cargo.toml`), `serde_json` is a direct dependency because `generate_context!` writes the `plugins` section as `serde_json` values.
  **Permissions**: `updater:default` (check, download, install, download_and_install) and `process:allow-restart`
  are in `capabilities/default.json` always: they are resolved at build time from the plugin crates, which are always compiled in, and an entry whose
  plugin is not registered is inert (the command rejects with `plugin updater not found`), so no second capability file is needed (checked with
  `cargo check` with and without the overlay). The request to GitHub is made by the Rust plugin, so the CSP (`connect-src`) needs no new host; the
  page only uses `ipc:`. Linux: only the AppImage updates itself. Setup, release and errors: `docs/installers.md`.
- **Verified**: `cargo check --target x86_64-pc-windows-msvc` passes (configuration, permissions, icons, `generate_context!`),
  with a fake resource compiler (`RC_x86_64_pc_windows_msvc`) since nothing is linked. On Linux, the check
  requires `libwebkit2gtk-4.1-dev` and GLib ≥ 2.70 (Ubuntu 22.04 or later); the development machine (Ubuntu 20.04) does not
  have them.
- **Desktop installers** (`.github/workflows/desktop.yml`, instructions in `docs/installers.md`): `tauri-apps/tauri-action`
  on Windows (NSIS + MSI), macOS (`universal-apple-darwin`) and Ubuntu 22.04 (AppImage + deb), manually or on a
  `v*` tag (a `release` job creates one draft release, the three builds upload to it by `releaseId`, a `publish`
  job publishes it once they all succeed). Optional signing through the repository secrets: Windows, PFX imported into the store then
  thumbprint written to `src-tauri/tauri.windows.conf.json` (generated, never versioned; timestamping and SHA-256 in
  `tauri.conf.json`); macOS, Tauri's `APPLE_*` variables exported only if present (empty, they would make
  the build fail), ad hoc signing (`signingIdentity: "-"`) otherwise. Updates: see « Updates » below (optional update key, `TAURI_SIGNING_PRIVATE_KEY`).
  The installers are branded with the « Atelier » palette: images and licence pages live in `src-tauri/installer/` (build
  inputs, committed) and are generated by `scripts/installer-assets.mjs` (a real screenshot of the 3D view, `scripts/installer-hero.jpg`, composed in HTML in one
  headless Chromium, written as 24-bit BMP) and `scripts/installer-license.mjs` (MIT licence, reminder of the third-party
  licences grouped by licence from `THIRD_PARTY_NOTICES.md`, data-service attributions from `docs/sources.md`; RTF for the
  Windows installers and the DMG, plain text for the Debian copyright file). `tauri.conf.json` references them through
  `bundle.licenseFile`, `bundle.windows.nsis` / `wix`, `bundle.macOS.dmg` and `bundle.linux.deb.files`.
  `.github/workflows/ci.yml`, on pull requests and on master: `lint`, `test` (with coverage on master) and `build` jobs, in parallel (`build` runs `tsc -b`, which type checks both projects, then Vite); `cargo test` only when `src-tauri/` or the workflow changed (`rust` job, against a placeholder `dist/`); on master, a `badge` job publishes the line coverage on the `badges` branch for the README badge. `.github/workflows/pages.yml` rebuilds the website for GitHub Pages on every push to master (`BASE_PATH=/<repository>/`, see `docs/deploying.md`). Release: the same number in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, `npm run notices`, then a `v*` tag (`docs/installers.md`).

### Resumable export (`export/resume/`)

A phone film takes 10 to 40 minutes: a locked screen, a closed tab or a crash must not lose it. The web video export (WebCodecs,
no sequence, no probe, no native encoder) keeps what it has encoded on the device and can take it up again.

- **What is kept.** The encoded packets (bytes, timestamp, duration, key or delta), one chunk file per GOP, in the origin private
  file system (`storage.ts`, `navigator.storage.getDirectory()`, directory `openflyover-export-resume`), and `manifest.json`: version,
  fingerprint of the project, width, height, fps, frame count, container and codec, the decoder configuration of the first packet,
  `frames` (the next frame to render, always the start of a GOP), `chunks`, `bytes`, dates. A chunk is written when the next key
  frame arrives, then the manifest: what the manifest announces is on disk. The loss at an interruption is at most one GOP
  (`KEY_FRAME_INTERVAL_S`, 2 s) plus the frames still in the encoder. The soundtrack is not kept: it is mixed from the timeline
  and handed to the muxer from its start, as in any export.
- **Pure part** (`resume.ts`): `fingerprint`, `parseManifest`, `resumePoint` (same key, size, rate and length, something stored
  and not everything, not older than `RESUME_MAX_AGE_MS` = 3 days), `cleanupDecision`, chunk and configuration encoding. The OPFS
  layer is behind `ResumeStorage`; tests use `memoryStorage.ts`. `recorder.ts` writes the chunks one after the other and gives up
  (deleting everything) at the first write error (quota), packets out of order (frame reordering) or a missing configuration: the
  export goes on without persistence. `openStorage` gives null where OPFS is missing or has no `createWritable` (Safari before 26).
- **The project key** (`session.ts` `projectKey`): hash of the stable JSON of the settings and of a digest of each track (name,
  point counts, rounded coordinate sums: they survive saving and reopening). Another project, or any setting changed, means no offer.
- **Recording.** `runExport` opens the storage, `beginRun` reads the manifest, and either continues it or deletes it and starts
  over. The encoder gets `VideoEncodeOptions.resume` (`ResumeHooks.attach`, built by `hooks.ts`, loaded with the export and not with
  the encoder, which is in the first screen): `attach` wraps `onEncodedPacket` of mediabunny's encoder wrapper to feed the recorder
  (internal API, like `counters`: a change of it means no persistence) and, when continuing, hands the stored packets to the muxer
  through the same track with `EncodedVideoPacketSource.prototype.add` before any new packet (`mux.test.ts` runs this on mediabunny).
- **Resuming.** The loop starts at `manifest.frames` (`startFrame`), with the codec the stored export was begun with (`encoding.codec`);
  the first frame is rendered afresh (`previous` empty) and the encoder, new, starts on a key frame. The frames from there are
  rendered exactly as in one go: nothing of the loop depends on the previous frames but the repeat of a held image. The store
  counts the frames of this run (`frameCount` is the frames left), so that progress, time left, history and the pace per image of the
  next estimate are those of what was rendered.
- **End of the stored export.** Deleted when the film is whole, when the person cancels, when they abandon, when a new export starts
  (it replaces it), when it is older than three days (read at start), or when it cannot be continued. A failure (tiles, a
  step past its limit, the graphics card lost) keeps it, and the error of the panel offers « Reprendre à l'image N » at once
  (`storedResumeFrame`, the store's `resumeFrom`, `ExportPanel` starts with `resume`), without waiting for the next opening.
- **Steps that never end.** Every wait of the export that does not depend on the tiles goes through `within(promise,
  limit, message, isCanceled)` (`capture.ts`): the overlay fonts, the marker models and the media of a frame 60 s, the
  soundtrack 3 min, the resume storage 30 s (past it the export goes on, not resumable), the encoder made, a frame handed
  over or encoded 2 min, the end of the file 5 min (`STEP_LIMIT_MS`). Past its limit the export stops with a message
  (`ExportStalledError`) and keeps what it can resume; « Annuler » ends any of these waits within 250 ms. A hardware
  encoder whose graphics card is reset never fires `dequeue` again (mediabunny waits for it once 4 frames are queued):
  without the limit the export froze on its frame.
- **Graphics card reset.** `watchContextLoss` counts `webglcontextlost` on the canvas: when a reset happened during the
  renders of a frame, or the context is lost after them, the export waits (2 min at most, `GPU_RECOVERY_MS`) for the context
  to come back and for the tiles to have redrawn their imagery (`restoreImagery`), then renders the frame again (twice at
  most, `GPU_RECOVERY_ATTEMPTS`). Before, the frames rendered on a lost context were encoded blank and the film counted as done.
- **The offer.** `ExportController` mounts `ui/resumeBoot.tsx`, which renders `ui/ResumeOffer.tsx` in a root of its own (loaded with
  the scene: the first screen is exactly at its budget and carries none of it, texts included: `i18n/resume/<lang>.ts`). Once a
  project is open and its key is the stored one, the dialog proposes « Reprendre » (the export store's `resumeRequested`, the top bar
  button opens the export drawer, `ExportPanel` starts the film with `resumeStored`) or « Abandonner ».
- **Out of scope.** The desktop ffmpeg encoder, the image sequence, the overlay alone, the batch and the render queue (which has its
  own « interrompu / Reprendre » by project), two tabs exporting at once (they share the directory).

### Video export without WebCodecs (Linux)

WebKitGTK does not have `VideoEncoder`; Edge (WebView2) does, and so does WebKit on macOS since Safari 16.4. On the desktop without
WebCodecs, `capabilities.videoEncoder` is `'native'`: the film is encoded by the system `ffmpeg` (`apt install
ffmpeg`), started by Rust commands (`src-tauri/src/video.rs`); nothing to bundle, no process execution exposed to
JavaScript.

- **Commands** (async: they do not block the window), one session per export, in a `Mutex<Videos>`:
  `video_available` (`ffmpeg -version` started and successful), `video_sound` (binary body: the sound as WAV, written to the
  temporary folder → id), `video_open(path, width, height, fps, bitrate, keyframeInterval, audioBitrate, transparent,
  sound)` → id (checked by `Rate::checked`), `video_frame` (binary body:
  the RGBA image, id in the `x-video-session` header), `video_finish(id)` → file size, `video_cancel(id)`.
  Arguments fixed in Rust (`ffmpeg_args`, tested by `cargo test`): `-f rawvideo -pix_fmt rgba -s WxH -r fps -i -`
  [`-i son.wav`] `-c:v libx264 -preset medium -pix_fmt yuv420p`, colors converted and tagged BT.709
  (`-vf scale=out_color_matrix=bt709`, `-colorspace` / `-color_primaries` / `-color_trc bt709`) [`-c:a aac -b:a <audio>`]
  `-movflags +faststart -f mp4 -y chemin`. ffmpeg aims at the export's target bitrate like WebCodecs: `-b:v` target,
  `-maxrate` 1.5×, `-bufsize` 2×, `-g` key frame interval in frames. Name typed as `.webm` or codec VP9 (`is_webm`,
  `nativeCodecFor` on the JavaScript side): `-c:v libvpx-vp9 -deadline good -cpu-used 4 -row-mt 1` with the same rate
  flags, sound `-c:a libopus`, `-f webm` (tried with the ffmpeg of an Ubuntu install: VP9 + Opus read by `ffprobe`,
  44.1 kHz WAV resampled automatically). HEVC is not offered through ffmpeg.
- **Overlay alone** (`transparent`, see "Overlay only"): always WebM / VP9, whatever the name typed (MP4 / H.264 has
  no alpha), the same file as the web export: `-pix_fmt yuva420p` instead of `yuv420p` (in the list of
  `ffmpeg -h encoder=libvpx-vp9`); libvpx-vp9 encodes the alpha as a second stream, which the WebM muxer stores
  beside each frame (`alpha_mode` 1). `-auto-alt-ref` left alone: 2-pass only (same help), and the export is 1-pass.
  Not probed on the GPU (no hardware alpha). Tried with ffmpeg 6.1: synthetic RGBA frames (transparent, opaque and
  half-transparent areas), `ffprobe` shows `alpha_mode=1`, decoded back with `-c:v libvpx-vp9` as `yuva420p`: alpha
  0 / 255 / 129 for 0 / 255 / 128, every transparent pixel at 0.
- **H.264 on the GPU** (`h264_encoder`): before the first MP4 export of a run (outside the lock), ffmpeg encodes a
  tenth of a second of black (`probe_args`: `-f lavfi -i color=c=black:s=256x256:d=0.1 … -f null -`, 5 s at most,
  then killed) with `h264_nvenc`, then `h264_vaapi`; the first that succeeds is kept for the run (`OnceLock`, name
  written to stderr), `libx264` otherwise (not probed). A real encode, not `ffmpeg -encoders`: an ffmpeg built with
  NVENC or VAAPI may have no GPU or driver to run it. NVENC: `-c:v h264_nvenc -preset p5 -rc vbr` with the rate flags,
  `-pix_fmt yuv420p`; VAAPI: `-vaapi_device /dev/dri/renderD128` before the inputs, `-c:v h264_vaapi -rc_mode VBR` with
  the rate flags, filter `scale=out_color_matrix=bt709,format=nv12,hwupload`. A failure during an export with a GPU encoder is reported
  like any other (no retry on the processor in the middle of a file). WebM stays VP9 on the processor.
- **Path**: the path of the file chosen in the "Enregistrer" dialog at the start of the export (`WritableFile.path`, set
  by `openWritablePath`; batch render folder included). `video_open` refuses a relative path or one outside the fs
  scope (where the dialog plugin adds each chosen file). The handle opened by the dialog writes nothing; it is
  closed after `video_finish` (file kept) or deleted by `discard` (cancel, failure). Without a path (in-memory
  fallback), the export fails with a message.
- **Frames**: the export compositor draws each frame into a 2D canvas; `getImageData` → raw RGBA as the binary
  body of `invoke` (no JSON; 8.3 MB at 1080p, negligible next to the render). Back-pressure: `video_frame`
  writes to ffmpeg's standard input and only replies once the pipe has taken the frame; size checked. The pipe is taken out of the session for the write, so the lock on the sessions is free meanwhile: `video_cancel` and `video_finish` (and a second encoding) never wait for a full pipe, and a cancel kills ffmpeg, which ends the write.
- **Sound**: the film mix (`mixFilmAudio`, see "Video export") is converted to interleaved 16-bit WAV (`wavFile`)
  and passed before opening (`video_sound`: a new file in the temporary folder, random name, `create_new` so that a link left at that name is never followed), as ffmpeg's second input, encoded as AAC 192 kbit/s (Opus in WebM); temporary file
  deleted at the end of the session (success, failure, cancel) or if `video_open` fails.
- **Errors**: ffmpeg runs with `-loglevel error`; if it stops (write refused on its input) or ends in
  failure, the command returns `ffmpeg-failed: ` and its last three error lines, and deletes the partial
  file. The five failures a user can meet come as `code: detail`; `nativeError` (`nativeEncoder.ts`) says the code in
  the language of the interface and keeps the detail. `video_cancel` kills ffmpeg and deletes the file; no effect on a session that has already finished.
- **JavaScript side** (`src/export/nativeEncoder.ts`): `createNativeVideoEncoder` has the `VideoEncodeSession` contract
  (`addFrame`, `finish`, `cancel`); `createExportEncoder` picks it when `videoEncoder` is `'native'`, otherwise
  WebCodecs (`ExportController`); `exportCodec` replaces `pickCodec` in the drawer and the batch: MP4 / H.264 (WebM / VP9 for the
  overlay alone) if `video_available` answers yes (asked every time: ffmpeg installed while the application is running is detected), null
  otherwise, and the drawer says "installez ffmpeg" (install ffmpeg) (`videoEncoderMissingHint`). The Tauri invoke function is imported on
  first call: the website loads none of it.
- **Not yet**: no built-in
  fallback without ffmpeg (`openh264` crate + MP4 muxing in Rust, considered: H.264 "baseline", a few MB more).
  Rejected: `ffmpeg` as a sidecar (`bundle.externalBin`, 70 to 100 MB per platform, GPL license with x264); `rav1e` (AV1
  in pure Rust, too slow in 4K, less universal playback).
- **Verified**: `cargo check --target x86_64-pc-windows-msvc`; JavaScript tests with a fake invoke
  (`nativeEncoder.test.ts`); GPU probe without a GPU (both fail, `libx264` kept). To be checked on a Linux desktop
  (`cargo test`, real export, NVENC / VAAPI): the manual checks of `docs/handbook/index.html`.
- **Machine load** (`src-tauri/src/system.rs`): read-only command `system_stats` → used / total RAM and CPU %, for the
  performance readout behind the status bar's ⓘ button (`sysinfo` 0.40 (needs Rust 1.95, the `rust-version`), `system` feature only;
  permission `allow-system-stats` in `capabilities/default.json`).

## Installable web app and mobile

Website only: none of this runs in the desktop app (`shouldRegisterServiceWorker`: never inside Tauri, never in
development, only in a secure context).

**Browser support** (MDN browser-compat-data 8.1.5, checked 10 October 2026):

| Feature | Safari iOS | Chrome Android | Firefox Android |
|---|---|---|---|
| `VideoEncoder` / `VideoDecoder` (WebCodecs) | 16.4 | 94 | no |
| `AudioEncoder` (sound of the film) | 26 | 94 | no |
| WebGL 2, `EXT_color_buffer_float` | 15 | 58 / 56 | yes |
| `OffscreenCanvas` | 16.4 | yes | yes |
| Manifest `display` | 11.3 | yes | yes |
| Manifest `share_target` | no | 76 | no |
| `showSaveFilePicker` | no | 132 | no |
| `navigator.share` with files (`canShare`) | 14 | 75 | no |
| Service worker | 11.3 | 40 | yes |
| `StorageManager.persist` | 15.2 | yes | yes |

iOS publishes no per-tab WebGL memory budget; Safari kills and reloads a page that holds too many textures (WebKit
bug 300782, October 2025): the device budget below is conservative, to be measured on real phones.

- **Manifest** (`public/manifest.webmanifest`): « OpenFlyover », `display: standalone`, theme `#14171c` (top bar graphite),
  background `#f5f6f8` (panel), icons rendered from `src-tauri/icons/source/` (`icon.svg`, `icon-maskable.svg`) by
  `npm run icons` (`scripts/icons.mjs`: headless Chromium, then PNG with a palette of 256 colours and a Floyd–Steinberg
  dither, a third of the truecolor size since the service worker precaches them; the desktop PNG in truecolor RGBA, the only
  form `tauri::generate_context!` accepts; the .icns and .ico by `tauri icon` unless `--no-desktop-bundle`) (`icons/`: 192 and 512 px, a 512 px maskable one with a full-bleed
  background, a 180 px `apple-touch-icon`). Every URL is relative
  (`start_url`, `scope`, `id`: `./`), so the same file works under `/openflyover/` and at a root (tested,
  `webApp.test.ts`). `index.html` links it with `theme-color` and `apple-touch-icon` (Vite adds the base).
- **Service worker** (`src/platform/serviceWorker.js`, plain JS, emitted as `sw.js` by the `serviceWorker()` plugin of
  `vite.config.ts`, which writes in the precache list and two hashes; scope = the base):
  - precached at install, in `openflyover-shell-<hash of the build>`: the page (`./`), the build files (JS, CSS) and the
    public files (fonts, sample, icons, manifest) except `oauth-callback.html` and the deferred files below:
    ~5.7 MB raw, ~2.1 MB gzip, 89 files (10.7 MB, 118 files when everything was precached: that download competed
    with the first map on a phone's network). The app starts offline after one visit;
  - deferred, in the same cache (`DEFERRED` in `serviceWorker.js`, so dropped with the build): the 3D models
    (`models/`, ~1.1 MB) and the chunks nobody needs to start (`ON_DEMAND_CHUNK` in `vite.config.ts`, found from the
    modules of each chunk, whatever their hashed names): the video encoder (mediabunny), the export panel, the desktop
    app's (`@tauri-apps`, `nativeEncoder`) and the catalogues of the languages other than French. Each is cached on
    its first use, and all of them a minute after the worker is registered (`CACHE_DEFERRED_MS` in `webApp.ts`, message
    `CACHE_DEFERRED`), one at a time; a file that failed is asked again at the next start. The whole app is therefore
    available offline about a minute after the first visit;
  - registered once the page has loaded and the browser is idle (`afterLoadAndIdle` in `webApp.ts`: `load`, then
    `requestIdleCallback`, 3 s at the latest, a timeout where it is missing), so the download of the build does not compete
    with the first screen; a fingerprinted file (`assets/<name>-<8-character hash>.<ext>`, `FINGERPRINTED`) is fetched
    with the default cache mode, so the files the page has just loaded come from the HTTP cache instead of being
    downloaded again; the page, the worker and the public files (no fingerprint) keep `cache: 'reload'`, so an update
    always reaches them. The list is generated at build time (`vite.config.ts`), whatever the chunk names;
  - cached on first use, in `openflyover-sky-<hash of their content>`: the sky and cloud textures (`atmosphere/`,
    `clouds/`, ~12 MB), downloaded only when the atmosphere is first shown, not at install over a mobile connection;
    the cache name follows their content, so it survives app updates (the textures change with the Takram packages
    only);
  - never: another origin (tiles, Open-Meteo, Overpass, Strava: their requests are not even seen by the worker; tiles
    have their own cache, the offline packs, under their terms) nor the Strava callback page;
  - navigation to the app: the network first (`page`: `cache: 'no-cache'`, revalidating the HTTP cache, which GitHub Pages
    sets to 10 min), so opening or reloading the app shows a new release at once (its files are new names the older
    worker does not precache, so they come from the network); the precached page (any query) when offline, after
    `PAGE_TIMEOUT_MS` (3 s), on an error or a redirect (a redirected response cannot answer a navigation). The build files
    are answered by the precache before the network, `ignoreVary` (servers send `Vary: Origin`, module scripts carry an `Origin`);
  - update: a new build changes `sw.js` (its hash); the browser looks for it at each navigation, and an open app every
    hour and when shown again, at most once per 10 min, never while hidden (`watchForUpdates`, `registration.update()`:
    an installed app may stay open for days); it installs it in the background. When it is installed, the page asks it
    whether it precaches the page's own entry script (`HAS_FILE`, `entryPath`, `workerHas`): yes, the page was loaded from
    the network and already runs that build, so the worker takes over at once, silently (`SKIP_WAITING`, no reload);
    no (an app left open while a release came out), the app shows « Nouvelle version disponible » › « Recharger »
    (`webApp.ts`: `SKIP_WAITING`, reload on `controllerchange`); on
    activation the worker deletes the older `openflyover-shell-` / `openflyover-sky-` caches only, never the offline
    packs (`openflyover-tiles-v1:`) nor « Mes projets » (`openflyover-projects-v1`).
  **3D models** (`public/models/*.glb`, loaded by `markerGlbKit.ts` with `GLTFLoader` and `MeshoptDecoder`): the three big
  ones (`adventurer`, `adventurer-f`, `horse`: 2.8 MB then 0.59 MB) were meshopt-compressed, clips, skins, node and material
  names unchanged: `gltf-transform resample in.glb tmp.glb && gltf-transform meshopt tmp.glb out.glb --level high`
  (`@gltf-transform/cli`, not a dependency of the repository).
  Verified in headless Chromium (Pixel 5 emulation, `vite preview` under `/openflyover/` and at `/`): manifest without
  errors, no installability error (`Page.getInstallabilityErrors`), worker active, second load with the server stopped
  served from the cache. Update while open (Pixel 5 emulation, `sw.js` changed on the server): no request
  when shown again within the gap, one past it (clock moved forward), then the toast and « Recharger » reloads on the
  new worker.
- **Room for the status bar**: every top inset reads `--safe-top` (`theme.css`; the shell's first row, the top bar's
  padding, a full-screen modal), `env(safe-area-inset-top)`. On iOS (`is-ios` on `<html>`, set by a script in `index.html`
  before the first paint, the same test as `isAppleMobile`), installed (`display-mode: standalone`) and upright, it is
  16 px more: iOS 27 (beta) spills a coloured shadow of the status bar about that far over the page, and the top bar's
  own colour now covers it (the workaround of hunterirving/events, a fixed tint there).
- **iOS install hint**: iOS has no install prompt; once per device, in a Safari tab (`navigator.standalone` false), a
  message says « Pour installer OpenFlyover : touchez Partager, puis « Sur l'écran d'accueil ». » (toast, « Compris »).
- **Files in**: Android (installed app): `share_target` (POST, multipart, field `tracks`, `.gpx`, `.fit` and the MIME
  types apps use, `application/octet-stream` included: Garmin and Komoot share FIT / GPX under it). The worker answers
  the POST to `share-target` (refused with a 303 to `./` when `Sec-Fetch-Site` is `cross-site`): files kept in the `openflyover-share` cache, then a 303 to `./?partage`; the page
  (`takeSharedFiles`) reads them, empties the cache, removes the query and opens them as « Ouvrir » does. A name
  without extension gets one from the content (`sharedFileName`: ".FIT" at byte 8, `<gpx`). iOS has no share target:
  the file picker. On iOS, the track picker has no `accept` filter (`pickerAccept`): Safari greys out `.gpx` / `.fit`
  files whose type it does not know; the import checks the extension. Verified in headless Chromium: a multipart form
  posted to `share-target` (file without extension) opens the app with the track.
- **Files out**: where `showSaveFilePicker` is missing on a touch screen (iOS, Android before Chrome 132),
  `capabilities.sharesFiles`: `saveFile` / `saveUrl` hand the file to `navigator.share({ files })` when `canShare`
  takes it (iOS: « Enregistrer la vidéo » into Photos, « Enregistrer dans Fichiers »); the sheet closed = nothing
  saved; a file the sheet does not take (Chrome Android refuses `.json`) or a refusal (no user gesture left) =
  the download as before. The share sheet needs the click: called from a button (« Enregistrer », « Enregistrer à
  nouveau… », the toast action), never at the end of an export. Label: `shareSaveLabel()` (« Partager /
  Enregistrer »). Computers keep the download. **« Partager » after an export** (`ExportPanel`, `shareResult`): where saving is not sharing
  already and `Platform.canShareFile(fileName, mimeType)` says the browser shares such a file (Chrome and Edge on Android, Windows and
  ChromeOS, Safari; not the desktop app), a button hands the film to `Platform.shareFile`: the file read back from the disk
  (`WritableFile.file`, kept as `ExportResult.file`) or from the object URL. A sheet closed is no error; a refusal is a toast. Sound: without `AudioEncoder` (iOS before 26) the film is exported
  without sound and the result says « sans le son : ce navigateur ne sait pas l'encoder » (existing path). No
  WebCodecs (Firefox Android): `videoEncoderMissingHint` points to Chrome (Android) or Safari 16.4+ on a touch screen.
- **Persistence**: `navigator.storage.persist()` is requested once, on the first offline tile or the first « Mes
  projets » save (`tileCache.ts`, `projectLibrary.ts`), on every browser: iOS 15.2+ may then keep them; an app added
  to the home screen is exempt from Safari's 7-day eviction of script-written storage.

### Device budget (`src/core/deviceBudget.ts`)

Read once (`deviceBudget()`), where each limit lives. Phone = touch screen as the main pointer (`(pointer: coarse)`)
and short side < 600 CSS px; tablet = touch screen, larger; computer = everything else, values strictly unchanged
(tested). `navigator.deviceMemory` ≤ 2 GB (Chrome only) lowers a touch device further.

« Qualité de l'aperçu » (Réglages, `scene/previewQuality.ts`, a device preference: `Preferences.previewQuality`) lowers
the preview of any device, by what it does and not by its hardware: « Auto » (default) measures the frame times while
the film plays (`createRungGovernor`: windows of 2 s of playback, a gap over 1 s restarts the count) and goes down a
rung when the median is under 30 frames per second (rung 1, light) or, at rung 1, under 24 (rung 2: the light budget
and, while the film plays, the shadow map drawn every second frame, `shadowRefresh`: `autoUpdate` false and
`needsUpdate` on alternate frames, the map and its matrix staying in step; the pixel ratio is not lowered again, a
`setSize` in the middle of a film being the costliest thing a struggling device can be asked for);
it goes up one rung when the mean has been at 50 frames per second (90 % of the cap, on a phone or tablet whose
playback is capped) for 3 windows in a row, the wait doubling at each step back so a device that cannot hold the heavier
rung does not flip-flop; a step back that falls again within those 3 windows is the last of the session (under a cap the
comfortable rate says nothing of the heavier rung, and each change re-places the trees and rebuilds the shadow map). « Légère » is rung 1 for good, « Complète » rung 0. Rung 2 only differs from rung 1 while the
film plays, and only by the shadow refresh.
Light = `LIGHT_PREVIEW`, the lower of it and the device's: pixel ratio 1.5, 1 while playing or touching, preview clouds
0.5, 16 still frames, shadow map 2048² (~32 MB, not ~128 MB), at most 125,000 trees (far chunks thin first,
`forestPoints.ts`). The export sets its own pixel ratio (1) and cloud pass (`exportCloudResolutionScale` 0.75 of the film's size everywhere: on a GTX 1060 the clouds were 60 % of a 1080 × 1920 frame, 180-200 ms at full size and 135 ms at 0.75, with frames that cannot be told apart; a phone also draws its shadow map on one noise slice in `exportCloudShadowEvery` 4, the others reuse it, whether its preview keeps up or not. The preview is not the test, because an iPhone whose preview kept up still spent 1.5 s on a 1080 × 1920 frame, 96 % of it in the clouds; the shadow map has a fixed size, 256² × 3 cascades marched through the whole layer on each of the 24 slices of « medium », the part that a smaller film does not lower), and `sceneBudget(preview, exporting)` gives
`AtmosphereLayer` and `ForestLayer` the device's own shadow map and trees whenever `isExportBusy` (video, poster and
« Capturer cette image » all run through `runExport`): films do not change. The shadow map and the trees are made again
when the preview changes and at the start and end of an export (~0.3 s for 250,000 trees). Not lightened: imagery
anisotropy (set when a tile's texture is created and the canvas freed after upload, so it cannot follow the preview; 4 on a phone)
and the canvas's MSAA (fixed with the context; a computer that started with the atmosphere would lose the antialiasing of
the exports made without it). The pixel ratio goes
through the `dpr` of <Canvas> (`FlyoverCanvas`): R3F sets it back on each render of the canvas (`configure`, after the
children's effects), so a `setDpr` from a child does not hold — that also fixed a phone that kept 1.5 while playing
once a track arrived. The diagnostic report shows the preview values in use (`budget.*`). Verified in headless
Chromium (SwiftShader, DPR 2): « Complète » 2 while playing; « Légère » 1.5, 1 while playing, 1.5 again on pause;
« Auto » 2, then 1 once about 3 s of slow playback were measured (not every run: the sample may still be loading).

| Limit | Where | Computer | Tablet | Phone | ≤ 2 GB |
|---|---|---|---|---|---|
| pixel ratio cap / while playing or touching | `FlyoverCanvas` (`dpr`, `preview.movingPixelRatio`) | 2 / 2 | 2 / 1.5 | 2 / 1.5 | 1.5 / 1 |
| decoded tile bitmaps (LRU) | `createTileFetcher` | 600 | 200 | 200 | 120 |
| height grids (256 px equivalents) | `DEFAULT_TUNING.heightCacheEntries` | 400 | 160 | 160 | 100 |
| terrain tiles loaded or loading (LOD gives way past it) / loading at once | `DEFAULT_TUNING.maxResidentTiles` / `maxConcurrentLoads` | unbounded / 24 | 160 / 12 | 120 / 6 | 90 / as the device |
| imagery textures of the loaded tiles (off-view tiles unloaded past it) | `DEFAULT_TUNING.textureBudgetBytes` | 1 GB (600 MB at 6 GB, 400 MB at 4 GB or less) | unbounded | unbounded | unbounded |
| finest imagery (zoom offset) | `engineOptionsFromSettings`, offline packs (`packImageryLevel`) | « Très fin » (2) | « Fin » (1) | « Fin » (1) | « Fin » |
| preview clouds: resolution, still frames | `CloudsLayer`, `CLOUD_SETTLE_FRAMES` | 1, 32 | 0.5, 16 | 0.5, 16 | 0.5, 16 |
| sea of clouds by default | `DEFAULT_CLOUDS.seaRender` | volume | « Nappe » | « Nappe » | « Nappe » |
| export short side | `videoSize` | 2160 (4K) | 1440 | 1080 | as the device |
| shadow map (texels per side), 2048 in a light preview | `AtmosphereLayer` | 4096 | 2048 | 2048 | 1024 |
| trees of the forests (most placed), 125,000 in a light preview | `placeTrees` (`ForestLayer`) | 250,000 | 60,000 | 60,000 | 30,000 |
| terrain LOD height during an export | `exportLodHeight` (`TerrainLayer`, `ExportController`) | the film's | the film's | min(film, 720) | as the device |
| video bitrate ceiling, film kept in memory | `videoBitrate` / `deviceBitrateCap` | none | 12 Mbit/s | 8 Mbit/s | as the device |
| « in memory » size warning | `warnsInMemory` | 1.5 GB | 250 MB | 250 MB | 250 MB |
| default export resolution | `DEFAULT_VIDEO_SETTINGS` | 1080p | 1080p | 720p | as the device |

« Nappe » is one draw call, no ray march: far cheaper than the volumetric sea. Lens effects stay off by default (as on
a computer). A larger export class comes out at the cap (`videoSize`), with `exportResolutionNote` to show next to the
choice. "Touching" = fingers moving the 3D view (`watchTouchGesture`, `scene/touchGesture.ts`: a finger past 6 px, a tap
does not count), until 400 ms after the last one lifts (the controls' damping; a new touch in between keeps the lower
ratio, so one drop and one return per gesture); the mouse never changes it. Verified in headless Chromium: iPhone 15
emulation (DPR 3) draws at 2, 1.5 while playing, 2 again on pause; 1.5 during a one-finger orbit and a pinch, 2 again
after release, one change each way, a tap changes nothing; a desktop viewport at DPR 2 stays at 2, mouse drag
included. Not measured: memory and frame time on a real phone.

#### Mobile memory budget (iPhone 12, 4 GB: the tab is killed by iOS, not reloaded by the app)

No code reloads the page: iOS ends a WebContent process that uses too much memory (Jetsam) and the browser reloads the
tab, which starts on the home screen again: the project is first in its list (see "Library"). The figures are estimates, not measured.

| What | Without the limit | On a phone |
|---|---|---|
| terrain shadow map | 4096², ~128 MB, redrawn every frame | 2048², ~32 MB (1024², ~8 MB with ≤ 2 GB) |
| MSAA of the default framebuffer | ~75 MB at 1080p, never read under the composer (`multisampling={0}` + SMAA) | none when the context is created with the atmosphere on (`canvasAntialias`); without the atmosphere the scene is drawn straight to it, MSAA stays |
| tiles resident during an export | LOD evaluated for the film's height (1080, or 1920 in 9:16) | for 720 px at most: the preview's tiles (`exportLodHeight`; the texture of a tile is then up to 1.5× coarser than "3 px" at 1080p) |
| tiles kept loaded during an export | wall-clock retention (2 s view, 30 s prefetch), no cap: +1.2 tiles per film frame measured on an iPhone 12 (68 → 244 in 100 frames), tab killed | counted in film frames (6 / 30), prefetch +5, +10, +20, hard cap of 120 loaded or loading tiles (160 tablet, 90 with ≤ 2 GB): ~310 MB of tiles at most |
| tiles a single view needs | the selection was never evicted: a low portrait view looking at the horizon held 160–224 tiles (iPhone 12, « descente »), tab killed | the error target grows by ×1.1 steps until the view fits the cap (`lodFactor`): distant tiles coarser, the ground under the camera unchanged |
| tiles loading at once | 24 (each with its fetches, decoded bitmaps, DEM pixels and canvas): ~94 pending at once on an iPhone 12 | 6 (12 tablet, `maxTileLoads`) |
| film kept in RAM (iOS: no direct disk write) | 1080p30 « Haute » ~16 Mbit/s = 2 MB/s, peak 2.5–3× the film at the end (`BufferTarget`'s growing buffer, `slice`, `Blob`) | ≤ 8 Mbit/s = 1 MB/s; « Débit vidéo » shows the real figure and « plafonné » |
| imagery canvases (512² to 1024²+ each, ~1–4 MB of JS memory per resident tile) | kept as long as the tile lived | released as soon as the texture is uploaded (`texture.onUpdate`: 0×0, reference dropped); a new WebGL context redraws them (`restoreEngineImagery`) |
| warning on the size estimate | 1.5 GB | 250 MB |
| autosave of a project with a 40 MB clip | every change: whole document serialised as one string (the clip as base64, ~55 MB), UTF-8 copy for the size, `Response` copy: ~4–6× the project, 3 s after each change | `serializeProjectBlob`: the JSON of each medium is made once per table entry (`WeakMap`) and kept as a Blob the next documents reuse; size from `Blob.size`, `Response(blob)` streams to the cache; only the header and the tracks are serialised again |
| reopening a project with a 40 MB clip at start-up | the document read as a string (~55 MB), a UTF-8 copy for the `File`, a second string at `file.text()`, the parsed object: ~3–4× the project | `load` returns a `Blob`: the `File` shares it, one string is made at `file.text()` and freed after `JSON.parse`: ~2× the project at peak |
| export default | 1080p | 720p (`DEFAULT_VIDEO_SETTINGS`; a project already saved keeps its own) |

Imagery canvases are released once uploaded (`releaseCanvas`, `terrain/imagery.ts`: 0×0, `texture.image = null`, `userData.released`). After `webglcontextrestored`, `TerrainLayer` calls `restoreEngineImagery(engine)`: each tile whose texture was released goes grey (and counts as « missing » for an export frame), is drawn again by `loadImageryTexture` through the fetcher's cache, and gets its new texture; a failed redraw stays grey until the next restore. Tiles never drawn keep their canvas until their first draw.

A phone that exports also holds the **screen on** (`export/guard.ts`: Screen Wake Lock, asked again when the page returns
to the foreground, released at the end, on cancel and on error; no API = no lock). While an export is busy a flag is
kept in the tab's `sessionStorage`; if the next start finds it, the export never ended and a toast says so
(« Le dernier export a été interrompu… »), with a « Détails » button showing the **breadcrumb**: the last `pagehide` /
`freeze` / `webglcontextlost` with `renderer.info.memory` textures and geometries and the loaded tile count. iOS kills a
tab short of memory without any page event (the counters also give the tiles still loading or queued, « N en attente »: a plateau of « tuiles » below the cap is what the tile budget aims at), so the export also writes its own steps (start, video size applied, encoder
ready with its codec and bitrate, the first 3 rendered frames then 1 in 10 from 50 to 200, where an iPhone 12 died, and
1 in 25 elsewhere: `isExportStep`; finalisation); the last `MAX_STEPS` (25) are kept as a list, each with the JS heap
where `performance.memory` exists (Chrome), and each export starts with a fresh list. While a film renders, the export
adds its own counters to every breadcrumb (`setExportProbe`, page events included): loaded and pending tiles read live
from the engine, the bitmaps of the fetcher's LRU and their approximate MB (`cachedBytes`, RGBA of each), the decoded
height grids (`engine.caches()`), the frames « en vol » (handed to the VideoEncoder minus packets out, counted with
mediabunny's `onEncodedSample` / `onEncodedPacket`) and its `encodeQueueSize` (« file », read through mediabunny's
internal encoder wrapper, left out if it changes), the re-drapes run by the export's `flushDrapes` since the previous
step; a step line also gives the time since the one before (« +11,0 s »). « Export de test sans encodage » (checkbox
under « Diagnostic », Réglages tab; the tab's sessionStorage only, `noEncodingTest`, never in the project) runs a film
export with no encoder: every frame is rendered and composed, none is handed over, the file is discarded and the export
ends on the error « Export de test terminé sans fichier (n images rendues) »; the report's Export section then says
« Encodage : désactivé (test) ». It tells, on a phone, the encoder's memory from the render's (the manual checks of docs/handbook/index.html).
The **diagnostic report** (`export/diagnostic.ts`, pure and tested: `buildReport`, `formatReport`) is taken at the same
busy transition, under `openflyover.diagnostic`: app version (`__APP_VERSION__`, vite.config.ts), device and its budget,
GPU (`setGpuProbe`, registered by the scene like the breadcrumb probe, read once), the export request (size, quality,
`effectiveRender`, capped `videoBitrate`, memory or disk, frames, estimated size) and the settings (`summariseSettings` +
`settingsDetails`, plus labels, landmarks, marker, track glow, grading, tracks and points, media of the film by kind and
size, overlay widgets). No coordinate and no track, place, file or project name. « Détails » of the toast and
« Diagnostic › Afficher le rapport » (Réglages tab, `currentReport`: the report made now plus the last export and its
steps) open `DiagnosticDialog` (« Copier le rapport », the text selected when the clipboard refuses). Both entries stay
under ~16 KB of sessionStorage (values cut at 200 characters, steps at 80).

The muxer's copies at the end of an in-memory export are gone: the encoder writes through a chunked `StreamTarget` whose chunks
become `Blob` parts as they arrive (`memoryStream`), and the film is the `Blob` of those parts, never one concatenated buffer
(the old `BufferTarget` held its working buffer, a `slice` copy and the `Blob` copy at the same time, about 3× the file). The
MP4 layout is unchanged (`fastStart: 'in-memory'`, index at the start). Still to confirm on a real iPhone: the peak while the
muxer's samples move into the parts.

Not done, on purpose: the canvas is created once: a phone that starts with the atmosphere off keeps the MSAA, one that
starts with it on and turns it off later draws the plain scene without it.
