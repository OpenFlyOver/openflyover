/**
 * Flyover camera settings and pacing: camera styles, the `camera` settings sub-object, its named presets and
 * the progress advance for a given flyover duration.
 *
 * Pure values and functions (no DOM, no React, no Three); the view itself is computed in `camera.ts`.
 */
import { clamp } from '../core/math'
import { isRecord, withDefaults } from '../core/guards'
import { t } from '../i18n'

export const CAMERA_STYLES = ['chase', 'sway', 'orbit', 'top', 'cinematic', 'free'] as const
export type CameraStyle = (typeof CAMERA_STYLES)[number]

/** Labels of the styles (style select). */
export const CAMERA_STYLE_LABELS: Record<CameraStyle, string> = {
  get chase() {
    return t('camera.style.chase')
  },
  get sway() {
    return t('camera.style.sway')
  },
  get orbit() {
    return t('camera.style.orbit')
  },
  get top() {
    return t('camera.style.top')
  },
  get cinematic() {
    return t('camera.style.cinematic')
  },
  get free() {
    return t('camera.style.free')
  },
}

export interface CameraSettings {
  style: CameraStyle
  /** multiplier of the automatic distance (a fraction of the track length, clamped) */
  distance: number
  /** angle above the horizon, degrees (style 'top' never goes below TOP_MIN_PITCH_DEG) */
  pitchDeg: number
  /** viewing direction relative to the travel direction (north for 'top' north-up), degrees, > 0 = to the right */
  headingOffsetDeg: number
  /** multiplier of the automatic window over which the travel direction is measured: larger = calmer */
  smoothing: number
  /** style 'top' only: north at the top of the image instead of the travel direction */
  northUp: boolean
  /** « Lissage des virages »: length of track the travel direction is measured over (metres), 0 = automatic × `smoothing` */
  turnSmoothingM: number
  /** « Lissage de la visée »: the aim point follows the marker's progress averaged over this much film time (s), 0 = none */
  aimSmoothingS: number
  /** « Lissage de la caméra »: the camera follows the marker's progress averaged over this much film time (s), 0 = none */
  cameraSmoothingS: number
  /** « Fin en douceur »: the camera slows down to a stop over the last seconds of the flight (s), 0 = none */
  endingS: number
  /** style 'orbit' (« Tours d'orbite »): turns around the marker over the flight, whatever its duration */
  orbitTurns: number
  /** « Espace devant »: the marker stands this far behind the middle of the frame (% of half its height), the way it is heading */
  leadRoomPct: number
  /** « Inclinaison dans les virages »: the horizon tilts into a bend by at most this much (degrees) */
  bankDeg: number
}

/** Vertical field of view of the scene camera (degrees): the film is always shot with this lens. */
export const CAMERA_FOV_DEG = 50

/** Default camera: the chase view. */
export const DEFAULT_CAMERA: CameraSettings = {
  style: 'chase',
  distance: 1,
  pitchDeg: 30,
  headingOffsetDeg: 0,
  smoothing: 1,
  northUp: false,
  turnSmoothingM: 0,
  aimSmoothingS: 0,
  cameraSmoothingS: 3,
  endingS: 0,
  orbitTurns: 1,
  leadRoomPct: 15,
  bankDeg: 0,
}

const fillCameraDefaults = withDefaults(DEFAULT_CAMERA)

/**
 * Fields missing from a camera saved before they were added, taken from `DEFAULT_CAMERA` (`SETTING_UPGRADES`); the
 * `focalMm` of a camera saved with the removed « Focale » setting is dropped (the film is shot with `CAMERA_FOV_DEG`).
 */
export function withCameraDefaults(raw: unknown): unknown {
  if (!isRecord(raw) || !('focalMm' in raw)) return fillCameraDefaults(raw)
  const camera = { ...raw }
  delete camera.focalMm
  return fillCameraDefaults(camera)
}

/** Slider ranges (also the validity ranges of a loaded project). */
/** The view from above ('top') is never below this pitch: the slider has nothing to set under it (`camera.ts`). */
export const TOP_MIN_PITCH_DEG = 70

export const CAMERA_RANGES = {
  distance: { min: 0.3, max: 4, step: 0.02 },
  pitchDeg: { min: 5, max: 85, step: 1 },
  headingOffsetDeg: { min: -180, max: 180, step: 1 },
  smoothing: { min: 0.25, max: 4, step: 0.25 },
  turnSmoothingM: { min: 0, max: 6_000, step: 50 },
  aimSmoothingS: { min: 0, max: 5, step: 0.05 },
  cameraSmoothingS: { min: 0, max: 10, step: 0.1 },
  endingS: { min: 0, max: 5, step: 0.05 },
  orbitTurns: { min: 0.5, max: 5, step: 0.05 },
  leadRoomPct: { min: 0, max: 40, step: 1 },
  bankDeg: { min: 0, max: 10, step: 1 },
} as const satisfies Partial<Record<keyof CameraSettings, { min: number; max: number; step: number }>>

/** Heading = direction of the chord [d - w, d + w]; automatic w = this fraction of the track, clamped, times `smoothing`. */
export const HEADING_WINDOW_FRACTION = 0.02
export const HEADING_WINDOW_MIN_M = 150
export const HEADING_WINDOW_MAX_M = 1_500

/**
 * Length of track (metres, the chord 2w) over which the travel direction is measured: `turnSmoothingM` when set, else
 * the automatic window of a track `lengthM` long times the `smoothing` multiplier (projects saved before keep it).
 */
export function turnSmoothingM(camera: Pick<CameraSettings, 'turnSmoothingM' | 'smoothing'>, lengthM: number): number {
  if (camera.turnSmoothingM > 0) return camera.turnSmoothingM
  return 2 * clamp(lengthM * HEADING_WINDOW_FRACTION, HEADING_WINDOW_MIN_M, HEADING_WINDOW_MAX_M) * camera.smoothing
}

export interface CameraPreset {
  /** stable id (the name is shown, in the language of the interface) */
  id: string
  name: string
  camera: CameraSettings
}

/** The default first, then from the lowest and closest to the highest, then the free camera. */
export const CAMERA_PRESETS: readonly CameraPreset[] = [
  {
    id: 'chase',
    get name() {
      return t('camera.preset.chase')
    },
    camera: DEFAULT_CAMERA,
  },
  {
    id: 'fast-drone',
    get name() {
      return t('camera.preset.fast-drone')
    },
    camera: { ...DEFAULT_CAMERA, distance: 0.5, pitchDeg: 20, smoothing: 0.75, cameraSmoothingS: 1.5 },
  },
  {
    id: 'bird',
    get name() {
      return t('camera.preset.bird')
    },
    camera: { ...DEFAULT_CAMERA, style: 'sway', distance: 0.8, pitchDeg: 35, smoothing: 0.5, cameraSmoothingS: 1 },
  },
  {
    id: 'helicopter',
    get name() {
      return t('camera.preset.helicopter')
    },
    camera: { ...DEFAULT_CAMERA, style: 'sway', distance: 1.3, pitchDeg: 25, smoothing: 1.5 },
  },
  {
    id: 'orbit',
    get name() {
      return t('camera.preset.orbit')
    },
    camera: { ...DEFAULT_CAMERA, style: 'orbit', distance: 1.2, bankDeg: 0 },
  },
  {
    id: 'cinema',
    get name() {
      return t('camera.preset.cinema')
    },
    camera: { ...DEFAULT_CAMERA, style: 'cinematic', smoothing: 2 },
  },
  {
    id: 'high-drone',
    get name() {
      return t('camera.preset.high-drone')
    },
    camera: { ...DEFAULT_CAMERA, distance: 1.8, pitchDeg: 55, smoothing: 1.5 },
  },
  {
    id: 'glider',
    get name() {
      return t('camera.preset.glider')
    },
    camera: { ...DEFAULT_CAMERA, style: 'sway', distance: 2, pitchDeg: 15, smoothing: 2.5, cameraSmoothingS: 5 },
  },
  {
    id: 'balloon',
    get name() {
      return t('camera.preset.balloon')
    },
    camera: { ...DEFAULT_CAMERA, style: 'cinematic', distance: 2.5, pitchDeg: 40, smoothing: 4, aimSmoothingS: 2, cameraSmoothingS: 7.5, bankDeg: 0 },
  },
  {
    id: 'plane',
    get name() {
      return t('camera.preset.plane')
    },
    camera: { ...DEFAULT_CAMERA, distance: 3, pitchDeg: 35, smoothing: 3, cameraSmoothingS: 4 },
  },
  {
    id: 'top-view',
    get name() {
      return t('camera.preset.top-view')
    },
    camera: { ...DEFAULT_CAMERA, style: 'top', distance: 1.5, pitchDeg: 85, smoothing: 2, northUp: true, bankDeg: 0 },
  },
  {
    id: 'satellite',
    get name() {
      return t('camera.preset.satellite')
    },
    camera: { ...DEFAULT_CAMERA, style: 'top', distance: 4, pitchDeg: 85, smoothing: 4, northUp: true, cameraSmoothingS: 5, bankDeg: 0 },
  },
  // follows nothing but the keyframes: last, apart from the views that follow the marker
  {
    id: 'free',
    get name() {
      return t('camera.preset.free')
    },
    camera: { ...DEFAULT_CAMERA, style: 'free' },
  },
]

/**
 * « Hauteur »: named stops from close to far, each setting the distance and the tilt together, nothing else. Their
 * values are those of the presets of the same vehicle (`CAMERA_PRESETS`: Drone rapide, Poursuite, Hélicoptère, Drone
 * haut, Avion, Satellite), ordered by height above the ground (distance × sin of the tilt); the names and sentences
 * are `camera.height.<id>` and `camera.heightHint.<id>`.
 */
export const CAMERA_HEIGHTS = [
  { id: 'ground', distance: 0.5, pitchDeg: 20 },
  { id: 'close', distance: DEFAULT_CAMERA.distance, pitchDeg: DEFAULT_CAMERA.pitchDeg },
  { id: 'helicopter', distance: 1.3, pitchDeg: 25 },
  { id: 'high-drone', distance: 1.8, pitchDeg: 55 },
  { id: 'plane', distance: 3, pitchDeg: 35 },
  { id: 'satellite', distance: 4, pitchDeg: 85 },
] as const

/**
 * The stop of `CAMERA_HEIGHTS` that `camera` is at, or, when its distance and tilt match none (`custom`), the nearest one
 * (each as a share of its slider range) so that the slider has a place to stand without changing anything.
 */
export function cameraHeightStop(camera: Pick<CameraSettings, 'distance' | 'pitchDeg'>): { index: number; custom: boolean } {
  const span = (key: 'distance' | 'pitchDeg') => CAMERA_RANGES[key].max - CAMERA_RANGES[key].min
  const gap = (h: (typeof CAMERA_HEIGHTS)[number]) =>
    ((camera.distance - h.distance) / span('distance')) ** 2 + ((camera.pitchDeg - h.pitchDeg) / span('pitchDeg')) ** 2
  let index = 0
  CAMERA_HEIGHTS.forEach((h, i) => {
    if (gap(h) < gap(CAMERA_HEIGHTS[index])) index = i
  })
  return { index, custom: gap(CAMERA_HEIGHTS[index]) !== 0 }
}

/** Known style and every number inside its slider range. */
export function isValidCamera(camera: CameraSettings): boolean {
  if (!CAMERA_STYLES.includes(camera.style)) return false
  return (Object.keys(CAMERA_RANGES) as (keyof typeof CAMERA_RANGES)[]).every((k) => {
    const { min, max } = CAMERA_RANGES[k]
    return camera[k] >= min && camera[k] <= max
  })
}

// ---------------------------------------------------------------------------
// Pacing
// ---------------------------------------------------------------------------

/** Flyover duration at speed x1, whatever the track length (seconds); the timeline speed applies on top. */
export const DEFAULT_FLYOVER_DURATION_S = 60
export const FLYOVER_DURATION_RANGE = { min: 15, max: 600, step: 1 } as const

/** Progress after `deltaS` seconds of playback at `speed`, for a flyover lasting `durationS` at x1; clamped to 1. */
export function advanceProgress(progress: number, deltaS: number, speed: number, durationS: number): number {
  return Math.min(1, progress + (deltaS * speed) / durationS)
}
