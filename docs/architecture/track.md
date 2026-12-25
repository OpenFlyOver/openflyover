# Track

The track and its marker: colour, figures and elevation, climbs, several tracks, chaining, the track tools and the ghost race.

## Track color

- **Setting** `settings.trackColorBy`: `'none'` (each track's own color, default), `speed`, `slope`, `elevation`,
  `heartRate`, `cadence`, `power`, `temperature`. Metrics missing from the first track are disabled.
- **Values** (`src/flyover/trackColor.ts`, pure), on the recorded points: speed in km/h over a centered window of at least
  ±25 m **and** ±15 s (capped at ±300 s) against GPS noise; slope in % over ±50 m (unknown below 20 m); elevation; sensors
  averaged over ±5 s.
- **Range** shared by all tracks: 2nd–98th percentile. Perceptually uniform sequential **palettes**: viridis by
  default, magma (from 0.2) for HR, power and temperature. **Missing values**: gray `#55626b`, never interpolated.
- **TrackLines**: per-vertex colors (`LineGeometry.setColors`, `vertexColors` on the line and glow materials); points
  inserted by `densify` are interpolated (`resampleValues`). Changing the mode only rewrites the color buffer. With
  per-vertex colors, the material color is white divided by the exposure (`applyExposure`).
- **Legend**: a widget of the film overlay (`trackLegendWidget` in `src/overlay/draw.ts`), so the preview and the
  export draw the same one: title, gradient, bounds with units, "Sans donnée" (no data) chip if values are missing. Its
  values come from the pure `trackLegend(tracks, colorBy)` (`trackColor.ts`), handed to `drawOverlay` through
  `OverlayExtras.trackLegend` (`overlayExtras`, cached per tracks, quantity and language). Drawn while
  `trackColorBy !== 'none'`, even with the « Habillage » overlay off; it fades with the cards like the live widgets and
  stacks with the widgets of its anchor `settings.trackLegendAnchor` (one of the nine `OVERLAY_ANCHORS`, default
  `'bottom-left'`), in the « Trace » presets. The legend block sits under the data ribbon in « Ligne », since it serves
  both: « Afficher la légende » (`trackLegendShown`, default true) hides both legends, « Position de la légende » sets
  the anchor and « Position libre » (`trackLegendFree`, a share of the safe area from the anchor, null by default, the
  `FreePosition` block of the overlay) moves them; at a free position the two legends are drawn as one widget
  (`stackedWidget`), the ribbon's under the line's.

## Track and marker

- **Settings** `settings.trackStyle { width, dash: 'plein' | 'tirets' | 'points', glow, glowIntensity, glowWidth, glowColor, drawOn (on by default, in every interface mode: a saved project keeps its own value),
  smoothingM }` and `settings.marker { kind:
  'boule' | 'figurine' | 'image', figure ('auto' | figure id), image, size, animated, color, ballStyle, figureColor, accentColor (`#DBE64C`: the tips of the 3D paraglider wing, `MarkerModel.setAccent`, shown in both colour modes), shape,
  label, labelText, stick }` (`src/scene/markerSettings.ts`, pure). `color` ('#rrggbb', '' = track colour, default
  white): ball, and edge of the figure / picture badges; `figureColor` (default ink): disc of a figure, or the figure
  itself with `shape: 'contour'`. Racers ignore both and keep their track colour (ink edge). `ballStyle`: `plat` (a saved `anneau`, no longer offered, opens as `plat`), `halo` (radial glow), `pulsation` (ring widening and fading, period
  `PULSE_PERIOD_S` = 1.5 s, phase `pulsePhase(timeS)`: a function of the film time; a pulsing sprite redraws its own
  canvas instead of using the shared cache). `markerMovesWithTime(marker)` tells the export when held frames must be
  rendered again. `figure: 'auto'` (default): `figureOfActivity(track.activityType)` (GPX `<type>`, FIT sport, Strava),
  per track (each racer, each stage « À la suite »; kite → paraglider; unknown → hiker); 17 figures (+ traileur, vae, ski-rando, nageur,
  kayak, cavalier). `shape`: `rond`, `epingle` (map pin, anchored at its tip), `carre` (rounded square), `contour`
  (figure alone with an outline). `label`: `aucune` / `nom` (track name) / `texte` (`labelText`, 40 characters, lead only;
  racers show their track name). `stick`: badge raised on a stick, anchored at its foot (bounce
  off, sway kept). One sprite and one texture per marker (`markerLayout` / `drawMarker`: badge, stick, label;
  `sprite.center` = anchor); texture cache of 48 textures and 8 Mpx. glTF models evaluated, not done (licensing,
  lighting parity, poster overview hiding); « Modèle 3D » draws the figure as a small procedural 3D model instead
  (`scene/markerModelKit.ts`, `markerModels.ts`, `markerFigureModels.ts`: flat fill and an inverted-hull outline, no file; the paraglider (its wing and lines built in code by `markerParaglider.ts`: elliptical, aerofoil section, arc, three rows of lines into two risers; its pilot the character seated in a harness, hands up at the brakes), the hiker, runner and trail runner characters, the car, motorbike and plane, the four bikes (no rider, 1.75 m long: the road bike and the touring bike were prepared in metres, wheels apart, flat colours, the road bike simplified; the mountain bike gets spokes, chainset and chain in code, the touring bike its battery or bags), the kayak, the skis, the swimmer, the mountaineer and the horse rider (`createFigure` can also play a clip of an animal under the rider) (`markerGlbRiders.ts`: `createFigure`, the character posed bone by bone from a recipe of targets for the pelvis, hands and ankles) are the exceptions: `markerGlbFigures.ts` loads their glTF files of `public/models` on demand, credited by `modelCredits.json` in the film, the video description and `THIRD_PARTY_NOTICES.md`, every `.glb` having an entry (tested)). `animated`: the
  figurine bounces and sways with `figureMotion(clock, timeS)` (lift up to 8% of the badge through `sprite.center`,
  ±5° through `material.rotation`). It walks at the marker's pace: a table over the whole film (`figureTable`, per
  `FilmClock`, a step of 1/30 s) turns the marker's progress per second, against the pace it keeps while it moves, into a
  cadence (the pace to the power 0.4, 1.2 to 3.2 steps a second) summed into the steps taken so far, and a strength that
  eases the walk in and out (0.4 s) so the figure stands still, upright, at stops, holds and night pauses. A function of
  the clock and the film time only: a paused film keeps its pose, the export matches the preview; the ghost-race
  markers stay still. Defaults = the previous look
  (4 px, solid, white ball). Checked by `SETTING_CHECKS`, completed by `SETTING_UPGRADES` (keys added later).
  `image`: 128 px square PNG as a data URL (`fileToAvatarDataUrl`, platform picker), 300,000 characters at most.
  « Trace » and « Marqueur » sections of the Trace tab (`src/ui/TrackMarkerSection.tsx`).
- **Width**: pixels of a 1080 px image, times `exportRenderScale` of the canvas (short side / 1080) in the export and in
  the preview alike, so the preview shows the line as the film will (a phone's small 9:16 preview: a thin line). **Glow** (« Halo de la trace »):
  a second `Line2` on the same geometry (on by default, a saved project keeps its own choice), `glowWidth` px wide (6–64, default 24), `LineMaterial` material whose fragment
  shader is replaced (`onBeforeCompile`, own program key): colour × `glowStrength` × gaussian radial fade (`vUv`,
  exp(−4x²) shifted to reach 0 at the edge) from the edge of the line (`glowInner` = width / glowWidth) outwards,
  **MAX** blending — no beads at the joints of overlapping pieces. Strength = `glowIntensity` (0.1–1, default 0.75) ×
  `TRACK_GLOW_MAX_STRENGTH` (0.8): the halo stays dimmer than the line, which keeps a clear edge instead of merging
  with it into a wider line; on white snow a light halo cannot show. Drawn in the
  opaque pass (`transparent: false`, renderOrder 1) after the terrain and before the line (renderOrder 2), which
  covers it: the line keeps its colour. Depth-tested like the line. Colour: `glowColor` ('#rrggbb'), '' = the track
  colour or its per-vertex colours; divided by the exposure like the line (`applyExposure`).
- **Edging**: a `Line2` (`casing`) on the same geometry, reaching `CASING_PX` (3 px of a 1080 px image) past the line on each
  side: dark at the line (its colour × `CASING_SHADE`, per-vertex colours too), gone at the end. The line keeps its width and
  stands out on snow and light rock, where the halo cannot show. A smooth ramp, not a plain band: the scene is drawn without
  multisampling, and a band under a pixel wide showed on some stretches and not on others. **MIN** blending, the halo's
  counterpart: overlapping pieces do not add up, dark ground is left alone. renderOrder 1.5: over the halo, under every line,
  so a track that crosses itself stays whole. Cut, thinned and dashed like the line. No setting: every project has it, saved
  ones included, since it overrides no choice of the user. Cost: one draw call per segment, 6 triangles per piece, no buffer.
- **Depth of the line** (`DEPTH_PULL_SHARE`, in `addTrailCut`): the line, its edging and its halo are brought nearer by 0.5 %
  of the distance (100 m at most). They are flat to the screen: on a slope seen at a low angle the ground in front ate
  their lower side. Where the track goes down behind a fold of the relief, the line is still hidden: a gap there is right.
- **Smoothing** (`smoothingM`, 0–300 m, 0 = « Auto », the default; `src/flyover/smooth.ts`, pure): the film applies
  `appliedSmoothingM`: the chosen distance, or in « Auto » the distance the film flies in `AUTO_SMOOTHING_S` (0.45 s,
  `autoSmoothingM`: track length / flight duration, by steps of 10 m, at most 300 m), so a fast film rounds the bends the
  marker could only shake through and a slow one keeps the recorded line. Tent-weighted moving average
  of the positions over that many metres of recorded distance, per segment, end points kept, other fields kept.
  `TrackLines` densifies the smoothed points (rebuild when the value changes); `FlyoverRig` and the export camera use
  `smoothedTrackPath`, so the marker and the chase camera follow the smoothed line without the GPS jitter, and so do
  the ghost racers (`raceTrackOf(track, smoothingM)`, cached for the last value). Both keep the **recorded distances**
  (carried over to the densified points with `resampleValues`): progress, film stops, climbs and the draw-on cut keep
  their scale. Labels, picking and the overlay stay on the recorded points.
- **Dashes / dots**: `LineMaterial` dashes measured in world units (`computeLineDistances`, redone on each
  drape). Scale = size of a pixel at the camera → controls target distance, **rounded to a power of two**
  (`quantizedPixelSize`): dashes stay fixed on the ground during the flight and only change length when the zoom
  doubles. Patterns in line widths: dashes 3 / 2, dots 1 / 1.5.
- **Track that draws itself**: each segment keeps the distance of each point from the start of its track (like
  `buildTrackPath`, without counting the jumps between segments). `cutLine` limits `geometry.instanceCount` to the pieces covered
  and moves the end of the last piece exactly onto the marker (restored at the next cut; a drape rewrites it).
  Distance: progress × length for the first track, `racer.distanceM` for the others during a ghost race,
  whole track otherwise. Applied through a store subscription (the progress set by `FlyoverRig` is picked up in the same
  frame, although `TrackLines` runs before it) and on every frame (after a drape); no effect when nothing changes.
  A function of progress alone: preview = export. The part still to come is hidden.
- **Trail** (« Traînée », `settings.trackTail { enabled, lengthM }`, 100 m–20 km, default off and 1 km; shown with the
  draw-on only, checked by `isValidTrackTail`): only the last `lengthM` metres behind each marker are drawn. The pieces
  drawn always start at the first, so the start is hidden by the painting step instead: each piece carries the track
  distance of its ends (`setTrackDistances`, attributes `instanceTrackStart` / `instanceTrackEnd`) and the line and
  halo materials of each set discard what lies before the uniform `trailStartM` = cut distance − `lengthM`
  (`addTrailCut`, own program keys; `NO_TRAIL` = −1 otherwise). Colours by metric and dashes stay on their pieces.
  Each set its own value: every racer and every stage « À la suite » gets its trail; a track drawn whole stays whole.
  Set on every cut, even when the marker has not moved (a paused film follows the slider). The oldest half of the
  trail (`TRAIL_FADE_SHARE`, uniform `trailFadeM`) thins out to nothing: the vertex shader scales the width of each
  piece end (smoothstep), the opacity stays whole (a translucent line would darken at the joints where pieces overlap)
  and the halo shrinks with its line.
- **Comet** (« Comète », `trackStyle { comet, cometLengthM, cometIntensity }`, 50 m–2 km, default off and 300 m; shown with the
  draw-on only, not in a « Bilan »): a third `Line2` per segment (`comet`, same geometry as the line and its halo, so it is
  drawn up to the marker) with its own glow material (`cometMaterial`, `COMET_WIDTH_SHARE` = 12 line widths, strength up to `COMET_MAX_STRENGTH` = 1.5, the line's edge
  as the inner radius so the line keeps its colour) patched by `addTrailCut` (same program key as the halo, own uniforms).
  `cutTrackLineSet(set, distance, trailM, cometM)` sets `trailStartM` = marker − `cometM` and `trailFadeM` = `cometM`: the
  width thins out to nothing at the tail. Off, or a track drawn whole: `trailStartM` past every distance (`NO_COMET`), so
  nothing is painted. Independent of « Traînée », which hides the start of the line itself. No dashes on the comet.
- **Data ribbon** (« Ruban de données », `settings.trackRibbon { enabled, metric, heightM }`, metric of « Colorer selon », 20 m–1 km,
  default off, speed, 250 m; `isValidTrackRibbon`; `scene/trackRibbon.ts`): a strip per segment, three vertices per densified
  point: the foot on the draped line (`segment.positions`), the top above it along `buffer.up` by `ribbonHeightM` (the value's
  share of the range shared by the tracks, `metricRange`, from `RIBBON_MIN_SHARE` of `heightM`). Vertex colours from the
  metric's colormap, opaque at the top (`RIBBON_TOP_ALPHA`), clearer at the line, clear where the value is unknown. Its
  material is a curtain's (`createCurtainMaterial`, one per set), so `cutTrackLineSet` cuts it at the marker and by the
  trail through `trackM` like the curtains of the flights. The values and colours are made once per metric (a new height
  only calls `drapeRibbon`, as does every drape of the line). The legend of the track colouring (`trackLegendOf`) follows the ribbon's metric while the line is not coloured.
  A third vertex per point under the top makes a thin, lighter and opaque strip along the top edge (`RIBBON_EDGE_SHARE`,
  `RIBBON_EDGE_MIN_M`, `RIBBON_EDGE_LIGHTEN`) that reads the profile. When the line is coloured by another quantity, the ribbon's legend
  is a second one (`extras.ribbonLegend`), stacked at the same anchor (`legendCache` keeps one legend per quantity).
- **Markers** (`markerSprite.ts`): one `Sprite` per marker (head: `FlyoverRig`, name `flyover-marker`; race:
  `RaceMarkers`; drawn with the depth test, moved `MARKER_DEPTH_PULL_M` (150 m, half the distance at most) towards the
  camera and shrunk in proportion, `pullMarkerForward`: same place and size on screen, the slope under it never cuts it
  and a crest in front cuts it pixel by pixel like a real object, never switched off whole), badge texture drawn on a canvas (`markerBadge.ts`) and cached by key (48 at most). Ball:
  white disk (head) or track color in an ink halo ×1.35 (race) — same look as before. Figurine: 24 × 24 line
  pictogram (Lucide style; bike and car taken from Lucide) on an ink disk edged in white (head) or track color
  edged in ink (race), ink or white stroke depending on luminance. Image: round photo, white edge; racers
  keep their ball. Badge diameter: 2.2 times the ball. Constant screen size: radius = max(1, distance × 0.007)
  × `size`. Colors divided by the exposure, like the lines.
- **Standing on the ground** (`placeMarker`): seen from the side, the lowest point of the drawing (`layout.groundY`) is on the
  track point; seen from above, its centre (`anchorY`) is; between the two, by the height of the camera. A disc that leans
  turns in place above the point, a figure alone about its feet. The **shadow** is a child sprite (`marker-shadow`, one soft
  black texture for all, drawn once) of the ball and the badge, with or without the stick, the racers' too: same place, depth
  and visibility as its marker, still while the figure bounces, flattened by the height of the camera (flat ground assumed,
  not the slope). A 3D model has none. Cost: one draw call, 2 triangles per marker. A still without marker hides the child
  too (`hideMarker`: layers are not inherited).
- **Direction** (`figureHeading`, stateless: same image in preview and export): the figurine faces the side the track runs
  to on screen, with the lean of its slope (`screenHeading`). The side (`sideAt`) is read from the track behind the
  marker, each place seen as if the marker stood there: the signed runs (sine of the angle from the vertical, one per
  25 m, then per 100 m after 600 m, up to 3000 m) are added up until the sum passes `SIDE_EVIDENCE`, so a switchback
  running up the screen keeps its side and the wiggles of a noisy track cancel out (the first run past a threshold
  flipped the side from one frame to the next on the sample). It turns round over `FIGURE_TURN_S` (0.25 s): the
  rig tells the markers the film camera of that time ago (`showPastView`, null when the user orbits a paused film), a
  bisection between that camera and this frame's places the change, and the width of the pictogram goes through zero as
  a flipped card (`facing` from 1 to −1, drawn by `markerBadge` in steps of 1/8 so the textures stay few). The text
  under the marker is drawn at its full width and never mirrored.
- **Light of the marker** (`markerLight` in `exposure.ts`, set each frame by `AtmosphereLayer` through `setMarkerLight`,
  neutral again when the atmosphere goes): the marker is unlit, so it takes a little of the scene's light by a colour
  multiplier of its sprite from the sun elevation and the weather: neutral by day, warming to a full orange at the
  horizon, a mauve dusk, then a bluish and dimmer night, a floor of 0.32 per channel so the white ball stays readable,
  the tint fading and the level dropping a little under clouds. The colours of the racers keep their order at night
  (every pair of the default track palette stays at least 30 ΔE apart).

## Figures corrected by hand (« Corriger les chiffres »)

`Track.statsOverride` (`src/core/types.ts`): distance, D+, highest point, duration and top speed typed in the track's
card (`TrackCorrections` in `src/ui/TrackList.tsx`, store action `setTrackStatsOverride`), each absent when not
corrected. `Track.stats` is left as computed from the points: the path, camera, profile and counters do not move.

- **Where it shows**: the opening and closing cards (`prepareOverlayTrack` in `src/overlay/data.ts`), the poster and
  the track's summary line (`correctedStats` in `src/import/stats.ts`). « À la suite », `sequenceStats` moves each
  total of the whole film (distance, D+, time) by the stage's correction and takes the highest point and top speed over
  the stages as corrected.
- **Project**: saved with the track, read back through `statsOverrideOf` (finite numbers, ≥ 0 but the highest point;
  an empty correction is dropped). Old projects have none.

## Elevation from the terrain (« Calculer l'altitude »)

`src/terrain/elevation.ts`, pure apart from the loader. A track whose points lack elevation (routes drawn on a map, some
exports) gets it from the terrain source of the settings.

- **Tiles**: read at z12 for 512 px sources and z13 for 256 px ones (about 14 m per pixel at 45° N), only under the
  points without elevation and the recorded point on each side of a gap. They go through a `createTileFetcher`
  (4 requests, offline packs first, then the network and its HTTP cache), are decoded with `decodeDem` and sampled
  bilinearly (`sampleGrid`); each grid is dropped once its points are read. A 4xx answer means no data there; any other
  failure rejects, nothing is half-computed.
- **`withTerrainElevation(track, sampler)`** fills the missing points, shifting each gap onto the recorded points around
  it (offset blended by distance, so no step and no false D+), recomputes the stats and sets `Track.elevationEstimated`
  (`'all'`: the file had none; `'gaps'`: gaps filled).
- **At import** (`importFiles`, `ImportSink.completeElevation`, default `completeImportedElevations` with the settings'
  terrain source): automatic, before the tracks are added, for a track needing at most `AUTO_ELEVATION_MAX_TILES` = 64
  tiles, the whole batch within 15 s. Measured with Mapterhorn z12 on straight lines at 45.9° N: 20 km → 4 tiles,
  100 km → 16, 200 km → 30, 540 km → 80; about 150 KB per tile, so 64 tiles ≈ 10 MB, about what the 3D view loads when
  it opens. A longer, failing or too slow track comes without elevation, and its card offers « Calculer l'altitude ».
- **Track card**: chip « altitude calculée » / « altitude complétée », « Effacer l'altitude » only for `'all'` (for
  `'gaps'` the computed points cannot be told apart after a reload).
- **Project**: `elevationEstimated` saved with the track, read back only when its value is valid and the track has
  elevation; old projects unchanged. The Habillage altitude and D+ counters turn on by themselves (`stats.maxEle`).
- **Limits**: bridges and tunnels follow the ground; times estimated before the calculation are not re-estimated;
  « Un film par trace » and chaining do not compute it or keep the flag.
- **Flights** (`src/flyover/flights.ts`, `withFlights`): at import, within the same 64 tiles and 15 s, the same ground
  is read under every point of a track with recorded elevation, and `detectFlights` keeps `Track.flights` (from / to
  metres along the track, device offset), saved with the project (old projects: none, the track stays on the ground).
  Clearance = recorded − ground, every 20 m, moving average over 100 m, minus the device offset (median, clamped to
  ±50 m, taken again outside the flights of a first pass: a paraglider is in the air most of the time); a flight is a
  run above 15 m that reaches 50 m and lasts 300 m. Decided once on a fixed zoom, not on the drawn terrain: it does not
  change while the tiles load, and the preview and the export agree. Accepted: a cable car, a chairlift high over a
  gully or a high bridge counts as a flight (drawn where it was recorded); kite jumps (a few metres, below the error of
  a recorded height) and a paraglider skimming a ridge under 50 m stay on the ground; a track over 64 tiles (raids)
  is not looked at.
## Climbs and labels

- **Climbs** (`src/flyover/climbs.ts`) on the **recorded** elevations of the first track: resampling every 20 m,
  100 m moving average, high and low points confirmed by a 10 m hysteresis, merging of two climbs separated by a
  dip ≤ 40 m (and ≤ 25% of the gain, over ≤ 1.5 km) when the second ends higher, flat ends trimmed (< 2% over 200 m),
  minimum thresholds 500 m, 50 m of elevation gain, 3% average; maximum gradient over 100 m. Category based on the score length (m) × average
  gradient (%): cat. 4 ≥ 8,000, 3 ≥ 16,000, 2 ≥ 32,000, 1 ≥ 64,000, HC ≥ 80,000 (uncategorized below).
- **Waypoints**: `Track.waypoints?` (optional addition to the contract) holds the GPX `<wpt>` elements, attached to the first track of the
  file; the project document saves them.
- **UTC offset**: `Track.utcOffsetMin?` (optional addition to the contract, minutes by which the local clock is ahead of UTC) comes
  from the `localTimestamp` of a FIT `activity` message (to the quarter hour, `readUtcOffset`) or from the first `<time>` of a GPX
  written with an offset (`gpxUtcOffset`; "Z" and "+00:00" say nothing); the project document saves it.
- **Boundaries** (`scene/BoundaryLayer.tsx`, « Limites », `settings.boundaries`): draped like the tracks (`buildDrapeBuffer`,
  `computeDrapedPositions`, same lift, same debounced re-drape and `registerDrapeFlush`), a point every 20 m (wider beyond
  120 km of line). One geometry per boundary, whatever its number of parts (`LineSegments2`), drawn twice: a dark casing,
  then the line, dashed or solid, under the tracks (`renderOrder` 0.5 and 0.6). Depth-tested: the relief hides what is
  behind it, in the preview, the film, the still image and the poster alike. The dashes are measured on the flat, once. The names
  are labels (`boundaryLabels`, `setLabelSource('boundaries')`) where the boundary passes nearest to the middle of the
  tracks, 2 km apart. Nothing is mounted without a boundary. Where they come from: `docs/architecture/data.md`.
- **`Labels`** (in `TerrainLayer`): WebGL sprites with a canvas texture (a constant share of the image: 13 px of text per
  1080 px of the short side, `exportRenderScale` of the canvas, in the export and in the preview alike, so a small preview shows
  them as small as the film will; ink panel, white text,
  accent stroke per type) for the summit of each climb, the waypoints, the kilometer markers (`kmLabels`, one every
  `labels.kmStep` km of the first track, counter distances, priority 20: below everything else), the points
  of interest (`poiLabels`, light orange pictogram instead of the stroke, `FilmPoi.icon` among 9 Lucide paths in
  `Labels.tsx`, priority 200: above everything) and any external source registered through
  `setLabelSource(id, LandmarkLabel[])` (e.g. `'osm'`). Height = terrain (or recorded elevation) × exaggeration, re-draped on
  `engine.onChange` (same debounce as the track). Hidden when the line of sight goes below the terrain (24 samples, the 2 lowest dips within 60 m refined by a golden-section search between their neighbours, so the cut does not flicker as samples slide over a ridge; the result of each label is kept from one frame to the next by `createClearanceMemo` while the camera position, the engine, the frame, the exaggeration, the terrain version (`terrainVersion(engine)` of `scene/filmView.ts`, bumped by `engine.onChange`) and the label's own position are unchanged, so a paused film samples the relief 0 times, and a moving one gets the same opacity as without the memo, which the export relies on; `PhotoPins` does the same) and
  between half the range and the range (`labels.rangeKm`, 70 km by default: `distanceFade`); shared size
  `labels.size` (×0.6 to ×1.6); on overlap, the highest priority wins. A record of the outing (`revealAtM`, set in `Labels.tsx` from the landmarks of the film track) shows once the marker comes to it (`revealFade`, over the 300 m before), unless it is « Toujours ». Opacity is a function of the view alone (no
  temporal smoothing): each export frame is rendered in isolation. The opening and closing cards do not hide them (the cards are drawn over the 3D view, labels
  included). Start and finish (`endpointLabels`, priority 150): a flag pin at both ends of every track (one when
  both ends are less than 100 m apart: a loop), always shown; with `labels.endpoints` ("Départ et arrivée") the pins of the
  first track read "Départ", "Arrivée" or "Départ et arrivée", otherwise the pin alone (a square panel, priority -1: it gives way to every named label). They and the photos of the film whose file gave a GPS position (`photoLabels`,
  `labels.photos`, priority 190, `MediaAsset.lon` / `lat` read from EXIF when the photo is added) use the pictogram
  panel of the points of interest. Setting `settings.labels { waypoints, kmStep, endpoints, photos, size, rangeKm }` (old projects completed by
  `withLabelDefaults`, values checked by `isValidLabelSettings`), section
  « Carte » › « Étiquettes 3D » (`LabelSection`, with the colours and the keys). A new project starts at size ×1, ×1.58 on a phone (`defaultLabelSize`). The panel shows `labels.size` × `portraitLabelBoost` of the film's shape (`useLabelBoost`), the size on screen, with one decimal in a tall film: ×2.4 for ×1.58 in 9:16.

## Figure above the marker (« Donnée au-dessus du marqueur »)

One counter of the overlay on a panel above the lead marker (`settings.markerValue`: 'aucune' or a counter id but 'outings',
default 'aucune'; checked by `isValidMarkerValue`; in « Marqueur » › « Plus d'options »).

- **Text**: `markerValueText` = the overlay's `counterText` at the film's progress (`overlayFilmFrameAt` on the cached overlay
  data of `createOverlayFilmCache`), so the panel reads like the counters (units, estimated times, « Bilan » figures).
- **Look**: `drawValueTag` (`overlay/draw.ts`) paints the figure alone, hanging in the air: no panel, a wide soft shadow and a
  tight one (two passes of the same text), the fonts and colours of the overlay's resolved theme (`resolveOverlayTheme`, user
  overrides included); a style whose text is dark gets a white figure. `u` = a tenth of the canvas height. The canvas
  (512 × 128) is redrawn only when the text or `valueLookKey` (style, overrides, fonts loaded) changes.
- **Size on a small view**: `markerRadius` takes the larger of `MARKER_SCREEN_FACTOR` (0.007 of the view's height) and `MARKER_MIN_RADIUS_PX` (5 px) over the view's height, which FlyoverRig sets each frame (`setMarkerViewportHeight`): on a phone's preview the ball, and with it the figure above (sized in balls), keeps a readable size. A view of 714 px or more is unchanged, an export too.
- **A real size** (`setMarkerReferenceDistance`, set by FlyoverRig each frame from `flightDistanceM(path, camera)`, the distance the flight camera stands from its aim before the ground lifts it): the ball has the radius the formula above gives at that distance, one world size for the whole film, so the perspective does the rest. In the flight the camera stays about that far and the marker keeps about its apparent size (on the sample film, 4.4 to 5.7 px of radius against 5.4 px before, within ±5 % over a steady stretch; it shrinks a little where the ground lifts the camera); in the opening and closing shots, the stops, the high views of the nights and the keyframes, where the camera comes closer or goes away, it grows or shrinks with the relief like a real object instead of swelling against it (the 3D models, the badges, the stick, the ghost racers and the value label derive from the same radius). It is never under `MARKER_MIN_REAL_RADIUS_PX` (1.5 px) on the screen, so it stays a dot at the top of an overview. The reference follows the device by the same formula: a phone's marker is bigger in the world than a computer's, as it is on screen.
- **Place**: `scene/MarkerValueLabel.tsx` (a `Sprite`, after `FlyoverRig`) stands above `leadMarkerAnchor` (point, ball radius and
  height of the drawing in ball diameters, set by FlyoverRig: what `placeMarker` returns, `MODEL_BALLS` for a 3D model),
  pulled towards the camera like the marker (`pullMarkerForward`). Colours divided by the exposure, like the marker's.
- **Left out**: the racers' panels (the lead marker only), and the 3D ribbon of the same figure.

## Ghost race

- Progress remains the distance fraction of the first track; each other track receives a
  marker placed by `raceAt(race, progress)`, a pure function. Setting `settings.race { enabled, sync, camera? }`,
  « En parallèle » in the « Plusieurs traces » block of the track list (from two tracks, see "Several tracks").
- Camera (« Caméra sur », `camera`, absent = `'premiere'`: the first track, as before): `'tete'` the racer ahead
  (`rankRacers`; the first finisher keeps the camera at the finish while the others arrive), a cut when the lead changes; `'ensemble'` the
  first track's flight view moved to the centre of all the racers and pulled back until their spread fits the frame
  (`framedGroup`, × `GROUP_FRAMING_MARGIN` = 1.4, never nearer than the flight view: continuous). Another track chosen
  in the list is made the first one (`flyTrack`). The film's marker stays on the first track
  (`FollowedFlight.markerOnFilm`). « Classement (« En parallèle ») », in « Compteurs », toggles the overlay's leaderboard widget.
- Synchronization: `elapsed` (same time elapsed since each start), `clock` (same recorded time; waiting at the start,
  stopped at the finish), `distance` (same fraction of each track). The first two require timestamps on all the
  tracks, otherwise fall back to `distance`.
- Time ↔ distance tables per track (points without a time filled, clock made monotonic), lookups by bisection. Ranking
  gaps compared at equal fraction (exact on the same route); displayed as "+1 min 20", "−350 m". In time modes the gap
  is the difference between the race times at which the racer and the lead reached the furthest point both reached
  (positive = behind); without timestamps, the difference of the distances covered, in metres (negative = behind).
- `RaceMarkers` (after `FlyoverRig` in `TerrainLayer`): same kind of marker as the head (`settings.marker`, see "Track
  and marker") in the track color with an ink edge, same screen size as the main marker. Limit: the stops of the lead track are crossed instantly (playback advances by distance).

## Several tracks (« Plusieurs traces »)

- Block of the track list from two tracks: « La première » (default, nothing changes: the first track is flown, the
  others drawn), « À la suite », « En parallèle » (the ghost race), « Bilan » (a year of outings, below). Stored in
  `settings.race`, no migration: « En parallèle » is `enabled` (as before), « À la suite » the optional `sequence` flag
  (ignored while `enabled`), « Bilan » `sequence` + the optional `bilan` flag; one track is
  never a sequence (`playsInSequence`). The transition and the cards between the stages are the film's **junctions**
  (below); `race.stageCards` and `race.stageTransition` of a project saved before them are read once, by
  `withStageSettingsMigrated` (in `sanitizeSettings`), into `film.junctionDefault` and dropped from `race`.
- À la suite: each stage can have its own marker through marker keys at the stage cuts (« Un marqueur par étape »,
  Marqueur section).
- Water and forests: fetched **for every track of the film**, not for the film track alone: `filmTracksOf(tracks, race)` (pure,
  `sequence.ts`; hook `useFilmTracks`) is the first track, or the stages « À la suite » in their order, or every racer of the ghost
  race (the array keeps its identity while the ids and points do). `useTrackResults` asks one Overpass request per track and per layer
  (the same queue and 30-day cache as before: a stage fetched alone is a cache hit), keeps the answers by track id, ignores the answer of
  a track removed or changed meanwhile, and `mergeByTrack` (`osm/byTrack.ts`) merges them for drawing; the forests are placed from all
  of them, a chunk's distance being to the nearest track. The `trackUnderMarker` is not needed: every stage's water and trees are drawn
  at once. Limit: the queue is sequential (the Overpass policy), so a film of many stages waits longer for its last stage.
- **« Bilan »** (`src/flyover/bilan.ts`; `settings.race.bilan`, always with `sequence`): one film of a season or a year of outings,
  reusing the stages, junctions and cards of « À la suite » rather than a film engine of its own. Chosen as a fourth mode in the
  « Plusieurs traces » panel (`withMultiMode`: `{ sequence: true, bilan: true }`, the others drop the flag; no migration, `bilan` is
  optional and `isValidRace` checks it). `playsInSequence` is unchanged, `playsBilan(race, n)` asks for the flag.
  - **Plan** (`planBilan`, pure, kept by `bilanPlanOf` while the tracks' ids, points, names and corrections stay): `clusterBoxes` groups
    the tracks into **regions** (single linkage on the gap between their boxes, `boxGapM`, at most `BILAN_REGION_KM` = 50 km); the regions
    are ordered by the first date of their outings, each region's outings by `stats.startTime`, those without one last in list order
    (`orderedTracks` returns `plan.tracks`: `race.order` and the hand reordering do not apply, `setStageOrder` refuses; the list shows the
    order, without handles). `BilanPlan` `{ tracks, regions: BilanRegion[] { firstStage, stageCount, fromMs?, toMs?, figures }, regionOf[] }`;
    `filmSequenceOf` adds `Sequence.bilan { plan, views }` (`views[r]`: the region's outings as one track, `buildSequence`, what the camera frames).
    `outingFigures` / `addFigures` read the figures (corrections of « Corriger les chiffres » first) for the region cards, the totals and the counters.
  - **Camera**: `filmFollowOf` gives `FollowedFlight.overview` (the region's path, `trackPathOf(views[regionOf[stage]])`) with the stage's path
    and progress; `computeFilmView` then returns `bilanView` before any shot, stop, key or camera style: `overviewView` of the region seen from the
    south (north up, `OVERVIEW_PITCH_DEG`, the distance of a track of the region's box), the marker `markerAt` on the outing being drawn. A pure
    function of the progress: the view only changes at the cut between two regions, under the fade. The opening and closing shots therefore keep
    their lengths and their cards but hold the first and the last region's view. The terrain area is that of a region view (`TerrainLayer`:
    `engineAreaFor(bounds, true)`, detail around the tracks, coarse up to `REGION_AREA_MARGIN_M` beyond), so only the tiles of the high view load; a region 1,000 km from the frame's origin is seen a few degrees off the local « up » (the Earth's curvature in
    the local frame), which `overviewView` does not correct.
  - **Clock**: `FilmClockFor.bilan` (the plan, from `useFilmSource` / `getFilmSource`) makes `junctionInputsFor` use `bilanInputs` instead of
    `junctionPlan` and the film's junctions: a `coupe` between two outings of a region, a `fondu-noir` held `BILAN_REGION_HOLD_S` (1.5 s) between two regions, no night,
    and every stage the same flight time, `bilanStageS` = the flyover duration ÷ the number of stages, at least `BILAN_STAGE_MIN_S` (2 s) (`FlightStage.durationS`
    for all, so the film lasts N × that, + the fades, and « Durée du survol » only counts above the minimum). The timeline's « Étapes » lane shows them without
    editing, no card blocks; the inspector says the passages are automatic.
  - **Lines**: `TrackLines` forces the draw-on (without a tail) and dims the lines of the finished outings (`dimTrackLineSet`, `TrackLineSet.dim`: the colours
    × 0.45 once the distance drawn reaches the outing's length, but never the last one; `applyExposure` keeps it). The « Trace » section shows the switch
    on and greyed with the reason.
  - **Counters**: `OverlayFilm.before` (`figuresBefore`) and `OverlayFrame.cumul` `{ outings, distanceM, ascentM?, durationS? }` (`overlayFilmFrameAt`: the stages before +
    the one being drawn at the marker); `counterText` reads the cumul in a Bilan: the new counter `outings` (`COUNTER_IDS`, off in older projects by `withOverlayDefaults`,
    offered in the panel for a Bilan only), distance, D+ and time; the others return null (greyed with the reason, `BILAN_COUNTERS`). Whole-film stats (`bilanStats`):
    the sums over the outings, the highest point, `outings`; the closing card's default figures are `BILAN_CARD_FIGURES` (`cardFigures(…, bilan)`), `CARD_FIGURES` has `outings`.
  - **Cards and stamp**: `stageCardAt` gives a card to the first outing of each region (none with a single region), which outlasts that outing up to the junction that
    leaves the region: the automatic text is « Région n sur N » and a line (`regionLine`: outings, km, D+, months), through the card's `text` / `subtitle` (the film's
    own text, set per card, still wins; `{name}` is « Région n sur N »). `bilanStampAt` (`draw.ts`) is a `FilmText` for the outing being drawn (date, then name), added to
    `extras.texts` by `overlayExtras` (also in the export's held-frame key), drawn overlay on or off, without making the live widgets give way as a card does.
  - **Requests**: `filmTracksOf` returns none (no water or forests), `LandmarkPanel` asks OpenStreetMap for no landmarks, `WeatherPanel` for no later stage's weather,
    `GlacierLayer` for no glaciers, and `WeatherPanel` turns the weather off (`syncWeather(track, false)`: one series would land on whichever outing has the first track's id, so no weather widget, scene weather or weather-based snow; the manual snow limit still applies, in the terrain shader): a Bilan sends no request per outing (a highlighted region excepted). What a Bilan fixes is said where it would be set: « Fixe en mode Bilan » in the camera panel and the shot inspector, the Water, Forests and weather switches greyed with the reason, the snow hint. Region cards read the common card only (`junctionDefault`), not the cards left on junctions by « À la suite ». The counters scale the part drawn of an outing to its corrected figures (`cumulAt`), so they do not jump at a cut; the stamp ends at `holdStartS` of its junction.
  - **Labels**: `Labels` draws no start or finish pin and no kilometre label (two pins per outing would crowd a year); the waypoints of the files stay.
  - Limits: no low flyover of each outing, no year poster (mosaic), no weather per outing; the weather, the poster and the batch still read `tracks[0]`; no calendar strip, no longest / highest outing on the closing card; a region is named « Région n sur N » (no place name: it would take a request).
- « À la suite » (`src/flyover/sequence.ts`, pure): the film flies a **sequence track** (`buildSequence`: the tracks'
  segments one after the other in list order, id `suite:<ids>`, name `chainName`, never stored), cached on the tracks'
  ids, points and names (`sequenceOf`) so it keeps its identity. Unlike « Enchaîner en une seule trace », nothing is
  merged: each track stays a stage (`Stage`: `startM` / `endM` along the sequence, `from` / `to` fractions of the
  progress) with its colour, name and stats; the stage order is the list order, or `race.order` (**Reordering**, below).
  `filmTrackOf(tracks, race)` (hook `useFilmTrack`) replaces `tracks[0]` wherever the film is concerned: film source
  and clock (`useFilmSource`, `getFilmSource`: landmarks of every stage along the sequence, `sequenceLandmarks`, a
  landmark near two stages once), FlyoverRig and the export, timeline, track picker, climbs and their labels,
  kilometre labels, landmark, climb, highlight and point-of-interest panels (seeking in metres along the film), region
  highlight. The water and the forests are fetched for each stage (`filmTracksOf`, below). Stops, speed sections and camera keys are anchored in metres along the sequence:
  the first stage keeps the first track's metres, so switching mode keeps what was placed on it.
- Clock: `FilmClockFor.cutsM` (the stages' starts) and `stageIds` (their track ids) → `clock.cuts` (`{ atM, timeS }`, like
  the camera keys), read by the overlay (`overlayTime` copies them into `OverlayTime.cutsS`) and the motion blur, and
  `clock.junctions` (below). The « Plans » lane keeps a thin band in each stage's colour.
- **Junctions** (`src/film/junctions.ts`, `film.junctions[]`): the junction after the stage of track `afterTrackId` (derived id
  `junction-<trackId>`, so it survives a reorder), `{ kind, holdS, card? }`, every field optional: what it does not set is
  `film.junctionDefault` `{ kind, holdS, card }` (absent = `DEFAULT_JUNCTION`: `nuit`, a fade to black held 1.5 s where the
  stages are on the same day, cards on).
  `junctionOf` / `junctionCardOf` are the only readers. Kinds (`JunctionKind`): `coupe` (hold 0), `fondu-noir`,
  `fondu-blanc` (`holdS` 0.5–10 s), `nuit` (the night between two days). A junction is a **pause of the film clock** at the
  cut (`extra`: added to the film whatever « Garder la durée », like a night; `junctionPlan` → `FilmClockInput.junctions`):
  `clock.junctions[k]` `{ id, afterTrackId, atM, kind, holdS, startS, holdStartS, holdEndS, endS }` (one per cut, a cut
  has all four times equal), `holdStartS` being the film time the marker reaches the cut, so `cuts[k].timeS`, the time the
  stage changes. At the same place a junction comes before a stop, which comes before a night. `junctionInputsFor` computes
  the plan for a film being edited (the timeline's draft). **Nights**: a night found at a cut (`NIGHT_AT_CUT_M`) is the
  junction's when it asks for it (`night`, « Passer la nuit », its own or the default's, « Jours et nuits » on or off: kind
  `nuit` on the clock, the night pause, no extra hold); without it, or without a night to pass, its « Passage » (`kind`:
  `coupe`, `fondu-noir`, `fondu-blanc`, `PASSAGE_KINDS`) replaces it. There is no automatic switch: what the panel or the
  inspector shows is what plays. In the inspector of a junction that passes a night (`hasNight` and `night`), the passage and
  its duration are disabled with a sentence (`inspector.junction.passedByNight`): the stored junction always keeps a passage
  kind (`junctionOf` turns 'nuit' into 'fondu-noir'), so the test is on the clock's night, not on `kind`. « Montrer les nuits » only decides the nights inside a stage. **« Revoir l'étape finie »**
  (`recap`): over a night, the high view during it (`ClockJunction.view`); else a pause of its own, `RECAP_S` (4 s) at
  `atM − RECAP_LEAD_M` (1 m: the marker, figures and drawn line stay on the stage that ends), `extra` like the junction,
  placed on the clock as `ClockJunction.recap`; `recapViewAt` lifts the camera over the stage (`RECAP_RISE_S` 2.5 s) and holds
  it to the cut, where the passage takes the next stage. The junction block of the timeline starts with that pause, and
  `stageFlightS` leaves it out. Edits store the whole transition (`withJunction`: kind, hold, night, recap). Project v6
  (`withNightAndRecapOnTheirOwn`) turns a stored `nuit` into `fondu-noir` + `night`, gives another stored kind
  `night: false`, and makes the day cards' high view « À la suite » the default `recap`; the migrations read frozen values,
  never today's defaults. Project v3 (`withExplicitNightJunctions` in `project/document.ts`) writes the default an older project
  played: `nuit` for a default fade to black with the nights on (it used to turn into the night at each cut), a fade to
  black with the nights off.
  Migration: a transition other than `coupe` holds `DEFAULT_JUNCTION.holdS` (1.5 s), so an old project with a dip grows by
  the holds only; with `coupe` its film is identical.
- **Duration per stage** (`film.stageDurations?: Record<trackId, seconds>`, `STAGE_DURATION_RANGE` 5–600 s; absent = the stage's share
  of `flyoverDurationS` proportional to its distance, i.e. today's film exactly): `stageSpansOf(film, stageIds, cutsM, lengthM)` →
  `FilmClockInput.stages` (`FlightStage` `{ fromM, toM, durationS? }`, none unless a stage of the sequence sets one; `junctionInputsFor`
  carries them with the junctions) → `flightPacing(…, stages)`. A stage that sets a duration flies **exactly** that long: its moving
  time is scaled (`stagedMovingTime`) so that moving time + its own pauses (stops: shortened as ever with « Garder la durée »;
  not the extra pauses, junction holds and nights) = `durationS`; the unset stages share `flyoverDurationS × their length / total
  length`, with « Garder la durée » scaling their moving time to it (without it, as before), so the flight is the sum of the set
  durations and the shares (+ holds). Stops are kept in the stage they are in (a stop on a cut belongs to the next one). The scaling is
  piecewise per grid step (the stage edges are grid nodes), so the speed jumps at a cut, which is a junction hold anyway. Not a
  sequence, or no stage set: the code path is the one of before. The clock needs no new field: `stageFlightS(clock, k)` gives the flight
  time of stage k (the junctions are pauses centred on their cut, so their `holdS` is taken off each side; nights inside are taken off),
  what the stage inspector shows. Keyed by track id, so a reorder (`reorderStages`) needs nothing. UI: « Durée du survol » in the stage
  inspector (slider, « Durée automatique »), the right edge of the stage block (`dragStage` in `film/timeline.ts`, found on the clock of
  the film with the duration changed like `dragJunction`; the body of the block still reorders), arrows ±1 s (Shift ±0.1 s), Delete =
  automatic; « Survol » › « Durée et rythme » says how many stages have their own. Not covered: `flightNights` still decides which nights
  the flight crosses faster than they last from the shared duration.
- **Stage card**: `JunctionCard` `{ enabled, durationS (1–15 s, 5), text?, subtitle?, anchor, size, color?, font?, fields? }`,
  read with `junctionCardOf` = `DEFAULT_STAGE_CARD` ← the **common card** (`junctionDefault.card` shown or not,
  `junctionDefault.cardSettings`, set in « Trace › Plusieurs traces », `commonCardOf` / `withCardSettings`) ← what the card
  stores of its own (`StoredStageCard`, partial, on the junction before its stage, `firstCard` for the first): `withJunctionCard`
  stores only the fields that differ from the common card (`patchedCard`; an empty `text` / `subtitle` / `color` / `font`
  goes back to « none » over a common one), so a card hidden by Delete stores `{ enabled: false }` and still follows the
  common card. `hasOwnCard` (« Réglage propre ») is any field but `enabled`; `withCommonCard` / `withAllCardsCommon` take
  them back; the switch « Une carte au début de chaque étape » (`withDefaultCard`) drops every card's own `enabled`. The same
  for the transitions: `applyToAllJunctions` (« Utiliser pour toutes les transitions ») makes one the common transition and
  sends every junction back to it (`withAllJunctionsCommon`). Project v4 (`withStageCardsOverCommon`) trims the cards older
  projects stored whole. Without `text` the automatic card (name,
  « Étape 2 sur 3 · date », the figures of `fields`), with it the film's own words (`fillTemplate`: `{name} {n} {count} {date}
  {distance} {ascent}`, drawn like a timeline text, `STAGE_TEXT_SCALE`). Window (`stageCardWindow`): from `holdStartS` of the
  junction before it (the start of the flight for the first stage) until `durationS` after its `endS` (the stage's flight
  starts there: the card stays on its first seconds; `dragStageCard` counts the duration from there too), not past the
  start of the next junction.
- **Timeline**: an « Étapes » lane above « Plans » in a sequence: a block per stage (`stage-<trackId>`, track colour, selects and
  seeks) and between two of them the junction block (`junction-<trackId>`, `[startS, endS]` of its pause, at least
  `JUNCTION_MIN_PX` wide); the right edge of a fade stretches `holdS` (`dragJunction`, found on the clock of the film with the
  hold changed, `DragContext.clockOfFilm`, so the film ripples), arrows ±1 s (Shift ±0.1 s), Delete goes back to the default
  transition. The cards are blocks of « Textes » (`card-stage-<trackId>`, `card-stage-first`; their right edge sets
  `durationS`, Delete switches the card off; the first one is not shown while the opening title is). Inspector
  (`FilmInspector`, `JunctionFields.tsx`): transition and « Durée », « Utiliser pour toutes les transitions »
  (`applyToAllJunctions`), the card (« Contenu » automatic or « Mon texte », position, size, colours, duration); the stage:
  colour, « Aller au début ». The panel « Plusieurs traces » (`StageDefaults`) sets the default transition and cards.
  Edits are `editFilm` calls: one undo step, texts attached to a stop follow a changed hold (`followStops`).
- **Reordering the stages** (`src/film/reorder.ts`, pure): the order of the stages « À la suite » is `settings.race.order`
  (optional track ids, absent = the list order; ids that are not tracks any more are ignored, tracks it lacks come last), so a
  reorder is a **settings change**, inside the settings history, and `tracks[]` keeps its order (`moveTrack` and « Survoler
  celle-ci » still reorder `tracks[]` in the other modes, where `orderedTracks` is the identity). `orderedTracks(tracks, race)`
  (`flyover/sequence.ts`) is the only reader of the order: `filmSequenceOf` (so `filmTrackOf`, `useFilmSource`, the overlay,
  `filmFollowOf`), `trackUnderMarker` (the store's track of the stage, by position in the ordered list), the drawn lines
  (`refreshDrawOn`) and the track list go through it; the overlay's per-stage weather is matched by track id
  (`prepareOverlayFilm(…, weatherTrackId)`). Weather, sunrise / sunset, the poster and the batch still read `tracks[0]` (documented
  limit). `reorderStages(film, before, after)` (`before` / `after`: `StageSpan[]` `{ trackId, startM, endM }` of the sequence
  before and after the move) shifts by `newStartM − oldStartM` of its stage every stop, camera / parameter / marker key and speed
  portion (an item on a boundary belongs to the stage that starts there; a portion across a boundary is split in two, same factor,
  the pieces under `MIN_SPEED_SPAN_M` dropped; the second piece is `speed-<n+1>`); texts, media and music keep their film seconds
  (those attached to a stop follow it through `followStops`, run by the caller with the clocks of both orders; the free
  ones are left on their film seconds by `followStops` when the cuts of the two clocks differ); a junction keeps
  its transition only between the two stages it was between, in that order, else it is the default one (a junction after the new
  last stage is dropped), and the card of a stage stays with its stage (`firstCard` included); pois, landmarks and nights need
  nothing (lon/lat, ids, computed from the sequence). The store action `setStageOrder(ids)` (`scene/usePacing.ts`, with
  `reorderTracks(trackId, toIndex)` and `orderTracksByDate()` = `idsByDate`) builds both span lists (`buildSequence` of the new
  order), writes `race.order` (dropped when it equals the list order) and the remapped film in **one** `setState` inside
  `getSettingsHistory().transaction`: one undo step restores the order and every remapped item; the playhead keeps its progress.
  UI: the track list has a handle (`data-handle`: mouse drag after 4 px, touch long press 350 ms with `navigator.vibrate`,
  `touch-action: none` on the handle only, auto-scroll of the panel within 40 px of its edges, insertion line, Escape cancels),
  Alt+↑ / Alt+↓ on a card with an `aria-live` announcement, the ▲ button and « Ordonner par date » (`dropIndexAt` finds the place
  from the centres of the other cards); the « Étapes » lane's stage blocks drag the same way (gesture kind `reorder`, a line across
  the lanes where it lands, Alt+←/→/↑/↓ on a focused block; not in the centred phone layout, where a tap selects).
- Camera (`src/flyover/follow.ts`, `filmFollowOf` → `FilmViewOptions.follow`): the flight camera flies the stage under
  the marker on its own smoothed path at its own progress (`stageAt`), so it never glides across the jump between two
  stages: a cut at the film time the marker reaches it. The shots still frame the whole sequence. A pure function of
  the progress, passed by FlyoverRig and by the export's prefetch (`filmViewAt`): preview and export agree.
- Overlay: `prepareOverlayFilm` / `overlayFilmFrameAt`: the live widgets show the stage under the marker (its distance,
  D+, time, profile, mini-map), the opening and closing cards the name and totals of the sequence. A stage card
  (`stageCardAt(sequence, time, film)`, `StageCard`: the automatic name, « Étape 2 sur 3 · date », distance, D+, or the film's
  own text; its own anchor, size and duration, `STAGE_CARD_S` = 5 s by default, from the flight start for the first, from its
  cut for the others, until that duration after the junction ends, as `stageCardWindow`) drawn even while the overlay is off, the live widgets giving way to it; the first stage's card gives way to the title card when that is on. Dip of the junction
  (`junctionsDipAt`, from `OverlayTime.junctions`, i.e. from the clock: covered at `holdStartS` and until `holdEndS`, `JUNCTION_FADE_S`
  0.8 s each side; a night: only around `holdStartS`) merged with the shot dips; the card is drawn **over** the dip it lives in.
  Both enter the export's held-frame key (dip alpha and card opacity), a pure function of the film time.
- Drawn lines with « trace qui se dessine » (`drawOnDistances(…, sequence)`): stages flown whole, the current one to the
  marker, the next ones not yet. Start and finish labels name every stage's ends.
- **Light across the junctions**: see "Sun at the time of the outing" (`junctionSunDate`): a fade blends the stages' suns over its pause, a
  `nuit` junction is dusk, night and dawn (`nightSunDate`), a cut and the sun keys switch or rule as before. « Lumière »: « Source de la
  lumière » (« Heure de la trace » / « Heure fixe » for all stages), « Jours et nuits » a single switch.
- Sun, clouds and weather: `trackUnderMarker(tracks, race, progress)` gives the track under the marker and the
  progress along it (the stage « À la suite », else the first track at the film progress), resolved once per frame by
  `AtmosphereLayer` and shared with `CloudsLayer` and `CloudSeaSurface` (`MarkerTrack`): sun date from the stage's own
  timestamps (`sunDateAt` on its path), weather in the scene, cloud cover, cloud base and wind from its own series. The
  weather store fetches the later stages too (`syncStageWeather`, `stages` by track id, driven by the weather panel;
  `weatherSeriesOf(state, track)`), and each stage gets its own series in the overlay (`prepareOverlayFilm`). A pure
  function of the progress: clouds and weather change on the cut, nothing is interpolated across it (the sun is, over a fade).
- Limits: time smoothing of the camera must not average across a stage cut (as for a shot that cuts); the weather
  panel, the poster and the « Lumière » sunrise and sunset still show the first track.

## Track chaining

- "Enchaîner en une seule trace" (chain into a single track; track list, from two tracks): `chainTracks` (pure, `src/import/chain.ts`)
  merges the tracks into one, ordered by start time if all are timestamped, otherwise in list order
  (the list is not reordered). Each track keeps its segments: the jump between the end of day 1 and the start of day 2
  is neither drawn (`TrackLines`, one line per segment) nor counted (`computeStats`, `buildTrackPath`); the marker
  crosses it in one go. Two overlapping recordings are refused (a group outing: ghost race).
- New id, stats and bounds recomputed (`buildTrack`), color, source, activity and time offset of the first one,
  waypoints of all, flights of all (paragliding: `Flight` distances moved on by the length of the tracks before, so a flight
  stays in the air instead of being laid on the ground); name = common words ("Tour du Mont-Blanc" for "… J1", "… J2") otherwise "première → dernière" (first → last).
  The duration counts the nights between the days.
- Store: `replaceTracks(list)` (same frame origin, playback at the start); `setTrackColor(id, color)` (list chip, playback not interrupted); `flyTrack(id)` (the track moves to the top: it is the one flown over). Tracks are not in the history
  (like deletion): the "Traces enchaînées" message carries "Annuler", which restores the separate tracks; it
  disappears on the next change to the tracks (`chainLoadedTracks`, `projectActions.ts`).
- Import: when a single import yields timestamped tracks that follow each other (no overlap, less than 24 h apart,
  `followEachOther`), an "Enchaîner ces N traces ?" message offers the action on these tracks only.
- « Un marqueur par jour » (Marqueur section): one marker key per junction (`junctionsM`: the segment starts), set
  afterwards in the inspector.
- Limit: stops, key framings and landmarks anchored in meters on the old first track are not re-anchored.

## Track tools (« Outils de la trace »)

Nine tools on the points of a loaded track and the export of the track as GPX, in a window of their own (`src/ui/TrackTools.tsx`) opened by one line of the track's card in the « Trace » tab, « Outils de la trace… » (`TrackToolsButton`; from two tracks, this line and « Corriger les chiffres » are folded under « Chiffres et outils », `TrackActions` in `TrackList.tsx`, so the list stays short): the editing interface is about the film, not about managing a GPX, so nothing else of it carries the tools. They act on the track in memory, never on the file.

- **Pure tools** (`src/import/tools/<tool>.ts`, tested together in `tools.test.ts`): each takes `Segments` (`TrackSegment[]`; the points are addressed by one running index over every segment) and its options and returns new segments, or **the same array** when it has nothing to do (`next === segments`: the dialog says « Rien à modifier » and « Appliquer » stays off, no step is made). Points are shared with the old track (only the changed ones are copied), so a tool costs one pass.
  - `trim(segments, first, last)`: the points `first..last` stay, times untouched; fewer than two points left is refused (unchanged).
  - `cutSection(segments, first, last, mode)`: the points `first..last` go. `join`: the two sides stay in one segment, a straight line over the gap, the time gap kept; `split`: two segments of the same track (nothing drawn or counted between them, as for the days of a chain). A cut across segments joins the last kept point of the first with the first kept point of the last.
  - `findSpikes` / `removeSpikes(segments, { factor = 4, minJumpM = 100 })`: an interior point of a segment is a spike when the track leaves it and comes back (`dist(prev, next) < min(leg1, leg2) / 2`), both legs are at least 100 m and, with times, both are faster than `factor` × the median speed (legs of speed > 0; without times, longer than `factor` × the median step). Compared with the previous point kept, so a second spike behind a first is judged on the clean path.
  - `findPauses` / `removePauses(segments, { radiusM = 15, minDurationS = 120 })`: a pause is a stay: from a point, the track keeps within `radiusM` of it for `minDurationS` or more (`Pause { fromIndex, toIndex, startTime, durationS, lon, lat }`, per segment). Not a run of slow legs: the GPS wanders by several metres at rest, which breaks such runs, while a slow climb leaves the radius within the minute. The first point of the stay stays, the others go, and every later time (later segments too) moves back by the duration, so the duration and the average speed no longer count the stop. No time on a point: no pause (`hasTimes`). On the sample (7 h 14) the defaults find 25 pauses, 2 h 10.
  - `simplify(segments, toleranceM = 2)`: `simplifyLine` of `osm/overpass.ts` (Douglas–Peucker) on each segment; the kept points are the original objects, with every measure. Warning above `SIMPLIFY_WARNING_M` = 8 m.
  - `reverse(segments)`: points and segments reversed; a time `t` becomes `first + last − t` (first and last of the whole track), so times keep increasing and the gaps are mirrored; points without time stay without.
  - `shiftTime(segments, offsetMs)`: every time moved; the dialog reads a start date and time on the **clock of the track** (`utcOffsetMin`, else the device's) with `clockOf` / `instantOf` and turns it into an offset.
  - `groundElevation(segments, ground)` (« Recaler l'altitude sur le relief »): every point takes the height of the ground under it, for a device that read a wrong elevation; a point where the ground is unknown keeps its own. The dialog reads the ground once when the tool is chosen (`loadGroundSampler`, `terrain/elevation.ts`: the terrain source of the settings at the zoom of « Calculer l'altitude », under every point, no limit of tiles), shows the ascent and the highest point before → after, and says so when the tiles cannot be read. `detectFlights` believes a device offset of 50 m at most, so a walk or a ski descent recorded 150 m too high is drawn in the air as one flight: on the ground's heights it has none.
  - `splitStages(track, ranges, names)` (« Découper en étapes », `splitStages.ts`): the one tool that makes several tracks; see **Stages** below.
  - `trackToGpx(track)`: GPX 1.1 with the waypoints, one `<trkseg>` per segment, `<ele>`, `<time>` (ISO UTC) and the extensions the parser reads back: `gpxtpx:TrackPointExtension` (`atemp`, `hr`, `cad`) and a `power` element. Saved through `getPlatform().saveDocument` (`exportTrackGpx`, `ui/applyTrackTool.ts`), named after the track (`gpxFileName`).
- **From points to a track** (`withSegments(track, segments, tool, distances)`, `common.ts`): stats and bounds recomputed (`computeStats`, `computeBounds`). The tools that remove points leave no segment of a single point (`settled`: dropped, and a result without any segment of two points is refused: « Appliquer » stays off with the reason). The figures corrected by hand (`statsOverride`) that the tool makes wrong are dropped (`invalidatedFigures`: all of them after a trim or a cut; distance, D+ and top speed after the spikes and `simplify`; distance and duration after the pauses; D+ after a reversal; D+ and the highest point after « Recaler l'altitude sur le relief »; nothing after a time shift) and the window says how many before « Appliquer ». `flights` (metres along the track) move with the places through the `DistanceMap` (those on a removed stretch go; `detectFlights` needs the terrain tiles, so it is not run again). After « Recaler l'altitude sur le relief » the track has no flight left and its elevation is a computed one: `withSegments` drops `flights` and sets `elevationEstimated` to `'all'` (chip « altitude calculée » on the card). `elevationFilled` is indexed on the old points and dropped, except after a time shift, which moves nothing. Same id, colour, name, waypoints.
- **The film follows** (`remapFilm`, `film/remap.ts`, pure; `distanceMap`, `import/tools/distanceMap.ts`): stops, camera / parameter / marker keys and speed portions are metres along the film track (the first track, or the whole sequence « À la suite »: `StageSpan`, `filmSpans`). `distanceMap(before, after, { reversed, removed })` finds the points that stay by their position and moves a place between two of them in proportion (reversal: `L − d`; a trimmed or cut stretch: `removed`). Items of the edited stage move with it, those of the later stages with the change of their stage's start, an item on a removed stretch is dropped and counted (the message says how many), a speed portion keeps what survives (under `MIN_SPEED_SPAN_M`: dropped). The texts and media attached to a stop follow it (`followStops`). The film is written with the track, outside the settings history (the tool's « Annuler » puts both back).
- **Applying** (`applyTrackTool`, `ui/applyTrackTool.ts`): the track is replaced in the list through `replaceTracks`, the path that « Calculer l'altitude » and the times of « Prévoir la sortie » use, so the weather (keyed by the start time), the layers keyed by the points (water, forests) and the landmarks (re-filtered on the new path from the features already fetched: a tool never extends a track beyond its old box) follow. Tracks are not in the settings history: like the chaining, the message « … appliqué » carries « Annuler » (`showUntilTracksChange`), which puts the track (and the film, if it is still as the tool left it) back and goes away on the next change to the tracks. Playback goes back to the start.
- **Stages** (« Découper en étapes », `SplitDialog`): a `StageCut { endsAt, startsAt }` is the last point of a stage and the first of the next.
  The same point by hand, so nothing is lost; two points around a night (`dayRuns` of `film/days.ts`, as the day cards) or a long pause
  (`findPauses` within `STAGE_PAUSE_RADIUS_M`, then `pauseCuts`: two pauses at the same place are one), whose time then counts in no stage: its few
  metres leave the film too. `stageRanges` ignores a cut that would leave a stage without length. By hand starts from the cuts of the
  mode before it, and picks a place with the slider and the profile, as the range tools do.
  - `applyStageSplit` (`ui/applyTrackTool.ts`) puts the stages at the place of the track (in `race.order` too), switches « À la suite » on (the ghost race
    off) and moves the film with `remapFilm`, the stages taken together as the edited track (`stageDistances`: nothing is on a removed stretch, an item
    of a pause goes to the cut). Free texts and media keep their place on the route (`followStops`), the music its seconds; a stage duration set for the
    track is shared by distance. The last stage keeps the id of the track, so its transition to the next track follows.
  - Lost: the figures corrected by hand (said before « Appliquer »), and what a sequence does not play: day cards (the stage cards take their place). The nights
    at the cuts are those of the transitions.
  - Undo: « Annuler » in the message, or Ctrl+Z, after the settings changed since (`showUntilTracksChange`, `settingsFirst`); the window closes, the list then shows the stages. A colour or
    an activity chosen afterwards ends it: « Enchaîner en une seule trace » goes back to one track (`chainName` drops « · étape »).
  - The figure of each stage: an activity per track in the list, « À la suite » and in the ghost race (`TrackActivity`, `FIGURE_ACTIVITIES`), stored in
    `Track.activityType`, which the 'auto' figure reads. Choosing one sets the marker to « Figurine » « Selon l'activité »; a figure shared by all the tracks until then is written on the others.
- **Window** (`TrackToolsWindow`, a `Modal` 900 px wide, full screen on a phone): at the top the preview of the tool in use, under it the list of the nine tools (one chosen at a time; below it on a phone) and the chosen tool's panel, at the bottom « Exporter la trace en GPX » and « Fermer ». Each tool is a panel over a shared `ToolFrame` (help, controls, figures before → after of distance, D+, duration and points, « Appliquer »), keyed by the tool and by the track's points so it starts again from the new track after an application or an « Annuler ». The panel draws its preview into the slot at the top of the window through a portal (`PreviewSlot`). `TrackPreview.tsx` draws the profile and the plan of the track in SVG (no map tiles: the same offline), draws the result over the old line (in the colour of the track, or of each stage with `stages`, « Découper en étapes »), shades the part the tool acts on (`marks`: removed parts, pauses, spikes) and, for the range tools (trim, cut), moves the nearer of the two handles when the profile is dragged; the sliders under it move the same two indexes. Tools that need times (pauses, time shift) and tools that need three points (trim, cut) are greyed out with the reason written under them.
- **« Annuler »**: the toasts sit under a modal window, so `applyTrackTool` also returns an `AppliedTool` and the window shows « … appliqué » (and the film items lost) with its own « Annuler » while the track still has the points of that step. The undo looks the track up by id and compares its `segments`, so a colour or a name changed since is kept and does not cancel it; any other change of the points makes it do nothing.
- **Limits**: landmarks are re-filtered on the new path from the features already fetched; the forests, water and weather are refetched for the new points; simplifying changes the smoothed ascent a little (fewer points), shown in the before → after figures; the film items of a removed stretch are lost (the message counts them). A tool never touches the file or other tracks.
