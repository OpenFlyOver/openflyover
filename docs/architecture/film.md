# Film

The film: timeline, keyframes, media and music, photos on the terrain, the automatic film and the overlay drawn over the picture.

## Film and timeline

- **Principle**: as in video editing software, "the GPX is the base": the continuous flyover of the first track carries the
  film; items placed on separate lanes are added to it. Increments: 1 pure model and engine (done); 2 timeline below
  the view (lanes, drag to move / stretch, inspector; done); 3 text lane drawn in the overlay (done);
  4 media lane (photos and videos done, with their sound: see "Video sound").
- **Model** (`src/film/model.ts`, `settings.film`: saved in the project document, undoable, validated by
  `isValidFilm` in `SETTING_CHECKS`; an old project receives `DEFAULT_FILM`):
  `opening` / `closing` `{ style: 'aucune' | 'descente' | 'saut' | 'situation' | 'balayage', durationS, transition?, dipS?,
  startHeight?, highlight? }` (0.5–30 s; default descente 6 s / 5 s; a shot switched to `situation` while it still has its
  default duration gets `SITUATION_DURATION_S`, 9 s, for its long dive (`updateShot`; saved films keep theirs); `transition` `'enchaine'` by default, `'coupe'`,
  `'fondu-noir'`, `'fondu-blanc'`, `dipS` 0.3–2 s, 1 s by default: optional, an old film stays continuous (a dip is centred on the cut and a pure function of the film time, so one longer than a very short shot simply extends past it);
  `startHeight` `'region'` (default) or `'pays'`, `highlight` (default off) and `regionId` (« Région », OSM area
  `relation/<id>` or `way/<id>`, absent = automatic) and `holdS` (« Maintien », 0–10 s, `SITUATION_HOLD_RANGE`,
  absent = 0) and its framing, `tiltDeg` (1–60°), `distanceKm` (5–400 km), `heading` (`'libre'` / `'boussole'`),
  `bearingDeg` (0–359°), `headroomPct` (0–30 %), all absent by default (`SituationFraming`), and `sun` (`'jour'` / `'survol'` /
  `'accelere'`) for any shot but `aucune`, with `sunHours` (« Heures de soleil », 1–12 h, `SHOT_SUN_HOURS_RANGE`, absent = `SHOT_SUN_HOURS` = 4 h) for « Accéléré »; absent: « Plein jour » for `situation` (« Accéléré » with an old `moveSun`),
  « Heure du survol » for the other styles,
  see below);
  `autoStops` (generated stops; off in `DEFAULT_FILM`: « Arrêts automatiques » is a choice of the user) and `autoStopsPlaces?` (absent: no; the generated stops also come at places the track goes through, see "Automatic assembly");
  `stops[]` `{ id, atM, durationS (0.5–60 s), camera: 'film' | 'orbite' | 'large' | 'fixe' | 'panorama' | 'sommet', tiltDeg?, turnDeg?, fromDeg?, label?, source?: { kind, ref? } }`
  (`STOP_CAMERA_LABELS`: "Comme le film" (like the film), "Tour lent" (slow orbit), "Vue large" (wide view), "Fixe" (fixed), "Panorama 360°", "Vue du sommet" (view from the summit); `turnDeg` and `fromDeg`: how far around the last one looks and from which bearing, see `flyover-camera.md`);
  `markerKeys[]` `{ id, atM, kind, figure, imageId?, color?, figureColor?, size?, cut? }` (places along the film track where the marker changes its look:
  ball, figure or picture, with its own colours and size; anchored in metres like the camera keys, round dots on the « Marqueur » lane
  (`data-testid="timeline-key"`); added from the « Marqueur » section of the Trace tab with ◀ ◉ ▶, `addMarkerKeyHere`). `markerAt(film, settings.marker, atM, fadeM, imageOf)`, pure: the marker of the settings
  before the first key; around a key a smootherstep cross-fade of `fadeM = MARKER_FADE_S (0.8 s) × length / flightS`
  metres centred on the key, from the previous look (`cut`, « Transition » › « Coupe franche » in its inspector: no cross-fade, the new look from the key on); a key replaces kind, figure and picture, and `color` / `figureColor` ('' = the track's) / `size`
  where set (`withKey`; unset = the settings', same rules as `isValidMarker`, no version bump), while label, stick and animation stay those of
  the settings; a new key (`markerKeyLook`) copies the stored look of the key before it, else the settings' shape and figure with colours and size unset (they keep following the panel), so adding it changes nothing. The colours and size
  cross-fade through `markerAt` like the rest (`from` / `to` are full settings, two sprites); they enter the texture cache key through `leadMarkerColors`
  and the sprite scale, never the film time, so the export stays deterministic. The timeline dot takes the colour as `--key-color`
  (`figureColor` for a figurine), its title lists shape, colour and size. `FlyoverRig` draws the new look over the old one on a second sprite
  (`flyover-marker-from`) until the fade ends; the export uses the same rig and a stop holds the look.
  `markerKeysMoveWithTime` feeds the held-frame test. Picture of a key: `imageId` in the project media table (128 px
  PNG, kept by `usedMedia`); no id = the picture of the Trace panel. `withFilmDefaults` gives `[]` (no version bump); not
  kept by « Un film par trace »;
  `paramKeys[]` `{ id, atM, param, value, ease? }` (a film-wide setting pinned along the first track in metres,
  like the camera keys, so values hold during stops; `param`: `speed` (×0.25–×4), `exposure` (±4 EV), `sunHour` (0–24 h
  solar), `saturation`, `contrast`, `warmth`, `vignette`, `vibrance`, `tint`, `shadows`, `highlights`, `labels` (0–1 opacity of the 3D labels, 1 without a key: read by `Labels`
  per frame, set from « Carte » › « Étiquettes 3D », hidden under 2 %), `weather` (0–1 share of the weather, 1 without a
  key: multiplies `weatherScene.strength` in `AtmosphereLayer`, the clouds' `densityScale` in `CloudsLayer` when they follow
  the weather (« Météo » mode), and the overlay's weather panel through `OverlayExtras.weatherOpacity`, structures included;
  its ◀ ◇ ▶ group sits in the Météo tab under « Météo de la sortie »; anchored in metres like the others, so the last key holds
  through the closing shot); `paramAt(film, base, param, atM)`, pure: base value without a
  key, first key's value before it, last key's after it, `keyEase` of the first key between two (its `ease`, as for the camera keys; geometric for the speed). Readers:
  `AtmosphereLayer` (exposure; sun hour: sun keys replace `sunFromTrack`, linear, no wrap past midnight),
  `useGradingEffect` (grading per frame; composer mounted when a grading key exists), the clock (speed keys become a
  `SpeedCurve` of `flightPacing`, multiplying the speed portions; with « Garder la durée » they only
  redistribute time; speed portions are not migrated). A function of the progress only, so the export stays
  deterministic and held frames need no change. Speed keys (◆) are on the « Vitesse » lane with a ◀ ◇ ▶ group in its
  header (◇ alone while the lane is empty and thin); every other parameter gets a lane of its own once keyed (`paramLanes`, labels `PARAM_LANE_LABELS`: « Exposition »,
  « Soleil », « Saturation », « Contraste », « Température », « Vignettage », « Étiquettes » (the opacity of the 3D labels, `labels`), « Météo » (`weather`); the lane disappears with its last key; ◆:
  click selects and goes there, drag moves, Delete removes). Their ◀ ◇ ▶ group (`PanelKeys`, `src/ui/KeyControls.tsx`) is
  under the slider in the left panels: exposure and sun hour in the Lumière tab (`SettingsPanel`), saturation, contrast,
  warmth and vignette in `GradingPanel`. ◇ = `addParamKeyHere(param)`: a key at the marker holding the value the film
  shows there (the setting without key, ×1 for speed), then the playhead is put exactly on it (`parkOnSelectedKey`); on a
  key it removes the key under the playhead (`toggleParamKeyHere`, `toggleMarkerKeyHere`, `toggleKeyframe`: the same button adds and removes). Once a
  parameter has keys its slider edits the key under the playhead and creates one on the first change (`useKeyedValue` in `scene/usePacing.ts`;
  `KeyControls.tsx`, `GradingSlider`). The camera follows the mouse: with the playhead on a camera key, orbiting or zooming writes the
  pose into it as it goes (`FlyoverRig.tsx`: listeners on the OrbitControls start / change / end, `beginGesture()` makes one undo step).
  The panels do the same: with the playhead on a camera key or on a marker key (`useKeyHere`), « Caméra » and « Marqueur »
  show the values of that key, and a change of a setting the key holds (`KEY_SETTINGS` in `cameraKeys.ts` and
  `markerKeys.ts`) goes to the key, the other settings to the film (`splitPatch` in `ui/keyPatch.ts`).
  The timeline's right-click menu (`onContentContextMenu` in `ui/timeline/contextMenu.ts`, `data-lane` on the lanes) acts at the film time of the click:
  on a block « Couper ici » and « Dupliquer » (a text or a photo: `splitFilmItem`, `duplicateFilmItem`), « Copier » (`copyBlocks`), « Zoomer sur ce bloc »,
  « Supprimer » and « Supprimer l'image clé » (the selected group); elsewhere (lanes, ruler) « Ajouter une image clé ici » (camera, parameter and
  marker lanes), « Ajouter un arrêt ici » (during the flyover), « Ajouter un texte ici », « Ajouter des photos ou des vidéos ici… » (the playhead goes
  there first), « Coller ici » (`pasteBlocks`) and the ends of the work area (`markIn`, `markOut`). The mouse over the lanes draws `HoverGuide`
  (film time, distance, elevation, the place passed; its own store, the timeline does not render as the mouse moves), and the ruler carries the
  places of `stopCandidates` at their film time (a press seeks there). Empty by default, `[]` for a film saved earlier, no version bump);
  `cameraKeys[]` `{ id, atM, distance, pitchDeg, headingOffsetDeg, aimRightM?, aimAheadM? }` (keyframes, « Images
  clés »: exact poses of the flight camera along the first track, not rounded; `CAMERA_KEY_RANGES` (distance ×0.01–×1000,
  pitch 0–90°, any view the orbit can take; heading ±180°), `isValidCameraKey`; empty by default, a film saved earlier
  receives `[]`, keys saved by « Garder ce cadrage ici » load unchanged);
  `speeds[]` `{ id, fromM, toM, factor (×0.25–×4) }` (sections of the first track, in meters, never overlapping,
  they may touch; `isValidSpeed`, empty by default, a film saved earlier receives `[]` through `withFilmDefaults`);
  `texts[]` `{ id, startS, durationS, text, subtitle?, anchor, size, color?, font?, animation?, stopId? }` (placement of the overlay text widget;
  own color, font and animation, otherwise those of the overlay) and
  `media[]` `{ id, startS, durationS, kind: 'image' | 'video', src, layout: 'plein-ecran' | 'carte', anchor, size, kenBurns,
  caption?, inS?, outS?, muted?, sync?, stopId? }` (`stopId` on a text or a media item: the stop it is attached to, see
  "Attached to a stop"; `isValidFilm` only requires a non-empty string, `withFilmDefaults` loads an item attached to a
  stop the film does not own (unknown id, generated stops, not a string) free, without rejecting the film; `src` = id of the image or video in the document's media table, see
  "Photos" and "Videos"; video: `inS` / `outS` = start and end of the clip in the file, default its start and end,
  `clipTimeS`; `muted` and `volume` (0–1, default 1): video sound, see "Video sound"; `sync` `{ startMs, offsetS, follow }`: video
  synced to the track, see "Video synced to the route"; `MEDIA_DEFAULTS`: full
  screen, Ken Burns, caption at the bottom left, size 1, also applied by `withFilmDefaults` to a media item saved without these
  fields), and `audio[]` `{ id, src, startS, durationS (0.5 s–1 h), inS, volume (0–1), fadeInS, fadeOutS (0–30 s) }`
  (music tracks, see "Music"; `src` = id of the sound file in the media table; `AUDIO_DEFAULTS`: volume 1, fades
  0.5 s / 2 s; `isValidAudio`; a film saved earlier receives `[]`), anchored in film time, and `duckMusic` ("Baisser la
  musique sous les vidéos" (lower the music under the videos), false by default and for a film saved earlier); `pois[]` `{ id, lon, lat, name }` (points
  of interest placed by hand, see "Points of interest"; a film saved earlier receives `[]`); `nights` `{ enabled, duskS, nightS, dawnS }`
  (« Jours et nuits », 0–20 s each, `NIGHT_PART_RANGE`; on, 3 / 2 / 3 s by default; off for a film saved earlier, so its
  timing stays); `junctions[]`, `junctionDefault` and `firstCard`, optional and absent from a film saved earlier: the
  junctions between the stages « À la suite » and their cards, and `stageDurations` (flight time in seconds, 5–600, by track id, of the stages that set one), see "Several tracks"; ids unique within the film
  (`stop-3`, `text-1`, `media-2`, `music-1`, `poi-2`, `nextFilmId`).
- **Automatic assembly** (`src/film/assemble.ts`): as long as `autoStops` is true, stops are generated on every computation
  (`autoStops`) at the highlights (`stopCandidates`: passes crossed and summits nearby among the landmarks shown; climb tops are no
  longer offered: stops come from the landmarks, the points of interest and the timeline; stops already written into a film,
  climb tops included, stay ordinary stops), id `auto-<meters>`, label ("Montée 1 · cat. 3 · 1 653 m", OSM name) and source;
  they follow OSM landmarks loaded afterwards: `AUTO_STOP_S` (4 s), `orbite` camera (they are all summits or passes).
  **Few and spread out**: at most `max(1, floor(flyoverDurationS / AUTO_STOP_GAP_S))` stops (`AUTO_STOP_GAP_S` = 15: 4 a minute) and
  no two closer than `max(film.autoStopGroupM ?? AUTO_STOP_GROUP_M (1 km), 15 s of film at the base speed = 15 × length /
  flyoverDurationS)`. They are chosen greedily, the most notable first (`Landmark.priority`, i.e. `landmarkPriority` and the
  user's « rank »; a record is 32, a crossed pass 40+): the `stopCandidates`, then the places of `autoStopsPlaces`. Hence
  `AssembleInput.durationS` (every caller passes it; changing the duration changes the stops). The film's own stops are never
  generated, counted nor capped. `alignRecordStops` (« Recalculer les records ») only adds the record stops `autoStops`
  gives, so a record the cap dropped is not brought back; the record stops already written stay.
  `materializeStops` writes the generated stops into the film (`autoStops: false`) on the first edit of a stop.
  **`autoStopsPlaces`** (« Aussi aux lieux traversés », timeline « Options du film », under « Arrêts automatiques », disabled while
  those are off; `setAutoStopsPlaces`) also offers, among the landmarks shown
  (so the kinds, place sizes, density and hidden ones of « Repères » apply), the places within 150 m and the huts, lakes,
  waterfalls and viewpoints within 300 m (`PLACE_STOP_MAX_M`), after the first tier and under the same cap and spacing, so a
  place never takes the slot of a pass, a summit or a record.
- **No slow-down or title at landmarks.** A film does not slow down or add a title card at landmarks by itself: the only
  things it does at a landmark are its stop (« Arrêt », generated by `autoStops` or added by hand) and the 3D labels. The former
  option « Ralentir et titrer aux repères » (`film.landmarkTitles`) was removed as redundant with the stops. **Old projects**: a
  project saved with the option keeps loading without warning; `withFilmDefaults` drops the `landmarkTitles` flag (like
  `epochs`) and the `auto-speed-<OSM id>` / `auto-text-<OSM id>` items it had written stay as ordinary speed sections and texts,
  editable and deletable. A new film has none.
- **Old projects**: `film.autoMode` (`'temps-forts'` or `'rythme'`, the pauses of the pacing) no longer exists:
  `MIGRATIONS[6]` turns the generated stops of a film saved before the timeline into none (see "Pacing") and
  `withFilmDefaults` drops the key, also for presets.
- **Presets**: only the film's opening and closing shots are saved; `stops`, `speeds`, `texts`, `media`,
  `audio` (and `autoStops`) belong to the track and remain those of the current project when applied (`presetSettings`, including for
  a preset saved with the whole film).
- **Film clock** (`src/film/clock.ts`, `buildFilmClock` / `filmClockFor`, `useFilmClock` hook in
  `src/scene/usePacing.ts`; in the same place `getFilmSource` outside React and
  `editFilm(edit, { stops, step })`: edit of the stores' film in one undo step, generated stops written first
  for a stop, selection of the block returned by the edit): film time (s at ×1 from the first frame) →
  `stateAt(t)` = `{ phase: 'opening' | 'flight' | 'stop' | 'closing', progress, flightTimeS, stop, localS, lengthS }`.
  [0, O) opening (progress 0), [O, O + F) flight, [O + F, total] closing (progress 1). The flight is `flightPacing`:
  film speed sections, film stops inserted with raised-cosine entry and
  exit (≤ 1.5 s), each with its own duration; `keepDuration` keeps F = `flyoverDurationS` (stops ≤ 50%, shortened
  proportionally; a sped-up section slows the rest down by as much; a stage « À la suite » with its own duration flies that long, see
  "Several tracks"). **Speed sections** (`flightPacing(…, speeds)`): the
  local speed is multiplied by m(x) = factor^w(x) over [fromM, toM], w rising from 0 to 1 as a raised
  cosine over `pacing.transitionS` ("Transitions", 0.5–4 s, default `SPEED_EASE_S` = 1.5 s; the same length bounds the
  ease into and out of pauses and stops) at base speed, inside the section (at most half of it), and
  falling back the same way at its end: never a speed jump; 32 grid steps per transition, inverse always exact.
  Combined with stops (a stop inside a section remains a stop). The clock
  places them in film time (`clock.speeds`: `startS` / `endS` = marker passing the edges). A stop's window
  (entry, hold, exit) is the `stop` phase. `timeAtProgress(0)` = start of the flight (after the opening), `timeAtProgress(1)` =
  end of the film; starting playback from the beginning or the end without a film time starts from the first frame (`setPlaying` sets
  `timeS = 0`), opening included. Without opening or closing and without edits, the clock replays the flight pacing with the generated stops exactly
  (equivalence tests).
- **Camera** (`src/flyover/filmCamera.ts`, pure): overview = center of the track's box in the local frame at ground level,
  distance 1.6 × diagonal (terrain included, × height / width for a frame taller than wide: 9:16 keeps the whole
  track), 40° above the horizon, on the side the flight camera looks from at the cut (no turn during the transition).
  Transition: interpolated target, tilt and heading interpolated apart (`blendDirections`: the heading the short way round, never through the zenith), geometric distance, smootherstep, 80 m above the ground;
  in between (not at the wide view nor at the flight view, eased in over the first and last 10% of the blend) the camera is
  also raised (`shotLift`, pure: sampled terrain only, so preview and export agree) to a glide slope of
  `SHOT_GLIDE_DEG` = 15° over the flight camera (no dive far from the start of the track), to `SHOT_CLEARANCE_SHARE` = 8% of its
  distance (at least 80 m) above the ground under it, and so that the line to the aim clears the relief (16 samples up to 90%
  of the way, the clearance tapering to 20 m): the straight blend knows nothing of the ridges between the two views.
  Its aim's height is blended as straight (from the region's ground 40 km away to the track's, say), so the aim can pass
  hundreds of metres inside a slope: the line ends on the ground above the aim, never inside it (the camera rode 10× that
  depth, a 500 m jump up and back down in half a second, Ariège opening at 5.7 s), and like the flight's sight line
  (`LINE_OF_SIGHT_FINE_GAIN`) the samples whose lift passes 3× the ground under them ease out up to 6×. Test: a ridge
  under the aim's way, every style, 30 i/s, the change of motion from one frame to the next under 0.005 of the
  distance (0.11 before);
  `descente` over the whole shot duration, `saut` holds the overview then moves in 0.6 s. `balayage`: the
  overview turns by `SWEEP_DEG` = 75° around its target (`turnedView`, `sweepRad`) during the first 60% of the opening
  shot and ends on the flight side, then glides like `descente` (closing: the reverse). `situation` ("Depuis la
  région" (from the region), establishing shot): like `descente`, but from (or, when closing, to) the region view
  (`regionView`): same side as the overview, 65° above the horizon, distance `regionDistanceM` =
  8 × diagonal clamped to 55–165 km for the "Région" start height (`startHeight: 'region'`), × 2.5 for "Pays"
  (country), × height / width in portrait. With `highlight` and a region found, the view aims at the centre of the
  region's box and its distance fits that box in the frame (margin 1.15) instead. Bounded so that the farthest corner
  of the frame (`groundReach`, flat ground, the film's vertical field of view, 50° by default) stays within 400 km of the track's box
  (`REGION_REACH_M`; the terrain area of a film with a region view reaches 500 km, `REGION_AREA_MARGIN_M`), never
  closer than the overview. A single move (geometric distance, smootherstep), which passes the overview distance on the way
  without stopping there: no jerk, never backing up. **Hold and push-in** (in the inspector: « Maintien »,
  then « Plongée » at the opening, « Remontée » then « Maintien » at the closing): `holdS` of the shot's `durationS`
  is spent still on the region view (`situationTiming`: hold + move = duration, so the clock and the timeline keep
  reading `durationS`; a move made longer than 30 s in all shortens the hold), the smootherstep move takes the rest
  (`shotBlend(…, holdS)`). Without a hold (every film saved before), the move takes the whole shot: exactly the
  curve of before. **Framing** (« Cadrage », `regionView(…, { framing })`, pure): « Inclinaison » `tiltDeg` from the
  vertical (default 25°, `SITUATION_TILT_DEFAULT_DEG`, = `REGION_PITCH_DEG` 65° above the horizon); « Distance »
  `distanceKm` used as is instead of the automatic distance (« Auto » at the left of the slider; no « Pays » or
  portrait factor, « Hauteur » hidden), still within the reach of the terrain for that tilt and never nearer
  than the overview; « Cap » « Libre » (the overview's side, as before) or « Boussole » (looking toward
  `bearingDeg`, « Orientation », 0° = north up: camera on the opposite side of the target); « Marge haute »
  (`headroomPct`): view and target moved up along the frame's vertical by 2 · h · distance · tan(25°), so the
  target sits h of the frame height below the middle. « Capturer la vue actuelle »: `FlyoverRig` registers
  (`registerFramingCapture`, `src/osm/region.ts`, so the UI does not import three.js) a reader of its camera around
  `situationTarget` (region centre when the shot highlights and it is loaded, else the track's), and
  `situationFramingOf` turns it into tilt, distance and bearing, rounded and clamped (heading set to « Boussole »).
  A compass bearing opposite to the flight's direction turns the camera round all along the push-in, its tilt easing
  from one view's to the other's (`blendDirections`, as for every shot; a 3D direction blended with nlerp
  would go through the zenith there: a nose-down dive spinning 145° in half a second). **Sun of the shot** (« Soleil », `shotSunOf`, every style but « Aucune », opening and closing): « Plein jour » (default
  of a `situation` shot) lights the wide view (overview or region view) at
  `SHOT_DAYLIGHT_HOUR` (13 h solar) on the day of the outing and eases to the flight's sun with the same curve as
  below, so a dawn or evening outing does not open on a dark region; « Heure du survol » keeps the flight's sun (default
  of the other styles, so a track ending at night still closes in the dark unless « Plein jour » is chosen);
  « Accéléré » is a time lapse
  of `shotSunHoursOf(shot)` (`sunHours`, 4 h by default; it was a fixed 2 h before, too short to see the shadows move) of the day over the whole shot, added to the sun date of the frame
  (`shotSunShiftMs`; both through `shotSunDate` in `src/flyover/sun.ts`, applied by `AtmosphereLayer`, so the clouds and the
  weather under the marker follow it): opening −H · (1 − u)², closing +H · u² (H = the shot's hours, u = share of the shot). Chosen as
  the simplest that joins the flight: the shot ends (starts) exactly at the flight's own sun, with the sun slowing to
  a stop there, so no jump of light or of shadow speed at the boundary; the shadows sweep the relief seen from above.
  No setting of its own (hours, direction): a start before dawn simply rises the sun. A pure function of the film
  time: preview and export light the same frames. Only with the atmosphere (the fixed lights have no sun date). The camera far plane (5,000 km) limits nothing; seen from above,
  the engine picks coarse tiles (loading in time: the manual checks of `docs/handbook/index.html`). **Region highlight** ("Mettre en avant la
  région" (highlight the region) in the shot inspector, under "Hauteur de départ" (start height), "Hauteur de fin" for
  the closing; `highlight`, off by default: no Overpass request and an unchanged framing for every film saved before,
  the user opts in): while the opening or the closing highlights it (`highlightsRegion`), `RegionHighlight` calls
  `syncRegion` with the first track's box and the place chosen (`src/osm/region.ts`). The region comes from Nominatim
  (`src/osm/nominatim.ts`), in about a second: `regionId` of the first shot that highlights (`filmRegionId`;
  `setFilmPlace` writes both shots: one place per film, one region in the store) while it contains the track
  (`regionOutline`), else the automatic choice (`automaticRegion`, `autoId`): the smallest administrative area around
  the centre of the box that contains the box and is at least 5 times larger, a county (département) then a state
  (région), one request each. The server sends the outline already simplified; it is capped at 2,000 points and
  cached like the landmarks. When Nominatim fails, Overpass gives the same region (`overpassRegion`: `chooseRegion`
  among the areas, then the full geometry of the chosen one, rings stitched with `stitchRings`). The places offered
  in « Région » still come from Overpass, in one `is_in` request (admin levels 4 to 6, `boundary=national_park` /
  `protected_area`, `leisure=nature_reserve`, `place=island`, `natural=mountain_range`, relations and closed ways;
  those containing the whole box, smallest first: `containingRegions`, store `candidates`): they are published when
  that query answers and never hold the region back. The Overpass queries of the region are `urgent`: they go before
  the ones still waiting (never before the one on the wire); `FlyoverRig` and the export frame it
  (`useRegionStore.frame`), and the camera is placed again when it arrives, except during a video export: the export
  holds the region it started with (`holdRegion`, none if it was still loading) and an answer arriving meanwhile is
  applied at its end, so neither the framing nor the highlight changes mid-film. No boundary, offline or a failed query
  (`status` `'none'` / `'error'`, said in the inspector's hint, « Réessayer » after an error: `retryRegion`): no
  highlight and the framing of the track, nothing in the console. Drawing (`src/scene/RegionHighlight.tsx`, geometry in `regionMesh.ts`, pure): the outside darkened
  (ink at 55 %) by one mesh, a box `REGION_AREA_MARGIN_M` around the region with the outer rings cut out and the
  enclaves filled (even-odd by ring depth, earcut on an equirectangular plane); the border as two `LineSegments2`
  sharing one geometry, a 16 px white glow (`createGlowMaterial`, max blending) and a 2 px white line; a dot in the track's colour
  at the centre of the track's box, with the beacon: a ring in the same colour (white edge) that leaves the dot every `BEACON_PERIOD_S` (1.2 s) from 20 to 140 px and fades (`beaconPulse(timeS)`, pure, from the film time alone: preview and export agree; it shows with the highlight, so during the hold and fades with it, at the opening and the closing); the name (OSM `name`, bilingual names kept) at
  `labelPoint`, the cell of a 32 × 32 grid inside the region farthest from its border and from the dot, slightly
  pulled to the middle. The border points, the dot and the name are draped like the track (re-drape debounced, flushed
  by the export); everything skips the depth test (seen from almost straight above, the long triangles of the mask
  cannot be occluded correctly anyway), drawn after the terrain and the track line, under the marker
  and the labels. Unlit colours divided by the exposure. Opacity `regionHighlightOpacity(clock, timeS)`, pure: from the
  share of the region view in the shot (1 − `shotWeight` at the opening, `shotWeight` at the closing), smootherstep
  between 0.55 and 0.85 (`REGION_HIGHLIGHT_FADE`): whole at the top and during the hold, gone a little before the
  middle of the dive, back as the closing climbs; held whole until the cut with "Coupe" or a fade. Shots always move with time
  (`filmViewMovesWithTime`), so the export draws every frame of it; hidden on the poster's overview still. OpenStreetMap
  is credited while a region is loaded (status bar, burned-in credits). Stop camera: `film`, the
  flight camera continues (the marker holds, so does the camera, except the orbit and cinematic styles, which keep their motion);
  `orbite`, rotation around the marker of 6°/s × duration (≤ 120°) out and back; `large`, distance × 2.5 and pitch + 20°
  in the middle of the window, out and back (`widenedCamera`); both follow the bump (1 − cos 2πx) / 2 of the window
  (`stopBump`), zero and still at its edges; `fixe`, the framing holds, including the motion of the orbit and
  cinematic styles: their time glides toward the middle of the window during the entry, stays there during the hold, comes back during
  the exit (`heldMotionTimeS`, smootherstep, never backward, no jump); `sommet`, the view from the summit: see
  "View from the summit" in `flyover-camera.md`. The orbit and cinematic styles follow the
  flight time (`flightTimeS`), so they start where the opening hands them over.
  **Keyframes** (`keyPoseAt`, `keyView`, pure): a keyframe is the pose of the camera around the film's aim point at its
  place (`flight.target`: time smoothing of the aim included), not camera settings: distance × `autoDistanceM`, pitch
  above the horizon, heading from `keyReferenceAt` (the direction of travel over the default turn window, averaged over
  four of them, ; between and around the keys of a film flown fast the film averages it over `KEY_REFERENCE_SMOOTHING_S` of film time
  instead and turns it back to the plain one at each key, see (6) above: the track and the duration set it, so a key keeps
  its pose when the camera settings change), aim point shifted by
  `aimRightM` / `aimAheadM` (a panned view). `keyView` places it with no style, time smoothing, pitch clamp or ground
  clearance, so the film shows the very view that was taken; a « Vue large » or « Tour lent » stop widens or turns it
  like the film's camera. Capture (`keyFramingAt` → `keyFramingFrom`, the inverse): the aim point is taken on the line
  of sight at the height of the film's aim point, so a panned or refitted orbit keeps its look; a stop's widening and
  orbit at that time are taken out. `computeFilmView` blends the flight camera into `keyView` (`blendViews`): between
  two keys weight 1, the pose from one to the other over distance by the curve of the first one (`keyEase` of its
  `ease`, « Interpolation » in its inspector, disabled on the last key: `KEY_EASES`, smootherstep when absent; linear in distance and pitch, heading
  the shortest way, aim shift linear: `keyedCamera` gives the same blend of the first three for « Cadrer la caméra
  pendant cet élément »), raised above the ground (`keepAboveGround`) by a share 4u(1 − u) that is 0 at the keys and
  while a 'fixe' key holds its view (`keyFreedom`); before
  the first and after the last, that key's pose with a weight easing in and out over `cameraKeyEaseM` (3 s of flight at
  base speed, `CAMERA_KEY_EASE_S`); elsewhere the film's camera. Field of view: the film's (`CAMERA_FOV_DEG`). At the key's
  film time (`clock.cameraKeys[].timeS`) the view equals the capture (tests: under 1 cm and 0.01° with a cinematic
  style, time smoothing and relief; e2e `image-cle`: orbit, « Ajouter une image clé », away and back with « Image clé
  précédente », Alt+← / Alt+→ and a click on the ◆, within 5 cm and 0.1°). A function of progress alone between stops. Style `free` (« Libre », `freeView`): no flight camera at all
  (no stops, smoothing or style motion); each key is placed around its own place on the track (`freeKeyBase`: the marker
  and the direction of travel at `atM`, also used by `keyFramingAt`), so its pose is fixed in the scene; the first key's
  pose up to it, the last one's after it, `keyEase` from one to the next over the film time (`timeS` of the keys: it keeps gliding through a stop,
  so `filmViewMovesWithTime` is true for `free`; raised by 4u(1 − u) like above); without
  keys, `overviewView` seen along the start's direction of travel, fixed for the whole film.
  The marker stays on the track (`view.marker`); the target is the flight's aim point (smoothed ground height
  above the marker) during the flight.
- **Shot transitions** (`transition` of the opening, at its end, and of the closing, at its start; "Transition" in the
  shot inspector): "Enchaîné" (continuous) = the continuous move above. "Coupe" (cut), "Fondu au noir" (fade to
  black), "Fondu au blanc" (fade to white): the shot holds its wide view (overview, or region view) and the camera cuts
  at the boundary with the flight (`shotWeight`: weight 0 during the whole opening, 1 during the whole closing; the
  style only chooses the wide view). A fade adds a full-frame black or white layer (`transitionDipAt`, `dipAlpha`,
  pure) centred on the cut, `dipS` long (half in the shot, half in the flight), smootherstep opacity from 0 at the
  edge to 1 at the cut: the camera jumps during the darkest frame, one render per frame. No true cross-dissolve
  between two 3D views (two renders per frame). No transition of their own for stops: their camera leaves the flight
  view and comes back to it (`stopBump`), there is no other view to cut to.
- **Preview and export**: `FlyoverRig` and `ExportController` call the same `computeFilmView` with the same clock (the
  width / height ratio comes from the render size, the video size during the export). The camera is repositioned while paused
  and an export frame is recomputed when the progress changes **or** when the time changes while the view depends on it
  (`filmViewMovesWithTime`: opening and closing shots, orbit or wide-view stops, orbit and cinematic styles, at the current
  or previous frame). The export panel reads the duration and `progressAtTime` from the same clock (`useFilmClock`).
- **Film time preserved**: when the clock changes (film edit, duration, pacing), `FlyoverRig` keeps `playback.timeS`
  and derives the progress from it: an edit while paused does not make the playhead jump.
- **Timeline** (`src/ui/Timeline.tsx`, pure logic in `src/film/timeline.ts`, inspector `src/ui/FilmInspector.tsx`):
  strip below the 3D view (the stage above, the view shrinks accordingly; ~150 px, collapsible lanes). Bar, a single
  control style (Lucide icon buttons, `Tip` tooltip with the shortcut from the registry, short label hidden at
  1280 px): play, ■ (pause and back to the first frame), time `m:ss,d / m:ss`, distance / elevation / time at the
  marker, speaker (mutes or unmutes the preview sound, music and videos, `useMusicPreview`, shown when the film has
  music or a video with sound; neither saved nor undoable, the export keeps the sound), playback speed,
  zoom (− / logarithmic slider / + / "Ajuster" (fit) = the whole film), magnet, "Options" menu ("Ajouter une musique…" (add music), see
  "Music"; "Arrêts automatiques" (automatic stops) checkbox, `setAutoStops`:
  checked, `autoStops` + `'temps-forts'`, own stops cleared; unchecked, generated stops written; "modifié" /
  ↺ "modifié" button for the film, `ModifiedMarker keys={['film']}`; a dot on the button when the film departs from the default; it
  closes with Esc, a click outside or Tab), collapse.
  Ruler (`rulerTicks`, step from 1 s to 1 h depending on the zoom, ≥ 76 px): click-drag to seek, **opening and closing
  included** (`setProgress(clock.progressAtTime(t), t)`, end of film = progress 1 without a time); it is also a keyboard
  slider (arrows ±1 s, Shift ±5 s, Page ±10 s, Home / End). The keys are set where they live. Camera keys: the ◀ ◇ ▶ group (`KeyGroup`,
  `src/ui/KeyControls.tsx`: previous key / add or remove at the playhead / next key; Alt+← / Alt+→ unchanged) sits under the label
  of the « Plans » lane header; on a portrait phone (centred timeline, no lane headers) it is in the « Images clés » sheet of the
  transport row; with a mouse its ◀ and ▶ show while the pointer is over the lane head or the focus is in it (`lane-keys`). Look
  (phone and computer alike): the lanes share one ground with a hairline between them, blocks are clips (`BLOCK`: they fill the lane, 4 px corners, a flat fill `--clip-bg` and a 3 px edge on the left set by their kind, a fade at the end of a name that does not fit, a 2 px accent ring and a handle at each end when selected), a tick of
  the ruler is its time and a short mark at the bottom, the playhead a white line with a round cap in the accent (the colours are
  the app's tokens, the accent the one chosen in « Réglages »). Lanes: « Plans », « Vitesse », one lane per keyed parameter, « Marqueur » (only with marker keys),
  « Textes », « Médias », « Musique » (the stops are blocks of « Plans », over its flight bar; the nights have « Nuits » under it); « Textes » also carries the opening title and the closing card (see below); there is no « Réglages » lane and the bar has no « Ajouter un réglage » or
  « Ajouter un changement de marqueur » button. `seekKeyframe` puts the film time exactly on the key
  (`adjacentKey`, one under the playhead skipped) and moves the inspector to it when it showed a keyframe. Lanes "Plans" (shots; opening, flyover with profile, closing;
  "aucune" (none) = selectable dotted stub; the stops (window of each stop, entry and exit included; dotted while they are
  generated) and the nights are blocks over the flyover bar (`holdBlocks`), each shown once; keyframes are small diamonds (◆; a square, `KEY_SQUARE`, for a 'fixe' one; the name of a key says its type when it is not the default) where the marker passes,
  selectable, focusable and draggable; a click without dragging (a tap on a phone) also seeks to it), "Textes" (texts), "Médias" (media; photos and videos, with their thumbnail; a
  video also carries a small camera icon). "Vitesse" (speed) lane under "Plans": one block per section, from its entry to
  its exit in film time, label "×2" (solid frame if sped up, dotted if slowed down); the « + » of its header
  (`addSpeed`: ×2 over 1 km from the marker, shortened or moved forward to stay on the track and outside the other
  sections; message if the marker is already in a section or if there are not 50 m free). "Musique" (music) lane under
  "Médias": one block per music track, file name, note icon and waveform (`waveformPath`, the part of the file
  played, as a symmetric band, scaled to the loudest passage).
  **Adding**: the header of each lane that takes an item has a « + » (`LaneAdd`) that adds it at the playhead: « Plans » opens
  the stops menu (`holdItems`: a stop at the marker, S, then **every** highlight of `stopCandidates`; the ones that already have a
  stop are ticked and picking one selects that stop and moves the playhead to it, the others get a stop named after them),
  « Vitesse » a speed section, « Textes » a text (T), « Médias » the file picker, « Musique » the music picker. The phone's
  « Ajouter » menu lists the same items. **Empty lanes** (`emptyLanes`: no speed section nor speed key, no text nor card, no media,
  no music): a strip of `EMPTY_HEIGHT` with the name and the « + » on the computer (no fold nor lock button, no keys group
  under « Vitesse » until it holds something), not drawn on a portrait phone.
- **Gestures** (`dragFilm`, pure): dragging a stop moves it along the track — the start of its hold follows the pointer,
  position found by bisection on the clock (`stopPositionAt`, 32 steps); its right edge lengthens it (proportionally to the
  `keepDuration` cap); a text or a photo moves or stretches by either edge; the inner edge of the opening changes its duration; the inner edge of the
  closing is a roll edit (`rollClosing`): the end of the film stays, the closing starts at the pointer and the flight
  duration (`flyoverDurationS`, one undo step with the film) takes the difference; the left edge of a video also moves its start in the file (`inS`, never before the
  start of the file: the frames stay in place); a music track moves, its right edge never goes past the end of the
  file (`DragContext.audioFileS`), its left edge moves its start in the file like a video; a speed section moves (length in meters kept) or
  stretches by either edge, the held edge follows the pointer in film time, position found in meters by bisection
  on the clock of the edited section (`DragContext.clockOfSpeeds`, like a stop), never on its neighbors, 50 m at
  least (`MIN_SPEED_SPAN_M`), to the meter; a framing moves: its place is that of the marker at the target time
  (`clock.progressAtTime`, to the meter). The **magnet**: `snapTargets` returns named targets (`SnapTarget` `{ timeS, label, kind }`:
  start and end of the film, edges and centres of shots, stops, speed portions, texts, photos, music, junctions and the
  cards, the camera, parameter and marker keys, highlights, ruler ticks, playhead; the dragged item left out); `snapTime`
  catches the nearest within 8 px and lets go beyond 14 px (hysteresis: `SnapState.held`, the targets caught by the previous pointer move),
  `hits` being every target at the time it lands on; `snapper(ctx)` is the `snap` of a gesture and records the hits in
  `ctx.snapState`, which the component draws as an alignment guide (a line across the lanes and the
  names of the targets, `data-testid="timeline-guide-tag"`). A moved stop snaps to highlights in meters (`snapValue`). The magnet button of the bar
  (`Preferences.timelineMagnet`, per device, on by default) turns it off, Alt inverts it while dragging. Values
  bounded to the model ranges, rounded to the hundredth of a second (moved stop: to the meter). A press without moving
  3 px only selects. On a block that moves, an edge grip only takes a press in the outer third of its side
  (`pressedGrip`): a narrow block (a 4 s stop on a phone) is moved, not stretched, although the 16 px touch grips or
  the browser's touch adjustment reach its middle. The gesture is shown on the timeline only (local draft) and committed on release in **one
  undo step** (`history.transaction`); the scale stays that of the committed film during the gesture. Keyboard on a block:
  arrows ±1 s (Shift ±0.1 s, steps merged like a slider), Delete / Backspace deletes (a shot becomes 'aucune'),
  Esc deselects; Space starts / stops playback outside fields and buttons. Ctrl+wheel zooms around the pointer
  (`zoomAt`, ×1 to ×50), − / + buttons and slider around the playhead, "Ajuster" goes back to ×1; native horizontal
  scrolling. **Auto-scroll**: zoomed, a drag (a block already moved past the threshold, or the ruler) within 48 px of
  an edge scrolls the lanes (`edgeScrollSpeed`, pure: linear up to 900 px/s at the edge and beyond), a
  `requestAnimationFrame` loop that replays the gesture at the same pointer (the gesture's offset counts the scroll
  since the press, sub-pixel remainder carried over), stopped on release or cancel; a mere press near the edge does not scroll.
- **Attached to a stop** (`stopId`, pure in `timeline.ts`): `attachToStop` attaches a text or a video (moved to the start
  of the stop's hold, duration kept) or a photo (fitted to the hold: shown while the marker holds), or frees it (time
  kept). `followStops(before, after, clockOf, clockBefore?)` runs on every edit of the film (`editFilm`, the timeline's
  `commit` and `change`, the draft of a gesture) and on
  the flyover duration and pacing (`setFlightTiming`: the setting and the film in one change, `clockBefore` = the clock
  before it; their "Par défaut": `followFlightTiming` inside the `resetSettings` step) and when the first track's
  landmarks are published again (`followLandmarks` from the `LandmarkPanel` effect, `clockBefore` = the clock with the
  landmarks published before, since the stops generated at landmarks move the film time; not an undo step, landmarks are not an edit):
  an item the edit did not move itself keeps its offset to the start of the hold (an
  item fitted to the hold stays fitted, stretched with the stop) when the stop moves in film time (drag, position,
  duration, other stop, speed portions, shots); an item whose stop is no longer one of the film's own stops (deleted,
  "Arrêts automatiques" checked again) becomes free where it is; moving the attached item changes its offset.
  A **free** text or medium (no `stopId`) the edit did not touch keeps its place on the route through the same
  calls (`routeTime(t, from, to)`): in the opening it keeps its time from the start of the film, in the closing its time
  from the end of the flight, in a stop or junction hold (same id) its offset to the start of the hold, elsewhere it is at
  the film time where the marker reaches the position it had (`progressAtTime` of the old clock, `timeAtProgress` of the
  new); its duration is unchanged. So a slowed or sped-up portion, a stop, a shot or the flyover duration moves what was
  placed after it with the place it illustrated. The music (`audio`) is not tied to a place and keeps its film seconds,
  and so does everything when the stages are put in another order (the cuts of the two clocks differ). The speed keys
  (`paramKeys` of `speed`) count as a change of the film in time.
  Inspector: "Attaché à : Aucun arrêt / <arrêt>" (attached to: no stop / a stop) for a text, a photo or a video
  (attaching to a generated stop writes the stops out first; one undo step); T with a stop selected adds the text
  attached to it (`addText(film, startS, stop)`, same undo step). Landmarks and stops: the generated stops
  follow the landmarks but carry nothing; written out, a stop keeps its meters and only its film time moves with the
  stops and speed portions before it. Landmarks are not saved but fetched again: the first ones published for a track (project opened, track
  imported) move nothing, the film was saved with the times they gave.
- **Selection**: `filmSelection` in the store (added at the end of the state, neither saved nor undoable), set by a press or
  focus on a block and by additions (`editFilm` selects the new block), cleared by Esc, closing
  the inspector, a deletion, or when the block no longer exists (undo, other track, generated stops moved:
  `hasFilmItem`, `Timeline` effect).
- **Several keys** (`filmKeys` in the store, next to `filmSelection`, neither saved nor undoable): the camera, parameter and marker keys can be
  selected together. Ctrl (Cmd) + drag from the background of the lanes draws a rectangle (gesture `marquee`, in the content's coordinates so that
  it survives the scroll and the edge auto-scroll; the keys it touches are read from their elements, `data-item`, and shown pressed while it is
  drawn) and selects them on release; the first one takes the focus. Ctrl + click on a key (Ctrl + Enter or Space on a focused key) adds it or
  removes it. `setFilmKeys(ids)` keeps the group at two keys or more; one key is the block selected on its own (`filmSelection`, the inspector),
  none clears both, and `setFilmSelection` replaces any group. A plain drag on the background still moves the playhead (the rectangle needs Ctrl:
  there is none on a touch screen, whose drag is the playhead's or the scroll's). Pressing a key of the group drags them all (`dragKeys`, pure:
  the key under the pointer is snapped like a key alone, with the keys that move left out of the magnet's targets, `snapTargets(…, except)` takes
  several ids; the others keep their gaps in film time; the shift is bounded so that the first and last key stay on the flight; each key goes
  through `updateCameraKey` / `updateParamKey` / `updateMarkerKey`), released without moving it selects that key alone and goes to it. A drag, the
  arrows (±1 s, Shift ±0.1 s) and Delete on a key of the group act on all of them, each in one undo step (`removeFilmItem` for each key inside a
  single `editFilm`). Esc clears the group (`App`'s Escape chain, like `filmSelection`); a key that goes away (undo) leaves it.
- **Timeline keys and navigation** (`src/ui/shortcuts.ts`, `ui/SeekShortcuts.tsx`, `film/timeline.ts`): K plays / pauses like Space;
  J / L step one frame of `settings.video.fps` back / forward (Shift: ten, `FRAME_LONG_STEP`; `seekTime`); Delete removes the
  selected block whatever the focus (until now only a focused block took it), Ctrl/Cmd+D duplicates a text or a photo just after
  it (`duplicateFilmItem`: own id, no stop, none for a clip synced with the track), X cuts a text or a photo in two at the
  playhead (`splitFilmItem`: pieces of at least `SPLIT_MIN_S` = 0.5 s; not videos nor music, whose place in the file would have to
  follow); the new item is selected. On a zoomed timeline the plain wheel scrolls sideways (Ctrl+wheel still zooms) and, while
  the film plays, the lanes page to keep the playhead in view (`followScroll`: it stays 10% of the view from the edges, paged
  back to a quarter of it).
- **Work area** (`src/film/workArea.ts`, `useAppStore.workArea`, `FlyoverRig`, ruler of the timeline: `ui/timeline/RulerMarks.tsx`): I / O set the in / out point at
  the playhead (`markIn`, `markOut`: the other end goes to the edge of the film when it would no longer be at least
  `WORK_AREA_MIN_S` = 0.5 s away), Shift+X clears it, either end of the band on the ruler is dragged (`dragWorkArea`, a `range`
  gesture). While the film plays, a step that crosses the out point comes back to the in point by as much as it went past
  (`loopTime`, applied in `FlyoverRig`'s frame loop after `clock.advance`; a playhead already past the out point plays on). Not
  part of the film: not saved, not an undo step, cleared with the tracks and when the project is reset, clamped to the film
  (`clampWorkArea`) when it gets shorter. The export still renders the whole film (a range export would need `fromS` / `toS` in the
  schedule, the request and the audio mix).
- **Foldable and lockable lanes** (`src/ui/laneState.ts`, `ui/timeline/LaneHeads.tsx`, `ui/timeline/laneBlocks.tsx`): every lane has an id (`stages`, `shots`, `param:<p>`,
  `marker`, `holds`, `texts`, `media`, `music`) and its head carries two buttons (they show on hover or focus, and always on touch
  or once used): fold (a strip `FOLDED_HEIGHT` = 16 px, the blocks `invisible`, still in the page: the e2e counts them by label)
  and lock (the lane dimmed). Both set `inert` on the lane (no focus, no pointer: a press falls through to the scrub, the
  right-click menu finds no block), through `laneProps(id)`. Kept per device in `localStorage` (`openflyover.lanes.v1`:
  `{ folded, locked }`, `parseLaneState` drops what is unreadable), not in the project, no undo step; not applied to the phone's
  centred timeline. A selected block of a locked lane stays selected: Delete / Ctrl+D act on the selection. The head column is
  wider (112 px, 128 on touch) and shows the full name in a tooltip; edges (`GRIP`) are 10 px wide and keys have an 8 px
  invisible margin (`before:`) for the mouse.
- **Timeline view helpers** (`film/timeline.ts`, `ui/timeline/useZoomScroll.ts`, « Réglages › Timeline »): **zoom to the selection** (button in the zoom
  group and the Z key, `zoomToSpan`): the selected block or key (its span read from where it is drawn, `spanOfItem`), else the work
  area, else the whole film, fills the view with 15 % of margin at each side (`ZOOM_SPAN_MARGIN`, at least `ZOOM_SPAN_MIN_S` =
  2 s), the zoom within `ZOOM_RANGE`, the stretch centred (the scroll is applied at once when the zoom does not change, else after the
  zoom through `pendingScrollRef`). **Timecode in frames** (`preferences.timelineFrames`, off by default): the bar shows `mm:ss:ff`
  at `settings.video.fps` (`formatFrameTimecode`) instead of seconds and tenths; the ruler keeps seconds. **Magnet by family**
  (`preferences.timelineSnap`: `SNAP_GROUPS` = the playhead, the blocks and keys (`edge`, `centre`, `end`), the ruler's marks, the
  junctions and highlights (`snapGroupOf`, `snapTargetsOn` in `dragContext`)): each can be turned off, Alt still inverts the magnet.
- **Filmstrip of a video clip** (`src/ui/Filmstrip.tsx`, `readFilmstrip` / `filmstripTimes` in `film/video.ts`): the block of a video on the
  « Médias » lane gets frames along its length behind its label (`count` tiles of 40 px: `filmstripCount` takes the largest of 2, 4, 8,
  12 that fits, none under 80 px; 64 px JPEG tiles at the middle of each equal part of the clip's `inS`–`outS`, `CanvasSink.canvasesAtTimestamps`
  of mediabunny). Read lazily and once per clip, stretch and count (a `WeakMap` per clip, kept for the session, never in the project), one
  clip at a time (a promise chain: the preview and the export decode too) and not while an export runs; a clip that cannot be read keeps
  its first-frame thumbnail only.
- **Blocks picked together, copied and rippled** (`film/timeline.ts`, `Timeline.tsx` and `ui/timeline/pointerGestures.ts`, `ui/SeekShortcuts.tsx`, `ui/blockClipboard.ts`): the texts, media and
  music (`timedBlockIds`, the items placed by film time) can be picked together with Ctrl / Cmd + click (`toggleBlock`; a group is only of blocks or only of
  keys: `filmKeys` holds either, `focusKey` keeps it when a block is focused), dragged by one of them (`dragBlocks`: the shift `dragFilm` gives the lead, magnet
  included, applied to all, none before the film's start), removed together (Delete anywhere, `removeFilmItem` for each, one undo step). **Ripple**
  (« décalage en chaîne »): Shift + Delete, or « Supprimer et fermer l'espace » in the right-click menu, removes blocks and moves what follows in each lane
  earlier by their length (`rippleRemove`; what is attached to a stop follows the stop, not this); Shift held while an edge is dragged moves the following
  blocks of the lane by as much as that end moved (`rippleDrag`, `rippleRef`). Ctrl / Cmd + C copies the picked blocks (`copyBlocks`: in memory for the session,
  `blockClipboard.ts`, not the system clipboard, so a text selected on the page still copies as before), Ctrl / Cmd + V pastes them with their gaps, the earliest at the playhead
  (`pasteBlocks`: own ids, attached to no stop, a medium whose file is gone and a clip synced with the track left out), the pasted ones left picked. Stops, speeds and
  keys are not copied or rippled (their place is by metres: a stop shifts the whole clock).
- **« Début du film »: the opening card, « Horizon » or « Relief »** (`overlay.title.opening`, `FILM_OPENINGS`, `OpeningChoice` in `src/ui/OpeningChoice.tsx`). Absent reads
  'carte', so new and saved films keep the card. The two others have a camera move of their own in place of the style of the opening shot, whose length and light they keep
  (`filmClockInputFor`); choosing one gives the shot at least `OPENING_STYLE_S` = 7 s, and every timing stretches with it.
  - **Files**: `src/flyover/openingStyle.ts` holds the moves, pure functions of the film time and of a plan. `src/scene/openingPlan.ts` makes the plan from the project
    and from elevation tiles of a fixed zoom, never from the tiles on screen, so the preview and the export agree. `src/scene/openingStore.ts` holds the plans.
    `src/scene/OpeningScene.tsx` draws the title and the map. The plan and the scene are loaded with the first film that uses them.
  - **'horizon'**: `findCrest` looks for a skyline ahead of the flight, about 12 km away, that is high and level under the title. The title (up to three lines, then smaller letters)
    stands just behind it and the relief hides it through the depth of the scene. No skyline at `LOWEST_CREST_DEG` or more above the camera: the country is too flat.
  - **'relief'**: the IGN map (`ign-plan`, already a source of the app) lies over the photo, north up. The terrain and what lies on it are scaled in height as a whole (`flatten`
    in `FlyoverRig.tsx`), so no tile is built again; `updateCameraState` takes that scale into account when it picks the tiles. The whole track must be in France (`mapCovers`).
  - **What would hide them** leaves and comes back at the end (`besideOpening`): clouds, haze, blur of the lens, names, photo pins, other racers and live widgets.
  - **When one cannot be played** (`playedOpening`: too flat, abroad, not loaded yet or not at all), the film plays its card and its opening shot, and the panel says why. An export
    waits for the plan of its own format (`openingReady`). A « Bilan » film keeps its high view.
- **« Fin du film »: the closing card or the profile** (`overlay.end.ending`, `FILM_ENDINGS`, `EndingChoice` in `src/ui/CardFields.tsx`): with 'profil' the line of the
  track leaves the relief and becomes the elevation profile. New films start on it; a project or a preset saved without the field reads 'carte' (`withOverlayDefaults`).
  - **When** (`src/flyover/profileEnding.ts`, pure): `FilmClock.profileEnding` is the one answer to "does it play, and when"; null (the card plays) without elevation
    (`hasProfile`) or with a closing shot under `PROFILE_CLOSING_MIN_S`. It takes the last 70 % of the closing shot, 6 s at most, and never lengthens the film: the camera
    flies its whole closing shot before it (`closingShotTime`), then stands still. Everything is a function of the film time, so the preview, a scrub and the export agree.
  - **The line** (`src/scene/ProfileLine.tsx`): one geometry of about `PROFILE_LINE_POINTS` points for all the stages. Each point goes from its place on the screen to its
    place on the profile (x = distance, y = altitude). Points sent straight there cross each other, so the line opens like a folding ruler (`openLine`): it rises with its shape
    kept, its small bends are pulled tight, and each piece turns little by little to its direction in the profile. The crossings the track has on the ground (laps, ski
    runs) come undone on the way. Nothing is built before the ending comes on screen.
  - **Height**: the profile is 4.5 times as wide as high in every format, flatter in a wide frame (22 % of its height at most). Its height stands for the climb of the outing,
    for no less than 100 m nor 1 % of the distance (`profileSpan`): a flat ride stays flat. The labels give the altitudes and the distance; there is no fixed exaggeration.
  - **Colours**: a plain line takes those of the steepness, up or down alike (`steepnessColors`, the greens to yellow of viridis), and the line gets `PROFILE_WIDER` wider; stages keep theirs, a line coloured by its
    data keeps its colours. The stages follow one another, with a tick at each junction.
  - **The relief** keeps `PROFILE_BACKDROP` of its light (`filmView.backdrop`): the exposure is lowered, or a veil is drawn when the atmosphere is off.
  - **The texts**: the overlay draws the title, the line and the figures of the card with the look of the style (`withProfileEnding`, `closingProfileBox` in
    `src/overlay/compose.ts`), and the sources along the bottom edge, for as long as with the card. The title, the figures and the area under the profile come in once the line is in place (`profileTextS`, `profileSettled`); the live widgets have then left (`liveBesideEnding`). The title always shows: hiding it belongs to the card. The block « Profil » of the timeline cannot be dragged: it follows the closing shot.
- **Opening title and closing card on the timeline** (`src/film/cards.ts`): « Textes » carries them while the card's own switch
  (`overlay.title.enabled` / `overlay.end.enabled`) is on, whatever `overlay.enabled` (which only shows the live widgets; the
  cards and the timeline texts are drawn with it off too, as plain cards since the style's structure goes with the live
  widgets; both off by default; project v5 switched off the cards of an overlay that was off) (fixed ids `card-title` and `card-end`, `cardShown`,
  `cardWindow`). They are blocks of the overlay settings, not film items: `overlay.title` / `overlay.end` stay the
  source of truth. Until a card is placed, its window is the one of earlier versions: the title block runs from film time 0 to
  `openingS + title.end × flightS`, the closing block from `openingS + end.start × flightS` to the last frame. The user then
  places it freely (there is no « Apparition » slider any more): dragging an edge or the whole block sets `title.window` /
  `end.window` (`CardWindow`: film seconds, `0 ≤ startS < endS ≤ CARD_WINDOW_MAX_S`, optional; `dragCard`: the edge that moves
  or, for `move`, the start with the length kept, snapped, inside the film and at least `CARD_MIN_S` = 0.5 s long, to a
  thousandth) and the card fades in and out inside it (`titleCardOpacityOf`, `endCardOpacityOf`; a closing window that ends
  with the film stays whole to the last frame; `creditsRollProgress` rolls inside the window). A window is read through `fitWindow(window, totalS)` (`overlay/settings.ts`, used by `cardWindow`,
  the two opacity functions and `creditsRollProgress`) because the film may not be the length it was placed in (flyover
  duration, a shot or a stop changed): `CardWindow.toEnd` (set by `dragCard` when an edge reaches the end of the film) keeps
  the length and glues the card to the end, any other window that would pass the end slides back to it, none is longer than
  the film. `end` and `start` stay valid
  and are read while no window exists, so earlier projects play as before. The « Ouverture » / « Clôture » shots of
  « Plans » are separate and no longer dragged by the card's body. Arrows move the whole block (Shift: 0.1 s),
  committed on release as one undo step through `setSetting('overlay', …)`. Arrows nudge the same edge (Shift: 0.1 s). Delete,
  or « Supprimer » in the inspector (and on the phone's block bar), switches the card off (`disableCard`: `enabled: false`,
  settings kept, one undo step, selection cleared); switching it on again from the panel brings the block back. Selection,
  focus and tap-to-select on the centred phone timeline are those of the other blocks.
- **Inspector** (`FilmInspector`, no props, in the right dock, sticky header and ✕ like the export drawer): shot
  (style, duration), stop (label, duration, "Caméra pendant l'arrêt" (camera during the stop) as a list with a help sentence, position and window),
  « Image clé » (distance, tilt, aim from the captured pose, sliders widened to show a value beyond the camera ranges, "À (km)" (at, km),
  `updateCameraKey`: keyframe ranges, aim brought back within ±180°, nothing rounded), speed (chips ×0.25 ×0.5 ×1.5
  ×2 ×3 ×4, "Réglage fin" (fine adjustment) in powers of 2, from / to in km bounded by `updateSpeed`, effect on the duration), text (text, subtitle, position,
  size, start, duration, attached to), photo (thumbnail, full-screen / card display, Ken Burns, caption, position, size, start, duration, attached to),
  video (the same without Ken Burns, plus "Début dans la vidéo" (start in the video), file length, "Son" (sound) block: "Son de la
  vidéo" (video sound) checkbox and volume in %, grayed out according to the flyover speed, and "Calage sur la trace" (sync to the track) when the filming time
  is known), music (file name, volume in %, fade-in and fade-out 0–10 s, start, duration, "Début dans le
  fichier" (start in the file), bounded by `updateMusic` to the file length, the film's "Baisser la musique sous les vidéos" checkbox,
  "Caler la durée du film sur la musique" (fit the film duration to the music)).
  Position: 3 × 3 grid (`radiogroup` of 9 `role="radio"`, roving focus, arrows that move and select,
  `nextGridIndex`, position label alongside). Changes go through `editFilm(…, { step: false })` (keystrokes
  merged into one step); editing a generated stop first writes all the stops.
- **On the track** (`src/scene/TrackPicker.tsx`, mounted in `FlyoverCanvas`): a click on the first track places the
  playhead at the target point (`setProgress(p, clock.timeAtProgress(p))`); a right-click opens "Ajouter un arrêt ici" (add a stop here) /
  "Ajouter un texte ici" (add a text here) / "Accélérer / ralentir ici" (speed up / slow down here; ×2 section from the point; inside a section, it
  selects it) (`TrackMenu`, a `Menu` of the primitives anchored at the pointer, `role="menu"`, arrows, Esc, click outside; each addition
  through `editFilm`: one undo step, block selected); hand cursor when hovering the track. Click = press and release of the
  same button within 4 px (an OrbitControls drag is not a click; the menu opens on release, not on
  `contextmenu`, which fires on press under Linux and macOS). Picking in screen space (`pickProjectedPath`, pure): 1,500
  points spread along the track, draped like the line (`trackHeightM`: loaded terrain, otherwise recorded elevation, the
  recorded one on a flight, × exaggeration + 3 m; recomputed at most once per second), projected by the camera, closest segment within 12 px,
  interpolated distance. Nothing during an export. Limit: a section hidden by the terrain can also be picked (the line
  shows it through the terrain). Right-clicking on the terrain, on the track or elsewhere adds "Point d'intérêt ici" (point of interest here; the only
  choice off the track): camera ray against the drawn tiles (`Raycaster` on the visible meshes of the engine
  group, only on right-click), target point on the track if no tile is there yet.
- **Texts in the film**: drawn by the overlay (see "Film overlay", film time and timeline
  texts), in the preview as in the export.
- **Photos**: "Média" (picker, several files, photos and videos) or files dropped on the
  timeline; the files are read one by one (`readMedia`: `readPhoto` or `readVideo`), added to the media table
  (`useMediaStore.add`, ids `photo-<n>` / `video-<n>`) then to the film at the playhead, one after another (`addMedia`: 5 s per
  photo), in one undo step; other files are ignored with a message. `readPhoto` reads the EXIF from the first 128 KB (`parseExif`, pure parser:
  GPS position, original time and its offset, otherwise GPS time in UTC, otherwise local time read in the
  browser's time zone, `photoTimeMs`), decodes the upright image (`createImageBitmap`, `imageOrientation: 'from-image'`),
  scales it down to 2,560 px at most as JPEG 0.85 and makes a 160 px thumbnail (JPEG 0.7). Suggested placement
  (`photoFilmTime`, pure): track point closest to the position (within 2 km; on an out-and-back, the
  recorded pass closest to the time, `nearestOnPath`), otherwise the point recorded at the photo's time (timestamped
  track, 15 min tolerance at the ends, `distanceAtTime`); film time = `clock.timeAtProgress(distance /
  length)`. The photos that have such a time are placed there at once, in an undo step of their own after the one that added them; the message (toast) says so and offers "Annuler" (guarded: only while nothing else changed). The others stay at the playhead.
- **Videos** (`src/film/video.ts`): MP4, WebM or QuickTime (`isMediaFile`: type `video/*`, or extension `.mp4`,
  `.m4v`, `.mov`, `.webm` without a type), of at most `MAX_VIDEO_BYTES` (50 MB), with a clear message beyond that: the file is kept
  as is (no cheap way to shrink it in the page) so the project stays a single file, on the web as on the
  desktop. `readVideo` opens the file with mediabunny, rejects a video without frames or that the browser cannot decode
  (`canDecode`, WebCodecs: the same decoder as the export), reads its display size and its length, makes the thumbnail
  of its first frame (160 px, JPEG 0.7). Added at its full length, 30 s at most (`NEW_VIDEO_MAX_S`), without Ken Burns; past
  the end of the file (stretched block), the last frame stays displayed, without sound. Preview (`getPreviewVideos`, in
  `OverlayCanvas`): one `HTMLVideoElement` per media item, muted except during playback at ×1 (see "Video sound") (object URL of the
  file; a MOV is passed as MP4), played along with playback (playback speed carried over, resynced beyond
  0.3 s of drift), paused and resynced to the film time when seeking (the last resynced frame, copied onto
  a canvas of at most 1,920 px, stays displayed during the next resync); videos not drawn by a frame
  are paused, those that leave the film are released; nothing during an export. Export: see "Video export".
- **Video synced to the route** ("vidéo embarquée synchronisée" (synced onboard video)): start time of the filming read when added
  (`readVideo`, stored in the media table: `recordedMs`, `recordedApprox`): date with time zone from Apple devices
  (`com.apple.quicktime.creationdate` in the mediabunny metadata, `quickTimeDateMs`), otherwise creation time from the movie
  header (`moov` › `mvhd`, seconds since 1904 in UTC, `mp4CreationTimeMs`: pure parser that only reads box
  headers, `moov` at the start or at the end; read as seconds since 1970 when an encoder got the epoch wrong; unset
  clock, before 2000, ignored), otherwise, flagged as approximate, the file's last-modified date minus its
  length (a camera writes the file until it stops); WebM: file date only. Clock offset
  `offsetS` (± 1 day, positive: the video was filmed later than the file says). `clipSyncOffsetS`: 0 when the
  video overlaps the recorded outing, otherwise the whole number of hours closest to 0 (up to 14) that makes it
  overlap (camera set to local time that writes it as UTC, the GoPro case), otherwise nothing. Placement
  (`syncClipPlacement`, pure): start = marker passing the point recorded at the start of the video
  (`distanceAtTime` → `clock.timeAtProgress`); a video started before the outing begins at the start of the flight, `inS` skips the
  earlier part; duration: when following the flyover, until passing the point recorded at its end (or the end of the outing), otherwise
  its length in the file from there, at most its current duration; nothing outside the outing or without times. Offered by the
  toast on addition ("Caler sur la trace" (sync to the track): a single undo
  step, clock at that moment) and by the inspector ("Calage sur la trace" block: filming time, approximate
  flag, "Caler" (sync) / "Recaler" (resync) button, "Décalage de l'horloge (s)" (clock offset) and "Suivre la vitesse du survol" (follow the flyover speed) checkbox, which
  resync immediately, `syncClip`; outside the outing, only `sync` is kept and a message says so). The placement is not
  redone automatically when the film changes (duration, stops): "Recaler". **Follow the flyover speed** (`sync.follow`): time
  in the file = instant recorded under the marker − (filming start + offset) (`clipTimeS(media, t,
  recordedMs)`, bounded to `inS` / `outS`), a pure function of progress: speed sections and opening /
  closing are followed; during a stop the progress does not move, **the frame stays frozen** (by choice: the frame always shows
  the marker's location); a pause recorded on the track (time passing without distance) is skipped. `recordedMs`
  comes from `recordedAtProgress(path, progress)` (`overlay/data.ts`, at the distance of `overlayFrameAt`), the same number for
  drawing (`drawOverlay`, from the frame) and for decoding in the export (`loadFrameMedia(time, progress)`, path of the
  first track kept per track): deterministic export. Preview: `clipRateAt` (file seconds per film second,
  difference over 0.25 s of film) × playback speed → `playbackRate` (rounded to the hundredth, at most ×16); resync
  beyond `FOLLOW_DRIFT_S` (0.2 s); below ×0.0625 (stop), the element is paused on the frame. Without times on the
  track, a following video plays like any other.
- **Music** (`src/film/audio.ts`): "Options" › "Ajouter une musique…" (platform layer picker, several
  files) or sound files dropped on the timeline (`isAudioFile`: known `audio/*` type, otherwise extension `.mp3`, `.m4a`,
  `.aac`, `.ogg`, `.oga`, `.opus`, `.wav`, `.flac`; a drop mixing sounds, photos and videos dispatches them). `readAudio` rejects
  files over `MAX_AUDIO_BYTES` (30 MB, with a message suggesting an MP3 or an M4A), decodes the file once
  (`OfflineAudioContext.decodeAudioData` at 22,050 Hz: checks that the browser can read it, gives its length) and derives the
  waveform from it (`computePeaks`: peak level of 10 slices per second, 4,000 at most, to the hundredth); the file is
  kept as is (`data:audio/mpeg|mp4|aac|ogg|wav|flac|webm`). Added in full (`addMusic`) after the end of the music tracks already
  there (at the start of the film when there is no music), in one undo step, block selected; the toast offers "Caler la durée du
  film" (fit the film duration). Volume (`musicEnvelope`, pure): 0 → volume during the fade-in, volume, → 0 during the fade-out,
  linear, shortened proportionally when they overlap, over the played duration (`musicLengthS`: never past the end
  of the file); same points for the preview (`musicGainAt`) and the export (gain automation). Several music tracks
  can overlap: they are mixed. Preview (`startMusicPreview`, started by `Timeline`, `createMusicPreview` tested
  on fake elements): one `HTMLAudioElement` per music track (object URL of the file, created as soon as it is in the film so
  that it loads), played during playback at the file time, at the playback speed, at the current volume, resynced
  beyond `MUSIC_DRIFT_S` (0.25 s) of drift when it has enough data; paused outside playback, outside its block and
  during an export (playback is stopped then); released when the music leaves the film. "Caler la durée du film sur la
  musique" (`fitFilmToMusic`): flyover duration (within 15 s – 10 min, to the hundredth) so that the film ends at the end of the
  last music track, found by the secant method on the film clock (`durationForFilmEnd`: stops, speed
  sections and shots included); one undo step, toast with the new duration or the bounds reached.
  **Beats** (`src/film/beats.ts`, pure and tested on click tracks at 90 / 120 / 150 BPM with noise, silence and
  noise alone): `detectBeats` on the sound already decoded by `readAudio` (22,050 Hz, channels mixed), once per file,
  kept in its media table entry (`beats`: `bpm`, `confidence`, `times` in file seconds to the millisecond,
  `downbeat`; validated by `isValidBeats`); a file read earlier is analyzed on demand (decoded again, entry
  completed, saved with the project). Onsets: rises (only) in the log intensity of the low band (first-order
  low-pass at 200 Hz) and of the rest, in frames of about 10 ms; tempo from 60 to 180 BPM by autocorrelation of this
  envelope, weighted toward 120 BPM (one octave of standard deviation: separates a tempo from its half or its double),
  interpolated between two frames; confidence = autocorrelation normalized at the tempo, below
  `MIN_TEMPO_CONFIDENCE` (0.15) no beats (noise alone ≈ 0.05, clicks ≥ 0.45); beats by dynamic programming
  (D. Ellis, 2007: strongest chain of onsets, deviation from the period penalized by 100 × log², a chain only
  starts when nothing before is worth linking: no invented beats in a silent intro), free to drift
  slightly with the music; downbeat every 4 beats, starting from the beat whose series has the strongest
  onsets (heuristic: may land on the 2nd or 3rd beat). Beat marks (longer on downbeats)
  are drawn at the top of the block (`beatTicksPath`). "Caler sur le rythme" (snap to the beat; music inspector,
  `snapFilmToMusic`): beats of all music tracks mapped to film time (`filmBeats`: only where each block
  plays its file); each title (start, film time) then each stop (start of its hold, placed in meters:
  position found on the clock by `stopPositionAt`, to the tenth of a meter) goes to the closest downbeat within
  `BEAT_SNAP_S` (0.4 s), otherwise to the closest beat (`beatNear`); already within `ON_BEAT_S` (20 ms):
  left alone. No overlap is ever created: a title that would overlap another title stays, a stop that would pass or
  land on another stop stays, a stop whose hold cannot land on the beat (inside another stop, at the
  end of the track) stays. Then each speed section (`snapSpeeds`, with `clockOfSpeeds`): its start (film
  time where it begins, clock recomputed with the moved section) goes to the beat, its length kept, to the meter,
  between its neighbors; it stays if its start lands more than `BEAT_SNAP_S` / 4 from the target beat. One undo
  step (`editFilm`); the generated stops are written (like any stop
  edit). Resyncing moves nothing. Toast "N éléments calés
  sur le rythme (≈ 112 BPM)"; uncertain tempo: message, nothing is done.
- **Video sound** (`clipHasSound`, `clipSounds`, `duckEnvelope` in `src/film/audio.ts`, pure and tested): an added video
  has its sound (`VIDEO_SOUND_DEFAULTS`: `muted: false`, `volume: 1`); a video saved without `muted` (earlier
  projects) receives `muted: true` from `withFilmDefaults`: its film does not change. Heard when it is not muted, at a
  volume > 0 and **does not follow the flyover speed** (its time in the file then changes pace: resampled sound
  would be ugly, so it stays silent in the preview as in the export). It plays its file from `inS` as long as
  it shows it: past `outS` or the end of the file (last frame held), silence. 20 ms fades at its
  edges (`CLIP_EDGE_FADE_S`, through `musicEnvelope`) against clicks. "Baisser la musique sous les vidéos"
  (`film.duckMusic`): all music tracks drop by 10 dB (`DUCK_DB`, gain ≈ 0.316) during each video with sound,
  ramping down over the 0.3 s before (`DUCK_RAMP_S`, so its first words are not covered), back up over the 0.3 s after;
  videos less than two ramps apart are merged (no bounce); a video at the very start finds the music
  already low. Preview: the video element is unmuted to its volume only during playback at ×1 (muted while seeking, at
  any other speed, when following the flyover, or when the timeline speaker mutes the preview sound, which also mutes
  the videos and shows as soon as a video has sound); the preview music follows the same ducking (`duckGainAt`),
  at all speeds, as in the exported film. Export: see "Video export", "Sound". A video without a sound track
  stays silent, but the music still ducks under it (rule derived from the model alone, identical in the preview and
  the export): mute its sound to avoid that.
- **Media table** (`src/film/media.ts`): the bytes are not in the settings (lightweight history and
  presets) but in a document table `{ id: { data, thumb, width, height, name?, durationS? } }` (JPEG data URL;
  video: data URL of the `video/mp4 | webm | quicktime` file and its length `durationS`, with the filming start time `recordedMs` / `recordedApprox` when known; sound: `audio/…` data URL,
  `durationS` and waveform `peaks`, without thumbnail or size, ids `audio-<n>`). An image
  stays in the table when its photo leaves the film (undo finds it again); saving writes only the images
  used, by media items and music tracks (`usedMedia`). File access behind `readMedia(blob)` (a `File` from the picker or the drop on the web,
  a `Blob` read from disk for Tauri, later a file path instead of the bytes for large videos). Images decoded on demand (`getMediaBitmaps`: `ImageBitmap` per id, at most 6
  kept, least recent released, also released when the film no longer uses them, decoded again if the table changes
  when a project is opened; an unreadable image is not retried).
- Limits: videos heard only at ×1 in the preview (no edge fade in the preview), 50 MB at most, no GPS position
  read (placed at the playhead, or synced to the track time); the time of a video added before this sync feature is
  not read again; GoPro GPS stream (GPMF) not read; rejected where WebCodecs is missing (desktop application on Linux); EXIF is only read in JPEGs (not HEIC, which
  most browsers do not decode, nor PNG / WebP); a full-screen photo is cropped to cover the frame (a
  portrait photo loses its top and bottom).
  Other limits: the 3D preview only
  follows a gesture on release; the generated stops last 4 s (to adjust per stop); only the film's own stops
  (not the generated ones while "Arrêts automatiques" is checked) can carry items; landmarks loaded for the first time
  after an edit made without them (landmarks off since the import) do not move attached items.

## Photos on the terrain (« Photos sur le relief »)

- **Use**: the pictures and clips of the timeline stand on the relief as 3D pins, and the flight camera turns towards the one
  whose photo is about to appear. Setting `settings.labels.photoPins` (« Carte › Étiquettes 3D », next to
  « Photos, là où elles ont été prises », `labels.photos`, which only puts a name at the EXIF position): on for a new project;
  a project saved without it opens with it off (`upgradeLabelSettings`, in `SETTING_UPGRADES`), so its film does not change.
- **Where** (`film/photoPins.ts`, pure, tested): `photoPins(media, path, clock, table)` gives one `PhotoPin` per medium whose
  table entry has a thumbnail (`PinAsset`): the point of the track nearest to the EXIF GPS position (`MediaAsset.lon` / `lat`,
  within `PIN_MAX_OFF_M` = 2 km of the track, like the suggested placement, and within `PIN_MAX_FROM_MARKER_M` = 500 m of the
  point under the marker when the medium starts, so that a loop or an out-and-back does not send the camera kilometres away),
  else that point under the marker (`clock.progressAtTime(startS)`). A video has no GPS here: it is pinned at its start.
- **The turn** (`flyover/pinAim.ts`, `flyover/filmCamera.ts`): `pinAimWeight` rises over `PIN_APPROACH_S` (15 s) before the
  medium appears, is 1 while it is on screen and falls over `PIN_RELEASE_S` (6 s); `pinAims` gives the pins that pull with their
  share of the way (`PIN_AIM_SHARE` 0.7 for all together, so a pin being left and the next one being approached share the pull and
  the aim never jumps). `computeFilmView` takes `options.pins` and, after the view it always computed (now
  `computeFlownView`), `aimTowardsPins` moves the aim point towards the pins (the camera does not move; the aim is raised by
  `PIN_AIM_RAISE` of the distance, over the foot of the post, where the picture floats). Nothing else changes in the view:
  the turn is weighted by the flight's share of the view (the opening and closing shots and the high views of the nights blend it
  in and out, so the aim does not jump at their edges; none in the « Bilan » overview), and the camera keys take it away as they
  take the view over (`1 - keyed.weight`). It is a pure function of the film time: `filmViewAt`
  (`scene/filmView.ts`, which reads the store: `filmPins` keeps the pins while the film, the track and the media table stay
  the same) is what the preview rig (`FlyoverRig`), the lens effects and the video export call, so every frame renders the
  same on its own and the export has the same turn as the preview. A change of the media or of the setting re-places the camera
  (`settings.film` / `labels.photoPins` in `FlyoverRig`'s `cameraChanged`). While the marker holds (a stop, a pause) the turn and the
  lit pin still follow the film time: `pinsMoveWithTime(labels, film)` makes the preview rig's view `timed` and the export's scene
  `sceneMovesWithTime`, so a held frame is not copied.
- **The pins** (`scene/PhotoPins.tsx`, in `TerrainLayer` after `Labels`): three sprites per pin with `sizeAttenuation` off
  (the foot, the post, the framed thumbnail drawn on a canvas from the table's 160 px thumbnail; lit: light amber frame and glow, ×1.25, edged in ink), drawn like the labels (`AlwaysDepth` with a depth write, so the atmosphere does not haze them as sky).
  Size: a share of the height of the frame (`PIN_REFERENCE_HEIGHT_PX` = 720, or the height of a 16:9 frame of the same width in
  a tall frame), not CSS pixels, so the preview and every export resolution show the same pin (the 3D labels, in pixels, use
  `exportRenderScale` of the canvas); down to 50 % from 1 to 10 km. Hidden behind the relief and faded with « Portée » like the labels
  (`occlusionFade`, `distanceFade`). Not drawn when the export request is a poster (`still.compose`): the poster of the 3D view
  has no pins; the still image of « Image fixe » has them like the film.
- **Decluttering** (`scene/pinLayout.ts`, pure, tested): `layoutPins(boxes, labelRects)` places the lit pins first (over
  everything), then the others by distance: a pin whose picture would overlap one already placed, or a 3D label (the rectangles
  `Labels` publishes each frame through `labelRects.ts`), is raised by a picture's height on a longer post, up to
  `MAX_PIN_LEVELS` levels and while it stays on the screen, then left out; a pin that cannot clear a 3D label this way stays under it (drawn over it) rather than disappear. The posts are drawn under the labels (render order 9), the pictures over them (11), the lit pin over all (14).
- **Not done**: the pin of a video comes from its start, not from its position on the recording; no pins on the poster;
  the pin does not follow a photo's own `size` or `anchor`.
- **Looking at it**: `node e2e/photo-pins-shots.mjs <dir>` (same Chromium as `e2e/run.mjs`, `OPENFLYOVER_CHROME`) loads the sample,
  adds three generated photos and saves frames of the stage (about 1280 px wide): the wide view, the approach with the setting on
  and off, the photo on screen with its pin lit, the view after, the first photo and a 9:16 frame. Tests: `photoPins.test.ts`,
  `pinAim.test.ts` (the turn in `computeFilmView`; a frame is the same alone or after others), `pinLayout.test.ts`,
  `labelModel.test.ts` (the setting and its migration).

## The film at import

- **What**: after the first import into an empty project (`runImport`, `src/ui/projectActions.ts`: `first`), `applyAutoFilm(FIRST_AUTO_FILM, figureOfActivity(first track))` applies the « Standard » gabarit with the marker of the activity read from the file, in one undo step, then `setPlaying(true)` starts the preview. In « Débutant » the same step sets `clouds.quality` to `'low'` (`fastClouds`): the weather of the day stays, exported at its fastest quality. Nothing is asked. Opening a saved project, or importing into a project that has tracks, changes no setting.
- **Tests**: `ui/autoFilm.test.ts` (« the first track of a project »).

## Automatic film (« Film automatique »)

- **What**: the first section of the « Survol » tab (`AutoFilmSection`, `src/ui/AutoFilmDialog.tsx`; the button is off without a
  track) opens a dialog with three gabarits shown as cards to choose from (radio cards, « Standard 1 min » chosen at first; the card
  chosen carries « Appliquer », the others only their facts): the format as a small outline of its proportions (« 9:16 Reels » /
  « 16:9 YouTube »), the name, the total length as a big figure, then two or three facts with an icon (the camera preset, the
  title and closing card, the counters and cards; `autoFilmFacts`, strings `film.auto.fact.*`), each
  card with an accent of the palette (`ACCENTS`). All three start from the same look: the « Drone haut » camera preset tilted at `AUTO_FILM_PITCH_DEG` (18° in place of its 55°: the relief is seen from the side) and the
  « Cinéma » overlay style (its figures sit on black bars, a dark gradient in 9:16, so they stay readable on the forest and the snow, unlike the styles
  drawn straight on the image). Above them one sentence: everything stays editable and « Annuler » reverts.
  The cards stack under 760 px. « Court 30 s » (9:16, 30 s, closing card of three figures, neither counters nor cards),
  « Standard 1 min » (16:9, 60 s) and « Long 1 min 30 » (16:9, 90 s), both with counters, day or stage cards and a closing
  card of four figures; with « Fin du film » on « Profil », the start of a new film, the figures stand above the profile. All three draw the track as the marker goes, with a light glow (`AUTO_FILM_TRACK`). **No music.** A gabarit is a row of `AUTO_FILM_TEMPLATES`
  (`src/film/autoFilm.ts`): total length and the length of the opening and closing shots (`settings.flyoverDurationS` = total −
  the two shots, so the length announced is the film's, before the nights and the passages between stages), the platform preset of
  « Vidéo » › « Image » (`withPlatformPreset`: `vertical` or `youtube`), a camera preset (`CAMERA_PRESETS` id), the overlay style,
  counters, the closing card's figures (four at most: more crowds the card), cards; a gabarit leaves the stops and « Arrêts automatiques » as they are. To judge a gabarit by eye,
  `node e2e/gabarit-shots.mjs <dir> [reel,resume,souvenir]` loads the sample, applies each gabarit and saves frames spread over the
  film (headless Chromium, software GPU; `OPENFLYOVER_CHROME`).
- **Pure**: `autoFilmSettings(settings, id, { days, stages })` returns the settings with the gabarit applied, no store, no new
  setting, nothing persisted: the project keeps only what it already stores, so old projects open unchanged and a film made this
  way is an ordinary film. `keepDuration` always on.
  Cards: the day cards (`film.dayCards.enabled`) on a track of two days
  or more, the stage cards (`withDefaultCard`) « À la suite »; a gabarit without cards switches them off. Overlay: `enabled`,
  the style (`withStyleLayout`), the opening title on with its date, the closing card on with its figures, the cards' `end` /
  `start` fractions so that they stay `CARD_TAIL_S` (3 s) past the shots whatever the length, the counters on or off. **Never
  touched**: the titles, subtitle, lines, pictures and credits of the cards (an empty opening title is the track's name), the
  free text, the logo, the cards' `window` placed on the timeline, the style and transition of the opening and closing shots (only
  their length follows; a shot set to `aucune` becomes `descente`), the `stageDurations` of stages « À la suite », the film's other items (texts, including the
  day cards of older versions, media, music, keys).
- **Applying** (`applyAutoFilm(id)`, `src/ui/autoFilm.ts`): the path of a preset: `applySettings` in one
  `getSettingsHistory().transaction`, `followFlightTiming` (texts and media attached to a stop follow the new duration), `setFreeFraming(false)`
  when the aspect changes (like a platform chip), then a message with « Annuler » that undoes only while nothing else has
  changed since. Applying it again replaces its own choices; the result is the same whichever gabarit came before.
  `figure` (optional) also sets the marker in the same step: `runImport` (`projectActions.ts`) passes it with `FIRST_AUTO_FILM` for the
  first track of a project (« The film at import »). The dialog has one open state, `useAutoFilmOpen` (`src/ui/autoFilmOpen.ts`). The home screen
  (`EmptyState`) says in one sentence under the sample button (`home.empty.autoFilm`) that the film is made at import.
  Strings: `film.auto.*` (five languages), « Nouveautés ». Tests: `film/autoFilm.test.ts`, `ui/autoFilm.test.ts`,
  `ui/CameraPanel.test.tsx`.

## Film overlay

- **Principle**: the overlay is not DOM. A pure, synchronous function, `drawOverlay(ctx, frame, settings, size, assets)`
  (`src/overlay/compose.ts`; the widgets it lays out are in `draw.ts`), draws it on a 2D context, on screen or off screen. The preview (`OverlayCanvas`, a 2D canvas above
  the 3D canvas, without mouse events) and the video export (`exportOverlay.ts` → `ExportController`) call
  the same function: the film shows exactly the preview. The preview canvas takes the 3D view's pixel ratio at most
  (`deviceBudget().maxPixelRatio`: 2; an iPhone's 3 would be 4× the pixels of its 3D view at 1.5, 2.25× those of the capped canvas).
  The export and the still draw at the size of the video and do not depend on it.
- **Entrance and exit of the texts** (« Animation des textes », `overlay.textAnimation`): one choice for the opening title, the
  closing card, the cards of the stages and of the days and the texts of the timeline; a text may have its own
  (`FilmText.animation`). `textMotion(animation, progress)` (`overlay/draw.ts`, pure) gives the opacity, the shift and the share
  uncovered, with the easings of the keyframes (`keyEase`); `titleCardMotion`, `endCardMotion` and `filmTextMotion` place it on
  the film time (0.5 s in, 0.3 s out, a third of the block at most) and `withMotion` draws it, for the preview and the export
  alike. « Fondu » keeps the lengths each kind always had: a file or a preset without the key gets it (`OVERLAY_ADDED`) and
  stays the same to the pixel, while a new project starts on « Fondu et glissement ». The live widgets give way to a card by
  `coverOf` (opacity × share uncovered). `motionState` puts the movement in the key by which the export repeats a held frame.
  The preview blurs the film behind a panel with page elements that no canvas clip cuts: `Painter.uncovered` shortens them
  during « Révélation ». Captions of full-screen photos fade with their photo, and the title on the sheet of « Journal de
  bord » stays put.
- **Styles** (`OVERLAY_STYLES`, `OVERLAY_THEMES`): `editorial`, `broadcast`, `app` and `neon` (« Néon nuit »: deep-blue glass,
  glowing edge in the accent, cyan until « Couleur du néon » changes it: `resolveOverlayTheme` recolours the edge and the glow with the accent) place the widgets at the user's anchors and only differ by colours, fonts and panels. Three styles
  have a structure of their own (`src/overlay/structures.ts`, `styleStructure`, a pure function of the frame like the rest):
  `cinema` (« Cinéma »: two black letterbox bars of 11 % of the height; the counters as one centred subtitle line in the
  bottom bar, « 12,4 km · alt. 2 450 m · D+ 980 m · 4 h 12 », the words smaller than the figures (`subtitleRuns`), one cell
  width for all, so the thin dots sit at a regular step and nothing moves while the digits change; the profile as a thin line
  along the top edge of the bottom bar; weather in the top bar, the map just under it at the right; the opening card centred in light Fraunces
  capitals with wide letter spacing; « Bords de l’image », `cinemaEdges`, replaces the bars by a fade in any format: the
  picture fills the frame, with a dark gradient behind the figures and the profile and another at the top behind the weather,
  each only while they show, and every widget keeps its place; absent, the shape of the frame decides (`cinemaEdgesOf`): the
  fade when taller than wide, 9:16 and 4:5, the bars otherwise), `journal` (« Journal de bord »: a full-height cream sheet with a thin ink border on
  the left edge, about 24 % of the width; from the top, the title in italic serif, the counters as a list with dotted
  leaders, the weather, the framed map with its north arrow, the profile as an ink line with altitude ticks; the closing
  card replaces the figures with the totals in the same list; nothing in the right half) and `tableau` (« Tableau sportif »:
  a translucent dark band over the bottom 20 %, the counters as big condensed numbers spread evenly with the unit in the
  accent and a small capital label, the profile as a faded area filling the band, the title on an accent stripe at the top
  left (two lines at most), the map clipped to a circle at the top right). `STYLE_LAYOUTS` gives each of them the default
  anchors and sizes of its widgets, applied by `withStyleLayout(overlay, style)` when the style is chosen in the picker
  (nothing is overwritten while the style stays the same; the free positions of the laid-out widgets are dropped; leaving a
  structured style puts the anchors back to the defaults of a new project). A widget is drawn by the structure only while
  it sits in a slot of the style (`inStyleSlot`: the style's anchor, or the left column for `journal`, and no free position);
  moved elsewhere, it is an ordinary widget with the style's theme. The structure leaves an `area` of the frame to the
  ordinary widgets, the timeline texts, the photos and the credits (`layoutWidgets(items, size, gap, area)`). A structure is
  drawn whenever the overlay is on. Removed ids (`sport`, `mono`, `topo`, `magazine`, never released) open in `broadcast`,
  `editorial`, `editorial`, `editorial` (`withKnownStyle`, in `SETTING_UPGRADES`, for the overlay and the poster). Also for
  the poster (`POSTER_LAYOUTS`). **Text backing** (`OverlayOverrides.textBacking`, styles without panel: Éditorial, Cinéma):
  'blur' (default, « Cadre en verre dépoli »: `drawPanel` draws a glass panel round the widget, `BACKING_FILL` over the film
  blurred behind it (`frost`), `glassEdge` and a soft drop shadow, as the panels of the other styles but lighter; it replaces
  the darkened blurred rectangle, which showed as a stain on the image), 'shadow' (darker, wider text shadow), 'outline' (`strokeText`
  rim). **Labels** follow the style (`OverlayTheme.label`, `resolveLabelStyle`: font, panel, text colour, radius, one accent
  per `LandmarkKind`), even with the overlay off; `OverlaySettings.labelColors?` (partial kind → '#rrggbb',
  `isValidLabelColors`, `withLabelColor`) overrides an accent; Éditorial reproduces the former look.
- **Units**: 1 u = 1% of the shorter side of the image; safety margins of 5% on each side; shadow blurs corrected for the
  context transform (devicePixelRatio). Widgets that share one of the 9 anchors stack (`layoutWidgets`). A widget with a free position (`free`, a
  `WidgetOffset`) leaves its anchor's stack (the others close up as if it were not there): it is placed alone at its
  anchor, moved from the anchor's corner of the safe area towards the inside of the frame (to the right / down on a
  centred axis) by a share of the width (x) and of the height (y) of the safe area (`OFFSET_MAX` 1, `placed` in
  `drawOverlay` makes pixels of it), so it keeps its place in every format of the film. Projects and presets saved before
  hold `offset`, pixels of the film of the project's format and resolution: `MIGRATIONS[7]` (`withFreePositions`)
  converts them from `settings.video`, so the film in its own format stays on the same pixels; a preset of before is read
  as pixels of a 1080p film in 16:9 (`withOverlayDefaults`).
  **Layout for each format** (`drawOverlay`, so the preview of a format and the export of a batch job, which pass their
  width and height and nothing else, get the same layout): the widgets of the settings (`Widget.id`, set by `placed`:
  counters, profile, mini-map, weather, text, leaderboard, logos, title and end cards) go through `fitWidgets` (pure: boxes
  in, boxes out) after `layoutWidgets` has stacked them. In order, each box is pulled inside the area (the safe area, or
  what a structure leaves of it), moved off the boxes before it and the zones to avoid (`clearOf`: the shorter of a move
  along the anchor's edge, the way widgets stack there, and a move sideways towards the inside), then scaled down
  towards its anchor's corner by 10 % steps to `FIT_SCALE_MIN` (0.6) when there is no room (a widget wider than the area
  gets as small as it needs). With no overlap and nothing outside, every widget stays where `layoutWidgets` puts it. In
  9:16 and 4:5 `clearOfInterface` shrinks the area under the top bar and above the caption of the platforms and makes the
  buttons a zone to avoid (`phoneInterfaceFor` in `src/ui/safeZoneLayout.ts`, the geometry of the preview's safe zones,
  from the size of the frame); the corner credits move to the side edge (9:16) or the top edge (4:5), clear of them, and the
  full sources at the end of the film stand above the caption. The pass works on every widget the film shows at some time
  (`adaptedLayout` builds them all at full opacity, `collect`), not on those on screen, so a widget fading in or out never
  makes another one move; the opening and closing cards, never on screen with the live widgets, only keep clear of the text
  and the logos. It is worked out once per settings, track, frame size, area and set of widgets on screen (a cache in
  `layoutPasses`), not at every frame. The widgets of the slots of a style with a structure of its own stay with the style
  (they are not in the pass); the others adapt inside its area. Not in the pass yet: the timeline texts and media and the
  track legend (placed by `layoutWidgets` as before). `drawOverlay` returns the boxes it drew (`DrawnWidget`). Every choice of a position in the frame uses the same 3 × 3 grid (`src/ui/AnchorPicker.tsx`,
  arrow keys via `nextGridIndex`): overlay elements, source credits (`allowed`: the four corners), timeline texts and photos.
- **Data** (`data.ts`): `prepareOverlayTrack(track, weather?)` once per track: path, cumulative elevation gain (same smoothing and same
  3 m hysteresis as `computeStats`, so the last value equals `stats.ascentM`), smoothed speed and heart rate,
  slope, power and temperature (`metricValues`), profile, closing statistics, weather summary, mini-map outline (`miniMapOutline`: local equirectangular
  projection, x east / y south, longest side = 1, proportions kept, at most 1,500 points). `overlayFrameAt(data, progress)` is
  a pure function of progress (including `mapPoint`, the marker position on the mini-map, and `clockMs`, the recorded
  time of day under the marker).
- **Fixed parts kept as pictures** (`cachedLayer` in `draw.ts`): the profile's area, played area and ridge line and the
  mini-map's whole route do not change from frame to frame; on a context that only scales (the export's compositor, or the preview scaled to the screen's pixel ratio)
  each is drawn once, in device pixels, into an `OffscreenCanvas` (kept per scale) starting on the whole pixel at or before its box (so its pixels land where
  a direct draw puts them; the anti-aliased edges may differ by 1 / 255 after compositing), kept per profile or outline
  object (`WeakMap`) while its geometry and colours hold, and copied at each frame (the played area clipped up to the
  marker). The covered part of the route, the dots and the marker are drawn at each frame. The preview (scaled to the
  screen) and the tests draw as before. Measured in headless Chromium on a processor canvas (the ffmpeg encoder's case),
  1080p: profile 1.9 → 1.1 ms, mini-map 1.6 → 1.0 ms, full overlay 4.3 → 3.1 ms per frame.
- **Counters** (`COUNTER_IDS`): distance, altitude, D+, slope, elapsed time, time of day (`clock`), speed, pace (min/km
  from the speed, « – » below `PACE_MIN_KMH`), heart rate, power, temperature; each is left out when the track does not
  record it, and greyed out in the panel. The five stats `slope`, `clock`, `pace`, `power`, `temperature` are
  filled in off in older projects by `withOverlayDefaults`. The time of day, the dates of the cards and the start time of
  a stage or a day are read on the clock of the recording when the track says its offset to UTC (`Track.utcOffsetMin`,
  carried in `OverlayTrackStats`, `StageCard` and `DayFigures`), so the film is the same on every device; else on this device's.
- **Settings**: `settings.overlay` (`src/overlay/settings.ts`, disabled by default; the opening title and the closing card keep only their switch, a hint and a « Modifier » button in the « Habillage » panel (« Titres »): their other settings live in the inspector of their timeline block, `CardFields`, shared with the camera shot of the same end of the film: `card-title` and `opening` open one « Ouverture » inspector, `card-end` and `closing` one « Clôture » inspector): style (`editorial`, `broadcast`, `app`) and
  widgets — opening card, closing card, counters, profile, mini-map (optional north arrow), logo, free text,
  weather, ranking — each with `enabled`, `anchor`, `size`. Optional `markerColor` ('#rrggbb', '' or absent = the 3D marker's colour:
  `marker.color`, else the colour of the track under the marker; `OverlayExtras.markerColor`) on `profile` and `minimap`: the position dot
  (« Point de position » in the widget's Style tab, « Comme le marqueur » to reset). Optional `free {x, y}` on every placed widget (`PLACED_WIDGETS`), absent by
  default (stacked): shares of the safe area (`OFFSET_MAX` = ±1), checked by `isValidOffset`;
  `withWidgetOffset` sets it or drops the key; `drawOverlay` makes pixels of it from the size of the drawn frame alone. Ignored on the closing card while its credits roll. `logos` is a list of `LogoSettings` (one to
  `LOGOS_MAX` = 4, the first always there; « Ajouter un logo » / « Supprimer ce logo » in the panel): each has its own
  image, `anchor`, `size`, `opacity` (0–1, default 1) and optional `free`; logos on one anchor are stacked by
  `layoutWidgets` like any widget, in list order. `placedSettings` / `withWidgetOffset` / `withWidgetAnchor` take the
  logo's place in the list for the `'logo'` widget. An older project or preset with the single `logo` is read as a
  one-item `logos` by `withOverlayDefaults` (the opacity filled in when it had none): the film is the same. The
  decoded images (`OverlayAssets.logos`, by place in the list) come from `createLogos` (preview and export); the poster
  does not draw logos. Widgets added after the first format (`minimap`,
  `credits`, `leaderboard`) are completed with
  their default before validation (`withOverlayDefaults`, via `SETTING_UPGRADES` in `src/project/document.ts`): old projects
  and presets always load (`minimap` and `leaderboard` disabled, `credits` « short »). Live widgets fade out during the
  cards.
  Logo as a PNG data URL of at most 512 px (self-contained projects). Validation: `isValidOverlay` (`SETTING_CHECKS`).
- **What the cards show** (`CardExtras` on `overlay.title` and `overlay.end`, every key optional and absent in older
  projects, so no upgrade: the cards are the same): `hideTitle` (« Titre » off in « Éléments »: no title and no rule under
  it, the typed text is kept), `figures` (ids of `CARD_FIGURES`, drawn in that order; absent =
  `cardFigures`: none on the opening card, `END_CARD_FIGURES`, the five it always showed, on the closing one), `line`
  (≤ `CARD_LINE_MAX` characters, a line of its own: after the date and subtitle line on the opening card, before the
  weather line on the closing one; `cardWidget` draws one subtitle line per `\n`), `image` (PNG data URL like
  the logo, drawn above the title, decoded by `createCardImages` in `src/overlay/assets.ts` for the preview and the
  export), `showProfile` and `showMinimap` (`cardGraphics` in `src/overlay/draw.ts`: the profile and mini-map widgets
  drawn inside the card without their own panel, the whole route covered, no marker). `cardStats` turns the stats into
  the figures, leaving out those the track does not record; descent and lowest point come from `Track.stats`, the
  average speed from the (corrected) distance and duration. A card with a picture, the profile or the mini-map
  (`cardHasGraphics`), and an opening card with figures or a line, is drawn as a card even in a style that places it in
  its structure, like a closing card with credits; the « Journal de bord » sheet follows the closing card's `figures`
  and `line`.
- **The settings of a card** (`src/ui/CardFields.tsx`): title and « Sous-titre » (`subtitle` on the opening card, `line` on
  the closing one), « Informations » (chips: one « Date », which is `showDate` on the opening card and the `date` figure on
  the closing one, the figures the track records, « Météo » = `showWeather` once the weather is loaded), « Éléments » (chips:
  title, profile, mini-map), start and length, then two folded rows: « Générique » (closing card) and « Apparence »
  (`AppearanceRow`: position, size, picture, colours and fonts; the stage and day cards have it too). `line` of an opening
  card shows (« Ligne libre ») only in a project that already uses it: the subtitle says the same.
- **Colors and fonts** (`settings.overlay.overrides`, optional, absent by default: old projects and default
  look unchanged): accent, text, panel background (color, opacity) as `#rrggbb`, font for titles and figures
  from a short list (`OVERLAY_FONT_IDS`: bundled Fraunces, IBM Plex Sans and Sans Condensed, Barlow Semi Condensed, Georgia, system
  font, system monospace; nothing is downloaded). Key outside `DEFAULT_OVERLAY`: its shape is not
  checked by the document, `isValidOverrides` checks everything (object, known fields, values). `withOverrides` applies
  a change and removes the key when nothing is changed any more ("Revenir au style" (back to the style)). The drawn theme comes from a single
  pure function, `resolveOverlayTheme(style, overrides)` (`themes.ts`), called by `drawOverlay`: preview and export
  identical. The accent also recolors what the style drew in its accent (profile, mini-map), the text gives the
  secondary text (same color at 80%), the background also recolors the photo mat; a style without panels
  ("Éditorial" (editorial)) keeps its veil. Per element (`STYLED_WIDGETS`: title, closing, counters, profile, weather, mini-map,
  ranking, text): optional `overrides` on the element, same fields, on top of the overlay's
  (`widgetOverrides`, `withWidgetOverrides`); `drawOverlay` draws this element with its own theme; validated by
  `isValidOverlay` (an invalid element rejects the overlay, like the rest). "Couleurs et polices" at the bottom of each
  element of the Habillage tab; "Comme le reste de l'habillage" (like the rest of the overlay) removes its changes.
- **« Harmonie de couleurs »** (`HarmonyChoice` in `src/ui/OverlayPanel.tsx`, in every mode of the editor): eight rows in
  `src/core/harmonies.ts` (line colours, halo, marker, then accent, text and background of the overlay). `applyHarmony`
  (`src/project/harmony.ts`) writes them in one `transaction` over settings that exist: `Track.color`, `trackStyle.glowColor`,
  the three marker colours, `overlay.overrides` and `overlay.labelColors` (passes, summits, points of interest, ends; water
  stays blue). Fonts, opacity of the panel, the colours of one widget, text or marker key, and « Colorer selon » stay as they are.
  - Not saved: `harmonyOf` finds it again from the colours, undefined (« Personnalisée ») once one of them was changed.
  - Several tracks: the n-th track of the list takes the n-th line colour, then from the first again. A line colour is in one
    harmony only, so `linesOf(track.color)` gives the palette that « Découper en étapes » and an import go on with;
    `TRACK_COLORS` is the row « Origine ». Moving, removing or splitting tracks stays in the harmony.
  - Light panels (« Application », « Journal de bord », `isLightStyle`): text and background swap, and the accent is its dark
    version. `withStyleLayout` does it when the style changes. The title of « Tableau sportif », written on the accent, is in
    ink on a light one, and the covered part of its profile, under the counters, is then drawn at 35 %.
  - To add one: its id in `HarmonyId`, its row, `harmony.<id>` in `src/i18n/<language>/overlay.ts` (five languages).
    `src/project/harmony.test.ts` checks the contrasts: text and accent 4.5:1 on the panel, lines 3:1 on rock and forest, their
    dark edging 3:1 on snow and on a map.
- **Ghost race ranking** (`settings.overlay.leaderboard`, off by default, anchorable, offered from two
  tracks, drawn only when the ghost race is on): `leaderboardRows(raceAt(race, progress), tracks)` (`data.ts`,
  pure) sorts the racers with `rankRacers` and gives rank (ties at the same point and the same gap: 1, 1, 3), name, color
  and gap to the leader (difference between the `raceAt` gaps to the followed track: in time if the race has it, otherwise in
  distance; "Tête" (lead), then "Arrivée" (finish), for the leader). Computed on every frame from the progress by
  `overlayExtras(time, progress)` (`extras.leaderboard`), for the preview as for the export. Live widget
  (fades out under the cards), "Classement" (ranking) row then one line per track; the gap column keeps its width.
- **Film time**: `drawOverlay(ctx, frame, settings, size, assets, extras)`; `extras.time` (`OverlayTime`: film time
  of the frame, durations of the opening, the flight and the film, from `overlayTime(clock, progress, timeS)` = `timeS ??
  clock.timeAtProgress(progress)`, like `FlyoverRig`); without a clock, `progressTime(progress)` (one-second flight, time =
  progress: the tests and the old behavior). The cards are timed on the film time: by default the opening card
  appears on the first frame (opening shot included) and fades out at `opening + title.end × flight`; the closing card
  appears at `opening + end.start × flight` and stays until the last frame (closing shot included); fades of 1% and
  2.5% of the flight. A card placed on the timeline (`window`) shows between its two times. Rolling credits
  (`end.credits`, optional, one line per name, `creditLines`): the card leaves the layout and heads a centered roll
  (`drawCreditsRoll`), still while it fades in, then rolling up so the last line leaves the top on the last frame
  (`creditsRollProgress`, also in `overlayTimedState` so the export redraws each frame of the roll).
- **Timeline texts** (`extras.texts` = `settings.film.texts`): visible within `[startS, startS + durationS)` of film
  time, 0.4 s fades (at most a quarter of the duration, `filmTextOpacity`), same style as the "Texte libre" (free text; body, style
  panel, size × `size`, safety margins), text on two lines at most (the second cut with "…"), subtitle
  below in the label style. They are added after the widgets of their anchor (stacked); a text alone on its row
  (top, middle, bottom) can take the whole safe width, next to a text from another anchor in the row a third
  (`filmTextMaxWidths`): no overlap between texts. They do not fade out under the cards.
- **Timeline photos and videos** (`extras.media` = `settings.film.media`, images decoded by `assets.photo(src)`,
  video frame by `assets.video(media, time in the file)` (`clipTimeS`); drawn even with the overlay
  disabled, the preview mounts `OverlayCanvas` as soon as the film has media): visible within their window with the text
  fades, only once the image is decoded. A video is placed like a photo (full screen or card), without
  Ken Burns. Full screen: below everything else, cropped to cover the frame
  (`kenBurnsCrop`, pure) with, if `kenBurns`, a slow zoom from 1 to 1.1 (or the reverse) and a diagonal glide of at most
  4%, at constant speed over the window, direction derived from the id (the same on every frame); live widgets
  fade out underneath as under the cards; the caption is drawn like a timeline text at the photo's
  anchor. Card: widget at its anchor (after the widgets, before the texts), image 26 u × size high (40 u wide
  at most, within the safe area), style mat (`theme.photo`: white shadowed print in "Éditorial", dark glass and
  accent bar in "Diffusion" (broadcast), rounded paper card in "Application" (app)), one-line caption below ("…" if too
  long). Credits stay above everything.
- **Fade of a transition** (`extras.dip` = `transitionDipAt(settings.film, time)`, read by `overlayExtras` for the
  preview and the export): a full-frame black or white rectangle at its opacity, drawn even with the overlay turned
  off (the preview mounts `OverlayCanvas` as soon as a shot has a fade), after the widgets, texts and photos, under the
  credits only: it is a transition of the whole picture (widgets left on a black screen would float), brief, and the
  credits required by the licenses stay readable. The export counts its opacity in `overlayTimedState` (a held frame
  is not repeated during a fade); the overlay-only export contains it too.
- **Source credits** (`settings.overlay.credits { mode, position }`, `mode` « short » by default, four corners, chosen on the same 3 × 3 grid with only the corners enabled).
  Content: `creditEntries` (`data.ts`: sentence and attribution page of each source in use; `overlayCredits` keeps the sentences, the
  same strings as the status bar: current terrain and imagery, Open-Meteo when the weather is loaded, OpenStreetMap when
  landmarks, water, forests, glaciers or the highlighted region are, the credit naming only the layers drawn: « Repères, eau, forêts
  et glaciers »), `overlayShortCredits` (the short form: « © IGN · © Mapterhorn · © OpenStreetMap · Open-Meteo.com », what each source's terms
  require is in `docs/sources.md` « Attribution in the film »; Esri and OpenTopoMap keep their required wording), both read from the stores
  by `overlayExtras` (`exportOverlay.ts`, through `currentCreditSources`) for the preview as for the export. Drawn even with the overlay disabled
  (`OverlayCanvas` is mounted whenever there is a track). **During the film**, by `mode`: « short » (« Discrets ») is `drawShortCredits`
  (small capitals, 70 % opacity, white with a shadow, no box, the overlay style's font, along the corner); « full » is `drawCredits` (the whole
  sentence on the style's discreet background, `theme.credits`, wrapped to the safe width). In a frame at least
  `VERTICAL_CREDITS_RATIO` (1.5) times taller than wide, both go through `drawCornerCredits`: drawn in the frame turned a quarter
  left, up the side edge of their position from its corner, read from the bottom, `VERTICAL_CREDITS_SCALE` (1.5) larger,
  usually on one line; « end » draws only the credits that must stay on
  screen, in the short form: Open-Meteo while the weather is shown (its licence asks for the credit next to the data) and the sources flagged in
  `PERMANENT_CREDIT` (`data.ts`, `overlayPermanentCredits`, `extras.permanentCredits`: Esri, whose terms ask for the credit always visible with
  the map). **At the end, always**, whatever the mode: the full sentences (`extras.credits`) close the roll of the closing card (`drawCreditsRoll`:
  a small « Sources » title and the sentences after the last line; the roll stops with them on screen instead of leaving the frame, and returns
  how much of them shows), else (a card without roll, or no closing card) `drawEndSources` along the bottom edge over the last seconds of the film
  (`endSourcesOpacity`, whatever the window of the card), lifted above the widgets it would cover, below the profile that ends the film; the corner credits fade out as the sources
  come in (`sourcesCover`), and `overlayTimedState` counts the opacity of the bottom block so the export redraws the fade. The poster keeps the full sentences. Old projects: `withOverlayDefaults`
  turns the former `enabled` switch into `mode` (on: « short », off: « end »). « Copier les crédits » (`CopyCreditsButton` in the
  export drawer, summary and result) copies `creditsDescription` (each sentence then its page) through `copyText`.
- **Fonts**: a canvas does not trigger the download of web fonts on its own; `loadOverlayFonts()` requests them before the
  first frame, and the export must wait for it too. Bundled fonts (`src/ui/fonts.css`, `public/fonts/`):
  Fraunces 300–700, IBM Plex Sans and Sans Condensed, Barlow Semi Condensed 600–700 available offline.
- **Weather**: widget and line on the closing card (`weatherWidgetData`, `summarizeOuting`), with the Open-Meteo credit drawn
  as soon as they are visible (in the credits line, or alone at the bottom right if it is disabled).
