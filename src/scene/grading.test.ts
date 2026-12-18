import { describe, expect, it } from 'vitest'
import { LUMA_WEIGHTS } from '../core/color'
import {
  DEFAULT_GRADING,
  GRADING_PRESETS,
  gradingOfPreset,
  gradingUniforms,
  isIdentityGrading,
  isValidGrading,
  matchingPreset,
  toneGain,
  withGradingValue,
} from './grading'

const luminance = ([r, g, b]: readonly number[]) => LUMA_WEIGHTS[0] * r + LUMA_WEIGHTS[1] * g + LUMA_WEIGHTS[2] * b

describe('presets', () => {
  it('« Naturel » is the identity, the other presets change the image, and a new project starts on « Naturel », every value at 0', () => {
    expect(isIdentityGrading(GRADING_PRESETS[0].values)).toBe(true)
    for (const preset of GRADING_PRESETS.slice(1)) expect(isIdentityGrading(preset.values), preset.id).toBe(false)
    expect(DEFAULT_GRADING).toEqual({ preset: 'naturel', contrast: 0, saturation: 0, vibrance: 0, warmth: 0, tint: 0, shadows: 0, highlights: 0, vignette: 0 })
    expect(DEFAULT_GRADING).toEqual(gradingOfPreset('naturel'))
    expect(matchingPreset(DEFAULT_GRADING)).toBe('naturel')
  })

  it('every preset is valid and recognised from its values', () => {
    for (const preset of GRADING_PRESETS) {
      const grading = gradingOfPreset(preset.id)
      expect(isValidGrading(grading), preset.id).toBe(true)
      expect(matchingPreset(grading)).toBe(preset.id)
    }
  })

  it('« Noir et blanc » removes all colour', () => {
    expect(gradingUniforms(gradingOfPreset('noir-et-blanc')).saturation).toBe(0)
  })
})

describe('withGradingValue', () => {
  it('a slider moved away from a preset makes it custom, moved back re-selects it', () => {
    const warm = gradingOfPreset('chaud-du-soir')
    const custom = withGradingValue(warm, 'vignette', 0.5)
    expect(custom).toMatchObject({ preset: 'personnalise', vignette: 0.5, warmth: warm.warmth })
    expect(withGradingValue(custom, 'vignette', warm.vignette).preset).toBe('chaud-du-soir')
  })

  it('clamps to the slider range', () => {
    expect(withGradingValue(DEFAULT_GRADING, 'vignette', -1).vignette).toBe(0)
    expect(withGradingValue(DEFAULT_GRADING, 'contrast', 3).contrast).toBe(1)
  })
})

describe('isValidGrading', () => {
  it('rejects unknown presets and values out of range', () => {
    expect(isValidGrading({ ...DEFAULT_GRADING, shadows: 1.2 })).toBe(false)
    expect(isValidGrading({ ...DEFAULT_GRADING, tint: -1.01 })).toBe(false)
    expect(isValidGrading({ ...DEFAULT_GRADING, vibrance: 1, highlights: -1 })).toBe(true)
    expect(isValidGrading({ ...DEFAULT_GRADING, preset: 'sepia' as never })).toBe(false)
    expect(isValidGrading({ ...DEFAULT_GRADING, saturation: -1.5 })).toBe(false)
    expect(isValidGrading({ ...DEFAULT_GRADING, vignette: -0.1 })).toBe(false)
    expect(isValidGrading({ ...DEFAULT_GRADING, preset: 'personnalise', warmth: 0.4 })).toBe(true)
  })
})

describe('toneGain', () => {
  it('is 1 at 0, and keeps black and white whatever the sliders', () => {
    for (const y of [0, 0.2, 0.5, 0.8, 1]) expect(toneGain(y, 0, 0)).toBe(1)
    for (const [s, h] of [
      [1, 1],
      [-1, -1],
      [1, -1],
      [-1, 1],
    ]) {
      expect(toneGain(0, s, h)).toBe(1)
      expect(toneGain(1, s, h)).toBe(1)
    }
  })

  it('lifts the dark tones with shadows +1 and darkens the bright ones with highlights -1', () => {
    expect(toneGain(0.3, 1, 0)).toBeGreaterThan(1.3)
    expect(toneGain(0.3, -1, 0)).toBeLessThan(0.7)
    expect(toneGain(0.7, 0, -1)).toBeLessThan(0.7)
    expect(toneGain(0.7, 0, 1)).toBeGreaterThan(1.3)
    // each slider mostly leaves the other end of the range alone
    expect(toneGain(0.9, 1, 0)).toBeLessThan(1.05)
    expect(toneGain(0.1, 0, 1)).toBeLessThan(1.05)
  })

  it('never reverses the order of the tones, even at the extremes', () => {
    for (const [s, h] of [
      [1, 1],
      [-1, -1],
      [1, -1],
      [-1, 1],
    ]) {
      let previous = -1
      for (let i = 0; i <= 1000; i++) {
        const y = i / 1000
        const out = Math.min(1, y * toneGain(y, s, h)) // the shader clamps
        expect(out).toBeGreaterThanOrEqual(previous)
        previous = out
      }
    }
  })
})

describe('gradingUniforms', () => {
  it('leaves the image unchanged at the identity', () => {
    const { gain, ...rest } = gradingUniforms(gradingOfPreset('naturel'))
    expect(rest).toEqual({ saturation: 1, vibrance: 0, contrast: 1, shadows: 0, highlights: 0, vignette: 0 })
    for (const g of gain) expect(g).toBeCloseTo(1, 12)
  })

  it('warmth shifts red against blue without changing the luminance', () => {
    const warm = gradingUniforms({ ...DEFAULT_GRADING, warmth: 1 }).gain
    const cold = gradingUniforms({ ...DEFAULT_GRADING, warmth: -1 }).gain
    expect(warm[0]).toBeGreaterThan(warm[2])
    expect(cold[2]).toBeGreaterThan(cold[0])
    expect(luminance(warm)).toBeCloseTo(1, 12)
    expect(luminance(cold)).toBeCloseTo(1, 12)
  })

  it('tint shifts green against red and blue, magenta to the right, without changing the luminance', () => {
    const magenta = gradingUniforms({ ...DEFAULT_GRADING, tint: 1 }).gain
    const green = gradingUniforms({ ...DEFAULT_GRADING, tint: -1 }).gain
    expect(magenta[1]).toBeLessThan(magenta[0])
    expect(magenta[0]).toBeCloseTo(magenta[2], 12)
    expect(green[1]).toBeGreaterThan(green[0])
    expect(luminance(magenta)).toBeCloseTo(1, 12)
    expect(luminance(green)).toBeCloseTo(1, 12)
  })

  it('shadows, highlights and vibrance are clamped to ±1 and 0 when neutral', () => {
    const u = gradingUniforms({ ...DEFAULT_GRADING, shadows: 3, highlights: -3, vibrance: 0.5 })
    expect([u.shadows, u.highlights, u.vibrance]).toEqual([1, -1, 0.5])
  })

  it('contrast is an exponent around 1, vignette a darkening below 1', () => {
    expect(gradingUniforms({ ...DEFAULT_GRADING, contrast: 1 }).contrast).toBe(2)
    expect(gradingUniforms({ ...DEFAULT_GRADING, contrast: -1 }).contrast).toBe(0.5)
    const vignette = gradingUniforms({ ...DEFAULT_GRADING, vignette: 1 }).vignette
    expect(vignette).toBeGreaterThan(0)
    expect(vignette).toBeLessThan(1)
  })
})
