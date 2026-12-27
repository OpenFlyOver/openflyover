# Project and data sources

The project document and the data that comes in: historical weather, planned outings, OpenStreetMap landmarks, points of interest, Strava, drawn routes and offline packs.

## Project

The format of the file (document fields, units, what each version introduced, the compatibility promise and the procedure to change it) is described in [`docs/project-format.md`](../project-format.md); one frozen file per format version is opened in CI (`src/project/__fixtures__/`).

- The project file is `<name>.opnflvr` (MIME `application/x-opnflvr`, `src/project/file.ts`): the ASCII signature `OPNFLVR`, a
  version byte (1 = gzip of the JSON text, 2 = uncompressed JSON where `CompressionStream` is missing), then the exact text
  produced by `serializeProject`. The reader detects the signature; otherwise it parses plain JSON (older `.openflyover.json`
  projects and the « Mes projets » documents); anything else gives an error in the interface language. The gzip stream is
  read up to `MAX_PROJECT_BYTES` (1 GiB of text), then refused as too big.
- **Save in place**: `Platform.saveDocument(produce, { target, ask })` returns an opaque `FileTarget`: on the website the
  `FileSystemFileHandle` (Chromium, `showSaveFilePicker` / `showOpenFilePicker` with `rewritable`; write permission is requested
  when needed, a refused permission or a vanished file falls back to the picker, other errors throw); on the desktop the path (in the
  fs scope: dialog plugin, or added in Rust for files opened by the OS); Firefox, Safari and iOS download or share, with no
  target (nothing is overwritten). The target lives in `useAppStore.projectFile` (not in the file); for a project of « Mes projets » it is also kept
  between sessions with its entry (`Platform.projectFiles`: the handle in IndexedDB on the website, where the browser asks for the
  permission again at the first save; the path on the desktop, where `tauri-plugin-persisted-scope` keeps the picked files in the fs scope),
  so « Enregistrer » writes the same file again after the app was closed, instead of opening « Enregistrer sous ». Known limits: a
  file opened twice from disk makes two entries that write the same file, the last « Enregistrer » wins; on the desktop every file
  picked in a dialog stays in the fs scope for the later sessions (nothing prunes the list), and a kept path the app may no longer
  write opens « Enregistrer sous ». The target is set by a
  save, « Enregistrer sous… » or « Ouvrir » and forgotten by `closeProject` / `newProject`. « Enregistrer » (the save icon of the top bar,
  Ctrl+S) = `saveProject`, « Enregistrer sous… » (Projet tab, Ctrl+Maj+S) = `saveProjectAs`; a failed write keeps the project
  « Modifié »; the autosave to « Mes projets » is unchanged (plain JSON).
- **« Que faire de ce fichier ? »**: `openFiles` (`projectActions.ts`) is the one door of « Ouvrir » (top bar, Projet tab, Ctrl+O), of a
  drop on the window and of the shared files of the installed web app (the files the system opens go through it too, but only
  project files are associated with the desktop app).
  When the project already holds a track and the files are GPX / FIT (`openedTracksAction`, pure, `shell.ts`: `ask` or `add`;
  no question for an empty project, a project file in the batch, or files that are not GPX / FIT), one question covers every file
  (`askOpenChoice`, `openChoice.ts`, shown by `OpenChoiceDialog` mounted in `App`): « Ajouter la trace à ce projet » (initial
  focus; the import and the chaining offer as before), « Commencer un nouveau projet » (`newProjectWith`: the same closing
  as « Nouveau projet », « Fermer sans enregistrer ? » answered in the same dialog through `askUnsavedChanges`, then the files
  are imported into the empty project, the first-import message offering « Film automatique… »; « Rien n'a changé » when that
  question is cancelled) or « Annuler » (Esc: nothing changes). The dialog lists the GPX / FIT files only, the others go along
  and the importer reports them. Guards: a new `openFiles` cancels the question still open (`dismissOpenQuestions`), nothing is
  opened or closed while an export or a batch runs (checked again after each answer), and a project file that cannot be read
  stops the batch (its message is shown, the tracks are not added to the project it did not replace). Not asked: the « Ajouter » button of the Trace tab (`chooseTracksToImport`), « Choisir un fichier » of the home screen,
  the Strava import and the sample (they already say « add » or start from nothing), nor the files the app is started with.
- **Desktop opening** (`src-tauri/src/opened.rs`, `src/platform/openedFiles.ts`): a `.opnflvr`, `.json` or track (`.gpx`, `.fit`,
  `.igc`, `.kml`, `.kmz`: `OPENED_EXTENSIONS`, opened by `openFiles` as a dropped file) argv path (Windows and
  Linux), or a macOS `RunEvent::Opened`, is added to the fs scope and queued; the command `opened_files` hands the queue over once,
  the event `openflyover://opened-files` (macOS, app running) makes the frontend take it again; `openStartupFiles` opens the
  OS files at start-up. The `--rendu` arguments of `cli.rs` are ignored by the parser. Windows and Linux have no single-instance plugin: a
  double-click while the app runs opens a second instance. `bundle.fileAssociations` declares the type (UTI
  `io.github.openflyover.openflyover.project`) and the track formats (role Viewer, rank Alternate; on Linux only those with a
  `mimeType`: GPX, KML, KMZ). The document icon: NSIS uses the exe's (`exe,0`); MSI, macOS (no
  `CFBundleTypeIconFile`) and Linux cannot be set by configuration; the deb installs `mime/openflyover-opnflvr.xml`.
- (Before the `.opnflvr` format) a project was a single JSON file `<name>.openflyover.json` (`format: "openflyover-project"`, `version`, `name`, `settings`,
  `playback.speed`, `tracks`, and `media` when the film has photos: table of images by id, one line per image after
  the tracks, see "Film and timeline", "Media table"; optional field, no version change). On
  open, invalid images are discarded and film photos without an image are removed with a warning (music
  tracks without a file too);
  `applyProject` replaces the table before the settings. Tracks are **embedded** (self-contained file) as columns per segment (`lon`, `lat`, then
  `ele` / `time` / `hr` / `cad` / `power` / `temp` only if present, `null` for a point without a value), rounded to 1e-7° and
  0.01 (whole ms for time); stats and footprint recomputed on load by `buildTrack`, ids and colors kept.
- Settings handled **generically on the keys of `DEFAULT_SETTINGS`**: each value is checked against the type of its default
  value (nested objects included), otherwise it falls back to the default for that key; unknown keys are ignored. **A new setting
  needs no code here**; add an entry to `SETTING_CHECKS` only if a value of the right type can be invalid
  (enumeration, catalog id, range). Any format change increments `PROJECT_VERSION` and adds `MIGRATIONS[n]`
  (version 2: film of v1 projects, see "Film and timeline"; version 3: the default junction « À la suite » written
  out, `withExplicitNightJunctions`, see "Stages"; version 4: stage cards trimmed to what they change,
  `withStageCardsOverCommon`; version 5: the cards of an overlay that was off switched off and the automatic stops kept
  as the pacing made them, `withTitlesAndStopsOnTheirOwn`; version 6: the night and the high view of a junction on their
  own, `withNightAndRecapOnTheirOwn`; version 7: the pauses of the removed « Ralentir aux temps forts » no longer make
  the automatic stops of the films saved before the timeline, `withoutHighlightPauses`; version 8: the free positions of
  the overlay in shares of the safe area instead of pixels, `withFreePositionsAsShares`).
- Settings **history** outside the store: subscribed to `useAppStore`, each step keeps only the changed keys; the colours of the tracks are recorded with them, by track id (`trackColors`); changes to the
  same keys less than 400 ms apart are merged (keyboard), a pointer slider drag = one step from press to release however
  slow it is (`beginGesture`, wired to every `input[type=range]` by `installSliderGestures`), a preset = one step, a timeline gesture = one step; settings changed
  together with the tracks (an import) are not recorded; nothing is recorded during "Un film par trace" (one film per track; `suspend`); opening a project clears the history. Shortcuts Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y (ignored in
  text fields), installed once by `App`. The project name, save and open are in the top bar
  (with Ctrl/Cmd+S, Ctrl/Cmd+O); the "Projet" panel is the complete place for project actions: a « Projet » section
  (« Nouveau projet », « Ouvrir… », « Enregistrer », « Enregistrer sous… »), then "Mes projets" and the presets.
- **Closing the project / a new one** (`closeProject`, « Mes projets » of the OpenFlyover menu, `AppMenu.tsx`; `newProject`, « Nouveau projet » of the « Projet »
  section, `ProjectPanel.tsx`; both in `ui/projectActions.ts`): through `confirmClose` like the desktop window: the change waiting for the autosave is written
  first (`flushAutosave`), then a question only when changes would still be lost (`projectCloseLoss` in `ui/library.ts`:
  a project with a track still « Modifié »; a project emptied of its tracks loses nothing). The question is shown in
  place in the section on both targets (« Fermer sans enregistrer ? », `unsavedChangesText`: « Enregistrer » / « Fermer
  sans enregistrer » / « Annuler ») and is cancelled when another project is opened or imported, or an export starts.
  Then `applyEmptyProject` (`project/apply.ts`: no track, no media, `DEFAULT_SETTINGS` set as a whole, default playback
  speed, no block selected), history cleared,
  name emptied, marked saved, no open entry (`setOpenEntry(null)`, which forgets the remembered last project): the home
  screen appears by itself, the closed project among its « Récents ». « Nouveau projet » then opens the GPX / FIT
  picker. Disabled during an export; « Mes projets » also when nothing is open. Removing the last track (the ✕ of its
  card, `removeTrackOrCloseProject`; the other tracks go through `removeTrack` of the store) closes the project through
  the same `closeOpenProject` (same question, shown in place in the track list; disabled during an export or a batch /
  render queue): the home screen and the quit guard then find an empty, unmodified project. « Annuler » in the message
  (`showUntilTracksChange`) puts the project back as it was (`keepProject`, like `keepOpenProject` of the render queue:
  same objects, media table, project file, saved snapshot, open entry; the undo history stays empty). A track that is not the last goes through `removeTrack` with the same « Annuler » ("Trace « … » retirée", the same `keepProject`).
- **"modifié" chip + "Par défaut" button** (`ui/ModifiedMarker.tsx`) at the top right of each settings panel: list
  of the panel's `Settings` keys, deep-compared with the values of `DEFAULT_SETTINGS` (`modifiedSettings` /
  `sameValue`, `project/apply.ts`); "Par défaut" resets these keys to default in a single history step (`resetSettings`,
  `scene/usePacing.ts`). The imagery source is not tracked (picked by region on import). A new setting in a
  panel: add its key to the marker's `keys` list.
- **Mes projets** (`platform/projectLibrary.ts`, `ui/library.ts`, "Projet" tab): `getPlatform().projectLibrary`
  (null on the website without Cache Storage). Two text files per project, named by a checked id (`[a-z0-9-]`, never a
  path coming from elsewhere): the document `<id>.openflyover.json` (plain JSON, media included) then the entry
  `<id>.entry.json` (`ProjectEntry { id, name, updatedAt, summary, sizeBytes, thumbnail? }`, the only one read for the list; an unreadable
  entry is discarded). `ProjectLibrary.load` returns the document as a `Blob` (`LibraryFiles.read`: `Response.blob()` over the cache entry on the
  web, one `Blob` over the bytes on the desktop); only the small entry files are read as text. `libraryFile` wraps it in a
  `File` and `openProject` reads the text once and parses it, so the raw string never lives beside the document's other copies. Desktop: `<app data>/projects/` (plugin-fs, `readFile` / `writeFile` in UTF-8, same permissions as
  the packs). Website: cache `openflyover-projects-v1` (keys `/openflyover-projects/<file>`, `persist()` requested
  once). **Thumbnail**: each write takes the 3D view (`scene/thumbnail.ts`, loaded with the scene: the canvas has no
  `preserveDrawingBuffer`, so `invalidate` asks for one frame and R3F's `addAfterEffect` copies it in the same
  animation-frame task onto a 2D canvas over the CSS sky, 240 px on its longest side, JPEG 0.7, ~10 KB) into the entry as a
  data URL (`isProjectThumbnail`: an image data URL of 80,000 characters at most, otherwise dropped on save and on
  read). No picture (hidden page, no frame within 2 s, tainted canvas): the entry keeps its last one; entries from
  before have none and show an empty frame in the list. `useLibraryStore { entries,
  currentId }`: **a project is always kept** (`autosaveWrites`): the first autosave of a project with a track and no
  entry creates it (imported tracks, the sample on opening, a project opened from a file); no entry while it has no
  track; "Garder dans Mes projets" (keep in my projects) is left for a project whose entry was deleted while open (it
  then gets no new one by itself until another project is opened) and goes through the same queue (never two entries).
  **The app starts on the home screen**, which lists the three latest entries (`EmptyState`): the last project is not
  opened by itself, so that a second tab or window never works on the project of the first (each would write the whole
  project at its autosave, the last write replacing the other's work). For the same reason **an entry opens in one
  window at a time** (`createProjectLocks` in `platform/projectLibrary.ts`): the window that has it open holds a Web
  Lock named after it, given back when it opens another project, closes or crashes; `libraryFile` refuses an entry
  held elsewhere with « … est déjà ouvert dans un autre onglet ou une autre fenêtre ». No Web Locks: nothing is held.
  Two instances of the desktop app share the locks only where their web views share a process (not on Linux). iOS
  discards a background tab and reloads it on return: the project is then one tap away on the home screen, written
  by the autosave. Then **automatic save**
  (`installLibraryAutosave`, installed by `App`) 3 s after the last change to the settings, the tracks or the name
  (`createAutosave`: restarted on each change, retried later during an export or a batch render, never two
  writes at once, a single toast per series of failures); each write marks the project as saved ("Enregistré"
  in the bar). Opening an entry goes through `openProject(file, entry)` (same validations and warnings, the entry's
  name wins); `openProject` first writes a pending change (`flushAutosave`), and a project opened from
  a file has no entry. **Versions** (« Versions » section of the "Projet" tab, open entry only): `saveVersion` writes a
  full copy of the document, `<id>.<version id>.version.json`, then its line in `<id>.versions.json`
  (`ProjectVersion { id, name, createdAt, sizeBytes }`, most recent first, a damaged list reads as none); `remove`
  deletes them with the project. `restoreVersion` (`ui/projectActions.ts`) reads the version, keeps the open project
  as a version « Avant le retour à … », opens the version through `openProject(file, entry, false, name)` (the entry's
  name wins, history cleared) and writes it to the entry at once (`writeOpenEntry`): coming back is undone by coming
  back to that version. No automatic version and no limit: each version costs the size of the project, media
  included (shown in the list). **Closing** (`installCloseGuard`, installed by `App`): `closeLoss` says what would be lost (the
  export in progress, otherwise a "Modifié" (modified) project). Desktop: the window waits for `confirmClose`
  (`guardClose` of the platform, `onCloseRequested` then `destroy`): pending write finished (4 s at most), then a
  native question if something would be lost ("Enregistrer" / "Fermer sans enregistrer" / "Annuler" (save / close
  without saving / cancel), or "Fermer quand même" (close anyway) during an export; the window stays open if the save
  did not happen). On exit, `lib.rs` stops the ffmpeg encodings in progress and deletes their partial files
  (`cancel_all`). Site: `pagehide` and a hidden page start the write without being able to wait for it (a Cache
  Storage write started there usually finishes, with no guarantee); `beforeunload` shows the browser's question (its
  text, not ours) when something would be lost, a write still in progress included. Renaming changes the entry (and
  the name of the open project; its document follows at the next save); deleting asks for an inline confirmation, and the open project stays open without an entry.
- **Presets** in `getPlatform().storage` (`openflyover.presets.v1`, in-memory fallback); a key missing from a preset keeps its
  current value. A preset keeps every setting or one family (`Preset.scope`, `PRESET_SCOPES`: "Carte et ambiance (fond, relief, nuages, couleurs, objectif)",
  "Trace et marqueur", "Habillage et étiquettes 3D", "Prise de vue (caméra, soleil, exposition)"): `save(name, settings, scope)`
  stores only the keys of `PRESET_SCOPE_KEYS[scope]`, so applying it changes nothing else; a stored preset with an
  unknown family is dropped on reading. `save` returns false when the storage refuses (full or blocked): the preset remains usable for the
  session and the panel shows "Préréglage non enregistré : stockage du navigateur plein"; the weather cache, on the other hand, stays
  silent (it only loses its persistence).
  « Exporter les préréglages… » writes them all in one JSON (`serializePresets`: `kind: "openflyover-presets"`, `version`), saved
  with `saveDocument`; « Importer des préréglages… » refuses any other JSON (`parsePresetsFile`), keeps the entries `isPreset`
  accepts, and `mergePresets` replaces a preset of the same name as « Enregistrer » does, with « Annuler ».

## Historical weather

- **Source**: Open-Meteo archive (`archive-api.open-meteo.com/v1/archive`, no key, CC BY 4.0, free for non-commercial
  use; checks in `docs/sources.md`). Attribution "Données météo : Open-Meteo.com (CC BY 4.0)" in the panel
  and the status bar as soon as data is displayed.
- **Request** (`src/weather/openMeteo.ts`): 2 to 12 locations along the first track (one every ~10 km, start and finish,
  rounded to 0.01°, deduplicated by 0.05° cell), at the **recorded elevation** (the `elevation` parameter brings the temperature
  to the track's elevation: ~10 °C of difference in the mountains), over the UTC days of the outing (±1 h) in a single request
  (`timezone=GMT`, `timeformat=unixtime`). Refused without a request: track without timestamps, start more than 16 days ahead or before 1940,
  outing longer than 31 days. An outing that ends after today goes through the **forecast** (see "Planned outing").
  `visibility` is always null in the archive and is not requested. A request, body included, is aborted after
  `WEATHER_REQUEST_TIMEOUT_MS` (30 s) and fails like a network error, so a network that stops answering ends in an
  error that "Failed fetches" tries again.
- **Cache**: per rounded location and UTC day, in memory then `getPlatform().storage` (`openflyover.weather.v1`, ≤ 300 location-days, LRU,
  every access inside try/catch); days less than 7 days old are not persisted because the archive revises them.
- **Series** (`src/weather/series.ts`, pure): 14 hourly variables per location (NaN if missing; `snowDepth`, in metres, was added with « Neige »: a day stored before it is fetched again). `weatherAt` interpolates
  linearly in time and by inverse squared distance between locations (WMO code of the closest location, wind direction
  as a vector); hourly totals apply to the hour that ends. `weatherWidgetData(series, path, progress)` gives the
  conditions under the marker (recorded time via `recordedTimeAt`), `summarizeOuting` the summary weighted by real time.
  WMO codes → label (`t('weather.…')`) + icon id.
- **State** (`src/weather/store.ts`): `status` idle / loading / ready / unavailable / error, `message`, `series`, `trackId`;
  `syncWeather` is called by the panel on each change of the first track or of `settings.weather.enabled` (true by
  default), cancels the previous request and explains the lack of data. « À la suite », `syncStageWeather` fetches the
  later stages into `stages` (by track id, see "Several tracks").
- **Coming next**: rain and snow particles (driven scene: "Weather in the scene" and "Volumetric clouds").

## Planned outing (route scouting)

Before an outing: load a **planned** route (GPX from Komoot, Visorando, IGNrando…, usually without times), fly over
it, know at what time you will pass each point, where the sun will be and what the weather will be like.

- **Estimated times** (`src/plan/timing.ts`, pure, tested): `estimateElapsedS(segments, activity, pace)` gives the
  seconds since the start at each point, without breaks, step by step on the smoothed elevation as for the D+
  (`smoothElevations`; a segment without complete elevation = flat; the jump between two segments takes no time).
  Models (`stretchHours`): hiking **DIN 33466** (4 km/h on the flat, 300 m/h uphill, 500 m/h downhill, the longer of
  the two times + half of the other); trail running **ITRA km-effort** (1 km + 1 km per 100 m of D+) at 8 km-effort/h;
  cycling, additive in the manner of Naismith (20 km/h + 1 h per 600 m of D+), descents counted as flat for the last
  two. Pace: a factor on all durations (0.7 to 1.5).
- **"Prévoir la sortie"** (plan the outing; track card, `OutingPlanForm` in `TrackList`, for a track without times or
  with estimated times): date, start time (device clock: every time shown follows the browser's time zone), activity
  (derived from `activityType` by `planActivityOf`, hiking otherwise), pace. `withEstimatedTimes` writes the `time` of
  the points, recomputes the stats and sets `Track.timesEstimated: true` and `utcOffsetMin` (device offset on that
  date); the track keeps its id and replaces the old one (`replaceTracks`, playback at the start). Everything that
  reads times works as is: sun, counters, timeline clock, weather, ghost race. "horaires estimés" (estimated times)
  chip; "Effacer les horaires" (clear the times, `withoutTimes`) returns the track without times. The overlay's
  "Temps" (time) counter shows "≈" before an estimated time (`OverlayTrackStats.timesEstimated`). A timestamped track
  is not re-estimated (its real times would be lost).
- **Project**: `timesEstimated: true` saved with the track, read back only on a timestamped track; old projects
  unchanged. `elevationEstimated` is saved the same way ("Elevation from the terrain").
- **Weather forecast** (`src/weather/openMeteo.ts`): `outingDays` chooses the source, the archive if the outing ends
  today (UTC) at the latest, otherwise `api.open-meteo.com/v1/forecast` (same parameters and hourly variables, same
  places, same response), up to the 16th day (today included, end trimmed to that day); beyond: "Sortie dans plus de
  16 jours : pas encore de prévision météo." (outing more than 16 days ahead: no forecast yet). Forecast days in memory
  only, under a key that changes every 3 h (`forecastCacheKey`), never in storage. `WeatherSeries.forecast` is true:
  the panel writes "Prévision" (forecast) and reminds that it should be checked again the day before. `syncWeather`
  reloads when the start time of the same track changes.
- **Limit**: the start time is read in the device's time zone, not one derived from the coordinates.

### Landmarks and points of interest (« Repères et points d'intérêt »)

- **Rows** (`LandmarkPanel`, Carte tab): the panel lists the points of interest (`film.pois`, by position, `poiStopAtM`);
  the OSM landmarks of the film track (shown and hidden, climbs are not listed or labelled) are chosen in a window, never in
  a narrow scrolling list (long names stay whole).
- **Window of the map** (`LandmarkMap` in `src/ui/LandmarkMap.tsx`, a `Modal` in its own chunk) has two tabs: « Étiquettes »
  (« Choisir sur la carte et le profil ») and « Limites » (see "Boundaries"). « Étiquettes » shows the altitude profile of the film track (`elevationProfile`; a click seeks the flyover, `setProgress`) and a map of the
  track with a marker per landmark listed (`mapItems`, along the track). A marker is a button on both (profile: at the
  elevation of the track under it; map: at its lon/lat); its look is its mode (filled accent « Toujours », filled « Auto »,
  dashed ring « Jamais »); a click on one in either selects it (`selectedId`, local state of the panel), and `SelectedLandmark`
  shows it in full: kind, name, km, distance from the track, the eye (Auto ⇄ Jamais), the mode button, the ▲ ▼ ranking,
  « Arrêt » and its duration, « Aller à ce repère », and the arrows to the previous / next landmark along the track. What a
  click does is the window's tool (`MapTool`, chips « Un clic sur un repère », session state of the panel): 'choose' (the
  above; M hides the selected one and selects the next, `onHideSelected`), 'hide' (Auto ⇄ Jamais at once, `onToggle`) or
  'zone' (a rectangle drawn on the map, the map not panning meanwhile, or a stretch dragged on the profile, gives `zoneIds`;
  `ZoneActions` « Masquer » / « Afficher » sets them all to Jamais or Auto, one `setRowsMode` undo step). The map
  is drawn on two canvases: the tiles of OpenTopoMap (`opentopomap`, a topographic map of OpenStreetMap data, already in the
  catalogue and in the Tauri CSP; its attribution is shown under the map) fetched through `createTileFetcher` (so the offline
  packs, the retries and the HTTP cache apply; at most 30 tiles a view, a fetcher of its own kept between openings), then the
  track and a band as wide as « Distance à la trace » (`settings.landmarks.maxDistanceM`) to judge what was found; a failed
  tile layer leaves the track and the markers. It reuses `planFlatMap` of the poster (`src/poster/view.ts`; `margin` 0 and
  `unproject` for the views once moved): drag pans, the wheel and the buttons zoom, « Tout voir » refits the track and the
  landmarks.
- **Ranking**: ▲ ▼ move a landmark one place (`movedInRank`); `settings.landmarks.rank` holds the OSM ids in that order
  (empty until the first move, then the others keep their own importance). `withRank` hands the importances of the
  ranked ones back in that order (strictly decreasing), so the label overlap (`resolveOverlaps`) follows it;
  applied in `publish` (`osm/store.ts`) after `buildLandmarks`, before `splitHidden`.
- **« Garder les « Toujours » » and « Relancer la recherche »**: « Garder les « Toujours » » puts the id of every landmark that is not pinned in `settings.landmarks.dismissedIds`
  (`buildLandmarks` leaves it out after the cap and the deduplication, so it frees no slot and no other landmark pops up in its place; a row has no cross of its own); « Relancer la recherche » empties `dismissedIds` and calls
  `syncLandmarks(…, { refresh: true })`, which asks Overpass again for every track (the known landmarks stay until the answer, and if it fails; « Réessayer » does the same; `fetchTrackFeatures(…, refresh)`
  skips the memory and the persistent cache, then caches the answer). `withLandmarkDefaults` gives `[]` to both lists.
- **Density**: `settings.landmarks.density` (`few` / `normal` / `many`, « Peu », « Normal », « Beaucoup », default `normal`)
  replaces the former raw `maxCount`: `LANDMARK_DENSITY_COUNTS` (15 / `MAX_LANDMARKS` = 40 / 80) is the cap of each track in
  `buildLandmarks` (which still takes a `maxCount`, computed by `publish`) and, globally over the tracks, of the 3D labels in
  `landmarkLabels`. The landmarks kept are the most important ones (`landmarkPriority`: kind, elevation, closeness to the
  track; the ▲ ▼ ranking below). An old project's `maxCount` becomes the nearest density (< 28 `few`, < 60 `normal`, else `many`)
  and is dropped (`withLandmarkDefaults`); a `density` that is not one of the three invalidates the setting.
- **One button, three modes** (`LandmarkMode`, `ModeButton`): the card of the selected landmark has one button that cycles « Auto » (the density
  decides), « Toujours » and « Jamais » (`nextMode`, `withMode`); the model is unchanged, `landmarkMode` reads it:
  `hiddenIds` = Jamais, `pinnedIds` = Toujours, neither = Auto (a landmark has one mode: `withMode` removes it from the other
  list; `withLandmarkDefaults` drops from `pinnedIds` an id that an old project also hid, hidden wins). **Toujours**: the
  landmark is exempt from the cap and from the name deduplication (it wins over an unpinned duplicate), counts in the cap, the others
  share what is left; a pinned id absent from the Overpass answer is ignored; its 3D label is `always`
  (`LandmarkLabel.always`): in range and on screen it is drawn, the relief does not hide it, and it is placed before every label
  that is not « Toujours » (two « Toujours » that overlap: the priority decides, ranked by the arrows).
  The summary line reads « 14 affichés · 3 toujours · 2 jamais » (Toujours counted among the shown ones); « Tout remettre en auto »
  empties `hiddenIds` and `pinnedIds` (one undo step); « Tout masquer » sets every shown label to Jamais.
  « Garder les « Toujours » » (`withPinnedOnly`, one undo step with the stops of the shown ones) dismisses every landmark of
  every track that is not pinned; since a dismissed landmark frees no slot, nothing new appears (the cross of a row is gone,
  « Relancer la recherche » brings the dismissed ones back).
- **Jamais**: `settings.landmarks.hiddenIds` holds OSM ids and point-of-interest ids (a point of interest keeps its eye: no
  Toujours for a point you placed). Hiding removes, in the same undo step,
  the row's own stop (`placeStop`: the stop whose `source.ref` is the landmark, else a stop placed by hand within 1 m)
  (`withoutPlaceItems`). Generated stops follow `splitHidden`; a hidden point of interest gets no label. Deleting a point of interest drops its id
  (ids are reused).
- **Size of a label** (`landmarkSize`, `LABEL_SIZE_FACTORS`): three sizes, ×1.35, ×1 and ×0.85, multiplied by
  `settings.labels.size`. A place and a lake take theirs from the rank that orders them inside their kind (`placeRank`, `lakeRank`):
  large from 6 (10 000 inhabitants or a town, 560 m of water), small under 2 (460 inhabitants or a hamlet, 180 m of water). A summit
  or a pass is large from 3 000 m, a water point is small, everything else is normal. The priority is not used: it compares
  the kinds and drops with the distance to the track. The size is drawn in the texture (`drawLabelTexture`), whose width and height
  make the screen rectangle, so the overlaps follow it. A label has one size, so there is still one texture per label at most.
- **Line to the ground**: every label ends with a thin line and a dot on its point, in the same texture. It fades with the label, is
  exported with it and costs nothing per frame. Its length (`STEM_H`, 24 px before `settings.labels.size`) is the same for the
  three sizes and counts in the screen rectangle.
- **Overlaps on screen** (`updateLabelSet`, `resolveOverlaps`): a free place goes to the label with the higher priority; while
  the film runs, a label on screen keeps its place over one that asks to come in. A
  label under `LABEL_DRAWN_OPACITY` (0.5: too far, or a record not reached yet) is not drawn and asks for no place.
- **Stability in time** (`labelModel.ts`, "Stability in time"): while the film runs, each label keeps a `LabelPresence` (on
  screen or not, since when, how far its fade is) from one frame to the next. It fades over `LABEL_FADE_S` (0.35 s of film).
  Once in, it is placed before the other labels on screen for `LABEL_HOLD_S` (2 s); once out, it stays out for `LABEL_REST_S` (1 s). A
  label on screen leaves only when its line of sight is a margin under the relief (`sightClear`: 0.4 % of the distance, 5 m at
  least; it comes back as soon as the relief lets it be seen) and a newcomer needs `LABEL_ENTER_GAP_PX` of free space, inside the frame (`entersFrame`). The clock is the film time (`labelStepS`), so the video
  export gives what the preview showed. A pause, a seek and a still image keep no memory: the view alone decides, as before.
- **« Arrêt »**: `addStop` (landmark: label = name, source `{ kind: 'landmark', ref }`; point of interest: name, nearest
  point of the track); duration with `updateStop`; through `editFilm({ stops: true })`, so the first edit writes the
  generated stops out.
- **« Tout remettre en auto » / « Tout masquer »**: every label of every track and every point of interest, one undo step
  (`withMode`). Landmarks found later stay shown. `settings.landmarks.seenIds` (OSM ids listed at the last show / hide;
  `withLandmarkDefaults` gives `[]`, keeps strings only) marks the others « nouveau » (`newLandmarkIds`, none before a
  first choice); the « N nouveaux » badge marks them seen.
- **Records** (« Records de la sortie »): the feats of the outing, found in the track itself, listed with the landmarks.
  `detectRecords` (`src/import/records.ts`, pure, cached per track by `recordsOf`) returns at most one record per kind
  (`RECORD_KINDS`): `steepestClimb` (the steepest 300 / 400 / 500 m stretch, the longest of those within 0.5 point of the
  best, at least 3 %, « 18 % sur 400 m »), `fastestDescent` (the 1 km going down, ≥ 20 m lost, at the highest mean speed, at
  least 8 km/h), `highest` (not within 200 m of the start; `recordLandmarks` also drops it when a summit landmark is within
  `RECORD_SUMMIT_M` = 200 m) and `lowest` (range ≥ 100 m, not within 200 m of an end), `fastestKm` / `slowestKm` (whole
  kilometres as the kilometre markers count them, at least two, not when the fastest is inside the fastest descent),
  `longestClimb` (from two climbs of `climbsOf`), `maxHeartRate` / `maxPower` (best 30 s mean), and on flights only
  `bestThermal` (best climb rate held 25 s inside a `Track.flights` stretch, ≥ 1 m/s so ridge lift is not a thermal, at the
  middle of that window, « +3,2 m/s ») and `highestAboveGround` (the greatest height above the ground of a flight, which
  `detectFlights` measures against the ground of the import and keeps as `Flight.maxHeightM` / `maxHeightAtM`, moved by the
  tools with the flight; absent on flights saved before). The records of the ground (steepest climb, fastest descent, both
  kilometres, longest climb) never read a flight: the cells within `SEAM_CELLS` of a flight are skipped like a segment join
  and kilometres or climbs that overlap one are left out, so a track flown from start to end has none; highest, lowest,
  heart rate and power do not care. `recordsOf` caches per list of points and per `flights` list (flights set later
  recompute), `forgetRecords` empties it. Nothing under 1 km, and
  only what the points allow (no elevation: no climb, descent or altitude; no time: no speed or kilometre). Elevations are
  those of the climbs (20 m grid, median of five against spikes, 120 m moving average); times count moving time only (a
  pause or a recording gap is not a slow kilometre) and a stretch implying more than 150 km/h is a GPS jump, never a
  record. Statistics corrected by hand (`statsOverride`) are not read, and the records follow the points: changing the
  track recomputes them. `recordLandmarks` (`osm/landmarks.ts`) makes them `Landmark`s of kind `'record'` (id
  `record:<track id>:<kind>`, at the track, `name` and `text` « Montée la plus raide · 18 % sur 400 m » in the language of the
  interface, priority 32 for the steepest, fastest descent and highest, 26 for the others), and `publish` (`osm/store.ts`)
  adds them to the list of every track, before the ranking and the hidden ones, even before OpenStreetMap answers or when
  it fails. They are therefore Auto / Toujours / Jamais, ranked, dismissed by « Garder les « Toujours » » and listed in
  the window of the map like the others, with the badge « Record » and no distance to the track. Their 3D label is a
  `'poi'` label with the `trophee` pictogram (`POI_ICONS`); unless the record is « Toujours », its label priority is lowered by `RECORD_LABEL_DROP` (50), so a summit, a pass or a hut whose name it would cover on screen is the one shown (the rank among the landmarks, which picks the stops, is unchanged); `stopCandidates` offers four of them as stops
  (`AUTO_STOP_RECORDS`: steepest climb, highest point, fastest descent, best thermal, so a film of N stages has at most 4 N more stops; the
  others stay labels, and « Arrêt » on a row adds a stop to any), the stop's label being the record's text. A landmark is copied with `withLandmarkFields`
  (ranking, stages), never by a spread, which would freeze the `name` / `text` getters in the language of the moment. A segment
  join (a gap, a chained track, a lift) is no slope: the steepest and fastest descent windows near one are skipped. `hasOsmLandmarks` (`osm/store.ts`) keeps the
  OpenStreetMap credit for real OSM landmarks: records alone do not need it. The hint under the list (`landmarks.hintRecords`)
  says what a record is. To add a kind: `RECORD_KINDS`, `detectRecords`, `recordValueText`, the `landmarks.record.<kind>`
  name in the five languages, a test in `records.test.ts`.
  « Records de la sortie » is `LandmarkSettings.records` (default on; old projects get it from `withLandmarkDefaults`): one
  switch at the top of the records part of the panel. `publish` (`osm/store.ts`) lists no record when it is off, so
  their labels and the generated automatic stops (derived from the landmarks shown) go with it, and nothing is deleted
  (the ids in `hiddenIds`, `pinnedIds`, `rank` stay); the stops a film wrote out (`autoStops: false`) are its own and stay.
  « Recalculer les records » (`recomputeRecords`, `ui/LandmarkPanel.tsx`) calls `refreshRecords` (`forgetRecords` then
  `publish`), then `alignRecordStops` (`film/assemble.ts`) on the film in one `editFilm` step: the stops `autoStops` wrote
  out for a record (id `auto-…`, source `record:…`) whose record is gone, has moved or is no longer an automatic-stop kind
  are removed, the record stops the rules give now are added unless a stop is within `autoStopGroupM`, and everything else
  (the user's stops, the landmarks') is untouched; a film that generates its stops has nothing to align. The message counts
  the records that went and came (store before / after plus the stops), says « Rien n'a changé » otherwise, and offers
  « Annuler » only when the film changed.
- **Water points**: landmark type `waterPoint` (Overpass `amenity=drinking_water`, named "Eau potable" (drinking
  water) when it has no name, and named `natural=spring`), off by default for the film and the labels; an old project
  receives the type through `withLandmarkDefaults`.


## Boundaries

- **Model** (`src/osm/boundaries.ts`): `settings.boundaries`, at most 8 (`MAX_BOUNDARIES`) of at most 1,000 points
  (`MAX_BOUNDARY_POINTS`), geometry included: the film plays and exports the same offline. They belong to the outing: a
  preset neither saves nor changes them. A ninth is refused with a message.
- **Sources** (`src/osm/boundarySearch.ts`, loaded with the tab): one Overpass query for every boundary that crosses the box
  of the track widened by 20 km (`admin_level` 2, 4 and 6, national parks, protected areas; `out geom` cut to that box);
  when Overpass fails, or is late by 10 s (the full list replaces it), Nominatim `reverse` at zooms 3, 5 and 8 (country, region, department at the middle of the track: no
  parks, no neighbours, and the tab says so); « Chercher une limite » is one Nominatim `search` per click; a file is GeoJSON,
  or GPX and KML through the parsers of `src/import/` (`parseKml` with `outlines` reads the polygons too). Same clients,
  queue and 30-day cache as the landmarks.
- **What is kept** (`fitLines`): the ways joined end to end (`stitchRings`), cut at the edge of the box, simplified to 5 m
  then twice as much until the points fit; when even that is too many (hundreds of islands), the smallest parts go.
- **Tab** (`src/ui/BoundaryTab.tsx`): the same `TileMap` as the landmarks, with lines. A click takes the nearest line within
  10 px, and where several run together the widest kind (`lineAt`); the list tells them apart. Drawing: `docs/architecture/track.md`.

## OpenStreetMap landmarks

- **Source**: OpenStreetMap through the public Overpass API (`overpass-api.de`, VK Maps fallback), no key, ODbL data (attribution
  "© contributeurs OpenStreetMap (ODbL)" in the panel and the status bar). Checks and terms of use:
  `docs/sources.md`. The request must stay "simple" (POST `application/x-www-form-urlencoded`): the CORS preflight
  returns 406.
- **One request per track** (`src/osm/overpass.ts`): track bounding box widened by 3 km (several consecutive boxes
  beyond a 40 km footprint), 10 tagged and named statements (summits / saddles, passes, huts, lakes, waterfalls, places (cities,
  towns, villages, hamlets; nodes, ways and relations), viewpoints, glaciers, springs; drinking water even without a name),
  `out tags bb` (ways and relations reduced to their bounding box, positioned at its middle; the box is kept for places as
  `OsmFeature.area`, with the raw `population` tag). The `around:` form on a
  polyline exceeds the public server's timeout; the distance to the track is computed locally, so changing the types or the
  distance never triggers a new request. Queue (one request at a time, kept at one on purpose: `docs/sources.md`; first come first served, except `urgent` queries (the region's) which go before the ones still waiting; `onStart` tells a caller when its request is really sent), memory cache (the 32 most recently used, `MEMORY_CACHE_ENTRIES`) +
  `getPlatform().storage` for 30 days per request fingerprint, at most two requests to a server for one query. Each fetch, body included, is aborted after `QUERY_TIMEOUT_S` + 10 s (a server that never answers, or a stalled body, no longer holds the queue). The persistent cache keeps under `MAX_CACHE_TOTAL_CHARS` (oldest entries dropped first), and `keyValueStore` drops the `openflyover.osm.` entries when a write of another key is refused (`EVICTABLE_KEY_PREFIX`).
- **When a server fails** (`runOverpassQuery`): the next one of `OVERPASS_ENDPOINTS` is asked at once.
  - Busy (429 / 502 / 503 / 504, or a 200 whose `remark` reports a runtime error, read as a 504 by `overpassElements`): asked once more after
    the others, not before its `Retry-After` (otherwise 15 s). For 5 minutes (`SERVER_REST_MS`) the following queries ask it last.
  - No answer (network error, time limit), an answer that is not JSON (a server whose database is down sends a web page with a 200), or another
    HTTP error: not asked again by this query, and left out of the following ones for 5 minutes, unless no server answers.
  - 400: final, the query itself is refused.
  - The backup server that answered goes first for an hour (`PREFERRED_SERVER_TTL_MS`), in the next sessions too (`openflyover.osm.server` in
    the storage); then the order of the list again.
- **Pure post-processing** (`src/osm/landmarks.ts`): projection onto the path → distance and offset, filter by type and distance
  (`settings.landmarks`, default summits + passes + huts + lakes + places (cities, villages, hamlets) within 1.5 km;
  `settings.landmarks.places { city, village, hamlet }` filters the places, « Villes » = city + town), elevation from `ele`
  (free formats), priority in [0, 50) below waypoints and climbs (pass crossed > high and nearby summit > neighboring pass > hut >
  waterfall / viewpoint / glacier > lake and place, both by size). A place or a lake mapped as an area is measured to its bounding
  box (0 when crossed); places rank by `population` when tagged (3·log10 − 6, in [0, 10]), else city 9 > town 6 > village 3 >
  hamlet 0. A lake ranks by the diagonal of its box (`lakeRank`, in [0, 12]: 100 m → 0, 1 km → 8, 3 km → 12): a pond ranks
  with a hamlet, a lake of 400 m above a village, a lake of 3 km above a city. Until 1.6 every named water body ranked
  above every place, so a film in the plains named its ponds and not its villages. An answer cached without the boxes is
  asked again once (`fetchTrackFeatures`).
  Deduplication by name within 1 km or inside the other's box, cap of the density's count (15 by default, « Peu », see "Density") with `PLACE_SHARE` (25 %) of them kept for
  places when there are enough (also for the 3D labels), label "Nom · 1 653 m" for summits and passes.
- **State** (`src/osm/store.ts`): `useLandmarkStore` driven by `syncLandmarks` from `LandmarkPanel`; the landmarks of all
  tracks are published to the 3D labels through `setLabelSource('osm', …)` (empty list when disabled). The panel list follows
  the first track (click = `setProgress`). The same effect calls `followLandmarks` (items attached to a stop follow it when the landmarks are published again).
- **Hiding one by one**: « Jamais » on a landmark adds its OSM id to `settings.landmarks.hiddenIds` (project document,
  undoable, "modifié" chip). After filter and cap, `splitHidden` separates the shown landmarks (`landmarks`: labels, automatic
  stops, titles) from the hidden ones (`hidden`, listed greyed out and struck through in the panel so they can be shown again;
  « Tout remettre en auto » empties the list), without a new request. Projects saved without `hiddenIds` are
  completed on load (`withLandmarkDefaults`); ids that are not strings invalidate the setting.
  Projects saved without `places` get every size (`withLandmarkDefaults`); a saved `kinds.place` is kept.

## Summits on the horizon

The landmarks stop at 3 km from the track. For a « Vue du sommet » stop, `src/osm/skyline.ts` adds the summits within
`SKYLINE_RADIUS_M` (40 km); a film without such a stop, or with « Repères » off, sends nothing.

- **Three requests per stop place**, in parallel: IGN (`BDTOPO_V3:detail_orographique`, summits and peaks of importance 1 to
  3; only where `ignCovers`), Overpass (named peaks with an elevation, in the landmarks' queue) and Nominatim (50 peaks at
  most, in about a second). Each answer shows as it arrives; Nominatim's fill in until Overpass answers, or stand in for it when it fails.
  The place is rounded to 0.01° (about 1 km) and the answers cached 30 days with the landmarks', so a film replays with
  the same names. Like the landmarks, they are not stored in the project.
- **Selection** (`selectSummits`, pure): an IGN summit found in OpenStreetMap (same name within 1 km, or any within 300 m) keeps
  the latter's position and elevation and gives it its importance; then sorted by elevation + prominence + a bonus for the IGN's importance
  − 25 m per kilometre away, one per 300 m, `MAX_SKYLINE_SUMMITS` (60) at most. Those behind the relief are hidden by the labels, frame by
  frame, not here: the relief is not loaded yet when the answers arrive.
- **State**: `useSkylineStore`, driven by `syncSkylines` from `Labels` (debounced; again at each automatic retry). A failure shows
  in the « Repères » chip of the status bar; the names already there stay. The export and the render queue wait or hold as they do
  for the landmarks and the region (`holdSkylines`, `loadTrackData`).

## Points of interest

- **Use**: name a place that OpenStreetMap does not know or that matters to you ("Pique-nique" (picnic), "Le chalet de
  Paul" (Paul's chalet)), shown like landmarks in the 3D view and in the film.
- **Model**: `settings.film.pois` (`FilmPoi { id, lon, lat, name, icon? }`, ids `poi-<n>`, `icon` missing = pin,
  `setPoiIcon`), like stops: saved in the
  project, undoable, validated by `isValidFilm` (coordinates within bounds, ids unique across the whole film), kept by
  presets like the rest of the film (it belongs to the track). In the film rather than separate: stops, which are also
  places of the outing, are there, and an old project receives `[]` from `withFilmDefaults` without migration. OSM landmarks, on the other hand,
  are not saved (re-read from Overpass); only their settings are.
- **Adding**: right-click on the terrain › "Point d'intérêt ici" › name typed in the menu (empty: "Point d'intérêt 3",
  `defaultPoiName`), or « Point d'intérêt au marqueur » (add at the marker) in the « Repères et points d'intérêt » section of the Carte tab (`LandmarkPanel`, name
  field selected immediately). Each addition, removal and rename (keystrokes merged) goes through `editFilm`: one
  undo step, without selection on the timeline.
- **List**: name editable in place (an empty name has no label), "Arrêt" = 4 s stop at the recorded point of
  the first track closest to it (`poiStopAtM`, `nearestOnPath`), named after the point, selected in the inspector; ✕
  deletes.
- **Rendering**: `Labels` labels (pin, priority above climbs), so fading under the terrain and in the distance,
  deduplication, fading out under the opening and closing cards, and export are identical to the other labels.

## Strava import

"Importer depuis Strava" (import from Strava; « Ajouter » › « Activités Strava… » in the track list, "Importer depuis
Strava" on the home screen; `src/ui/StravaImport.tsx`: `StravaDialog`, `StravaImport`): OAuth connection to Strava, list of the athlete's activities, import of the
ticked ones.

- **No PKCE at Strava** (checked in October 2026, developers.strava.com/docs/authentication): the code exchange and
  the refresh require the `client_secret`. Without a server, the user **brings their own Strava application**
  (strava.com/settings/api, free); its Client ID and Client Secret are typed once and kept in
  `getPlatform().storage` of this browser or this computer (`openflyover.strava.app.v1`), with the tokens
  (`openflyover.strava.tokens.v1`: access, refresh, expiry in ms, athlete name). They are only sent to
  `www.strava.com`. **Key policy**: OpenFlyover still has no key or account of its own; no Strava credential is in
  the repository.
- **CORS**: Strava answers `Access-Control-Allow-Origin: *` on `/oauth/token` (POST, `x-www-form-urlencoded` body) and on
  `/api/v3` (`Authorization` header allowed): the site and the desktop webview call Strava directly.
- **Authorization** (`src/platform/oauthRedirect.ts`, `authorizeInBrowser`): scope `activity:read_all` (read-only,
  private activities included, whole track including privacy zones; the dialog says so), random `state` checked on
  return (`parseCallback`: state, `access_denied` refusal, code, activity scope granted).
  - Site: Strava opens in a pop-up (opened within the click) and sends it back to `/oauth-callback.html` (static page
    in `public/`) which passes its query to the application through a `BroadcastChannel`, removes the code from the
    history (`history.replaceState`) and closes. The application window does not reload: tracks and settings stay.
    Callback domain to declare at Strava: the site's host (`localhost` in development; Strava always accepts
    `localhost` and `127.0.0.1`).
  - Desktop: `tauri-plugin-oauth` (community plugin, FabianLars) listens once on a free port of `127.0.0.1`,
    `tauri-plugin-opener` opens the Strava page in the system browser, the return URL comes back through the
    `oauth://url` event. Nothing more than `localhost` to declare at Strava. The commands of both plugins are called
    through `invoke` (no npm package). Deep links (`openflyover://`) are ruled out: Strava only accepts its callback
    domain and `localhost` as a return.
- **Tokens**: refreshed one minute before expiry (`needsRefresh`, 6 h tokens). A 401 from the API or a refused refresh
  → `StravaAuthError`, tokens cleared, back to the "Se connecter" (connect) form. Client ID / Secret refused
  (`Application` error) → message, form kept. 429 → "100 par quart d'heure, 1 000 par jour" (100 per 15 minutes,
  1,000 per day). "Déconnecter" (disconnect) clears the tokens; "Oublier ces identifiants" (forget these credentials)
  clears the application. Every request, body included, is aborted after `STRAVA_REQUEST_TIMEOUT_MS` (30 s) and fails
  as « injoignable » (unreachable), so a network that stops answering never leaves the list or an import waiting.
- **Activities**: `/athlete/activities`, 30 per page ("Plus" (more)), search by name among those loaded (the API has
  none). Import: one `ImportJob` per activity (`runImport` in `projectActions.ts`: colors, messages and chaining offer
  as for files), streams `latlng,time,altitude,heartrate,cadence,watts` (`key_by_type`) → `streamsToTrack` →
  `buildTrack`: one segment, time = `start_date` + `time`, `Track.source = 'strava'`, activity name, activity = FIT
  sport name (`stravaActivityType`: `Ride` → `cycling`, `TrailRun` → `trail_running`…, otherwise the type in
  snake_case), time offset from `utc_offset`. An activity without a GPS position is refused.
- **Strava API terms** (docs/sources.md): the dialog shows the text mark "Powered by Strava" and warns that the data is
  for the user alone; "Déconnecter Strava" clears the tokens. Personal use, data shown only to the connected athlete (nothing is sent elsewhere), limits of
  100 requests / 15 min and 1,000 / day per application (one request per page of activities, one per imported
  activity, plus the refresh).

## Drawn route

« Ajouter » › « Tracer sur la carte… » (`src/ui/DrawRouteDialog.tsx`: `DrawRouteDialog`, a body mounted while open only, and `DrawMap`; the routing is `src/import/routing.ts`, pure). A tile map (the `opentopomap` source, 30 tiles at most, pan by dragging, wheel and buttons to zoom, the framing of the project's tracks or France) where each click lays a point.

- **Legs**: the line between two points is a leg. `routeLeg(from, to, profile, fetchJson, signal)` asks the IGN Géoplateforme route service (`https://data.geopf.fr/navigation/itineraire`, resource `bdtopo-pgr`, `profile=pedestrian`, `optimization=shortest`, `geometryFormat=geojson`; answer `geometry`, a GeoJSON LineString) for a walker whose two points are in its box (`ignCovers`), then the FOSSGIS OSRM server of the profile (`https://routing.openstreetmap.de/routed-foot` or `routed-bike`, `overview=full&geometries=geojson`; answer `routes[0].geometry`). `null` when no service finds a line: the leg then stays straight and the window says so. A leg drawn in « Ligne droite » mode makes no request. One request per click, as the FOSSGIS policy asks (one per second at most); an undo aborts the leg still asked for, and so does closing the window. A request waits `ROUTE_REQUEST_TIMEOUT_MS` (15 s) at most, then the next service is asked or the leg stays straight. With a point on the map, closing asks « Abandonner le tracé ? » first.
- **Activities**: « Randonnée » and « Trail » (profile `foot`), « Vélo » (profile `bike`, OpenStreetMap only: the IGN service has no bike profile). The choice is the track's `activityType`, so the figure of the film follows.
- **The track**: `joinLegs` puts the legs end to end (a point repeated at a junction is kept once; a straight leg is its two points). « Créer la trace » builds the track with `buildTrack` (source `gpx`, no time, no elevation) and imports it through `runImport`, like a Strava activity: `completeImportedElevations` reads the elevation from the terrain, and « Prévoir la sortie » can give it a date and a pace.
- **Hosts**: `routing.openstreetmap.de` is in the desktop CSP (`connect-src`); `data.geopf.fr` already was. Both answer cross-origin requests from the website.
- **Not done**: a search for a place to centre the map, moving or inserting a point, an elevation profile while drawing, a keyboard way to lay a point.

## Offline packs

"Préparer hors ligne" (prepare offline; Projet tab, "Hors ligne" section, `src/ui/OfflinePanel.tsx`) downloads once the tiles
of a flyover of the loaded tracks; the view and the export then read them without a network.

- **Plan** (`plan.ts`, pure): the tiles the engine loads during the flyover, with its own rule. A tile of
  size G is split when a cell (G / 64) exceeds 3 px: camera closer than r = G / 64 · H / (6 · tan 25°)
  ≈ 6 G for H = 1080 px (×2 in 4K); a split loads the four children. The follow camera stays near the
  track, at h = automatic distance × "distance" setting × sin(tilt) above it: a tile is split if
  √(d² + h²) < r, d = distance from the track to the tile (points densified at 25 m, 1 km grid). Traversal from the
  engine roots (same area: track box + 25 km, 40 km at least, ≤ 16 roots): the two levels below the
  roots over the whole area (the distant landscape), deeper only the children of the tiles that touch the
  corridor (2, 5 or 10 km wide, centered on the track). Outside the corridor the engine keeps the pack's coarser
  level (replacement waits for the four children, hence whole sets of children). Imagery: `planImagerySubtiles` of
  each terrain tile, same zoom offset as the view (cropping beyond the source's max zoom), so never finer than the
  device shows (`packImageryLevel`: « Fin » on a phone or tablet, said in the estimate). Estimate
  = number of tiles × average size measured per source (`policy.ts`). Order of magnitude, straight 20 km track in
  the Alps, Mapterhorn + IGN, offset 1, h = 400 m: 2 km → 10,500 tiles, ~450 MB; 5 km → 22,000, ~930 MB;
  10 km → 28,000, ~1.2 GB (Mapterhorn: ~150 KB per 512 px tile). Beyond 150,000 tiles, refused. Not in the
  plan: overview shots and high orbits (coarse levels, already there), 4K export (one more level in a wide
  corridor).
- **Policy** (`policy.ts`): one decision per source, reasons and links in `docs/sources.md`; a source missing from the
  table is refused. OpenTopoMap, swisstopo (photos and map) and the open sources whose terms say nothing on bulk downloads (EOX, Bayern, ČÚZK, PDOK) are allowed for personal use
  (`personalUse`, warning in the panel) with a low limit. Esri World Imagery is refused (its terms forbid offline
  copies), at every date (the Wayback releases). A dated source (`ign-ortho@ign:2020`) follows the decision, limit and
  tile size of its source (`offlinePolicy` reads the id before `@`): the panel plans the photos of the chosen date
  (`datedImagerySource`), the ones the film asks for; the latest photos the film draws where the year did not fly
  (`fallback`) are not stored and come from the network. A refused imagery source does not prevent the pack: it
  then only contains the terrain, and the imagery stays online. Limit per day and per device: Mapterhorn 20,000,
  IGN 50,000 (all layers), swisstopo 10,000, OpenTopoMap 2,000; AWS unlimited.
- **Download** (`download.ts`): 4 requests at a time (no second request for a late answer, unlike the view), `downloadTile` retries (the fetcher's), tiles already
  in the pack skipped, 4xx = "pas de donnée ici" (no data here; Mapterhorn beyond z12 outside fine areas), stop after 20 consecutive network
  failures or if the storage refuses a tile, pause (requests in progress finish), resume, cancel
  (new pack deleted). « Supprimer » on a pack of the list asks « Supprimer définitivement » or « Annuler » in place; a deletion that fails
  says so and keeps the pack. Daily counter per provider in `storage` (`openflyover.offline.quota.v1`).
- **Packs** (`packs.ts`, `store.ts`): identifier = fingerprint of the plan's URLs, so same tracks + same settings =
  same pack, and restarting it completes an incomplete pack. List in `storage` (`openflyover.offline.v1`: name, sources,
  corridor, tiles, bytes, complete, source URL prefixes). `installOfflineTiles()` (`main.tsx`) registers the
  fetcher's reader: `covers(url)` compares the URL with the packs' URL prefixes (synchronous, no waiting when no
  pack contains the source: same path as before), then `tileCache.get`. An unreadable or missing copy → network.
- **Storage** (`src/platform/tileCache.ts`): website = Cache Storage, one cache per pack `openflyover-tiles-v1:<pack>`,
  the URL as key (deleting a pack = deleting its cache; a tile shared by two packs is stored twice),
  `navigator.storage.persist()` requested on the first tile, `size()` = `navigator.storage.estimate()`; unavailable without
  HTTPS (`tileCache` null, the section says so). Desktop = one file per tile, `<app data>/tiles/<pack>/<tileFileName(url)>`
  (two 53-bit fingerprints), plugin-fs with `baseDir: AppData`; name index read once (`readDir`): a
  missing tile costs no disk call; image type detected from the first bytes.
- **Cost of cache-first**: desktop, nothing for a missing tile (in-memory index); website, one `match` per pack that
  contains the source (not measured here, for lack of a browser; negligible next to a 50 to 300 ms network request).
- **Limits**: offline, a tile outside the pack fails after the retries (the parent stays displayed); the export waits for
  these failures as it does online. The pack follows the track and the settings of the moment: changing the source or the zoom
  offset requires another pack.
