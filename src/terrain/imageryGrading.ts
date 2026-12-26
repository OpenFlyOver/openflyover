/**
 * The values of « Couleurs de l’imagerie » (`settings.imageryGrading`), without three.js: the store, the project file and
 * the panels read them on the first screen. The shader that applies them is in `imageryGradingShader.ts`.
 */

/** The six sliders, 0 when neutral: the first five −1..+1, `greenery` 0..1. */
export interface ImageryGrading {
  /** −1 (darker) .. +1 (lighter): ±1 stop on the linear colour */
  brightness: number
  /** −1 (flat) .. +1 (punchy): slope of the S curve around mid grey, as the film's contrast */
  contrast: number
  /** −1 (black and white) .. +1 (twice as saturated) */
  saturation: number
  /** −1 (cold, blue) .. +1 (warm, amber): white balance, brightness kept */
  warmth: number
  /** −1 (green) .. +1 (magenta): white balance, brightness kept */
  tint: number
  /** 0 (unchanged) .. 1 (yellows and beiges turned ~24° towards green), the other hues stay */
  greenery: number
  /** 1: the grey veil of the IGN photos is taken off before the sliders (`imageryGradingShader.ts`). Not a slider: it follows the source. */
  ignColours: number
}

export const DEFAULT_IMAGERY_GRADING: ImageryGrading = { brightness: 0, contrast: 0, saturation: 0, warmth: 0, tint: 0, greenery: 0, ignColours: 0 }

export const IGN_SOURCE_ID = 'ign-ortho'

/** The start of a project on the IGN photos: sliders at 0, over the colours of the photos corrected. */
export const IGN_IMAGERY_GRADING: ImageryGrading = { ...DEFAULT_IMAGERY_GRADING, ignColours: 1 }

/** The sliders an IGN project started with before `ignColours` (up to 1.7), the look of the older « Couleurs vives » too. */
export const FORMER_IGN_SLIDERS = { brightness: -0.8, contrast: 0.6, saturation: -0.05, warmth: -0.3, tint: 0.05, greenery: 0.5 }

/** Sliders saved before `ignColours`: the former start, never touched, becomes the new one; any others keep their colours. */
export function withIgnColours(raw: Record<string, unknown>): Record<string, unknown> {
  if ('ignColours' in raw) return raw
  const untouched = Object.entries(FORMER_IGN_SLIDERS).every(([key, value]) => raw[key] === value)
  return untouched ? { ...IGN_IMAGERY_GRADING } : { ...raw, ignColours: 0 }
}

/** The grading after the imagery source changes from `fromId` to `toId`: the correction follows the IGN photos, the sliders stay. */
export function imageryGradingForSource(current: ImageryGrading, fromId: string, toId: string): ImageryGrading {
  const toIgn = toId === IGN_SOURCE_ID
  return (fromId === IGN_SOURCE_ID) === toIgn ? current : { ...current, ignColours: toIgn ? 1 : 0 }
}

/** Slider bounds of the first five, also the validation of a saved project. */
export const IMAGERY_GRADING_RANGE = { min: -1, max: 1, step: 0.01 }
/** « Verdure » only goes one way: 0..1. */
export const GREENERY_RANGE = { min: 0, max: 1, step: 0.01 }

export function isValidImageryGrading({ greenery, ignColours, ...signed }: ImageryGrading): boolean {
  return (
    Object.values(signed).every((x) => x >= IMAGERY_GRADING_RANGE.min && x <= IMAGERY_GRADING_RANGE.max) &&
    greenery >= GREENERY_RANGE.min &&
    greenery <= GREENERY_RANGE.max &&
    (ignColours === 0 || ignColours === 1)
  )
}
