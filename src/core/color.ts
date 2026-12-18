/** White balance shared by the film grading (`scene/grading.ts`) and the grading of the imagery (`terrain/imageryGradingShader.ts`). */
import { clamp } from './math'

/** Rec. 709 luminance weights of linear RGB, same as in the shaders. */
export const LUMA_WEIGHTS: readonly [number, number, number] = [0.2126, 0.7152, 0.0722]

/** Red / blue gain change at warmth ±1, before the luminance is restored: strong enough to neutralise a yellow aerial image at -1 (it was 0.15, too weak for that; the presets were scaled down to keep their look). */
const WARMTH_GAIN = 0.4
/** Green gain change at tint ±1 (red and blue move the other way, half each), before the luminance is restored. */
const TINT_GAIN = 0.4

/**
 * Linear RGB multipliers of a white balance, with a luminance of exactly 1 (brightness kept): `warmth` from −1 (blue) to
 * +1 (amber), `tint` from −1 (green) to +1 (magenta). [1, 1, 1] at 0.
 */
export function whiteBalanceGain(warmth: number, tint: number): [number, number, number] {
  const w = WARMTH_GAIN * clamp(warmth, -1, 1)
  const m = TINT_GAIN * clamp(tint, -1, 1)
  const r = 1 + w + m / 2
  const g = 1 - m
  const b = 1 - w + m / 2
  const luminance = LUMA_WEIGHTS[0] * r + LUMA_WEIGHTS[1] * g + LUMA_WEIGHTS[2] * b
  return [r / luminance, g / luminance, b / luminance]
}
