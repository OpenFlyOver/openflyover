/**
 * Parameter keys of the film (`film.paramKeys`; one timeline lane per keyed parameter): values of a film-wide setting
 * (speed, exposure, sun hour, colour grading, label opacity, weather) pinned along the track and eased from one key to the next. Same anchor as
 * the camera keys, the distance along the first track: a key holds during a stop. Pure module (no three.js), generic over the parameter so
 * other keyed values can reuse it: add a name to `FILM_PARAMS` and its entry to `PARAM_SPECS`.
 */
import { keyEase } from '../flyover/cameraKeys'
import { GRADING_RANGES, type GradingValues } from '../scene/grading'
import type { Film, KeyEase } from './model'
import { t } from '../i18n'
import { formatNumberIntl } from '../i18n/format'

/** The parameters a key can drive (closed list). */
export const FILM_PARAMS = [
  'speed',
  'exposure',
  'sunHour',
  'saturation',
  'contrast',
  'warmth',
  'vignette',
  'vibrance',
  'tint',
  'shadows',
  'highlights',
  'labels',
  'weather',
] as const
export type FilmParam = (typeof FILM_PARAMS)[number]

export interface FilmParamKey {
  id: string
  /** distance along the first track (metres, same scale as the camera keys) */
  atM: number
  param: FilmParam
  value: number
  /** how the value goes from this key to the next one of the parameter (absent = 'douce'); nothing on the last key */
  ease?: KeyEase
}

export interface ParamSpec {
  label: string
  min: number
  max: number
  step: number
  /** eased geometrically (a speed factor: ×0.5 to ×2 passes ×1 halfway) rather than linearly */
  log?: boolean
  format(value: number): string
}

const signed = (n: number, digits = 2) => `${n > 0 ? '+' : ''}${formatNumberIntl(n, digits, Math.min(digits, 1))}`

/** A colour setting as « Lumière › Couleurs » shows it, on its keys too: « −25 », « +30 », « 35 % » for the vignetting. */
export function gradingText(key: keyof GradingValues, value: number): string {
  if (key === 'vignette') return t('film.param.percentValue', { value: Math.round(value * 100) })
  return signedPercentText(value)
}

/** A signed value of −1..+1 as the colour sliders show it: « −25 », « 0 », « +30 ». */
export function signedPercentText(value: number): string {
  const percent = Math.round(value * 100)
  return `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${formatNumberIntl(Math.abs(percent), 0)}`
}

const gradingSpec = (label: () => string, key: keyof GradingValues): ParamSpec => ({
  get label() {
    return label()
  },
  ...GRADING_RANGES[key],
  format: (value) => gradingText(key, value),
})

/**
 * Label, range (also the validity range of a loaded project) and display of each parameter. The ranges of the
 * settings they replace: `exposureEv` ±4 EV, `sunHour` 0–24 h of solar time, the grading sliders, `SPEED_FACTOR_RANGE`.
 */
export const PARAM_SPECS: Record<FilmParam, ParamSpec> = {
  speed: {
    get label() {
      return t('film.param.speed')
    },
    min: 0.25,
    max: 4,
    step: 0.05,
    log: true,
    format: (v) => `×${formatNumberIntl(v, 2, 0)}`,
  },
  exposure: {
    get label() {
      return t('film.param.exposure')
    },
    min: -4,
    max: 4,
    step: 0.05,
    format: (v) => t('film.param.exposureValue', { value: signed(v, 2) }),
  },
  sunHour: {
    get label() {
      return t('film.param.sunHour')
    },
    min: 0,
    max: 24,
    step: 0.25,
    format: (v) => t('film.param.sunHourValue', { hours: Math.floor(Math.round(v * 60) / 60), minutes: String(Math.round(v * 60) % 60).padStart(2, '0') }),
  },
  saturation: gradingSpec(() => t('film.param.saturation'), 'saturation'),
  contrast: gradingSpec(() => t('film.param.contrast'), 'contrast'),
  warmth: gradingSpec(() => t('film.param.warmth'), 'warmth'),
  vignette: gradingSpec(() => t('film.param.vignette'), 'vignette'),
  vibrance: gradingSpec(() => t('film.param.vibrance'), 'vibrance'),
  tint: gradingSpec(() => t('film.param.tint'), 'tint'),
  shadows: gradingSpec(() => t('film.param.shadows'), 'shadows'),
  highlights: gradingSpec(() => t('film.param.highlights'), 'highlights'),
  // opacity of the 3D labels: 0 hides them, 1 shows them (what they are without a key)
  labels: {
    get label() {
      return t('film.param.labels')
    },
    min: 0,
    max: 1,
    step: 0.01,
    format: (v) => t('film.param.percentValue', { value: Math.round(v * 100) }),
  },
  // how much of the weather shows: the scene's (grey sky, haze), the clouds of « Météo » and the overlay's weather panel; 0 fades them out
  weather: {
    get label() {
      return t('film.param.weather')
    },
    min: 0,
    max: 1,
    step: 0.01,
    format: (v) => t('film.param.percentValue', { value: Math.round(v * 100) }),
  },
}

/** Names of the timeline lanes, one per keyed parameter (shorter than the labels of `PARAM_SPECS`). */
export const PARAM_LANE_LABELS: Record<FilmParam, string> = {
  get speed() {
    return t('film.lane.speed')
  },
  get exposure() {
    return t('film.lane.exposure')
  },
  get sunHour() {
    return t('film.lane.sunHour')
  },
  get saturation() {
    return t('film.lane.saturation')
  },
  get contrast() {
    return t('film.lane.contrast')
  },
  get warmth() {
    return t('film.lane.warmth')
  },
  get vignette() {
    return t('film.lane.vignette')
  },
  get vibrance() {
    return t('film.lane.vibrance')
  },
  get tint() {
    return t('film.lane.tint')
  },
  get shadows() {
    return t('film.lane.shadows')
  },
  get highlights() {
    return t('film.lane.highlights')
  },
  get labels() {
    return t('film.lane.labels')
  },
  get weather() {
    return t('film.lane.weather')
  },
}

/** The keys of one parameter among `keys` (the film's or the clock's: any key with a `param`), in their order. */
export function keysOfParam<T extends { param: FilmParam }>(keys: readonly T[], param: FilmParam): T[] {
  return keys.filter((k) => k.param === param)
}

/**
 * The parameters that get a timeline lane of their own: those with at least one key, in `FILM_PARAMS` order. Not the
 * speed, whose keys sit on the « Vitesse » lane, which always exists.
 */
export function paramLanes(film: { paramKeys: readonly { param: FilmParam }[] }): FilmParam[] {
  return FILM_PARAMS.filter((p) => p !== 'speed' && film.paramKeys.some((k) => k.param === p))
}

/** The keys of one parameter, by position. */
export function sortedParamKeys(keys: readonly FilmParamKey[], param: FilmParam): FilmParamKey[] {
  return keys.filter((k) => k.param === param).sort((a, b) => a.atM - b.atM)
}

/**
 * Value at `atM` metres from keys already sorted by position (`sortedParamKeys`): `base` without keys, the first
 * key's value before it, the last one's after it, and between two keys from one to the next by the first one's `keyEase`
 * (by default still at each key: no jerk), geometric for a `log` parameter.
 */
export function valueAtKeys(keys: readonly FilmParamKey[], base: number, atM: number, log = false): number {
  if (keys.length === 0) return base
  const next = keys.findIndex((k) => k.atM > atM)
  if (next === 0) return keys[0].value
  if (next === -1) return keys[keys.length - 1].value
  const a = keys[next - 1]
  const b = keys[next]
  const k = keyEase(a.ease, (atM - a.atM) / (b.atM - a.atM))
  return log ? a.value * (b.value / a.value) ** k : a.value + (b.value - a.value) * k
}

/**
 * Value of `param` at `atM` metres along the first track: the film's keys, else `base` (the film-wide setting).
 * A pure function of the position, so a frame depends on the film progress alone (the export stays deterministic).
 */
export function paramAt(film: Pick<Film, 'paramKeys'>, base: number, param: FilmParam, atM: number): number {
  return valueAtKeys(sortedParamKeys(film.paramKeys, param), base, atM, PARAM_SPECS[param].log)
}

/** The film has a key for one of `params` (default: any). */
export function hasParamKeys(film: Pick<Film, 'paramKeys'>, params: readonly FilmParam[] = FILM_PARAMS): boolean {
  return film.paramKeys.some((k) => params.includes(k.param))
}

export const GRADING_PARAMS = [
  'saturation',
  'contrast',
  'warmth',
  'vignette',
  'vibrance',
  'tint',
  'shadows',
  'highlights',
] as const satisfies readonly FilmParam[]

/** The film has a key for a colour grading value. */
export const hasGradingKeys = (film: Pick<Film, 'paramKeys'>) => hasParamKeys(film, GRADING_PARAMS)

/** Grading values at `atM`: `base` itself (same object) when no key drives one of them. */
export function gradingAt(film: Pick<Film, 'paramKeys'>, base: GradingValues, atM: number): GradingValues {
  if (!hasGradingKeys(film)) return base
  return {
    contrast: paramAt(film, base.contrast, 'contrast', atM),
    saturation: paramAt(film, base.saturation, 'saturation', atM),
    warmth: paramAt(film, base.warmth, 'warmth', atM),
    vignette: paramAt(film, base.vignette, 'vignette', atM),
    vibrance: paramAt(film, base.vibrance, 'vibrance', atM),
    tint: paramAt(film, base.tint, 'tint', atM),
    shadows: paramAt(film, base.shadows, 'shadows', atM),
    highlights: paramAt(film, base.highlights, 'highlights', atM),
  }
}

/** The film-wide settings a key replaces (`Settings`): its value when no key exists. */
export interface ParamBases {
  exposureEv: number
  sunHour: number
  grading: GradingValues
}

/** Film-wide value of `param`: what the film shows where no key drives it. */
export function paramBase(settings: ParamBases, param: FilmParam): number {
  switch (param) {
    case 'speed':
    case 'labels':
    case 'weather':
      return 1
    case 'exposure':
      return settings.exposureEv
    case 'sunHour':
      return settings.sunHour
    default:
      return settings.grading[param]
  }
}

/** The value kept in the range of its parameter, at the precision of its slider. */
export function clampParamValue(param: FilmParam, value: number): number {
  const { min, max, step } = PARAM_SPECS[param]
  return Number((Math.round(Math.min(max, Math.max(min, value)) / step) * step).toFixed(4))
}
