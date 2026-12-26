# Atmosphere and scene layers

The look of the scene: atmosphere, colour grading, weather, clouds, water, imagery colours, snow, forests and glaciers.

## Atmosphere

- **`AtmosphereLayer`** (`src/scene/AtmosphereLayer.tsx`, in `TerrainLayer`): Takram's precomputed scattering model
  (`@takram/three-atmosphere`). `worldToECEFMatrix` = `mslLocalToEcef(frame)` (local frame raised by the geoid
  undulation: +51 m at Chamonix, see "Coordinate conventions"). Lighting **by sources** (`SunLight` +
  `SkyLight` placed at the origin, 1000 m): the terrain keeps its `MeshStandardMaterial`. Post-process (`EffectComposer`):
  aerial perspective (haze according to the real distance), **Khronos Neutral** tone mapping (keeps the hues of the
  orthophotos), SMAA, color grading (see "Color grading"). Exposure 5.
- **Haze of a clear day** (`patchAerosolHaze`, `AEROSOL_SHARE`, `aerosolExtinctionAt` in `src/scene/cloudShaders.ts`; no setting): Takram's
  air is very clean, so far ranges stayed sharp and the ground at the horizon ended on a blue band. The shader of the aerial perspective
  is patched: each pixel fades to the colour of the sky at the horizon behind it (the sky itself, read from the same textures, so no line between
  land and sky, warm towards a low sun). Density e^(−height / 1.3 km), visibility about 90 km at sea level; none in the first
  5 km from the camera (the track, its labels and its relief keep their contrast), half of it at 19 km. The bare planet beyond the last tile is hazed the same way.
  The low sky is whitened under a high sun (pink otherwise). All of it down to a sun at −6°, none from −12°; gone from 20 to 50 km of camera height. The haze of the weather
  (`WeatherEffect`) comes on top. Cost: no pass, 4 texture reads per hazed pixel. To make the distance clearer or hazier, change `AEROSOL_EXTINCTION`.
- **Precomputed textures**: EXR files from the package (~9.5 MB), served at `/atmosphere/` in dev and copied into the build by a
  `vite.config.ts` plugin — nothing is downloaded from a third party or versioned here. Do not generate them at startup: the
  generation runs in `requestIdleCallback` calls that never fire while the scene keeps the main thread busy,
  and the lights stay black.
- **Logarithmic depth**: `postprocessing` signals it with `LOG_DEPTH`, the Takram shader expects
  `USE_LOGARITHMIC_DEPTH_BUFFER`; the define is added to the effect, otherwise the whole scene is seen as infinitely far.
- **Track**: unlit materials; their color is divided by `renderer.toneMappingExposure` (`applyExposure`).
- **Sun at the time of the outing** (`settings.sunFromTrack`, on by default): when the first track (« À la suite »: the
  stage under the marker, see "Several tracks") is timestamped, the lighting
  date is the **recorded** time of the point under the marker (`sunDateAt`; shifted during a situation shot that
  moves the sun, `shotSunShiftMs`, see "Film and timeline"), updated every frame by
  `atmosphereRef.current.updateByDate(date)` in `useFrame` (not the `date` prop: the two do not combine). Points without
  a time are filled by interpolation over distance (`recordedTimeAt`); a pause or a jump between segments is crossed
  instantly, except a night. **Nights** (`src/flyover/nights.ts`, `film.nights`): `trackNights` finds each night whose
  sunset and sunrise (`sunTimes` where the track is at noon that day) are both recorded, placed between the two timed
  points sharing most of it; `flightNights` keeps those the flight would cross, at base speed, faster than dusk + night +
  dawn by default (`riddenNight`: a night spent riding is shown by the flight); by hand, `film.nights.skipped` takes a pause away and `film.nights.added` gives one to a ridden night (optional lists of `nightKey`s, the UTC date of the sunset; absent = none; `nightPaused` decides, every consumer, the junction plan included, goes through `flightNights`). « Pause à chaque nuit » in `NightSettings` lists every night of `trackNights` with a tick (`withNightPaused` keeps only a choice that differs from the automatic one; « Tout remettre en automatique » clears both lists). On the timeline each night of `clock.nights` is a block (`nightItemId` = `night-<key>`, no grip): `removeFilmItem` takes its pause away the same way, and `hasFilmItem` takes the night from `clock.nights`. Each is a pause of the flight (`FlightStop.extra`: added to the film
  whatever « Garder la durée », never shortened; `clock.nights`, phase 'flight', marker held). During it `nightSunDate` runs
  the sun date from the flight's sun to sunset + 1 h (dusk), to sunrise − 1 h (night), then to the flight's sun (dawn),
  linearly over parts proportional to their seconds: continuous, never backwards, a pure function of the film time. The
  export re-renders those frames (`nightAt` in the held-frame test). **Across a fade between two stages « À la suite »** (a junction `fondu-noir` / `fondu-blanc` with a hold; `junctionSunDate`, applied by `AtmosphereLayer` after the nights): over the whole pause of the junction (`startS` to `endS`, the same window as its dip) the sun date runs from the end of the stage before (`sunAt` just short of the cut) to the start of the next, with `blendSunDates`: the time of day runs the way the film goes (forward when the next stage is later, so an evening into a morning passes dusk, night and dawn; backward when it is earlier), eased by `smootherstep`, and the whole days between are taken at once half-way, under the dip. Both ends are the stages' own suns, so nothing jumps; the same sun on both sides (« Heure fixe », or one day) stays still. Keys on the sun hour (`sunKeyed`) replace the blend, a `nuit` junction keeps its own `nightSunDate`, a cut has no pause. A pure function of the film time; the export's held-frame test also re-renders the frames of the blend (`junctionBlendAt`). Clouds, weather and the sun-less settings still switch at the cut, under the dip. **Days and their cards** (`src/film/days.ts`, `film.dayCards`: `FilmDayCards`, optional, absent = off): `trackDays` splits the
  track in the middle of every night, ridden or spent resting (`trackNights`), and at every recording gap of 4 h (`DAY_GAP_MS`) over a sunrise (`dayRuns`; times that go back are ignored, and a ride from 22:00 to 3:00 stays one day), each day dated by the local date of the sunrise that opens it, the first one by its first point (recording clock when `utcOffsetMin` is known, device clock
  otherwise); `dayFigures` gives each day its distance, climb (the cumulative ascent between its first and last point),
  first recorded time, time to its last point and, with weather loaded, its weather (`summarizeOuting` over the day's
  stretch). The clock keeps the days (`clock.days`: `startM`, `endM`, the night pause that leads into the day, `cardS`, `view`;
  none while the cards are off or for a sequence): the card of the first day shows with the flight, the others once the
  night pause before them ends (`holdEndS`), or, with the high view, as it starts (`holdStartS`). The card is **not**
  baked into the texts any more: `dayCardAt` (overlay/data.ts) reads the film time (`OverlayTime.dayCardsS`) and the
  figures every frame and `dayWidget` (overlay/draw.ts) draws « Jour n » (or the title, with `{n}` `{count}` `{date}`),
  the date and weather line, and the chosen figures as cells, like the card of a stage « À la suite » (the overlay's style
  decides its look, over which `overrides` (`OverlayOverrides`, « Couleurs et polices » through `StyleOverrides`) sets the
  colours, fonts and text backing of the day cards, as a widget's do; `fields`, `anchor`, `size`, `durationS` 2–15 s are the film's). The card follows the track, the nights
  and the weather; the `day-n` texts of earlier versions are removed when the cards are turned on (`withoutDayCards`).
  On the timeline each day's card is a block of « Textes » (`dayCardId(k)` = `card-day-k`, `dayCardWindow` in
  `film/days.ts`): its end edge sets the shared `durationS` (`dragFilm`), Delete switches all the cards off
  (`removeFilmItem`), and its inspector is `DayCardFields` (the panel of « Jours et nuits », `src/ui/NightSettings.tsx`).
  The opening title and the closing card take « Début (s) » / « Durée (s) » in their inspector (`withCardTimes` in
  `film/cards.ts`, the rules of a drag); the Habillage « Texte libre » says it stays the whole film.
  **High view** (`dayViewAt`, `computeFilmView`): in the night pause before a day with `view`, the camera blends from the
  flight view to `overviewView` framing the box of that day's stretch (`trackBox` with a `PathRange`), lifted like a shot
  (`liftedBlend`): up over the dusk, held over the night, back down over the dawn (the parts of `film.nights`, never under
  20% of the pause each), a pure function of the film time; the preview re-places the camera during it (`FlyoverRig`
  asks `dayViewAt`), the export already re-renders the frames of a night. « À la suite » it is « Revoir l'étape finie » of
  a transition instead (`FilmJunction.recap`): over a night it passes, `ClockJunction.view` and `dayViewAt` frames the stage the
  junction ends (from the cut before it to its `atM`); without a night, see "Stages". Without timestamps or with the option unchecked: fixed solar time. The timeline shows the recorded time at the marker
  (browser time zone).
- **Exposure** (`src/scene/exposure.ts`): `DAYLIGHT_EXPOSURE` (5) × 2^(automatic + `settings.exposureEv`), plus `fullDayEv` for a poster in « Journée entière » and, less, for a « Boucle » (`LOOP_EV`, export.md). The automatic part
  opens up as the sun goes down: 0 EV above 10°, +3 EV at civil twilight (−6°), +6 EV at night (−18°). A faint
  night-sky light (`nightFillIntensity`) keeps the terrain readable: the atmosphere only models sunlight.
  Takram's `<Stars>` (catalogue `stars.bin`, one draw call of points) is driven per frame: its intensity follows `starsVisibility`
  (0 above −6° of sun elevation, full from −15°, smoothstep; hidden below that) and its point size follows the render height,
  so the preview and an export of any size show the same sky.
- **Lights at night** (« Lumières la nuit », `settings.nightLights`, on by default; Lumière › « Jours et nuits », needs the atmosphere):
  the villages follow `nightFactor` (`src/scene/exposure.ts`: 0 while the sun is up, 1 from −6°, the curve of the night fill light).
  `src/scene/villageLightPoints.ts` (pure) and `src/scene/VillageLights.tsx` light the places of the landmark features already loaded
  (`useLandmarkStore.features`: within `MAX_LANDMARK_DISTANCE_M`, 3 km, of a track), whatever the labels show; no request of their own, so none with the
  landmarks off or in a « Bilan ». 11 lights for a hamlet to `MAX_LIGHTS_PER_PLACE` (120) for a city, from the population or else the `place`
  value, scattered around the middle of the place by a hash of its OSM id, those on a slope above or below it left out (`onVillageGround`).
  One `Points`, draped on the first night frame after a change of the relief; additive, tested against the depth, colours divided by the exposure, sizes from the render
  height. Cost: one draw call at night, none by day (nothing draped either). OpenStreetMap is credited while the villages are lit
  (`LandmarkState.lights`). Limits: the lights are not the real houses or streets; a village further than 3 km from the track stays dark.
- **Settings**: `settings.atmosphere` (can be turned off: back to fixed lighting without tone mapping) and `settings.sunHour`
  (local **solar** time, 0 h–24 h, independent of time zones; at night: stars and moon), the day being `settings.sunDate`
  (`YYYY-MM-DD`, "Jour" (day) field in fixed time, `isSunDate`) or, if empty, the day the first track starts (today
  otherwise): `sunDayMs`.
- **Sunrise and sunset** (`sunTimes`, pure and tested): NOAA solar equations evaluated around local noon of the UTC day
  (declination, equation of time; zenith 90.833°: refraction and half disk), about one minute of error away from the poles;
  polar day or night flagged (`polar`, sunrise and sunset `null`). Converted to solar time by `solarHourOf` (inverse of
  `solarHourToDate`) for the "Lumière" interface.
- **Terrain cast shadows** (`src/scene/terrainShadow.ts`, `settings.shadows`, "Ombres du relief" (terrain shadows) checkbox visible with
  the atmosphere): the Takram `SunLight` receives a `TerrainShadow` (one shadow map, `deviceBudget().shadowMapSize`: 4096² on a computer, 2048² on a phone or tablet,
  1024² with 2 GB or less; PCF through `shadows="percentage"`).
  Its orthographic bounds are recomputed in `updateMatrices(light, viewCamera)`, which three calls just before
  drawing the map: area = view frustum cut at `shadowDistance` (max(30 km, 5 × camera height above the lowest terrain),
  but for a camera that looks at ground less than 2 km away, 30 km × (that distance / 2 km)², never under 3 km; that
  distance is `aimDistance`: the camera height over the ground under it divided by the sine of the tilt of its axis below
  the horizon, one `engine.sampleHeight` handed in by `AtmosphereLayer` as `groundUnder`; an axis level or up, or an
  unknown ground, keeps the 30 km), intersected with the box of the visible tiles (`fitShadowFrustum`, pure and tested); near plane pushed toward the sun
  up to the top of that box; bounds rounded in steps of 2^(1/8) and snapped to whole texels (no shimmering);
  texel-based bias (normalBias 1.5 texel, depth 2 m). Texel (4096² map) ≈ 1.1–1.3 m at « Au ras » (view axis meeting the
  ground 450–500 m away), 1.4–2 m at « Proche » (700–870 m), ≈ 3 m at 1 km, then ≈ 10–12 m from 2 km (« Avion ») and in
  overview, as before. A pure function of the view and the loaded tiles (no state between frames), so the preview and the
  export agree, and continuous in the camera position and direction (a ray marched against the relief would jump from a crest to the valley behind it, and
  the distance with it, from 3 km to 30 km in one frame).
  **Caster selection** (`selectCasters`, `mayShadowView`, after the fit): three only draws a mesh into the map when
  `castShadow` is on and its box meets the shadow camera's frustum, so `TerrainShadow` switches `castShadow` per tile
  each frame (the main pass ignores it; `dispose` puts it back to `true`). A tile casts only if its box, swept from its top
  down along the sun ray to the lowest visible terrain (at most `far − near` of the shadow camera) and grown by
  (PCF radius + normal bias + 2) texels, is not wholly outside one of the six planes of the **view** frustum (the
  whole frustum, not the distance cut: strictly the same map for every receiver). Conservative (separating planes),
  allocation-free; the test places a seeded cloud of receivers in the view and checks that every tile whose sun ray
  reaches one still casts, and that a synthetic fixture goes from 141 to 45 tiles (54 k to 17 k triangles).
- **Off-screen casters** (`engine.ts`): all tiles cast and receive; `frustumCulled` on. After the
  LOD selection, ready tiles that were visited but are outside the frustum and not covered by a drawn tile stay `visible`: a
  ridge behind the camera reaches the shadow map, and three drops them from the main pass. `stats.visibleTiles` only counts
  the drawn tiles.
- **Why shadows**: without occlusion, a grazing sun (~1° at sunset) lights the sunny side of every bump in
  valleys that should be in the shadow of the ridges — this was the cause of the orange streaks (N·L > 0 on thin facets).
- Limits: nothing outside the loaded footprint (track + 25 km) casts; shadows cut sharply beyond the shadow distance (the
  haze hides it); a single map (no cascades); map redrawn every frame.

## Color grading ("Couleurs")

- **Setting** `settings.grading` (`src/scene/grading.ts`, pure and tested): `contrast`, `saturation`, `vibrance`, `warmth`, `tint`, `shadows`, `highlights` (−1..1),
  `vignette` (0..1), and `preset` (`naturel`, `lumineux`, `doux`, `contraste`, `chaud-du-soir`, `froid-altitude`,
  `noir-et-blanc`, or `personnalise`). The preset always follows the values (`withGradingValue` → `matchingPreset`: a
  slider brought back to a preset's values selects it again). Validated when a project is opened (`isValidGrading`).
- **Effect** (`src/scene/gradingEffect.ts`): a single `postprocessing` `Effect`, per pixel, with no texture or depth:
  white balance (`whiteBalanceGain` of `src/core/color.ts`: R / B gains for the temperature, G against R + B for the tint, luminance preserved) → saturation (mix with the Rec. 709 luminance, times
  `1 + vibrance × (1 − chroma)`: dull colours move more than vivid ones) → shadows and highlights (gain by the luma in
  sRGB, `toneGain`: two bumps centred on 1/3 and 2/3 that are 0 at black and white, ±40 % at most, monotonic: no banding) → S-curve
  around middle gray in sRGB (0 and 1 fixed, nothing clips; slope 2^contrast) → vignetting (down to −60% in the
  corners, distance in frame units: same rendering at any resolution). A slider only changes uniforms (no
  recompilation). The overlay (2D canvas on top, composited after the scene in the export) is not graded:
  texts and logos keep the colors of their style.
- **Place in the chain**: with the atmosphere, last effect of the `AtmosphereLayer` composer, **after** tone mapping and
  SMAA (SMAA reads the input of its pass: an effect placed before it in the same pass would be ignored on the edges).
  That pass (SMAA, « Objectif » effects, grading) is built in a layout effect (`useEffectPass`, `src/scene/useLensEffects.ts`),
  never in a `useMemo`: StrictMode's simulated unmount would empty a memoised pass and keep it, ungraded, in development.
  Without the atmosphere, there is no composer: `GradingComposer` (`src/scene/GradingComposer.tsx`, loaded on demand
  by `FlyoverCanvas`) mounts a minimal one (render, SMAA, grading). Since the canvas is then transparent over the CSS sky
  gradient, the effect first lays the (premultiplied) image over the **same gradient** (`SKY_TOP_COLOR` → `SKY_HORIZON_COLOR`,
  interpolated in sRGB like the CSS): the sky is graded too and the output is opaque; the export, which paints this gradient under
  the canvas (`fillSky`), gets the same image. Chosen over grading in the export's 2D compositor: a single
  code path for the preview and the export.
- **Default**: a new project starts on « Naturel » (`DEFAULT_GRADING`, every value 0: the look of the map images is set by
  « Couleurs de l’imagerie » below), with the halo of the track on
  (`DEFAULT_TRACK_STYLE.glow`); a project saved before keeps its look (`withLookOfItsTime` in `project/document.ts`, `LEGACY_TRACK_GLOW`
  in `markerSettings.ts`: frozen values, no format version).
- **Cost**: "Naturel" (natural; zero values, `isIdentityGrading`) mounts **nothing** (no effect, no pass; without atmosphere, no
  composer and no loading of `postprocessing`). Otherwise a few dozen operations per pixel, merged into the existing
  pass. Without atmosphere, switching from "Naturel" to a preset replaces the canvas's native MSAA with SMAA.
- **Interface**: "Couleurs" section of the Lumière tab (`src/ui/GradingPanel.tsx`): preset chips (one
  undo step each), the four sliders as rows.

## Looks (« Ambiances »)

- **What it is** (`src/scene/looks.ts`, pure and tested): a look is a named set of values of settings that already exist: atmosphere on, sun, exposure, night light,
  clouds (mode, cover, base), weather in the scene, snow, colours, bloom and lens flare. It adds no rendering, and no pass or cost beyond that of the settings it turns on.
  The rest is left alone (wind, cloud quality, sea of clouds, depth of field, motion blur, imagery colours).
- **To add a look**: one entry in the table `LOOKS`, and its name `looks.<id>` in `src/i18n/<lang>/light.ts` (five languages). Every look gives every value (`NEUTRAL` holds the ones that are
  mostly 0), so going from one to another leaves nothing of the first behind. `sun` is a moment of the day (`SunChip`), not an hour: it follows the place and the season; noon when
  the moment does not exist (polar day or night). `grading` is a preset of « Couleurs », which then shows its name too, or its own values.
- **Nothing is saved**: the current look is the one that would change nothing if it were applied (`matchingLook` compares `withLook(settings, id)` with the settings), null = « Personnalisé ».
  A project saved before opens on « Naturel » if it kept the defaults, on « Personnalisé » otherwise. Limit: a track without times is lit on today's date, so a look that sets the hour
  can read « Personnalisé » when the project is opened weeks later (sunset has moved by a quarter of an hour).
- **Applying** (`applyPreset` in `src/scene/usePacing.ts`, shared with the presets of « Couleurs »): one undo step; a value that keyframes drive takes the look's on the keyframe at the marker.
- **Interface**: « Ambiance », first section of the Lumière tab (`LooksSection` in `src/ui/SettingsPanel.tsx`).

## Weather in the scene

- `src/weather/sceneWeather.ts` (pure; `settings.weatherScene { enabled, strength }`, "Météo dans la scène" (weather in the scene) checkbox visible with
  the atmosphere and loaded weather): on every frame, the weather under the marker at the sun date (`sceneConditionsAt`:
  interpolated cloud covers, hourly totals and WMO 45/48 fog re-centered on the middle of their hour then interpolated) gives
  `sunScale`, `skyScale`, `hazeScale`, `hazeHeightM`, `shadowStrength`, `exposureCompensationEv`, `desaturation`, `skyVeil`
  (formulas at the top of `sceneWeatherFrom`, bounded, identity for a clear sky, without data or with the setting off; `strength` blends
  toward identity). With o the cloud opacity (min of the total cover and low + 0.6·mid + 0.25·high), w the rain or snow
  wetness (1 − e^(−mm/h ÷ 2) or 1 − e^(−cm/h), the larger) and f the fog: `sunScale` = (1 − 0.8·o^1.5)·(1 − 0.5·max(w, f)),
  down to 0.1 under a rainy overcast; `skyScale` = (1 − 0.35·o^1.5)·(1 − 0.25·w), about 0.5 at worst;
  `hazeScale` = 1 + 2·low² + 8·rain + 12·snow + 16·f, at most 30 (visibility 60 km ÷ `hazeScale`);
  `shadowStrength` = (1 − 0.9·o^1.5)·(1 − 0.7·max(w, f)). A pure function of progress: the export stays deterministic.
- Application (`AtmosphereLayer`): intensities of the `SunLight` and the `SkyLight`, `shadow.intensity`, compensation added to
  the exposure; under the veil, the SH coefficients of the sky light tend toward their luminance.
- `WeatherEffect` (`src/scene/weatherEffect.ts`, after the aerial perspective, same `EffectPass`): the Takram effect has no
  density setting, hence an exponential height fog (β0 = 3.912·(hazeScale − 1)/60 km at ground level under the marker;
  `hazeScale` of the weather, at most 30, analytic integral along the ray; the manual "Brume" slider, a uniform white
  veil, was removed: older projects and presets that still carry `haze` load without it, unknown keys are ignored), veiled sky, distance pulled toward gray under the veil, desaturation; logarithmic
  depth read as in the Takram effect; uniforms prefixed `weather*`.
- Limits: the light, the haze, the veil and the precipitation come from the weather under the marker only, applied to the whole scene (the cloud cover alone varies over the scene: "Volumetric clouds", cover field).

### Export quality tiers (« Qualité d'export »)

- `video.quality` (« Standard » / « Haute » / « Maximale ») sets the bitrate (`encoder.ts`) and, since the tiers, how much the costly
  effects are computed in the export: `QUALITY_TIERS` in `src/export/qualityTier.ts` (pure, tested), applied **at export time only**:
  the project is never rewritten and the preview is unchanged. Stills and the poster take the tier of their request's quality too.

  | Quality | Clouds export quality (`EXPORT_SAMPLES`) | Motion blur, most renders per frame | Bitrate (`QUALITY_BITS_PER_PIXEL`) |
  | --- | --- | --- | --- |
  | Standard | « Rapide » (`low`, 16 slices) | 4 | 0.16 |
  | Haute (default) | « Moyenne » (`medium`, 24 slices) | 8 | 0.28 |
  | Maximale | « Fine » (`high`, 32 slices) | 8 | 0.44 |

- **Precedence**: a value chosen by hand wins over the tier. `settings.clouds.quality` is `'auto' | 'low' | 'medium' | 'high'` and
  defaults to `'auto'` (« Selon la qualité de l'export »): `effectiveRender(quality, clouds)` takes the tier's clouds quality on
  `'auto'`, the hand-chosen one otherwise (both ways: « Rapide » by hand stays « Rapide » at « Maximale », « Fine » by hand stays
  « Fine » at « Standard »). The sub-frame cap has no setting of its own: it comes from the tier and only ever lowers the 8 of
  `SHUTTER_SUBFRAMES`, so a tier never raises anything above the full quality of before. Not a write-through: `'auto'` is what keeps
  the export-time override out of the project (a project saved before keeps its `'medium'`, i.e. the same film as before, shown as
  « Personnalisé »; « Revenir à « Selon la qualité de l’export » » sets `'auto'`).
- **Where it applies**: `CloudsLayer` reads `effectiveRender(request.quality, …)` while an export runs (`useExportStore`, so web, desktop and
  the `--rendu` batch, which all go through the export store, use the same tiers); `ExportController` passes `maxSubFrames` to
  `adaptiveShutterSamples(…, max)` (and `subFrameCount(spanPx, max)`: window = max / (max − 1) of the span, still ≤ `SHUTTER_STEP_PX`
  between renders) and to `shutterSamples`. The count stays a function of the film time and the quality alone: same project + same
  quality → same frames. `subFrameSlices` still splits the clouds' slices exactly among the sub-frames.
- **Reset by a double click** (`resetTo` of `Slider`, `defaultValue` of `RangeField`): a double click or double tap on the track of a
  slider puts the default value back, in the range. A `RangeField` in a `SettingRow` of one number setting takes its default by
  itself (`RowPaths` context, `defaultAt(path)` of `project/apply.ts`); the open sliders pass it (`DEFAULT_SETTINGS`), the camera's
  « Distance » and « Inclinaison » the values of the height chosen above, « Hauteur » the default height.
- **Badges** (`presetBadge`, `PresetBadge` in `PanelSection.tsx`, `preset` prop of `SettingRow` / `RangeField`): « Imposé par Haute » (glacier
  pill after the weight pictogram) on the clouds quality row (Météo) while it is `'auto'`, and on the motion blur slider (Objectif) only
  when the tier lowers its 8 (Standard); « Personnalisé » (light amber pill) on the clouds row once chosen by hand, with the row's
  « Revenir à « Selon la qualité de l’export » » button. The quality row of the export drawer then reads « Qualité de rendu · Personnalisé » (`isCustomised`), lists
  what the quality drives and repeats the button. Depth of field has no lever of its own (see below), only the repetition at each
  sub-frame, which its pictogram counts.
- **History**: the entry's `RenderSettings.clouds.quality` is the quality the export used, and `tier: { subFrames, cloudsByHand }` records
  the cap and whether the hand chose the clouds (optional field added to version 1: older entries parse as before, an older app
  ignores it). « Réutiliser ces réglages » puts `'auto'` back when `cloudsByHand` is false (an entry without `tier` pinned its quality).
- **Not a lever**: depth of field. The `DepthOfFieldEffect` already runs its near-field targets at half resolution (library default), the
  far field and the circle of confusion at full size, and its bokeh taps are shader constants: no one-line change cuts its cost without
  changing the look, so it is left as is (it gets cheaper with the sub-frame cap). To revisit with GPU timings.

## Volumetric clouds

- `@takram/three-clouds` 0.7.6 (MIT, same family and same versions as `three-atmosphere` / `three-geospatial`).
  `CloudsLayer` (in the `AtmosphereLayer` `EffectComposer`, before `AerialPerspective`, which composites them) is mounted only
  with the atmosphere, in `manuel` or `mer` mode, or in `meteo` mode once the weather of the first track (« À la
  suite »: of a stage) is loaded.
- Setting `settings.clouds { mode: 'meteo' | 'manuel' | 'mer' | 'aucun', coverage, altitudeM, seaTopM, seaRender, quality }`
  (default `meteo`, 0.4, 1,200 m, 2,000 m, `volume`, `auto` = the export quality's tier, `Export quality tiers`; `SETTING_CHECKS`: `isValidClouds`; `SETTING_UPGRADES`:
  `withCloudDefaults` for projects saved before `seaTopM` and `seaRender`), "Nuages" (clouds) block of the "Atmosphère
  et météo" section.
- Pure (`sceneClouds.ts`, tested): `cloudCoversAt` gives the cover of the three layers (Open-Meteo low / mid / high at
  the sun date under the marker, via `sceneConditionsAt`; missing layer = total; manual: low = `coverage`,
  mid 60%, high 40%). `sceneCloudsFrom`: the library has only one `coverage`; the layer that asks for the most
  sets it (table measured on the quantiles of the r / g / b channels of `local_weather.png`: cloud fraction → coverage), the
  others are thinned by their exponent `w^e` (e = ln t / ln tᵢ, t = 1 − 2.5·coverage, 1 ≤ e ≤ 8), and beyond 0.4 (nearly overcast
  sky) by their density instead (scaled by Cᵢ / C). Bases: low at `altitudeM` above the lowest point of the track, mid 2 km higher,
  cirrus at max(7 km, ground + 5.5 km), × exaggeration (thicknesses unchanged). Layer "a" (fog) and cloud haze
  turned off: the haze remains that of `WeatherEffect`. Under visible clouds, the `WeatherEffect` sky veil is
  reduced to 30%.
- **Cover that varies over the scene** (`meteo` mode only): `cloudCoverField(series, timeMs, frame)` (pure) asks each
  station of the series for its cloud cover at the sun date (`weatherAt` on a series of that station alone), blends them over a
  32 × 32 grid by inverse distance weighting (power 2, minimum distance 100 m, as between stations in `series.ts`) and turns the
  blended cover of each layer into the `coverage` of three-clouds (`coverageFor`, the table above). The grid is a square of the
  cube-sphere UV space around the scene frame (`uvJacobian` gives UV per metre; the texel centres go back to lon/lat through its
  inverse), wide enough for the farthest station + 10 km (20 to 250 km), fixed in the world: it is not drifted with the wind, the
  weather stays where its stations are. It returns RGBA8 bytes (low, mid, high layer, 0; 255 = `MAX_COVERAGE`), the UV centre
  and 1 / width of the square, and the largest cover of each layer. `zonedCloudsFrom` gives the layers (the bases and
  thicknesses of `sceneCloudsFrom` for those largest covers, but density and exponent 1: no thinning, the field carries the
  coverage). A pure function of (series, film time, place): the export renders the same field as the preview (~1.5 ms for
  12 stations, measured in node). The three-clouds shaders read one global `coverage`, so `patchRegionalCoverage`
  (`scene/cloudShaders.ts`, text patch of `sampleWeather` like the patches of `CloudsLayer`) replaces
  `1.0 - coverage * heightScale` by the coverage of each layer from the texture (`regionalCoverage`, bilinear, clamped to its edge;
  uniforms `regionalFrame`, `regionalAmount`), in the cloud march **and** in the shadow map (both materials, shared uniform
  objects). `regionalAmount` is 0 outside `meteo` mode, so manual, sea of clouds and no clouds render as before. The texture
  is refilled every frame only when its bytes change, and a counter joins `cloudInputs` so that a still preview starts averaging
  again. Without a series or without any cloud value the old uniform path applies (no clouds). A single station gives a uniform
  field. Not the same look as before for a near-overcast sky with layers of different covers: before, the layers needing less
  than the dominant one were thinned by density (the shared global coverage); now each is patchy at its own cover.
- Sea of clouds ("Mer de nuages", `mode: 'mer'`, `seaOfClouds`): a single dense low layer (channel r), mid and high
  layers off, whatever the weather. Its top is `seaTopM`, an altitude above sea level (× exaggeration), the most
  direct reading for a user who knows the altitudes of the route: the summits above it emerge. Choosing the mode
  proposes the top three quarters of the way from the lowest to the highest point of the first track (`seaTopFor`,
  rounded to 50 m; slider « Sommet de la mer de nuages », 300–5,000 m). Thickness 600 m below the top: the base stays
  above the valley floors, so a camera following the track under the sea sees an overcast ceiling instead of a
  white-out, and from above the opaque layer hides the valleys anyway. Coverage 1 (cloudy at mid-height even over
  the empty texels of the weather texture) and exponent 0.5 (texels pulled towards 1): the cloudy threshold of the
  library rises towards the top of the layer for every texel at nearly the same height, so the top is flat at the
  scale of the scene and the shape noise erodes it into billows of 100–200 m, with gentle dips over the empty texels;
  density 0.3 (cumulus 0.2). Same drift with the wind and same export path as the other modes.
  Shape (October 2026, after a real-GPU screenshot: a flat, uniform whitish sheet): coverage 0.95 and exponent 0.75,
  so the dips over the empty texels break the sheet; a crisper threshold (`coverageFilterWidth` 0.3 instead of 0.6),
  a density decreasing from the base to the top (`densityProfile` −0.5·h + 1 instead of 0.75·h + 0.25: dense bottom,
  wispy top), a shape noise of 4 km instead of 3.3 km (`shapePeriodM`, `shapeRepeat` of the effect, cumulus-scale
  billows) and a density of 0.15: the light enters the billows, which shade each other at a low sun, instead of
  a flat white surface. `SceneClouds` carries the optional shape (`CloudShape`) and period; the other modes keep the
  library defaults. The visible tops sit a little below `seaTopM` (the density fades towards the top of the layer).
- Surface sea of clouds (`seaRender: 'surface'`, « Rendu de la mer de nuages » › « Nappe », shown under the top of the
  sea): `CloudSeaSurface`, a mesh of the scene in `AtmosphereLayer` instead of `CloudsLayer` (not mounted then), to
  compare with the volumetric sea on a real GPU. One draw call: a radial grid centred under the camera
  (`buildRadialGrid`: 8 m to 300 km, 256 sectors, rings growing by 1 + 2π/256 so the cells stay square, ~112k
  vertices), lifted in the vertex shader to `seaTopM` × exaggeration minus the relief, along the curvature of the Earth
  (−r²/2R), and displaced into cumulus billows (`seaRelief`, pure and tested, written to GLSL by `seaReliefGlsl` from
  the same constants): rounded domes on a jittered grid (smooth maximum between neighbours) in five octaves from
  2.2 km down to 110 m (75 to 8 m high, unexaggerated) over a 9 km swell, in a domain warped by 380 m; an octave
  covering fewer than `LOD_SAMPLES` = 6 cells (vertex) or pixels (fragment) fades to its mean: noise-free by construction, flat at the
  horizon. Drift: `cloudDrift` of the same wind × film time, as in the volumetric mode.
  Shading (fragment, per pixel): normal by finite differences of the relief, steepened ×2 for the shading only
  (cumulus domes are rounder than a sea can be displaced); sun direction, colour × intensity of the Takram `SunLight`
  and irradiance of the `SkyLight` probe (plus the night fill) set every frame, so golden hour turns it warm; wrap
  lighting (0.25), creases darker than the tops (occlusion from the relief), self-shadowing from the coarse relief
  probed toward the sun at 60, 180 and 450 m, forward scattering (Henyey-Greenstein, g 0.6) through the rims and thin
  tops; seen from below, a grey overcast ceiling. The aerial perspective hazes it like the terrain.
  Soft edges: a 256² grid of terrain altitudes over the terrain area (tracks + `AREA_MARGIN_M`, lon/lat of the
  samples computed once per area), a half-float texture sampled again (debounced, flushed by the export) when tiles
  arrive; the cloud fades over its last 120 m (× exaggeration) above the terrain (`edgeFade`) and is discarded where
  invisible (no depth written). A pure function of the settings, film time and camera: the export draws the same sea.
- Wind: the archive's wind at the start of the outing (constant for the film, 4 m/s westerly breeze by default); in « Manuel »
  and « Mer de nuages », « Vent » (`clouds.windKmh`, 0–100 km/h, 15 by default, 0 = still) from `windDirection` (the weather's, or one of the
  eight compass points), also in « Météo » with `windByHand` (`settingsWind`); × 2 at altitude
  × `CLOUD_TIMELAPSE` (20). Drift = wind × film time (`playback.timeS`, otherwise `clock.timeAtProgress`): offsets of
  the weather texture (Jacobian of the shader's cube-sphere UV, `weatherOffsetFor`) and of the shape textures (ECEF
  displacement × repeat) set directly on every frame, library velocities at zero: nothing accumulates.
- Quality: preview with the `low` preset, full resolution (half until October 2026). While the view changes (camera, sun, cover, layers or
  drift differ from the previous frame: `cloudInputs`), temporal upsampling: one pixel in 16 is marched per frame and
  the others are reprojected, cheap but never averaged: each pixel keeps the single noisy ray marched for it, and on
  the dense sea of clouds the jitter of the march start (up to two steps of 150 m and more) showed as a regular grain
  of 4 × 4 cloud pixels (8 × 8 screen pixels at half resolution: the speckle of the user's real-GPU screenshot) that
  a still view kept for good, whatever the number of frames drawn. Once the inputs are those of the previous frame
  (`previewCloudPass`), every pixel of the pass is marched with the marches of the `low` preset (`STILL_MARCH`: 200
  steps of at least 100 m, 25 for the shadow map) and the frames are averaged (`temporalAlpha` 1, 1/2 … 1/32: the
  first discards the upsampled history), the clouds asking for frames until 32 are averaged; any change goes back to
  upsampling and `PREVIEW_MARCH`. Cost: while the view moves, 1/16 of the canvas pixels marched per frame (1/64 at
  half resolution before); once still, 32 frames marching every pixel, ~0.5–1 s on a real GPU (estimate; the first
  one compiles the variant of the shader without upsampling once); the view stays interactive, any input goes back
  to upsampling. Export (`isExportBusy`): preset `effectiveRender(request.quality, settings.clouds).cloudsQuality` (`settings.clouds.quality`, or the tier of the export quality on `'auto'`), full resolution, no upsampling and no
  shadow map TAA; the effect's `update` is wrapped: 16 / 24 / 32 renders per frame (`EXPORT_SAMPLES`, low / medium /
  high; 2 / 4 / 6 before) with the frame counter set to k (noise slice) and `temporalAlpha` = 1/(k+1) — the first
  discards the history, the following ones average (still camera, zero velocity). An exported frame therefore never
  depends on the previous ones; only the render of a (sub-)frame draws at all (see "Video export"). The export cost of the clouds grows in
  proportion (×6 for "Moyenne"). With the motion blur, the slices are shared among the sub-frames of the shutter
  (see "Lens").
- Grain, measured with SwiftShader (sea of clouds at 1,800 m, noon, still view 681 × 383, no terrain; mean absolute
  difference between neighbouring pixels in a cloud-only crop, 8-bit, 0.6 on a smooth sky): before (upsampled, never
  averaged) 5.9; still view averaged over 32 frames 0.7–0.9 at half resolution, 1.0 at full resolution (sharper); exported frame
  "Moyenne" (medium) 9.7 with 4 renders, 2.4–2.9 with 24 (real shape detail included). Two still views differing only
  by their noise slices: 1.46 apart with the golden-ratio noise, 1.99 with the former one. The grain is the march, not
  SwiftShader: the sky and the terrain of the same frames are smooth (0.6), and the same speckle shows on the user's
  real GPU. A plain average of the export renders (no variance clipping) was tried and dropped: its brightness
  depended on the noise slices (unexplained). Verified: the root cause (upsampling keeps one noisy ray per pixel, the
  resolve shader never averages it) and the numbers above; inferred: the cost on a real GPU.
- Local resources: textures served at `/clouds/` by the `vite.config.ts` plugin (~2.8 MB). The spatio-temporal blue
  noise (STBN) of the Takram examples is not in the package (downloaded from GitHub, NVIDIA license): it is
  replaced by an interleaved gradient noise generated at startup (`cloudNoise.ts`, 128 × 128 × 64; slice z shifted by
  z × the golden ratio, modulo 1, so that consecutive slices stratify the march start of a pixel), also passed to
  `AerialPerspective` (otherwise it downloads it as soon as the clouds provide their shadow map). Nothing is downloaded
  from GitHub.
- Limits: layers at a fixed altitude for the whole film; in the preview, temporal upsampling
  trails when the camera moves fast, and the moving or playing preview keeps the grain of the upsampling (only a still
  view and the export average); high cost on a weak GPU ("Aucun" (none) mode). The edge of the sea of clouds against
  the relief is where the march stops on the depth of the terrain: three-clouds 0.7.6 has no option to soften it
  (no soft-particle or depth-fade parameter); the lower density and the wispy top of the sea soften it somewhat.
- Cloud shadow map (`SHADOW_MAX_FAR_M` = 50 km, `shadow.temporalPass` off): by default the library spreads its
  cascades over the camera's far plane (5,000 km here, `FlyoverCanvas`), so the first of the two 256² cascades of the
  preview covered ~1,000 km; below a sun of ~35° every cloud turned black (SwiftShader, every mode). Limited to
  50 km, the clouds render down to a sun at the horizon, self-shadowed; the reprojection of the shadow map still made
  the clouds beyond its range black at a low sun, so it is off (export already without it; the preview averages the
  jitter of the shadow map with the frames of a still view). Beyond 50 km the clouds get the light of the short march
  towards the sun only. Verified with SwiftShader (golden hour, sea of clouds, with relief): black before, lit and
  self-shadowed after; not yet on a GPU. The resolve also drops a non-finite history or output (`guardResolve`,
  defensive: a single NaN frame would otherwise stay in the history for good).
- **Cloud shadows on the terrain**: the terrain is lit by three's lights (`SunLight`), which know nothing of the clouds,
  but the cloud shadow map (Beer shadow map, `effect.atmosphereShadow`) already reaches `AerialPerspective`, which only used it to
  dim its own post-process lighting (its sun light, not used here), so its result was never used. `patchCloudShadow`
  (`scene/cloudShaders.ts`, text patch of its fragment shader, applied on the first frame the effect exists by
  `addCloudShadow` in `AtmosphereLayer`) multiplies the colour of a terrain pixel (depth < 1, before the clouds are composited
  over it, so the clouds themselves are not dimmed) by `mix(1, sunTransmittance, strength · sunShare)`: `sunTransmittance` =
  exp(−optical depth) read from the shadow map by the library's own PCF (8 taps, 4 on a phone or tablet, jittered with the
  noise texture), `sunShare` = share of the sun in the irradiance there (`GetSunAndSkyIrradiance` on the local vertical:
  the shader has no normal of the relief, a horizontal surface is assumed), `strength` = the weather's `shadowStrength`
  (the sun is already dimmed under an overcast, so the shadows fade there instead of darkening twice), 0 with the
  « Ombres des nuages » checkbox off (`settings.cloudShadows`, default on, Lumière › Atmosphère; no shadow-map read then), without clouds, in « Nappe » mode (no shadow map) and at night
  (the sun share is 0). The shadow map was already rendered for the clouds themselves: the added cost is the per-pixel
  read. The export pins the `frame` uniform of the aerial perspective (the dither slice of its PCF) so the same frame
  gets the same noise whatever the renders before it. Limits: the shadow map covers 50 km from the camera
  (`SHADOW_MAX_FAR_M`) in two cascades of 256² texels in the preview; cirrus (no `shadow` flag in three-clouds) cast none; the
  shadow darkens everything drawn under it (track, marker, sprites) like the terrain; no relief normal, so the darkening of a
  slope facing the sun is under-estimated; software GL only (SwiftShader), not seen on a real GPU.
- **Night**: the atmosphere lights the clouds with the sun and sky only, so they went black at night. `addNightFill`
  patches the march shader (sky-light line) with a `nightIrradiance` uniform set each frame to the terrain's night fill
  (hemisphere sky colour × `nightFillIntensity`): constant moonlight, no moon phase or position. Occlusion unchanged (a
  cloud hides the marker and the track). Not yet checked on a GPU.

## Reflective water

- **Data**: OpenStreetMap through Overpass (same client, queue and 30-day cache as the landmarks:
  `cachedOverpassQuery`, `runOverpassQuery(…, parse)`), **two requests per track of the film** (`useFilmTracks`: the first track, every
  stage « À la suite », every racer of the ghost race; `useTrackResults`) and only if `settings.water.enabled`.
  The first, the water areas:
  `way` / multipolygons `natural=water`, `waterway=riverbank`, `water=*` in the boxes of the track corridor widened to 8 km,
  `out geom qt` (~600 kB, 3–4 s for the sample; `docs/sources.md`). A track removed or changed, the layer switched off or
  unmounted gives its request up (`useTrackResults` aborts its `signal`); the query is shared (`sharedOverpassQuery`: a caller
  that gives up gets an AbortError, the query is cancelled — never sent if still queued — once nobody waits for it, so
  StrictMode's double effect costs nothing on the network). A failed request is only
  retried on the next track or setting change. The second (`waterLinesQuery`) gives the **coastline** (`natural=coastline`
  ways, in the same 8 km corridor) and the **waterway lines** (`waterway=river|canal|stream` ways, in a narrower 4 km corridor,
  `WATER_LINE_MARGIN_M`: streams are many), `out geom qt`. The layer asks the areas of every track, then the lines of every track, one request at a time, and shows each answer as it arrives (the lakes
  do not wait for the heavier second request); the status chip stays « loading » until every answer is in and says « erreur » if any failed. The answers
  are kept by track id and merged for drawing (`mergeByTrack`, `osm/byTrack.ts`: the shapes of the tracks still in the film, each shape once, told by its id and its first point and point count), so removing a track drops its water at once and an answer that arrives late is ignored. Measured on four tracks (2026-10-22, `docs/sources.md`): 0.55–1.1 MB, 21–39 s
  on a busy public server, 40–76 kB once reduced.
- **Pure reduction** (`water.ts`, tested): relation rings stitched end to end from their ways (direction irrelevant,
  unclosed ring dropped), inner rings attached to the outer ring that contains their first point, member way of a
  returned relation ignored, Douglas–Peucker 4 m, polygons < 2,000 m² discarded, the 300 largest kept, coordinates to 1e-6°;
  `lake` (flat surface) or `river` (`waterway=riverbank`, `water=river|stream|canal…`). Only this compact result is cached.
  **The sea** (**not drawn**: `waterLinesQuery` does not ask for the coastline, so `parseWaterShapes`
  finds none and `seaPolygons` returns nothing. The aerial photos show the sea; a flat plane over the DEM ends on hard lines at
  the corridor's edge and lets the DEM's coastal noise and spikes show through. The code below is kept, unreached.)
  (`coast.ts`, tested, `parseWaterShapes` → `seaPolygons`): by OSM convention the land is on the LEFT of a coastline
  way and the water on its right. Ways are joined end to end **in their own direction only** (`chainCoastWays`), cut to the
  corridor (`clipChainsToBoxes`: `out geom` returns whole ways, and only the segments that cross a box are counted),
  simplified at 8 m, coarser while the corridor holds more than 20,000 points (`reduceCoast`). The corridor boxes overlap (their margins), and
  translucent water drawn twice would show: they are cut into disjoint rectangles (`seaCells`, the grid of every box edge). In
  each rectangle the coast is clipped (Liang–Barsky); every piece enters and leaves through the rectangle's edge, and the sea is
  the ring made of the pieces and of the edge walked **clockwise** from each exit to the next entry (water on the right all the
  way round; the corners of the rectangle are added). A closed ring inside a rectangle is an island (counter-clockwise: a hole of
  the sea that contains it) or a lagoon (clockwise: a polygon of its own). A rectangle crossed by no coast is all sea if an island
  stands in the open sea (not one inside a lagoon ring), else decided by the side of the **nearest coast** (`seaSide`: its own side inside a segment, the sum of the two
  normals at a vertex), else nothing. **Fallbacks**: a rectangle crossed by a coast whose pieces do not close (data cut off, crossing
  ways) becomes a flat rectangle, because the sea plane is at 0 m and hides under any land above it (so it also floods land at or
  below 0.5 m in that rectangle: the known limit); a rectangle that fails with no coast across it is left out; and **without a single coastline nothing
  is drawn at all**, so a polder or flat land at 0 m stays land. Result: polygons of kind `sea` (`sea/<cell>#<n>`), e.g. 2
  polygons of 2,358 vertices and 69 holes (islands) on the Brittany coast, 54 ms.
  **The lines** (`parseWaterLines`, `WaterLine { id, kind, width?, points }`): cut to the 4 km corridor (a way that leaves and comes back
  gives `way/<id>#<n>` pieces), tunnels and culverts left out, simplified at 4 m,
  ways under 30 m dropped, the widest then the longest kept up to 200 km (`MAX_LINE_LENGTH_M`). The cache keeps the kind and the
  `width` tag only (metres, the first value of « 2;3 », another unit ignored; clamped 1–150 m); the width of a kind without a tag (`LINE_WIDTH_M`: river 12 m, canal 8 m, stream 2.5 m) is read
  when the water is drawn (`lineWidthM`), so changing it needs no new request. When the area polygons are known, the part of a line
  inside a polygon (riverbank, lake, sea, holes excepted) is cut out (`runsOutside`, rings and boxes built once by `waterCover`: a run keeps its first point inside so the
  ribbon reaches the polygon), so nothing is drawn twice.
- **Pure mesh** (`waterMesh.ts`, tested): polygon cut by a grid of square cells (60 m, at most 40 per side,
  Sutherland–Hodgman of each ring against each cell), each piece triangulated with its holes (`ShapeUtils`, earcut). The
  grid puts vertices inside the water: a river follows its valley and the opacity fades toward the bank (`fade` = distance to the closest
  edge / 40 m, capped at 1). **The sea** fades at no shore: where the relief rises above the plane the land hides the water, so the
  shore is the relief's own. It is only drawn in the corridor it was cut to, so it fades towards the corridor's edge instead
  (at full strength it ends on straight lines and steps across the open water): `buildSeaMesh(polygon, corridor)` cuts the
  polygon by a grid (500 m, at most 40 per side) and `fade` = distance inside the corridor (the largest of the distances inside each of its
  boxes, `corridorBoxes(track, WATER_MARGIN_M)` of every track) / `SEA_EDGE_FADE_M` 3 km, capped at 1. Without a corridor it
  triangulates the polygon as it is, `fade` 1. **A line river** (`riverStrip.ts`, tested `buildRiverStrip`): the polyline resampled every 10 m
  (`STRIP_STEP_M`, the track's step, so the ribbon follows its valley: 60 m pieces cut through a steep slope and the stream showed in broken bits), three vertices per sample (left bank, middle, right bank, banks mitred
  at bends up to twice the half-width), `fade` 1 in the middle and 0 on the banks (`EDGE_FADE`), triangles counter-clockwise like
  the lakes'. The ribbons of a track total at most 20,000 samples (`MAX_LINE_LENGTH_M`, 200 km, at 10 m), mostly far fewer.
- **Draping** (`WaterLayer`, in `TerrainLayer`): like the track, `engine.sampleHeight` × exaggeration + 2 m, re-draped
  (debounced, flushed by the export via `registerDrapeFlush`) on each `engine.onChange`. A lake is flat at the 90th percentile of the
  heights of its vertices away from the shore (`fade` ≥ 0.5; the median of all of them when fewer than 4: `lakeLevel` in
  `waterMesh.ts`): a low level let the relief of the lake (DEM noise, tile seams, coarse levels of detail rising towards the
  banks) poke through the water as dark patches. A polygon with no known height waits for its tiles.
  The **sea** is flat at 0 m (the datum of the relief: scene heights are above mean sea level) + `SEA_LIFT_M` 0.5 m, so a beach a
  little above the datum is not flooded; it needs no tile (`pieceHeights`), the same on every exaggeration (0 × any factor).
  A **ribbon** takes the height of its middle vertex for its three vertices (the water is level across the river); a sample
  whose tile is not loaded takes that of the nearest known one along the line (`stripHeights`), none known: skipped.
  A single merged geometry (one draw call), `raycast` neutralized (track picker, camera), `depthWrite` off. No polygon offset: the canvas uses a logarithmic depth buffer, where
  the fragment shader writes the depth and the offset has no effect.
- **Rendering**: `MeshStandardMaterial` (roughness 0.08: sun glint from the `SunLight`, terrain shadows) extended in
  `onBeforeCompile`: a flat surface (normals up; the waves it once had faded out below ~8 pixels, so a flyover never
  showed them); sky reflection = Schlick Fresnel (F0 0.02) × 1.5 × irradiance of the Takram sky probe (`lightProbe`)
  in the reflected direction raised above the horizon / π (fixed glacier color without the atmosphere); opacity = bank fade
  × mix(0.82, 1, Fresnel) × `strength` (1 for the sea: `waterAmount = mix(waterStrength, 1, waterSea)`, the slider is that of the lakes and rivers). A function of the settings only: the export stays deterministic. The sea is told
  from the rest by a vertex attribute (`waterSea`).
  **Ice**: a second attribute, `waterLake`, marks the lakes (not the river areas, the sea or the ribbons). The material reads the terrain's own
  `snowUniforms` (`snowLine`, `snowBand`, `snowExaggeration`, the same objects, no copy) and, for a lake whose altitude
  (`(y + r²/2R) / exaggeration`, like the terrain's) is above the line, blends over the same `smoothstep` of the band `waterIce` from 0 to 1: albedo
  (0.78, 0.83, 0.90) (the snow's, a little bluer), roughness 1 (no sun glint), no sky reflection, opacity 1 × strength. The limit is torn by the terrain's own noise (`SNOW_NOISE_GLSL`, `snowRagGlsl`), so the lake and its shore reach full white together. « Manuelle » and « Aucune » follow the same uniforms; a function of the uniforms only, so
  the export is deterministic.
  **Minimum width of a ribbon**: the drape gives each vertex of a ribbon `waterEdge`, its offset from the middle vertex (`ribbonEdgeOffsets`, zero elsewhere); the vertex shader
  pushes the banks along it so that the ribbon is at least `MIN_STREAM_FRACTION` of the frame high on screen (1.5 px of a 1080 p frame: size of a pixel at
  its depth `depth × 2 / projection[1][1] × fraction`), up to `MAX_STREAM_WIDENING` (4) × its width. The fraction of the frame rather than pixels: a function of the camera and the
  projection only, so the export frames the same streams as the preview, whatever its resolution.
- **Setting**: `settings.water { enabled, strength }` (true, 1; `SETTING_CHECKS`: 0 ≤ strength ≤ 1), "Reflets sur les lacs
  et rivières" (reflections on lakes and rivers; the field is the same as in the older labels, so the
  render history and the old projects are unchanged) checkbox and "Intensité des reflets" (reflection intensity) slider in the "Fond de carte" section.
- **Limits**: the reflection is that of the average sky (SH probe), neither of mountains nor of clouds; lakes at DEM level (no OSM
  level); only the 8 km corridor is queried (4 km for the lines); the sea is flat (no tide, no swell, no depth colour) and its shore is
  the OSM coast cut by the relief, so a DEM below 0.5 m just inside the OSM coast is flooded (tidal flats, estuaries up to the
  limit OSM maps as coast); a river mapped in a gap of its own riverbank polygon is drawn over it; a stream is a 2.5 m ribbon,
  widened up to 4 × from high, so from the orbit it is a thin, faint line (the fade towards its banks is kept); rivers, ribbons and the sea never freeze (moving water; only the
  lakes do); a lake freezes by its DEM level; lines are only the 200 km widest; the sea of two tracks whose corridors overlap is cut into different rectangles for each, so it is drawn twice there (translucent, a little darker), and a river cut differently by two corridors is drawn twice there too (sea cells and river pieces are numbered per corridor and kept; a lake or a riverbank is one shape whatever the corridor and is merged). A film of many stages waits longer: the Overpass policy allows one request at a time, so two requests per stage queue one after the other (a cached stage costs nothing). The "© contributeurs OpenStreetMap" credit (status bar and
  export) reads « Repères et eau » when the water is drawn (`overlayCredits` `water`, `useWaterStore.polygons`: sea polygons and
  lines count with the lakes).

## Imagery colours (« Couleurs de l’imagerie »)

Six sliders in « Carte › Fond de carte » (`settings.imageryGrading { brightness, contrast, saturation, warmth, tint,
greenery }`; the first five centred, −1..+1, « Verdure » (`greenery`) 0..1 from the left; checked by `isValidImageryGrading`).
They change the aerial and satellite images of the relief only: the film grading above acts on the whole image (sky, track,
labels) and cannot fix a yellow image alone. Any imagery source gets it. The ↺ of « Fond de carte » resets the six.

- **IGN photos**: from z13 on they lie under a grey veil (darkest areas at 35 to 55 out of 255, Esri's at 0 to 25) with half the
  saturation of Esri's; the z12 tiles and coarser are another mosaic without it. `ignColours` (0 or 1, in the same setting, not
  shown) runs `imageryIgn` before the sliders on the tiles from z13: a power per channel and, for vegetation, gains instead,
  since a power turns the woods black; snow is left as it is. No texture read, one `pow`. The uniform stays 0 with any other source.
- **Where its numbers come from, and how to fit them again**: Esri World Imagery is the reference. At 26 places in France (towns,
  woods, meadows, fields, high mountain, lakes, of several regions), take the same 3 × 3 tiles at z15 and z17 from both sources,
  averaged by blocks of 4 × 4 pixels, and from the infrared layer `ORTHOIMAGERY.ORTHOPHOTOS.IRC`. Its index (NIR − R) / (NIR + R) above
  0.13 marks vegetation (dark: woods, light: grass), whatever the colours of either photo; brightness and hue tell rock, roofs,
  streets, snow, water and shadow. Minimise the gap between the average colours **of each kind**, in sRGB, weighted towards woods
  and grass (least squares over all the pixels paints rock green, `docs/benchmark.md`), then look at a town park, a scree, a
  river and snow side by side. In 1.7 the average gap was 16.5 out of 255; it is 6.5 with these numbers (woods 12.7 → 1.7, roofs
  16.5 → 3.7, snow 31.6 → 5.4). What is left is mostly rivers and the lower contrast of the foliage in the IGN photos.
- **Defaults**: the sliders at 0; `ignColours` 1 with the IGN photos, 0 with any other source. `imageryGradingForSource` sets it when
  the source changes (the picker through `chooseImagerySource`, in the same undo step, or the first track through `addTracks`);
  the sliders are never rewritten.
- **Old projects**: `withIgnColours` (`SETTING_UPGRADES`) reads a grading without `ignColours`: the six values an IGN project
  started with up to 1.7 (`FORMER_IGN_SLIDERS`), never touched, become the new start; any other values keep `ignColours` 0, so the
  same picture as before. « Couleurs vives » (`imageryVivid`, 0..1, IGN only) is gone: `withVividAsGrading` (`project/document.ts`,
  run by `parseProject` like `withLookOfItsTime`) opens a file that has the key, or has no `imageryGrading`, with
  `FORMER_IGN_SLIDERS` times the old value when its source is the IGN photos (a file without the key had it at 1), else at 0.
  No project version change: the old file is told by its keys.
- **Values** (`src/terrain/imageryGrading.ts`): the type, the defaults, the start on the IGN photos, the ranges and the source rule, without
  three.js, since the store and the panels read them on the first screen (importing the shader there put three.js in the
  first-screen bundle and broke its size budget).
- **Shader** (`src/terrain/imageryGradingShader.ts`): `applyImageryGrading(material)` is applied after `applySnow`, so its
  code runs first after `<map_fragment>`, before the snow and the lighting: the sun, the sky, the haze, the track, the labels
  and the overlay are untouched. First « Verdure » (`greenerColour`, tested, the GLSL follows it step by step): in sRGB the
  hue of yellows and beiges leans towards green (up to 24° × `greenery` and 30% more saturation, weighted by the closeness
  of the hue to yellow: full from 40° to 60°, none beyond 25° and 75°; not by saturation, since dry grass is a dull beige, only
  a tiny gate keeps greys, snow and pale rock out). Greens, blues and reds do not move. Then, in the order of the film grading: gain (white balance of
  `src/core/color.ts`, times 2^brightness: ±1 stop) → saturation (mix with the luminance, clamped) → S curve in sRGB
  (slope 2^contrast).
- **Uniforms** (`imageryGradingUniforms`): set each frame by `TerrainLayer` from `shaderParams`, which is null when the six are 0:
  `imageryGradeOn` is then 0 and the code is skipped (`if (imageryGradeOn > 0.0)`), so the cost at 0 is one test. No tile is rebuilt.
  The programs stay shared (`openflyover-terrain-snow-imagery-grading`).

## Snow (« Neige »)

Above a snow line computed from the weather of the day, the terrain turns white, so a winter outing no longer looks like the
summer aerial photo. Settings in « Météo » › « Neige » (`settings.snow`).

- **Data** (`src/weather/openMeteo.ts`): `snow_depth` (hourly, metres of snow on the ground) is one more hourly variable of the
  request that already brings `temperature_2m` and `snowfall`: same request, archive or forecast, same cache. The snow depth is
  optional: a response without `snow_depth` parses with an empty column, and a day cached before it existed is used as it is
  (snow depth unknown, the rest of the weather unaffected, and no snow for that day). Checked on both endpoints (`docs/sources.md`). The station's `ele`
  (the recorded altitude of the track the values are downscaled to) is the altitude of the line; a track without altitude has
  no station elevation and so no snow line.
- **Model** (`src/weather/snowLine.ts`, pure, tested): for the UTC day of an instant, at each station,
  `snowOfDay` takes the mean temperature `T` (≥ 12 valid hours), the deepest snow `D` and the snowfall total `F`.
  Without station elevation (`unknown: 'altitude'`), enough temperature or any snow depth (`unknown: 'data'`) the snow is
  unknown, which the panel says. `D = 0` and `F < 0.1 cm`: no snow (nothing says there is any, whatever the cold). Else the
  line is the freezing level `E + T / 0.0065` (6.5 °C per 1000 m from the station elevation `E`); with `D ≥ 2 cm` the snow lies
  at the station, so the line is the lower of the two. Clamped to 0–6000 m. The transition band is 150 m for a settled cover
  (`D ≥ 20 cm`) and 300 m otherwise (patches, a fresh fall). `snowLineAt` memoises each station's day and keeps the line
  from jumping in one frame: the stations are weighted by inverse squared distance (like `weatherAt`), unknown ones left
  out, and a day gives way to the next linearly over the hour before and after midnight UTC (a bare day counts as a line at
  6000 m; the local day is not used: the response's UTC offset is not kept);
  `snowLineAtProgress` reads the recorded time and position under the marker; `resolveSnow` picks the manual line
  (« Manuelle », band 200 m), none (« Aucune ») or that of the weather.
- **Shader** (`src/terrain/snowShader.ts`): `createMaterial` of the terrain engine calls `applySnow`, which extends the tile's
  `MeshStandardMaterial` in `onBeforeCompile` (one shared program, `customProgramCacheKey`), the way the water does. The
  vertex shader passes the world position and the cosine of the slope (normal · up); after `map_fragment` the fragment shader
  blends a snow **albedo** (`snowAlbedo`, see "Light" below, × the luminance of the imagery, so its relief stays faintly visible) over
  `diffuseColor` where the cover is above 0. Being albedo, the sun, the terrain shadows, the sky light (blue in the shade),
  the exposure and the grading treat it as any ground, and the aerial perspective and the water layer are untouched. Cover =
  `smoothstep` of the altitude across the band, the limit torn by a 3-octave hash noise of the world position (70, 25 and 9 m
  cells, faded out where a cell is under ~2 pixels: no texture read, no shimmer), times `smoothstep(0.62, 0.85, slope cosine)`:
  nothing beyond ~50° (the rock stays), all of it under ~32°. The altitude is `(y + r²/2R) / exaggeration` (`r` the distance to
  the origin of the local frame, `R` the Earth radius: the flat local frame drops away from the ground by ~31 m at 25 km). With no
  snow (`snowLine` = 10⁶ m) a uniform branch skips the whole block.
- **Light** (`setSnowLight`, called each frame by `AtmosphereLayer` once its lights are updated): the exposure (5) is that of the
  ground. A true snow albedo (linear 0.80, 0.83, 0.88) came out at 2.3 on a flat ground at noon, and the tone mapping squeezes
  all that is above 0.76 into the last quarter: every slope ended on the same white. It was pink because the daylight of the
  model is reddish in linear sRGB (1.69, 1.43, 1.34 on a flat ground at noon). By day the albedo is therefore lowered so that a
  slope half-way between the flat and one facing the sun comes out at 0.95 (`SNOW_WHITE`; the automatic exposure is used, so « Exposition » still brightens the
  snow), and balanced so that this daylight is white (`DAYLIGHT_BALANCE`). It turns to the plain albedo between 40° and 10° of sun
  elevation: a low sun and the night burn little out, and their colour is wanted. `snowBounce` adds, by day too, the light the
  sunlit snow around sends back (12 % of the sun on a flat ground): the sky of the model alone leaves the shadows almost black next to it.
  Without the atmosphere the snow keeps its own albedo. The glaciers and the ice of the lakes read the same two uniforms.
  Cost: one multiply-add per pixel, no texture read, no pass.
- **Driver** (`src/scene/SnowLayer.tsx`, mounted in `FlyoverCanvas.tsx` as a child of `TerrainLayer`): each frame sets the shared uniforms `snowUniforms` (line, band,
  exaggeration) from the settings, the track under the marker (`trackUnderMarker`, so each stage of « À la suite » follows its
  own weather) and the weather store: a function of the film progress, so the export draws what the preview shows (one
  exception: a stage whose weather is loading or failed keeps the line of the stage before, kept in a ref, while some weather is loaded). A change
  of the weather store or the setting wakes the on-demand renderer.
- **Setting**: `settings.snow { mode: 'meteo' | 'manuelle' | 'aucune', lineM }` (`meteo`, 2000 m; `SETTING_CHECKS`: known mode,
  0 ≤ line ≤ 4500). An old project has no `snow` key and opens with the default; the project format is unchanged. Part of the
  « Carte » preset family. The panel (`SnowControl` in `SettingsPanel.tsx`) says what the weather gives at the start of the
  first track (« Neige au-dessus de 1 400 m », rounded to 50 m) or why there is none (weather off, not loaded, no snow that day).
  The manual line is not keyable on the timeline: keys are a closed list of parameters (`FILM_PARAMS`).
- **Limits**: the snow depth is the model's (a ~9 km cell chosen near the requested elevation, 2 cm of snow is already
  « snow at the station »); the mean temperature of the day hides night frost and afternoon thaw; one line for the whole view
  (no difference between sunny and shaded slopes, no wind drift); permanent snow that the weather does not mention is drawn only where
  OpenStreetMap maps a glacier (see "Glaciers"), not on a snowfield it does not map; the panel describes the first track only; lakes above the line freeze (see "Reflective water": ice, the same band, rivers and the sea stay water); not in the render history (`RenderSettings`).
- **Tuning**: the physics constants are at the top of `snowLine.ts` (lapse rate, 2 cm and 20 cm thresholds, bands); the look
  is in `snowShader.ts` (`fragmentSnow`: noise cell sizes, slope thresholds, albedo, 0.94 maximum cover).
  `snowUniforms` and `SNOW_NOISE_GLSL` (same file) are also used by the glaciers.
## Forests (« Forêts »)

Wooded valleys looked flat: the aerial photo shows the trees painted on the ground. Trees are now drawn as simple 3D volumes
where OpenStreetMap has forests. Same pipeline as "Reflective water": Overpass query, pure reduction, pure placement, drawing
draped on the relief.

- **Data** (`src/osm/forest.ts`, pure and tested): same client, queue and 30-day cache as the landmarks and the water
  (`cachedOverpassQuery`, `runOverpassQuery(…, parse)`), one request per track of the film (`useFilmTracks`, as the water) and only if `settings.forest.enabled`: `way` /
  multipolygons `landuse=forest` and `natural=wood`, `out geom qt`, in the boxes of the track corridor widened to **5 km**
  (`FOREST_MARGIN_M`; 8 km sent 3 MB on the sample, 5 km 0.8 MB: `docs/sources.md`). `leaf_type` (`needleleaved`,
  `broadleaved`, `mixed`) is kept when present. The request is given up like the water's (`sharedOverpassQuery`, cancelled once
  nobody waits for it); the polygons of the tracks still in the film are merged (`mergeByTrack`: by OpenStreetMap id and geometry). A failed request is only retried on the next track or setting change; the status chip « Forêts » (`scene/forestStatus.ts`, set by `ForestLayer` from `useTrackResults`: `idle` when « Forêts » is off or without a track; while a request is waiting `queued` until the Overpass queue reaches the first one still waiting (`onStart`, the 4th argument of `fetchTrackForest`), then `loading`; then `error` if any track failed, else `ready`; `error` comes with a hint saying the trees are
  simply missing and retried on the next track or setting change; hidden when « Forêts » is off) tells the wait that follows.
- **Pure reduction** (`parseForest`): the water's helpers (`stitchRings`, `ringAreaM2`, `pointInRing`, imported from `water.ts`, which
  is not modified): relation rings stitched, inner rings attached to the outer ring that holds them, member ways of a returned
  relation ignored, Douglas–Peucker 8 m (`FOREST_SIMPLIFY_M`), polygons < 5,000 m² dropped (`MIN_FOREST_AREA_M2`), the 600 largest
  kept (`MAX_FOREST_POLYGONS`) within 40,000 vertices in all (`MAX_FOREST_VERTICES`, largest first, so the entry stays far below `MAX_CACHE_ENTRY_CHARS` = 1.5 MB, beyond which `writeCache` does not write: a huge entry would evict the landmarks and water), coordinates to 1e-5° (~1 m); the `leaf` key is absent when OpenStreetMap does not say. Only
  this compact result is cached (sample: 64 polygons, 6,700 vertices, 130 kB in the cache).
- **Pure placement** (`src/scene/forestPoints.ts`, tested): `placeTrees(polygons, { density, maxTrees, paths })` gives the trees in
  **chunks** of the ground (squares of `CHUNK_M` = 1,500 m, in an equirectangular frame at the latitude of the middle of the tracks, rounded to 0.01°: the same whatever the order of the tracks). In
  a chunk, each forest is cut to the square (`clipRing`, so the point-in-polygon tests run on short rings), and a tree stands in
  every cell of a lattice whose spacing is √(10,000 / density) m, at a position **hashed from the cell** (`hash01`, integers, no
  random generator, no state), kept if it falls in the chunk, inside a forest and outside its holes. Height 8–22 m, variation of the
  colour and turn are hashed from the cell too: **same data, same density, same budget, same trees**, in any order of the
  forests (they are sorted by id), so the export draws what the preview shows. Kind: `leaf_type` `needleleaved` → conifer,
  `broadleaved` → broadleaf, `mixed` → by hash, absent → `BY_ALTITUDE`: conifer above 1,200 m (`CONIFER_ALTITUDE_M`), decided when the
  tree is draped, where the height is known (`treeKind`).
  **Thinning with the distance to the track** (`densityFactor`): full density up to 2 km, falling linearly to 40 % at 5 km (the flyover
  sees the near forests closely, the far ones as a texture). The distance of a chunk is to the **nearest of the film's tracks** (`distanceToPaths`: « À la suite » stages, ghost racers).
  **Budget, thinning rather than cutting** (`thinning`): from the area of the forests in each chunk (clipped, holes
  taken off) the placement knows the trees each chunk would hold at its density, and asks `thinning` for the share each keeps so that
  the total fits `maxTrees` (`deviceBudget().maxTrees`): all 1 when it fits, else `MIN_THINNING + (1 − MIN_THINNING) × (1 − u)^k`
  with `u` the distance of the chunk from the nearest one to the farthest one (0..1), `MIN_THINNING` = 5 %, and `k` the gentlest
  exponent that fits (bisection): the near chunks stay at full density, the far ones fall towards 5 %, **every chunk with a
  forest stays**. The lattice spacing of a chunk is then √(10,000 / (density × `densityFactor` × share)), so a thinned chunk keeps the
  same hashed trees as a denser one, only fewer. The distance of a chunk to the tracks (`indexPaths` / `distanceToIndex`) goes through blocks of 32 segments with a bounding box, so only the blocks that can beat the best distance are measured. Placement runs once the queue is empty (`ForestLayer`: not at each track answer, about a second each for a big film), so the trees of a film of many stages appear when its last stage has answered. The area estimate is only approximate, so the real count corrects the aim (up to 4
  placements aiming at 97 % of the budget, stopping once between 90 and 100 %); a budget below what even the steepest fall reaches scales
  every chunk alike (still above zero), and as a last resort the nearest chunks only are kept. Deterministic: same data, same
  density, same budget, same trees. A forest is therefore dense near the track and sparse, never absent, beyond the budget.
- **Budget** (`core/deviceBudget.ts`, `maxTrees`): 250,000 trees on a computer, 60,000 on a phone or tablet, 30,000 with ≤ 2 GB
  of memory. The same in the preview and the export (the positions must not differ); the export quality only decides the shadows
  (below). Sample (Pyrenees, 5 km corridor), `docs/sources.md`: at the default density (60 trees / ha) the 250,000 trees fill the 48
  chunks nearest to the track (~110 km²) (the other chunks are all there too, the far ones thinned towards 5 % of
  their density, the nearest ones a little less dense); the phone's 60,000 fill 7 chunks the same way. Placement takes ~0.3 s for 250,000 trees (on the main
  thread, when the forests arrive and when the density slider settles: `useDeferredValue`).
  Measured in headless Chromium with software rendering (SwiftShader, not representative of a GPU; the sample film, camera ~1.7 km high): of
  ~130,000 trees in range, ~15,000 are in the view, +0.43 M triangles over the 2.7 M of the terrain and the track (+16 %), the same
  number of draw calls (~300). Mean of 9 frames, software: 10 ms without forests, 33 ms with. Trees casting shadows were tried and
  dropped: the shadow pass drew every tree in range again (+3.7 M triangles, ~9 × the visible trees) for crowns of a few metres against
  shadow texels of several metres. The first draping of a
  chunk (≤ 8,000 trees a frame) shows as one frame a little longer while the film starts; the Overpass answer arrives after the
  landmarks and the water (one request at a time: two at once would take both slots the public server grants per address, `docs/sources.md`): ~110 to 160 s on a slow day of the public server, which the chip « Forêts » now shows (« en attente » then « chargement »).
- **Shapes** (`src/scene/treeGeometry.ts`, tested): two unit geometries merged from three's primitives, with vertex colours and no
  texture: conifer = trunk + two stacked 8-sided cones (26 triangles), broadleaf = trunk + flattened icosahedron (30 triangles).
  The instance matrix scales them to the tree (height × `TREE_WIDTH_RATIO`: 0.26 for a conifer, 0.32 for a broadleaf, wide). The
  greens (dark for the conifers) are in this file; the instance colour (`setColorAt`) only varies them a little.
- **Drawing** (`ForestLayer`, next to `WaterLayer` in `FlyoverCanvas`): per chunk, two `InstancedMesh` (conifers, broadleaves)
  created on first draping, `MeshStandardMaterial` (lit by the sun, receives the terrain's shadows, `raycast` neutralized: the track
  picker and the camera target the relief). Draping like the water and the track: `engine.sampleHeight` × exaggeration − 1 m
  (the trunk meets the relief on a slope), but **per chunk, only within `FOREST_FAR_M` (6 km) of the camera**: each frame
  `updateForest` hides the chunks beyond, and drapes those in range whose relief or exaggeration changed since (nearest first, at
  most `DRAPE_TREES_PER_FRAME` = 8,000 trees a frame, `wakeScene` until none is left). The relief "changed" when the engine reports it
  (`engine.onChange`, debounced as the water's: `REDRAPE_DEBOUNCE_MS`); the video export drapes everything in range at once, through
  `registerDrapeFlush` and with no frame limit while it runs. A tree whose height is unknown (tile not loaded) waits for the next change.
  **Fade**: in the vertex shader (`onBeforeCompile`) a tree shrinks to nothing between 5.5 and 6 km from the camera, so none pops.
  No transparency. **Shadows**: they receive the terrain's shadows, they cast none. Everything is a function of the settings, the forests and the camera: the export is deterministic.
- **Setting**: `settings.forest { enabled, density }` (true, 60 trees / ha; `SETTING_CHECKS`: `isValidForest`, 20 ≤ density ≤ 150,
  `FOREST_DENSITY_RANGE`), « Forêts » checkbox and « Densité des arbres » slider in the « Fond de carte » section, right after the
  water; part of the « Carte » preset family (`PRESET_SCOPE_KEYS`). A project saved before it has no `forest` key: the default is
  used (no format version bump).
- **Credit**: « © contributeurs OpenStreetMap » (status bar, film and poster) counts the forests like the water
  (`useForestStore.polygons > 0` in `StatusBar`, `exportOverlay`, `OverlayCanvas`, `poster/export`).
- **Limits**: the trees are not the real trees (OpenStreetMap maps the forest, not each tree): positions are hashed, shapes are two
  low-poly models, heights do not follow the relief or the treeline; the budget thins the far forests of a long track (down to 5 % of
  their density, never to nothing), and a track drawn on a ridge far from its forests sees them sparse; a film of many stages waits longer
  for its forests (one Overpass request at a time, one per stage; a cached stage costs nothing); trees do not appear in the flat map of the poster;
  the trees cast no shadow (the shadow map covers tens of km, `TerrainShadow`: a tree's shadow would be a few
  texels wide); the forests are not in the render history's
  `RenderSettings`; `forestPoints.ts` and `forest.ts` import the ring helpers of `water.ts` and `clipRing` of `waterMesh.ts`.

## Glaciers (« Glaciers »)

The snow of "Snow" follows the weather of the day: in summer the glaciers and permanent snowfields show only the ice of the aerial
photo. The glaciers mapped by OpenStreetMap are therefore drawn with the snow look whatever the snow line. Same pipeline as
"Forests" for the data and "Reflective water" for the mesh and the draping.

- **Data** (`src/osm/glacier.ts`, pure and tested): same client, queue and 30-day cache as the other Overpass layers
  (`cachedOverpassQuery`), one request per track, only if `settings.snow.mode !== 'aucune'` (« Aucune » leaves the ground as in the photo):
  `way` / multipolygons `natural=glacier`, `out geom qt`, in the boxes of the corridor widened to **5 km** (`GLACIER_MARGIN_M`).
  The reduction is that of the forests (`parseForest`, imported: it reads the geometry of ways and multipolygons and does not look at the tags, so
  the query alone says it is about glaciers): relation rings stitched, holes attached, Douglas–Peucker 8 m. Then `parseGlacier` drops the polygons
  under 20,000 m² (`MIN_GLACIER_AREA_M2`), keeps the largest 200 (`MAX_GLACIER_POLYGONS`) within 20,000 vertices (`MAX_GLACIER_VERTICES`), and keeps
  `{ id, outer, holes }` only (the `leaf` key of the forests never appears). Only this compact result is cached. Measured (`docs/sources.md`):
  Chamonix–Mer de Glace–Couvercle track of 10.7 km: 70 elements, 658 kB in 37.6 s on a busy public server, 72 polygons, 5,949 vertices, 115 kB cached; Pyrenean sample: no glacier
  (an empty answer, 287 bytes).
- **Pure mesh** (`src/scene/glacierMesh.ts`, tested): `buildGlacierMesh` is `buildWaterMesh` (the grid of 60 m cells, at most 40 per side, each ring clipped to each cell
  by `clipRing`, every piece triangulated with its holes, `fade` = distance to the nearest edge / 40 m, capped at 1): the vertices lie inside the glacier and follow the relief.
  The Chamonix track gives 39,930 triangles (77,708 vertices) for the 72 glaciers, +1.5 % over the ~2.7 M triangles of the terrain, built in ~0.5 s.
  `fillHeights` gives the vertices whose tile is not loaded the median of the known heights of their glacier (null when none is known: the glacier waits).
- **Draping** (`GlacierLayer`, before `WaterLayer` in `FlyoverCanvas`): like the water, `engine.sampleHeight` × exaggeration + `GLACIER_LIFT_M` (4 m, not exaggerated:
  at 1.5 m the coarse levels of detail of the relief rose through the ice as hard-edged patches), re-draped (debounced, flushed by the export through `registerDrapeFlush`) on each
  `engine.onChange`. The **normal** of each vertex comes from two more heights, 25 m to the east and to the north (`NORMAL_STEP_M`), so the sun and the terrain's shadows shade the
  ice like the relief. The **flow** of a glacier (downhill, the mean of its normals) is one attribute per glacier. One merged geometry (one draw call), `raycast` off, `depthWrite` off, no polygon offset (it has no effect with
  the logarithmic depth buffer), `renderOrder` −1 (drawn before the water: a glacial lake stays water).
- **Material** (`src/scene/glacierMaterial.ts`): `MeshStandardMaterial` (roughness 0.85, `receiveShadow`) extended in `onBeforeCompile`, no texture, no time (the export is deterministic).
  The albedo is that of the snow (`snowAlbedo`, with `snowBounce`: see "Snow"); the light the sky gives (what the shade receives) is multiplied by (0.9, 0.97, 1.1), so the shade is a little bluer.
  **Crevasses**: thin dark lines (the iso-line of a hash noise, `SNOW_NOISE_GLSL` of `snowShader.ts`) of cells 5 m across and 40 m along the flow of the glacier, a second set of 13 m cells, only in
  patches (a 140 m noise), on slopes (none on a flat névé) and gone where their cells are under ~2 pixels (no shimmer). **Slope**: the opacity falls to 35 % on the steepest faces (seracs keep some rock). **Edge**:
  the opacity follows `fade` (`smoothstep`), so the outline is not a hard cut. Opacity 0.9 on a gentle slope: the photo's own crevasses stay faintly visible.
- **Setting**: none of its own. Glaciers follow « Météo › Neige »: drawn in « Selon la météo du jour » and « Manuelle », not in « Aucune »; the panel says so in one sentence
  (`light.snow.glaciers`). No project format change: an old project opens with the glaciers when its snow is not « Aucune ».
- **Credit and chip**: « © contributeurs OpenStreetMap » (status bar, film and poster) counts the glaciers like the water and the forests (`useGlacierStore.polygons > 0`).
  A status chip « Glaciers » (loading / ready / error, `useGlacierStatusStore` in `scene/glacierStatus.ts`, `STATUS_CHIPS` of `ui/shell.ts`) is added like the water's.
- **Limits**: only what OpenStreetMap maps as `natural=glacier` is drawn (a snowfield, a firn basin or a glacier it does not map shows the photo); a glacier is white on the whole polygon, with
  no snout colour, no moraine, no ice-fall shape; the polygons are OpenStreetMap's, not the year's (a glacier that retreated is drawn where it was mapped); the ice is 4 m above the relief, which shows at a few metres from the ground; crevasses
  are a texture, not relief; very small glaciers (under 2 ha) and any beyond the 200 largest or the 20,000 vertices are left out; one Overpass request of several seconds (up to ~40 s on a busy server) on the first load of a track.
  A failed request is only retried on the next track or setting change and the chip says « erreur ». Not in the render history's `RenderSettings`.
