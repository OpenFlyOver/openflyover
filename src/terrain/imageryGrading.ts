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
}

export const DEFAULT_IMAGERY_GRADING: ImageryGrading = { brightness: 0, contrast: 0, saturation: 0, warmth: 0, tint: 0, greenery: 0 }

const IGN_SOURCE_ID = 'ign-ortho'

/**
 * The look a new IGN project starts with, set by eye against Esri World Imagery (darker, more contrast, less yellow). A saved
 * `imageryVivid` v (the former « Couleurs vives ») opens as v times it (`withVividAsGrading`).
 */
export const IGN_IMAGERY_GRADING: ImageryGrading = { brightness: -0.8, contrast: 0.6, saturation: -0.05, warmth: -0.3, tint: 0.05, greenery: 0.5 }

const sameGrading = (a: ImageryGrading, b: ImageryGrading) => (Object.keys(a) as (keyof ImageryGrading)[]).every((k) => a[k] === b[k])

/**
 * The sliders after the imagery source changes from `fromId` to `toId`: to the IGN photos, untouched neutral sliders take the
 * IGN look; away from them, the untouched IGN look goes back to neutral. Sliders the user moved are never rewritten.
 */
export function imageryGradingForSource(current: ImageryGrading, fromId: string, toId: string): ImageryGrading {
  const fromIgn = fromId === IGN_SOURCE_ID
  const toIgn = toId === IGN_SOURCE_ID
  if (toIgn && !fromIgn && sameGrading(current, DEFAULT_IMAGERY_GRADING)) return IGN_IMAGERY_GRADING
  if (fromIgn && !toIgn && sameGrading(current, IGN_IMAGERY_GRADING)) return DEFAULT_IMAGERY_GRADING
  return current
}

/** Slider bounds of the first five, also the validation of a saved project. */
export const IMAGERY_GRADING_RANGE = { min: -1, max: 1, step: 0.01 }
/** « Verdure » only goes one way: 0..1. */
export const GREENERY_RANGE = { min: 0, max: 1, step: 0.01 }

export function isValidImageryGrading({ greenery, ...signed }: ImageryGrading): boolean {
  return (
    Object.values(signed).every((x) => x >= IMAGERY_GRADING_RANGE.min && x <= IMAGERY_GRADING_RANGE.max) &&
    greenery >= GREENERY_RANGE.min &&
    greenery <= GREENERY_RANGE.max
  )
}
