/**
 * CloudsLayer — volumetric clouds (`@takram/three-clouds`), inside the EffectComposer of AtmosphereLayer and before
 * its aerial perspective, which composites them over the scene (docs/architecture/atmosphere.md "Volumetric clouds").
 *
 * Every frame, at the sun date under the marker: coverage, altitudes and thinning from the weather of the outing or the
 * manual setting (weather/sceneClouds.ts); the clouds drift with the wind x film time (offsets set directly, no
 * velocity integrated over frames).
 *
 * Export: full resolution, no reprojection: each render averages a fixed number of noise slices from scratch, so a
 * frame never depends on the frames rendered before it. The textures are served locally at /clouds/ (vite.config.ts),
 * with a generated noise instead of the Takram blue noise (cloudNoise.ts): nothing is downloaded from GitHub.
 * At night the clouds get the faint fill light of the terrain (`addNightFill`): the atmosphere only models sunlight.
 * In weather mode the cover varies over the scene (`cloudCoverField`, a small texture read by the patched shaders,
 * `cloudShaders.ts`); the cloud shadows reach the terrain through the aerial perspective (same file).
 */
import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  NoColorSpace,
  RGBAFormat,
  UnsignedByteType,
  Uniform,
  Vector3,
  type Camera,
  type Data3DTexture,
  type HemisphereLight,
} from 'three'
import { CloudLayers, type CloudsEffect } from '@takram/three-clouds'
import { Clouds, type CloudsProps } from '@takram/three-clouds/r3f'
import { deviceBudget } from '../core/deviceBudget'
import { effectiveRender } from '../export/qualityTier'
import { isExportBusy, useExportStore } from '../export/store'
import { paramAt } from '../film/paramKeys'
import { besideOpening } from '../flyover/openingStyle'
import { samplePath, trackPathOf } from '../flyover/path'
import { filmTrackOf } from '../flyover/sequence'
import { geoidUndulation } from '../geo/geoid'
import { useAppStore } from '../state/store'
import {
  EXPORT_SAMPLES,
  FIELD_SIZE,
  cloudCoverField,
  cloudCoversAt,
  cloudDrift,
  filmWind,
  settingsWind,
  sceneCloudsFrom,
  seaOfClouds,
  weatherOffsetFor,
  zonedCloudsFrom,
} from '../weather/sceneClouds'
import type { MarkerTrack } from './AtmosphereLayer'
import { cloudFadeAt, patchRegionalCoverage } from './cloudShaders'
import { sceneOpening } from './filmView'
import { shutterSubFrame, subFrameSlices } from './lens'
import { usePreviewBudget } from './previewQuality'
import { previewCloudPass } from './renderOnDemand'
import { useFilmClock } from './usePacing'
import { useTerrainContext } from './terrainContext'

const CLOUD_TEXTURES_URL = `${import.meta.env.BASE_URL}clouds/`
/**
 * Preview marches, cheaper than the 'low' preset (200 steps of at least 100 m, 25 for the shadows): the clouds of the
 * preview are a little coarser, the export keeps its quality (`qualityPreset` sets every value back).
 */
const PREVIEW_MARCH = { maxIterationCount: 120, minStepSize: 150, shadowIterationCount: 15 }
/** Marches of the averaged frames of a still view: those of the 'low' preset. */
const STILL_MARCH = { maxIterationCount: 200, minStepSize: 100, shadowIterationCount: 25 }
/**
 * Distance covered by the cloud shadow map (metres). By default it is the camera's far plane, 5,000 km: two
 * cascades of 256² texels over that range gave the clouds black below a sun of ~35°.
 */
const SHADOW_MAX_FAR_M = 5e4
/** stands for `ShadowPass.update` on the slices that keep the shadow map of the slice before */
const skipShadow = (): void => {}
/** Period of the shape noise of three-clouds (`shapeRepeat` 0.0003 per metre). */
const DEFAULT_SHAPE_PERIOD_M = 1 / 0.0003
const HISTORY_FETCH = 'vec4 historyColor = texture(colorHistoryBuffer, prevUv);'
const RESOLVED = '  #endif // TEMPORAL_UPSCALE\n'

/**
 * A non-finite value in the clouds (one degenerate frame is enough) stays in the history of the temporal resolve for
 * good, since mix(NaN, x, 1) is NaN, and spreads through the variance clipping: black clouds. The resolve drops a
 * non-finite history and output instead.
 */
function guardResolve(effect: CloudsEffect): void {
  const material = effect.cloudsPass.resolveMaterial
  const source = material.fragmentShader
  if (!source.includes(HISTORY_FETCH) || !source.includes(RESOLVED) || source.includes('isnan')) return
  material.fragmentShader = source
    .replaceAll(HISTORY_FETCH, `${HISTORY_FETCH}\n  if (any(isnan(historyColor)) || any(isinf(historyColor))) historyColor = currentColor;`)
    .replace(RESOLVED, `${RESOLVED}  if (any(isnan(outputColor)) || any(isinf(outputColor))) outputColor = vec4(0.0);\n`)
  material.needsUpdate = true
}

const SKY_LIGHT_SCALE = 'uniform float skyLightScale;'
const SKY_LIGHT = 'radiance += skyIrradiance * RECIPROCAL_PI4 * skyGradient * skyLightScale;'

/**
 * The atmosphere lights the clouds with the sun and the sky only: at night they turn black while the terrain keeps
 * its faint night fill (hemisphere light, exposure.ts `nightFillIntensity`). The same irradiance (its sky colour,
 * constant moonlight: no moon phase or position) is added to the sky light of the march, so the clouds read as
 * moonlit grey. Occlusion is unchanged: a cloud still hides the marker and the track behind it.
 */
function addNightFill(effect: CloudsEffect): Uniform<Vector3> {
  const material = effect.cloudsPass.currentMaterial
  const uniforms = material.uniforms as unknown as Record<string, Uniform>
  const uniform = (uniforms.nightIrradiance as Uniform<Vector3> | undefined) ?? new Uniform(new Vector3())
  uniforms.nightIrradiance = uniform
  const source = material.fragmentShader
  if (!source.includes(SKY_LIGHT) || !source.includes(SKY_LIGHT_SCALE) || source.includes('nightIrradiance')) return uniform
  material.fragmentShader = source
    .replace(SKY_LIGHT_SCALE, `${SKY_LIGHT_SCALE}\nuniform vec3 nightIrradiance;`)
    .replace(SKY_LIGHT, 'radiance += (skyIrradiance * skyLightScale + nightIrradiance) * RECIPROCAL_PI4 * skyGradient;')
  material.needsUpdate = true
  return uniform
}

/**
 * Cover that varies over the scene: both the cloud march and its shadow map read the coverage of each layer from one
 * texture (`regionalCoverage`, 8-bit, filled every frame by `cloudCoverField`). `regionalAmount` 0 = the single
 * `coverage` of the library (manual mode, sea of clouds, no weather).
 */
function addRegionalCoverage(effect: CloudsEffect) {
  const texture = new DataTexture(new Uint8Array(FIELD_SIZE * FIELD_SIZE * 4), FIELD_SIZE, FIELD_SIZE, RGBAFormat, UnsignedByteType)
  texture.magFilter = LinearFilter
  texture.minFilter = LinearFilter
  texture.wrapS = ClampToEdgeWrapping
  texture.wrapT = ClampToEdgeWrapping
  texture.colorSpace = NoColorSpace
  const uniforms = {
    regionalCoverage: new Uniform(texture),
    regionalFrame: new Uniform(new Vector3()),
    regionalAmount: new Uniform(0),
    coverageFade: new Uniform(1),
  }
  for (const material of [effect.cloudsPass.currentMaterial, effect.shadowPass.currentMaterial]) {
    Object.assign(material.uniforms, uniforms)
    material.fragmentShader = patchRegionalCoverage(material.fragmentShader)
    material.needsUpdate = true
  }
  return { ...uniforms, texture }
}

const _east = new Vector3()
const _north = new Vector3()
const _origin = new Vector3()

/** What the clouds of a frame depend on, but the depth of the scene: camera, sun, cover, layers, drift. */
function cloudInputs(effect: CloudsEffect, camera: Camera, fieldVersion: number): number[] {
  return [
    fieldVersion,
    ...camera.matrixWorld.elements,
    ...camera.projectionMatrix.elements,
    ...effect.sunDirection.toArray(),
    effect.coverage,
    ...effect.localWeatherOffset.toArray(),
    ...effect.shapeOffset.toArray(),
    effect.shapeRepeat.x,
    ...effect.cloudLayers.flatMap((layer) => [
      layer.altitude,
      layer.height,
      layer.densityScale,
      layer.weatherExponent,
      layer.coverageFilterWidth,
      layer.shapeAlteringBias,
      layer.densityProfile.linearTerm,
      layer.densityProfile.constantTerm,
    ]),
  ]
}

interface CloudsLayerProps {
  date: RefObject<Date | null>
  marker: RefObject<MarkerTrack | null>
  /** night fill of the terrain, set for the frame by AtmosphereLayer */
  nightFill: RefObject<HemisphereLight | null>
  noise: Data3DTexture
}

export function CloudsLayer({ date, marker, nightFill, noise }: CloudsLayerProps) {
  const { frame, engine } = useTerrainContext()
  const qualitySetting = useAppStore((s) => s.settings.clouds.quality)
  const exportQuality = useExportStore((s) => s.request?.quality ?? 'high')
  const draft = useExportStore((s) => s.request?.draft === true)
  const exporting = useExportStore((s) => isExportBusy(s.phase))
  // the export quality of the clouds: the one chosen by hand, else the tier of the export quality (qualityTier.ts); a draft's tier always
  const quality = effectiveRender(exportQuality, { quality: draft ? 'auto' : qualitySetting }).cloudsQuality
  const clock = useFilmClock()
  /**
   * resolution of the cloud pass in the preview (fraction of the canvas): full on a computer, so that the average of a
   * still view is as sharp as an exported frame; half on a phone or tablet, or with a light preview. While the view
   * moves, temporal upscaling still marches one pixel in 16 only.
   */
  const { cloudResolutionScale, cloudSettleFrames } = usePreviewBudget()
  // the export's: three quarters of the film's size, and on a phone a lighter shadow map (deviceBudget.ts), whether its preview keeps up or not
  const { exportCloudResolutionScale: exportScale, exportCloudShadowEvery: shadowEvery } = deviceBudget()
  const ref = useRef<CloudsEffect>(null)
  /** preview: inputs of the last frame and number of frames since they last changed */
  const last = useRef<number[]>([])
  const still = useRef(0)
  const nightIrradiance = useRef<Uniform<Vector3> | null>(null)
  const regional = useRef<ReturnType<typeof addRegionalCoverage> | null>(null)
  /** bumped when the cover field changes, so that the preview starts averaging its frames again */
  const fieldVersion = useRef(0)
  /** cloud altitudes are above the ellipsoid, the scene heights above sea level (geo/geoid.ts) */
  const undulation = useMemo(() => (frame ? geoidUndulation(frame.origin.lon, frame.origin.lat) : 0), [frame])

  useLayoutEffect(() => {
    if (!ref.current) return
    guardResolve(ref.current)
    nightIrradiance.current = addNightFill(ref.current)
    const added = addRegionalCoverage(ref.current)
    regional.current = added
    return () => added.texture.dispose()
  }, [])

  // Preview: cheap, upscaled until the view is still (useFrame); export: chosen quality, averaged noise slices.
  useLayoutEffect(() => {
    const effect = ref.current
    if (!effect) return
    effect.qualityPreset = exporting ? quality : 'low'
    effect.resolutionScale = exporting ? exportScale : cloudResolutionScale
    effect.temporalUpscale = !exporting
    // no reprojection of the shadow map (its jitter is averaged with the frames of a still view); its depth only
    // where the clouds are seen in detail
    effect.shadow.temporalPass = false
    effect.shadow.maxFar = SHADOW_MAX_FAR_M
    // the weather post-effect already adds the haze
    effect.haze = false
    effect.cloudLayers[3].height = 0
    if (!exporting) return
    const update = effect.update
    const samples = EXPORT_SAMPLES[quality]
    effect.update = function (renderer, inputBuffer) {
      const alpha = this.cloudsPass.resolveMaterial.uniforms.temporalAlpha
      const previous = alpha.value
      // motion blur: this sub-frame's share of the slices, the other sub-frames average the rest
      const slices = subFrameSlices(samples, shutterSubFrame())
      const shadow = this.shadowPass
      for (let k = 0; k < slices.count; k++) {
        // the frame counter picks the noise slice: fixed per sample, never carried over from the previous frame
        Reflect.set(this, 'frame', slices.first + k)
        alpha.value = 1 / (k + 1)
        // a phone: the shadow map of the slice before is kept (same camera and sun, no reprojection: temporalPass off)
        const keepShadow = k % shadowEvery !== 0
        if (keepShadow) shadow.update = skipShadow
        try {
          update.call(this, renderer, inputBuffer, 0)
        } finally {
          if (keepShadow) Reflect.deleteProperty(shadow, 'update')
        }
      }
      alpha.value = previous
    }
    return () => {
      effect.update = update
    }
  }, [exporting, quality, cloudResolutionScale, exportScale, shadowEvery])

  const applied = useRef<{ field: object; texture: object } | null>(null)
  const fieldMemo = useRef<{ series: object; sunMs: number; frame: object; field: ReturnType<typeof cloudCoverField> } | null>(null)

  useFrame(({ camera, invalidate }) => {
    const effect = ref.current
    if (!effect || !frame) return
    const { playback, settings, tracks } = useAppStore.getState()
    const now = date.current
    const under = marker.current
    const path = under?.path
    const series = under?.series ?? null
    // the scene frame in ECEF, for the cover field and the drift
    _origin.setFromMatrixPosition(frame.localToEcef)
    _east.setFromMatrixColumn(frame.localToEcef, 0).normalize()
    _north.setFromMatrixColumn(frame.localToEcef, 2).normalize().negate()
    const sunMs = now?.getTime()
    const geometry = { groundM: under?.track.stats.minEle ?? 0, altitudeM: settings.clouds.altitudeM, exaggeration: settings.exaggeration }
    // weather: the cover differs over the scene according to the stations of the series (otherwise one value for all)
    let field: ReturnType<typeof cloudCoverField> = null
    if (settings.clouds.mode === 'meteo' && series && sunMs !== undefined) {
      // a pure function of the series, the time and the frame: the same inputs give the same field, kept until one moves
      const kept = fieldMemo.current
      if (kept && kept.series === series && kept.sunMs === sunMs && kept.frame === frame) {
        field = kept.field
      } else {
        field = cloudCoverField(series, sunMs, {
          lon: frame.origin.lon,
          lat: frame.origin.lat,
          origin: _origin.toArray(),
          east: _east.toArray(),
          north: _north.toArray(),
        })
        fieldMemo.current = { series, sunMs, frame, field }
      }
    }
    const clouds =
      settings.clouds.mode === 'mer'
        ? seaOfClouds(settings.clouds.seaTopM, settings.exaggeration)
        : field
          ? zonedCloudsFrom(field.covers, geometry)
          : sceneCloudsFrom(cloudCoversAt(settings.clouds, undefined), geometry)
    const target = regional.current
    if (target) {
      const data = target.texture.image.data as Uint8Array
      // the memoised field is the same object while its inputs hold: nothing to compare, nothing to upload
      const same = field !== null && applied.current?.field === field && applied.current.texture === target.texture
      if (field && !same && (field.data.length !== data.length || field.data.some((v, i) => v !== data[i]))) {
        data.set(field.data)
        target.texture.needsUpdate = true
        ++fieldVersion.current
      }
      applied.current = field ? { field, texture: target.texture } : null
      target.regionalFrame.value.set(field?.centre[0] ?? 0, field?.centre[1] ?? 0, field?.invSpan ?? 0)
      target.regionalAmount.value = field && clouds ? 1 : 0
      // no cloud before the title or the map the film starts with
      target.coverageFade.value = cloudFadeAt(camera.position.y) * besideOpening(sceneOpening(clock), playback.timeS ?? clock.timeAtProgress(playback.progress))
    }
    effect.coverage = clouds?.coverage ?? 0
    // the « Météo » keys thin the clouds of the weather out (0: none), anchored in metres along the film track
    const flown = settings.clouds.mode === 'meteo' ? filmTrackOf(tracks, settings.race) : null
    const keyed = flown ? paramAt(settings.film, 1, 'weather', playback.progress * trackPathOf(flown).lengthM) : 1
    for (let i = 0; i < 3; i++) {
      const layer = effect.cloudLayers[i]
      const params = clouds?.layers[i]
      layer.altitude = (params?.altitudeM ?? 0) + undulation
      layer.height = params?.heightM ?? 0
      layer.densityScale = (params?.densityScale ?? 0) * keyed
      layer.weatherExponent = params?.weatherExponent ?? 1
      const shape = params?.shape
      const initial = CloudLayers.DEFAULT[i]
      layer.coverageFilterWidth = shape?.coverageFilterWidth ?? initial.coverageFilterWidth
      layer.shapeAlteringBias = shape?.shapeAlteringBias ?? initial.shapeAlteringBias
      if (shape) layer.densityProfile.set(0, 0, shape.densityProfile.linear, shape.densityProfile.constant)
      else layer.densityProfile.copy(initial.densityProfile)
    }
    effect.shapeRepeat.setScalar(1 / (clouds?.shapePeriodM ?? DEFAULT_SHAPE_PERIOD_M))
    // the terrain's night fill: irradiance of its sky colour, a function of the sun elevation (so of the film time)
    const fill = nightFill.current
    nightIrradiance.current?.value.set(fill?.color.r ?? 0, fill?.color.g ?? 0, fill?.color.b ?? 0).multiplyScalar(fill?.intensity ?? 0)

    // drift with the wind, a function of the film time only
    const timeS = playback.timeS ?? clock.timeAtProgress(playback.progress)
    const start = path && path.count > 0 ? samplePath(path, 0) : null
    const wind = settingsWind(settings.clouds, filmWind(series, under?.track.stats.startTime ?? 0, start?.lon ?? 0, start?.lat ?? 0))
    const drift = cloudDrift(wind, timeS)
    const [du, dv] = weatherOffsetFor(_origin.toArray(), _east.toArray(), _north.toArray(), drift, effect.localWeatherRepeat.x)
    effect.localWeatherOffset.set(du, dv)
    const shift = _east.multiplyScalar(drift.east).addScaledVector(_north, drift.north)
    effect.shapeOffset.copy(shift).multiply(effect.shapeRepeat).negate()
    effect.shapeDetailOffset.copy(shift).multiply(effect.shapeDetailRepeat).negate()

    if (exporting) return
    // preview: upscaled while the view changes, then the average of the still frames
    const inputs = cloudInputs(effect, camera, fieldVersion.current)
    const changed = inputs.length !== last.current.length || inputs.some((v, i) => v !== last.current[i])
    last.current = inputs
    // tiles still loading keep the cheap upscaled march: the fine one (and the settle frames) starts once they are in
    const loading = (engine?.stats.pendingTiles ?? 0) > 0
    still.current = changed || loading ? 0 : still.current + 1
    const pass = previewCloudPass(still.current, cloudSettleFrames)
    effect.temporalUpscale = pass.upscale
    const march = pass.upscale ? PREVIEW_MARCH : STILL_MARCH
    effect.clouds.maxIterationCount = march.maxIterationCount
    effect.clouds.minStepSize = march.minStepSize
    effect.shadow.maxIterationCount = march.shadowIterationCount
    effect.cloudsPass.resolveMaterial.uniforms.temporalAlpha.value = pass.alpha
    if (pass.more) invalidate()
  }, -0.5)

  return (
    <Clouds
      // the nested « clouds-… » / « shadow-… » props are only typing sugar of the R3F component
      ref={ref as CloudsProps['ref']}
      localWeatherTexture={`${CLOUD_TEXTURES_URL}local_weather.png`}
      shapeTexture={`${CLOUD_TEXTURES_URL}shape.bin`}
      shapeDetailTexture={`${CLOUD_TEXTURES_URL}shape_detail.bin`}
      turbulenceTexture={`${CLOUD_TEXTURES_URL}turbulence.png`}
      stbnTexture={noise}
      resolutionScale={exporting ? exportScale : cloudResolutionScale}
    />
  )
}
