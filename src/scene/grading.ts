/**
 * Colour grading of the film (« Étalonnage », `settings.grading`): contrast, saturation, vibrance, warmth, tint, shadows,
 * highlights and vignette, set by a preset (« Naturel », « Lumineux »…) then refined with sliders. Applied to the final
 * image by one post-effect (scene/gradingEffect.ts), identical in the preview and the export.
 *
 * This module is the pure part (no DOM, no Three): the setting, the presets, their validation and the shader
 * parameters derived from them (`gradingUniforms`). « Naturel » is the identity: no effect is mounted at all. A new
 * project starts on « Contrasté » (`DEFAULT_GRADING`).
 */
import { whiteBalanceGain } from '../core/color'
import { clamp } from '../core/math'
import { t } from '../i18n'

/** The eight sliders, each 0 when neutral. */
export interface GradingValues {
  /** −1 (flat) .. +1 (punchy): slope of the S curve around mid grey */
  contrast: number
  /** −1 (black and white) .. +1 (twice as saturated) */
  saturation: number
  /** −1 .. +1: saturation that acts more on the dull colours and spares the saturated ones */
  vibrance: number
  /** −1 (cold, blue) .. +1 (warm, orange): white balance, brightness kept */
  warmth: number
  /** −1 (green) .. +1 (magenta): the other axis of the white balance, brightness kept */
  tint: number
  /** −1 (darker) .. +1 (lighter): the dark tones, black kept */
  shadows: number
  /** −1 (darker) .. +1 (lighter): the bright tones, white kept */
  highlights: number
  /** 0 (none) .. 1 (strong): darker corners */
  vignette: number
}

/** What a preset leaves at 0: it sets contrast, saturation, warmth and vignette only. */
const UNTOUCHED = { vibrance: 0, tint: 0, shadows: 0, highlights: 0 }

export const GRADING_PRESETS = [
  {
    id: 'naturel',
    get label() {
      return t('scene.grading.naturel')
    },
    values: { contrast: 0, saturation: 0, warmth: 0, vignette: 0, ...UNTOUCHED },
  },
  {
    id: 'lumineux',
    get label() {
      return t('scene.grading.lumineux')
    },
    values: { contrast: 0.15, saturation: 0.25, warmth: 0.03, vignette: 0, ...UNTOUCHED },
  },
  {
    id: 'doux',
    get label() {
      return t('scene.grading.doux')
    },
    values: { contrast: -0.3, saturation: -0.15, warmth: 0.02, vignette: 0.1, ...UNTOUCHED },
  },
  {
    id: 'contraste',
    get label() {
      return t('scene.grading.contraste')
    },
    values: { contrast: 0.2, saturation: 0.05, warmth: 0, vignette: 0.25, ...UNTOUCHED },
  },
  {
    id: 'chaud-du-soir',
    get label() {
      return t('scene.grading.chaud-du-soir')
    },
    values: { contrast: 0.1, saturation: 0.1, warmth: 0.21, vignette: 0.3, ...UNTOUCHED },
  },
  {
    id: 'froid-altitude',
    get label() {
      return t('scene.grading.froid-altitude')
    },
    values: { contrast: 0.1, saturation: -0.1, warmth: -0.19, vignette: 0.15, ...UNTOUCHED },
  },
  {
    id: 'noir-et-blanc',
    get label() {
      return t('scene.grading.noir-et-blanc')
    },
    values: { contrast: 0.3, saturation: -1, warmth: 0, vignette: 0.3, ...UNTOUCHED },
  },
] as const satisfies readonly { id: string; label: string; values: GradingValues }[]

export type GradingPresetId = (typeof GRADING_PRESETS)[number]['id']

/** The user setting: the values, and the preset they match ('personnalise' once a slider moved away from it). */
export interface GradingSettings extends GradingValues {
  preset: GradingPresetId | 'personnalise'
}

/** « Contrasté » for a new project: a gentle S curve and darker corners, the film is graded from the start. « Naturel » stays one chip away. */
export const DEFAULT_GRADING: GradingSettings = { preset: 'contraste', ...GRADING_PRESETS[3].values }

/** Slider bounds of each value (also the validation of saved projects). */
export const GRADING_RANGES: Record<keyof GradingValues, { min: number; max: number; step: number }> = {
  contrast: { min: -1, max: 1, step: 0.01 },
  saturation: { min: -1, max: 1, step: 0.01 },
  vibrance: { min: -1, max: 1, step: 0.01 },
  warmth: { min: -1, max: 1, step: 0.01 },
  tint: { min: -1, max: 1, step: 0.01 },
  shadows: { min: -1, max: 1, step: 0.01 },
  highlights: { min: -1, max: 1, step: 0.01 },
  vignette: { min: 0, max: 1, step: 0.01 },
}

const VALUE_KEYS = Object.keys(GRADING_RANGES) as (keyof GradingValues)[]

export function isValidGrading(v: GradingSettings): boolean {
  const presetKnown = v.preset === 'personnalise' || GRADING_PRESETS.some((p) => p.id === v.preset)
  return presetKnown && VALUE_KEYS.every((key) => v[key] >= GRADING_RANGES[key].min && v[key] <= GRADING_RANGES[key].max)
}

/** True when the grading leaves the image unchanged (whatever the preset name): the effect is then not mounted. */
export function isIdentityGrading(v: GradingValues): boolean {
  return VALUE_KEYS.every((key) => v[key] === 0)
}

/** A grading saved before vibrance, tint, shadows and highlights existed: they are 0. */
export function withGradingDefaults(raw: Record<string, unknown>): Record<string, unknown> {
  return { ...UNTOUCHED, ...raw }
}

/** The preset whose values are exactly `values`, else 'personnalise'. */
export function matchingPreset(values: GradingValues): GradingSettings['preset'] {
  return GRADING_PRESETS.find((p) => VALUE_KEYS.every((key) => p.values[key] === values[key]))?.id ?? 'personnalise'
}

/** The setting of a preset chip. */
export function gradingOfPreset(id: GradingPresetId): GradingSettings {
  const preset = GRADING_PRESETS.find((p) => p.id === id) ?? GRADING_PRESETS[0]
  return { preset: preset.id, ...preset.values }
}

/** The setting after one slider moved: the preset follows the values (a slider back on a preset re-selects it). */
export function withGradingValue(grading: GradingSettings, key: keyof GradingValues, value: number): GradingSettings {
  const range = GRADING_RANGES[key]
  const values = { ...grading, [key]: clamp(value, range.min, range.max) }
  return { ...values, preset: matchingPreset(values) }
}

// ---------------------------------------------------------------------------
// Shader parameters
// ---------------------------------------------------------------------------

/** Exponent of the S curve at contrast ±1 (2^±1: slope ×2 or ×0.5 at mid grey, black and white stay in place). */
const CONTRAST_OCTAVES = 1
/** Darkening of the corners at vignette 1. */
const VIGNETTE_MAX_DARKENING = 0.6
/** Gain change at the most affected tone at shadows or highlights ±1 (±40 %: opens a dark valley; a little more and opposed sliders would reverse the order of the tones). */
export const TONE_STRENGTH = 0.4

/**
 * Gain that shadows and highlights (−1..+1) give to a display colour of luma `y` (0..1): one bump centred on y = 1/3 for the
 * shadows, one on y = 2/3 for the highlights. Both are 0 at black and at white, so those two stay and the curve is smooth
 * (no banding). The GLSL of the grading effect repeats it.
 */
export function toneGain(y: number, shadows: number, highlights: number): number {
  const shadowBump = 6.75 * y * (1 - y) ** 2
  const highlightBump = 6.75 * y * y * (1 - y)
  return 1 + TONE_STRENGTH * (shadows * shadowBump + highlights * highlightBump)
}

export interface GradingUniforms {
  /** linear RGB multipliers of the white balance, with a luminance of exactly 1 */
  gain: [number, number, number]
  /** mix factor from grey (0) through the colour (1) and beyond */
  saturation: number
  /** extra saturation of the dull colours (−1..1), 0 = none */
  vibrance: number
  /** exponent of the S curve in display space, 1 = unchanged */
  contrast: number
  /** weight of the dark and of the bright tones in `toneGain`, 0 = none */
  shadows: number
  highlights: number
  /** darkening in the corners, 0 = none */
  vignette: number
}

export function gradingUniforms(v: GradingValues): GradingUniforms {
  return {
    gain: whiteBalanceGain(v.warmth, v.tint),
    saturation: 1 + clamp(v.saturation, -1, 1),
    vibrance: clamp(v.vibrance, -1, 1),
    contrast: 2 ** (CONTRAST_OCTAVES * clamp(v.contrast, -1, 1)),
    shadows: clamp(v.shadows, -1, 1),
    highlights: clamp(v.highlights, -1, 1),
    vignette: VIGNETTE_MAX_DARKENING * clamp(v.vignette, 0, 1),
  }
}
