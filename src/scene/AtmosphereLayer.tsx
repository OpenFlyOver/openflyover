/**
 * AtmosphereLayer — physically based sky, sun / sky lighting and aerial perspective (Takram's precomputed
 * atmospheric scattering). Rendered inside TerrainLayer; see docs/architecture/atmosphere.md "Atmosphere" for the pass chain.
 *
 * The local frame gives the world -> ECEF matrix, raised by the geoid undulation: scene heights are above sea level,
 * Takram expects ellipsoid heights (geo/geoid.ts).
 * The SMAA runs in a pass of its own, after the tone mapping: on the edges it blends the pass input, so merged into the
 * pass of the other effects it would put back the raw HDR image (no haze, no tone mapping) along the ridges.
 * The scattering textures are served locally at /atmosphere/ (vite.config.ts): generating them at start-up runs in idle
 * callbacks, which never fire while a heavy scene keeps the main thread busy, and the lights would stay black.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Color, Uniform, Vector3, type HemisphereLight, type Mesh } from 'three'
import { EffectComposer, ToneMapping } from '@react-three/postprocessing'
import { SMAAEffect, ToneMappingMode } from 'postprocessing'
import type { AerialPerspectiveEffect, SkyLightProbe, SunDirectionalLight } from '@takram/three-atmosphere'
import { AerialPerspective, Atmosphere, Sky, SkyLight, Stars, SunLight, type AtmosphereApi, type StarsImpl } from '@takram/three-atmosphere/r3f'
import { deviceBudget } from '../core/deviceBudget'
import { exportSunHour, isExportBusy, showsFullDay, useExportStore } from '../export/store'
import type { Track } from '../core/types'
import { besideOpening } from '../flyover/openingStyle'
import { samplePath, trackPathOf, type TrackPath } from '../flyover/path'
import { backdropLight } from '../flyover/profileEnding'
import { filmSequenceOf, filmTrackOf, trackUnderMarker } from '../flyover/sequence'
import { hasParamKeys, paramAt } from '../film/paramKeys'
import { usesGlobe } from '../film/model'
import { mslLocalToEcef } from '../geo/geoid'
import { SHOT_DAYLIGHT_HOUR, junctionSunDate, nightSunDate, shotSunDate, solarHourToDate, sunDateAt, sunDayMs } from '../flyover/sun'
import { useAppStore } from '../state/store'
import { resetSnowLight, setSnowLight } from '../terrain/snowShader'
import { CLEAR_SCENE_WEATHER, hazeExtinction, sceneWeatherAt } from '../weather/sceneWeather'
import type { SceneWeather } from '../weather/sceneWeather'
import type { WeatherSeries } from '../weather/series'
import { useWeatherStore, weatherSeriesOf } from '../weather/store'
import { currentPreviewRung, shadowRefresh, usePreviewBudget, sceneBudget } from './previewQuality'
import { createCloudNoiseTexture } from './cloudNoise'
import {
  CLOUD_FADE_TO_M,
  aerialStrengthAt,
  aerosolExtinctionAt,
  cloudFadeAt,
  patchAerialStrength,
  patchAerosolHaze,
  patchCloudShadow,
  patchExactLogDepth,
} from './cloudShaders'
import { CloudSeaSurface } from './CloudSeaSurface'
import { GlobeSurface } from './GlobeSurface'
import { CloudsLayer } from './CloudsLayer'
import { DEFAULT_GROUND_HEIGHT_M } from './CameraRig'
import { useGradingEffect } from './GradingComposer'
import { useEffectPass, useLensEffects } from './useLensEffects'
import {
  FULL_DAY_EV,
  fullDayEv,
  LOOP_EV,
  NEUTRAL_MARKER_LIGHT,
  markerLight,
  nightFactor,
  nightFillIntensity,
  sceneExposure,
  starsVisibility,
  sunElevation,
} from './exposure'
import { setMarkerLight } from './markerSprite'
import { backdrop, sceneEnding, sceneOpening } from './filmView'
import { wakeScene } from './renderOnDemand'
import { useTerrainContext } from './terrainContext'
import { useFilmClock } from './usePacing'
import { TerrainShadow } from './terrainShadow'
import { VillageLights } from './VillageLights'
import { WeatherEffect } from './weatherEffect'

/** Directory of the precomputed atmosphere textures (EXR) and of the star catalogue. */
export const ATMOSPHERE_TEXTURES_URL = `${import.meta.env.BASE_URL}atmosphere/`
const STARS_DATA_URL = `${ATMOSPHERE_TEXTURES_URL}stars.bin`
/** Brightness of the catalogue stars at full night (radiance before exposure) and their size in pixels at STARS_REFERENCE_HEIGHT_PX of render height. */
const STARS_INTENSITY = 1
const STARS_POINT_PX = 1.6
/** The point grows with the render height: a 4K export shows the same sky as the preview. */
const STARS_REFERENCE_HEIGHT_PX = 900
/** Night fill colours (sky / ground), multiplied by nightFillIntensity. */
const NIGHT_SKY_COLOR = '#A9CCD9'
const NIGHT_GROUND_COLOR = '#1C2A33'
/** Reflectance of the haze droplets lit by the sun and the sky (a white diffuser would be 1). */
const HAZE_ALBEDO = 0.8
/** Part of the weather veil kept over the sky pixels while volumetric clouds are shown. */
const CLOUDS_SKY_VEIL = 0.3
/** Progress just short of the start of a stage: still the stage before, at its end. */
const STAGE_EDGE = 1e-9
const WORLD_UP = new Vector3(0, 1, 0)
const _marker = new Vector3()
const _ground = new Vector3()
const _irradiance = new Vector3()
const _sunLight = new Color()
const _skyLight = new Color()
const _grey = new Color()

/**
 * Cloud shadows on the terrain: the aerial perspective already reads the shadow map of the clouds, its shader patched
 * (`patchCloudShadow`) to dim the colour of the terrain by `strength`, and weighted by `aerialStrength` (`patchAerialStrength`).
 * The same shader draws the haze of a clear day, `aerosol` strong (`patchAerosolHaze`).
 * Done on the first frame the effect exists (the composer mounts it after this component).
 */
function addCloudShadow(effect: AerialPerspectiveEffect, strength: Uniform<number>, aerialStrength: Uniform<number>, aerosol: Uniform<number>): void {
  effect.uniforms.set('cloudShadowStrength', strength)
  effect.uniforms.set('aerialStrength', aerialStrength)
  effect.uniforms.set('aerosolExtinction', aerosol)
  // 8 taps of the shadow map per pixel on a computer, 4 on a phone or tablet
  effect.shadowSampleCount = deviceBudget().kind === 'desktop' ? 8 : 4
  // setFragmentShader is protected
  Reflect.set(effect, 'fragmentShader', patchExactLogDepth(patchAerosolHaze(patchAerialStrength(patchCloudShadow(effect.getFragmentShader())))))
  effect.dispatchEvent({ type: 'change' })
}

/** Track under the marker for the current frame (`trackUnderMarker`), its path and weather, read by the clouds. */
export interface MarkerTrack {
  track: Track
  path: TrackPath
  progress: number
  series: WeatherSeries | null
}

export function AtmosphereLayer() {
  const { engine, frame } = useTerrainContext()
  const shadows = useAppStore((s) => s.settings.shadows)
  // the preview's shadow map, the device's own for an export (video, poster, capture): the map is made again at its start and end
  const exporting = useExportStore((s) => isExportBusy(s.phase))
  const { shadowMapSize } = sceneBudget(usePreviewBudget(), exporting)
  const track = useAppStore((s) => s.tracks[0])
  const globe = useAppStore((s) => usesGlobe(s.settings.film))
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  // above CLOUD_FADE_TO_M the clouds are faded out: their layer is taken away (no cost, no pattern on the globe);
  // back under 90 % of it, so a camera hovering at that height does not mount and unmount it
  const [aboveClouds, setAboveClouds] = useState(() => camera.position.y > CLOUD_FADE_TO_M)
  useFrame(({ camera }) => {
    const y = camera.position.y
    const above = aboveClouds ? y >= 0.9 * CLOUD_FADE_TO_M : y > CLOUD_FADE_TO_M
    if (above === aboveClouds) return
    setAboveClouds(above)
    // a still view is not drawn again by itself: the frame drawn with the clouds would stay
    wakeScene()
  })
  const atmosphereRef = useRef<AtmosphereApi>(null)
  const aerialRef = useRef<AerialPerspectiveEffect>(null)
  /** strength of the cloud shadows on the terrain, a uniform of the aerial perspective (`patchCloudShadow`) */
  const cloudShadowRef = useRef(new Uniform(0))
  const aerialStrengthRef = useRef(new Uniform(1))
  const aerosolRef = useRef(new Uniform(0))
  const nightFillRef = useRef<HemisphereLight>(null)
  const nightLights = useAppStore((s) => s.settings.nightLights)
  /** `nightFactor` of the current frame, read by the lights of the villages */
  const nightRef = useRef(0)
  const starsRef = useRef<StarsImpl>(null)
  /** frames drawn at rung 2: one in two draws the shadow map */
  const shadowFrame = useRef(0)
  const skyLightRef = useRef<SkyLightProbe>(null)
  const [sun, setSun] = useState<SunDirectionalLight | null>(null)
  /** day used when the track has no timestamps */
  const [today] = useState(() => Date.now())
  /** film clock: a 'situation' shot may move the sun (`shotSunShiftMs`) */
  const clock = useFilmClock()
  const weatherEffect = useMemo(() => new WeatherEffect({ logarithmicDepth: gl.capabilities.logarithmicDepthBuffer }), [gl])
  useEffect(() => () => weatherEffect.dispose(), [weatherEffect])
  /** weather applied to the current frame, kept for the haze colour (after the lights are updated) */
  const weatherRef = useRef<SceneWeather>(CLEAR_SCENE_WEATHER)
  /** sun date of the current frame, read by the clouds */
  const dateRef = useRef<Date | null>(null)
  /** track under the marker for the current frame, read by the clouds */
  const markerRef = useRef<MarkerTrack | null>(null)
  const cloudMode = useAppStore((s) => s.settings.clouds.mode)
  // « À la suite »: some stage's weather (a stage without any gets no clouds)
  const weatherLoaded = useWeatherStore((s) => weatherSeriesOf(s, track) !== null || Object.values(s.stages).some((w) => w.series))
  const clearSky = useExportStore(showsFullDay)
  const seaSurface = useAppStore((s) => s.settings.clouds.mode === 'mer' && s.settings.clouds.seaRender === 'surface')
  const cloudsOn = !seaSurface && !clearSky && (cloudMode === 'manuel' || cloudMode === 'mer' || (cloudMode === 'meteo' && weatherLoaded))
  const noise = useMemo(() => createCloudNoiseTexture(), [])
  useEffect(() => () => noise.dispose(), [noise])
  /** local vertical in ECEF, for the sun elevation */
  const up = useMemo(() => (frame ? new Vector3().setFromMatrixColumn(frame.localToEcef, 1).normalize() : null), [frame])
  const grading = useGradingEffect()
  const lens = useLensEffects(atmosphereRef)
  const smaa = useMemo(() => new SMAAEffect(), [])
  useEffect(() => () => smaa.dispose(), [smaa])
  // the sky is drei's ScreenQuad, which never disposes its geometry: one GPU buffer per mount otherwise
  const disposeSky = useCallback((sky: Mesh | null) => () => sky?.geometry.dispose(), [])
  const antialiasEffects = useMemo(
    () => [smaa, ...lens.effects, ...(grading.active ? [grading.effect] : [])],
    [smaa, lens.effects, grading.active, grading.effect],
  )
  const antialiasPass = useEffectPass(camera, antialiasEffects)

  // Restore the renderer exposure (and the neutral light of the markers and the snow) when the atmosphere is switched off.
  useLayoutEffect(() => {
    const previous = gl.toneMappingExposure
    return () => {
      gl.toneMappingExposure = previous
      backdrop.light = 1
      setMarkerLight(NEUTRAL_MARKER_LIGHT)
      resetSnowLight()
    }
  }, [gl])

  // Before the default render (negative priority): sun date, weather, exposure and night fill for this frame.
  // Reading the progress here rather than through a selector avoids a React render per frame during playback.
  // Everything is a function of the progress (no state carried between frames): the export stays deterministic.
  useFrame(() => {
    const atmosphere = atmosphereRef.current
    if (!frame || !up || !atmosphere) return
    const { playback, settings, tracks } = useAppStore.getState()
    const at = trackUnderMarker(tracks, settings.race, playback.progress)
    const under = at && { ...at, path: trackPathOf(at.track), series: weatherSeriesOf(useWeatherStore.getState(), at.track) }
    markerRef.current = under ?? null
    const dayMs = sunDayMs(settings.sunDate, under?.track.stats.startTime, today)
    // parameter keys (« Réglages ») are anchored along the film track: its length turns a progress into metres
    const { film } = settings
    const filmTrack = filmTrackOf(tracks, settings.race)
    const lengthM = filmTrack ? trackPathOf(filmTrack).lengthM : 0
    const sunKeyed = hasParamKeys(film, ['sunHour'])
    /** the flight's sun at a film progress: the recorded time of the track under the marker there */
    const sunAt = (progress: number) => {
      const there = progress === playback.progress ? under : trackUnderMarker(tracks, settings.race, progress)
      return sunDateAt(there ? trackPathOf(there.track) : null, there?.progress ?? progress, {
        // keys on the sun hour take over from the recorded time: the sun then follows them
        sunFromTrack: settings.sunFromTrack && !sunKeyed,
        solarHour: paramAt(film, settings.sunHour, 'sunHour', progress * lengthM),
        lon: frame.origin.lon,
        dayMs: there ? sunDayMs(settings.sunDate, there.track.stats.startTime, today) : dayMs,
      })
    }
    const timeS = playback.timeS ?? clock.timeAtProgress(playback.progress)
    // the nights of a multi-day track pass during their pause (flyover/nights.ts)
    const nightDate = nightSunDate(clock, timeS, playback.progress, sunAt)
    // across a fade between two stages the light blends from the end of one to the start of the next (keys on the sun hour rule instead)
    const sequence = sunKeyed ? null : filmSequenceOf(tracks, settings.race)
    const sunDate = junctionSunDate(clock, timeS, nightDate, (j) => {
      const from = sequence?.stages[clock.junctions.indexOf(j) + 1]?.from
      return from === undefined ? null : { before: sunAt(from - STAGE_EDGE), after: sunAt(from) }
    })
    const daylight = solarHourToDate(dayMs, frame.origin.lon, SHOT_DAYLIGHT_HOUR)
    const hour = exportSunHour()
    const date = hour === null ? shotSunDate(clock, timeS, sunDate, daylight) : solarHourToDate(dayMs, frame.origin.lon, hour)
    atmosphere.updateByDate(date)
    dateRef.current = date
    const elevation = sunElevation(atmosphere.sunDirection, up)

    // weather under the marker at the sun date; the haze starts from the ground there
    let weather: SceneWeather = CLEAR_SCENE_WEATHER
    let hazeBaseY = 0
    if (under && under.path.count > 0 && under.series && settings.weatherScene.enabled && hour === null) {
      const { path } = under
      const marker = samplePath(path, Math.min(1, Math.max(0, under.progress)) * path.lengthM)
      // the « Météo » keys fade the weather towards a clear sky (0: none of it)
      const keyed = paramAt(film, 1, 'weather', playback.progress * lengthM)
      weather = sceneWeatherAt(under.series, date.getTime(), marker.lon, marker.lat, {
        ...settings.weatherScene,
        strength: settings.weatherScene.strength * keyed,
      })
      const ground = engine?.sampleHeight(marker.lon, marker.lat) ?? marker.ele ?? 0
      hazeBaseY = frame.toLocal(marker.lon, marker.lat, ground * settings.exaggeration, _marker).y
    }
    weatherRef.current = weather

    backdrop.light = backdropLight(sceneEnding(clock), timeS)
    // the profile ending dims the relief through the exposure, set anew at each frame: nothing adds up, and the line, whose
    // colours are divided by it, keeps its light
    gl.toneMappingExposure =
      sceneExposure(
        elevation,
        paramAt(film, settings.exposureEv, 'exposure', playback.progress * lengthM) +
          weather.exposureCompensationEv +
          (hour === null ? 0 : fullDayEv(elevation, useExportStore.getState().request?.loop ? LOOP_EV : FULL_DAY_EV)),
      ) * backdrop.light
    nightRef.current = nightFactor(elevation)
    // the markers (unlit, placed after this) take a little of this frame's light
    setMarkerLight(markerLight(elevation, weather))
    if (nightFillRef.current) nightFillRef.current.intensity = nightFillIntensity(elevation, settings.nightLightEv)
    // stars: fade in through dusk and out at dawn with the sun; not drawn at all by day
    const stars = starsRef.current
    if (stars) {
      const visibility = starsVisibility(elevation)
      stars.visible = visibility > 0
      stars.material.intensity = STARS_INTENSITY * visibility
      // the material multiplies the size by the pixel ratio: CSS pixels of the reference height
      stars.material.pointSize = (STARS_POINT_PX * gl.domElement.height) / (STARS_REFERENCE_HEIGHT_PX * gl.getPixelRatio())
    }
    if (sun) {
      sun.intensity = weather.sunScale
      sun.shadow.intensity = weather.shadowStrength
      // rung 2 of the preview, film playing: the map of the relief is drawn every second frame (still there in between)
      const halved = currentPreviewRung() === 2 && playback.playing && !isExportBusy(useExportStore.getState().phase)
      Object.assign(sun.shadow, shadowRefresh(halved, shadowFrame.current++, sun.shadow.map !== null))
    }
    if (skyLightRef.current) skyLightRef.current.intensity = weather.skyScale
    // cloud shadows on the terrain (`cloudShadows` setting): as strong as the weather lets the shadows be
    const aerial = aerialRef.current
    if (aerial && !aerial.uniforms.has('cloudShadowStrength')) addCloudShadow(aerial, cloudShadowRef.current, aerialStrengthRef.current, aerosolRef.current)
    // the haze of the whole column of air, thinner seen from very high (`aerialStrengthAt`)
    aerialStrengthRef.current.value = aerialStrengthAt(camera.position.y)
    // the haze of a clear day in the distance (`patchAerosolHaze`)
    aerosolRef.current.value = aerosolExtinctionAt(elevation, camera.position.y)
    const highFade = cloudFadeAt(camera.position.y) * besideOpening(sceneOpening(clock), timeS)
    // clear air while the film starts with its title or its map; and gone with the clouds seen from very high (`cloudFadeAt`): their dithered shadow taps would only add grain
    cloudShadowRef.current.value = cloudsOn && settings.cloudShadows ? weather.shadowStrength * highFade : 0
    // the export renders the same dither for the same frame, whatever the number of renders before it
    if (aerial && isExportBusy(useExportStore.getState().phase)) aerial.uniforms.get('frame').value = 0
    weatherEffect.setParams({
      // gone with the clouds seen from very high: from space the depth is too coarse for a haze a few hundred metres
      // thick near the ground, it drew a grid over the globe
      hazeExtinction: hazeExtinction(weather.hazeScale) * highFade,
      hazeBaseY,
      hazeHeight: weather.hazeHeightM * settings.exaggeration,
      skyVeil: weather.skyVeil * (cloudsOn ? CLOUDS_SKY_VEIL : 1) * highFade,
      desaturation: weather.desaturation,
    })
  }, -1)

  // Once the Takram lights are updated for this frame (priority 0) and before the composer renders (priority 1):
  // the sky light under a cloud deck turns white (its blue fades with the veil, luminance kept), the snow is lit
  // for the automatic exposure (the user's correction still brightens it, `setSnowLight`), then the haze
  // colour is the radiance of the haze lit by the dimmed sun (on a horizontal surface) and sky.
  useFrame(() => {
    const atmosphere = atmosphereRef.current
    const sky = skyLightRef.current
    if (!up || !atmosphere || !sun || !sky) return
    const weather = weatherRef.current
    if (weather.skyVeil > 0) {
      for (const c of sky.sh.coefficients) {
        const grey = 0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z
        c.set(c.x + (grey - c.x) * weather.skyVeil, c.y + (grey - c.y) * weather.skyVeil, c.z + (grey - c.z) * weather.skyVeil)
      }
    }
    const elevation = sunElevation(atmosphere.sunDirection, up)
    const sinElevation = Math.max(0, Math.sin(elevation))
    const skyIrradiance = sky.sh.getIrradianceAt(WORLD_UP, _irradiance).multiplyScalar(sky.intensity)
    _sunLight.copy(sun.color).multiplyScalar(sun.intensity)
    setSnowLight(
      _sunLight,
      _skyLight.setRGB(skyIrradiance.x, skyIrradiance.y, skyIrradiance.z),
      sinElevation,
      sceneExposure(elevation, weather.exposureCompensationEv),
    )
    const color = weatherEffect.hazeColor
    if (weather.hazeScale <= 1 && weather.skyVeil <= 0) {
      color.setRGB(0, 0, 0)
      return
    }
    const sunIrradiance = sun.intensity * sinElevation
    color.setRGB(skyIrradiance.x + sun.color.r * sunIrradiance, skyIrradiance.y + sun.color.g * sunIrradiance, skyIrradiance.z + sun.color.b * sunIrradiance)
    color.multiplyScalar(HAZE_ALBEDO / Math.PI)
    // haze under a cloud deck is lit by white diffuse light: the tint of the low sun fades with the veil
    const grey = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b
    color.lerp(_grey.setRGB(grey, grey, grey), weather.skyVeil)
  }, 0.5)

  useLayoutEffect(() => {
    if (frame && atmosphereRef.current) mslLocalToEcef(frame, atmosphereRef.current.worldToECEFMatrix)
  }, [frame])

  // postprocessing flags a logarithmic depth buffer as LOG_DEPTH, Takram's shader expects this define:
  // without it the depth is read as linear and the whole terrain looks infinitely far (uniform haze).
  useLayoutEffect(() => {
    const effect = aerialRef.current
    if (!effect || !gl.capabilities.logarithmicDepthBuffer) return
    effect.defines.set('USE_LOGARITHMIC_DEPTH_BUFFER', '1')
    effect.dispatchEvent({ type: 'change' })
  }, [gl, frame])

  // Cast shadows of the relief: one shadow map refitted every frame to the terrain in view (terrainShadow.ts).
  useLayoutEffect(() => {
    if (!sun || !engine || !shadows) return
    const original = sun.shadow
    // height of the (exaggerated) ground under a point of the local frame, to know how close to it the camera flies
    const groundUnder = frame
      ? (point: Vector3): number | undefined => {
          const at = frame.toLonLat(point)
          const ground = engine.sampleHeight(at.lon, at.lat)
          return ground === undefined ? undefined : frame.toLocal(at.lon, at.lat, ground * useAppStore.getState().settings.exaggeration, _ground).y
        }
      : undefined
    const shadow = new TerrainShadow(engine.group, Math.min(shadowMapSize, gl.capabilities.maxTextureSize), groundUnder)
    sun.shadow = shadow
    sun.castShadow = true
    return () => {
      sun.castShadow = false
      sun.shadow = original
      shadow.dispose()
    }
  }, [sun, engine, frame, shadows, gl, shadowMapSize])

  if (!frame) return null
  return (
    <Atmosphere ref={atmosphereRef} textures={ATMOSPHERE_TEXTURES_URL}>
      <Sky ref={disposeSky} />
      <Stars ref={starsRef} data={STARS_DATA_URL} />
      <hemisphereLight ref={nightFillRef} color={NIGHT_SKY_COLOR} groundColor={NIGHT_GROUND_COLOR} intensity={0} />
      <group position={[0, DEFAULT_GROUND_HEIGHT_M, 0]}>
        <SkyLight ref={skyLightRef} />
        <SunLight ref={setSun} />
      </group>
      <GlobeSurface frame={frame} wanted={globe} />
      {nightLights && <VillageLights night={nightRef} />}
      {seaSurface && !clearSky && <CloudSeaSurface sun={sun} sky={skyLightRef} nightFill={nightFillRef} marker={markerRef} />}
      <EffectComposer multisampling={0}>
        {cloudsOn && !aboveClouds && <CloudsLayer date={dateRef} marker={markerRef} nightFill={nightFillRef} noise={noise} />}
        <AerialPerspective ref={aerialRef} stbnTexture={noise} />
        <primitive object={weatherEffect} mainCamera={camera} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
        {antialiasPass && <primitive object={antialiasPass} />}
        {lens.shutter && <primitive object={lens.shutter} />}
      </EffectComposer>
    </Atmosphere>
  )
}
