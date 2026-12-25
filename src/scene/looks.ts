/**
 * « Ambiances »: a look is a named set of values of settings that already exist (sun, clouds, snow, colours, lens), so
 * it renders nothing of its own and nothing of it is saved. The current look is found again from the settings: the one
 * that would change nothing if it were applied (`matchingLook`).
 *
 * To add a look: one entry in `LOOKS` and its name in `light.looks.<id>` of each language (docs/architecture/atmosphere.md).
 */
import { sunChipHour, type SolarDay, type SunChip } from '../flyover/sun'
import { sameValue } from '../project/apply'
import { DEFAULT_SETTINGS, type Settings } from '../state/store'
import { DEFAULT_GRADING, gradingOfPreset, type GradingPresetId, type GradingValues } from './grading'

/** Every look gives every value, so that going from one to another leaves nothing of the first behind. */
interface Look {
  /** the recorded time of the track, or a moment of its day: the hour follows the place and the season */
  sun: 'trace' | SunChip
  /** the clouds, rain, mist and snow of the day; else a clear or lightly cloudy sky, whatever the weather was */
  clouds: 'meteo' | 'aucun' | { coverage: number; altitudeM: number }
  /** snow above this altitude (metres) */
  snow: 'meteo' | { lineM: number }
  /** a preset of « Couleurs », or its own values (the others at 0) */
  grading: GradingPresetId | Partial<GradingValues>
  exposureEv: number
  nightLightEv: number
  bloom: number
  flare: number
}

const NEUTRAL = { exposureEv: 0, nightLightEv: 0, bloom: 0, flare: 0 }

export const LOOKS = {
  // the settings of a new project
  naturel: { ...NEUTRAL, sun: 'trace', clouds: 'meteo', snow: 'meteo', grading: 'naturel' },
  // most of a valley is in the shade at that hour: exposure and shadows opened so that the track stays readable, and no
  // clouds, whose own shadows would turn it black
  'heure-doree': {
    sun: 'heure-doree',
    clouds: 'aucun',
    snow: 'meteo',
    grading: { saturation: 0.1, warmth: 0.18, shadows: 0.8, vignette: 0.15 },
    exposureEv: 1,
    nightLightEv: 0,
    bloom: 0.15,
    flare: 0.3,
  },
  // the two looks of the day are told apart at a glance: a pale, low-contrast morning under a few clouds, with a
  // light bloom (its shaded slopes stay dark unless exposure and shadows are opened); a noon with a clear sky, strong
  // colours and hard shadows
  'matin-doux': {
    ...NEUTRAL,
    sun: 'matin',
    clouds: { coverage: 0.3, altitudeM: 2500 },
    snow: 'meteo',
    grading: { contrast: -0.45, saturation: -0.25, warmth: 0.1, shadows: 0.9, highlights: -0.1 },
    exposureEv: 0.7,
    bloom: 0.2,
  },
  'plein-midi': { ...NEUTRAL, sun: 'midi', clouds: 'aucun', snow: 'meteo', grading: { contrast: 0.15, saturation: 0.35 }, exposureEv: 0.3 },
  hiver: { ...NEUTRAL, sun: 'matin', clouds: { coverage: 0.15, altitudeM: 2500 }, snow: { lineM: 0 }, grading: 'froid-altitude' },
  // the night fill is green on grass: less saturation and a little magenta make it moonlight
  'nuit-claire': {
    ...NEUTRAL,
    sun: 'nuit',
    clouds: 'aucun',
    snow: 'meteo',
    grading: { saturation: -0.35, warmth: -0.12, tint: 0.12, contrast: 0.05, vignette: 0.2 },
    nightLightEv: 2.5,
  },
} as const satisfies Record<string, Look>

export type LookId = keyof typeof LOOKS
export const LOOK_IDS = Object.keys(LOOKS) as LookId[]

/** The settings a look writes to (some of their fields only: the wind, the depth of field or the motion blur stay as they are). */
export const LOOK_SETTINGS = [
  'atmosphere',
  'sunFromTrack',
  'sunHour',
  'exposureEv',
  'nightLightEv',
  'clouds',
  'weatherScene',
  'snow',
  'grading',
  'lens',
] as const satisfies readonly (keyof Settings)[]

/** `settings` with the look `id` applied; `day`: the sun of the day that lights the film. */
export function withLook(settings: Settings, id: LookId, day: SolarDay): Settings {
  const look: Look = LOOKS[id]
  const { coverage, altitudeM } = DEFAULT_SETTINGS.clouds
  const clouds = typeof look.clouds === 'string' ? { mode: look.clouds, coverage, altitudeM } : { mode: 'manuel' as const, ...look.clouds }
  // no such moment that day (polar day or night): the light of noon
  const hour = look.sun === 'trace' ? DEFAULT_SETTINGS.sunHour : (sunChipHour(look.sun, day) ?? sunChipHour('midi', day) ?? DEFAULT_SETTINGS.sunHour)
  return {
    ...settings,
    atmosphere: true,
    sunFromTrack: look.sun === 'trace',
    sunHour: hour,
    exposureEv: look.exposureEv,
    nightLightEv: look.nightLightEv,
    clouds: { ...settings.clouds, ...clouds },
    // the rain and the grey sky of the outing would undo any other light
    weatherScene: { ...settings.weatherScene, enabled: look.clouds === 'meteo' },
    snow: look.snow === 'meteo' ? { mode: 'meteo', lineM: DEFAULT_SETTINGS.snow.lineM } : { mode: 'manuelle', ...look.snow },
    grading: typeof look.grading === 'string' ? gradingOfPreset(look.grading) : { ...DEFAULT_GRADING, preset: 'personnalise', ...look.grading },
    lens: { ...settings.lens, bloom: look.bloom, flare: look.flare },
  }
}

/** The look the settings show, null (« Personnalisé ») once one of its values was changed by hand. */
export function matchingLook(settings: Settings, day: SolarDay): LookId | null {
  return (
    LOOK_IDS.find((id) => {
      const applied = withLook(settings, id, day)
      return LOOK_SETTINGS.every((key) => sameValue(applied[key], settings[key]))
    }) ?? null
  )
}
