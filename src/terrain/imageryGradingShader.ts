/**
 * « Couleurs de l’imagerie » (`settings.imageryGrading`): brightness, contrast, saturation, temperature, tint and greenery
 * of the aerial and satellite images of the relief only. The material of a tile gets one more patch right after the image
 * is sampled (before the snow and the lighting), so the sun, the sky, the haze, the track, the labels and the overlay keep
 * their colours: the film grading (`scene/grading.ts`) acts on the whole image and cannot fix a yellow image alone.
 *
 * The values are turned into a few numbers shared by every tile (`imageryGradingUniforms`, set each frame): all at 0 and the
 * patch does nothing, no texture is read. Any imagery source gets it (the plan included: it is its drawn colours that move).
 */
import { Uniform, Vector3 } from 'three'
import type { MeshStandardMaterial } from 'three'
import { whiteBalanceGain } from '../core/color'
import { clamp } from '../core/math'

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
  /** 0 (unchanged) .. 1 (yellows and beiges turned ~32° towards green), the other hues stay */
  greenery: number
}

export const DEFAULT_IMAGERY_GRADING: ImageryGrading = { brightness: 0, contrast: 0, saturation: 0, warmth: 0, tint: 0, greenery: 0 }

/**
 * The look « Couleurs vives » gave the IGN photos before it became these sliders (its yellows 20° towards green are now the
 * stronger, wider « Verdure » at 1, as it barely moved dull grass): saturation x1.6
 * in the sRGB, 10% darker, contrast curve x1.15 around a luma of 0.4. Not the same numbers, the sliders work in other spaces:
 * the saturation here is on the linear colour (0.6 there looks like 0.22 here), brightness is in stops (log2 0.9 = -0.15), the
 * contrast is the slope of an S curve around mid grey (log2 1.15 = 0.20). Fitted (mean error 0.02 on the sRGB) over natural
 * colours: brightness -0.13, saturation 0.22, contrast 0.31. A new IGN project starts with it, and a saved `imageryVivid` v
 * opens as v times it (`withVividAsGrading`): frozen, a new default look gets its own constant.
 */
const IGN_SOURCE_ID = 'ign-ortho'

export const IGN_IMAGERY_GRADING: ImageryGrading = { brightness: -0.13, contrast: 0.31, saturation: 0.22, warmth: 0, tint: 0, greenery: 0.35 }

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

/** Stops of brightness at ±1. */
const BRIGHTNESS_STOPS = 1
/** Exponent of the S curve at contrast ±1 (2^±1), as in `scene/grading.ts`. */
const CONTRAST_OCTAVES = 1
/** Hue turned towards green at greenery 1 (degrees), and the saturation gained (share), for the hues it moves. */
const GREEN_SHIFT_DEG = 24
const GREEN_SATURATION = 0.3

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** [h in degrees, s, v] of an sRGB colour (components 0..1). */
function toHsv(r: number, g: number, b: number): [number, number, number] {
  const v = Math.max(r, g, b)
  const d = v - Math.min(r, g, b)
  let h = 0
  if (d > 0) {
    if (v === r) h = ((g - b) / d + 6) % 6
    else if (v === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
  }
  return [h * 60, v === 0 ? 0 : d / v, v]
}

function fromHsv(h: number, s: number, v: number): [number, number, number] {
  const k = (n: number) => (n + h / 60) % 6
  const f = (n: number) => v - v * s * Math.max(0, Math.min(k(n), 4 - k(n), 1))
  return [f(5), f(3), f(1)]
}

/**
 * The colour with its yellows and beiges turned towards green: `rgb` is an sRGB colour (0..1 each, not linear), `strength` from
 * 0 (the same colour) to 1. The weight is the closeness of the hue to yellow (full from 40° to 60°, none beyond 25° and 75°),
 * not the saturation, because dry grass on aerial images is a dull beige; a tiny saturation gate keeps greys, pale rock and
 * snow out (their hue is noise). Greens, blues and reds do not move.
 */
export function greenerColour(rgb: readonly [number, number, number], strength: number): [number, number, number] {
  if (strength <= 0) return [rgb[0], rgb[1], rgb[2]]
  const [h, sat, v] = toHsv(rgb[0], rgb[1], rgb[2])
  const weight = clamp01((sat - 0.06) / 0.1) * clamp01(1 - Math.max(0, Math.abs(h - 50) - 10) / 15)
  const s = strength * weight
  return fromHsv(h + GREEN_SHIFT_DEG * s, Math.min(1, sat * (1 + GREEN_SATURATION * s)), v)
}

export interface ShaderParams {
  /** linear RGB multipliers: the white balance (luminance 1) times the brightness */
  gain: [number, number, number]
  /** mix factor from grey (0) through the colour (1) and beyond */
  saturation: number
  /** exponent of the S curve in display space, 1 = unchanged */
  contrast: number
  /** « Verdure » 0..1 */
  greenery: number
}

/** The shader parameters of the sliders, or null when they leave the imagery as it is (the patch is then skipped). */
export function shaderParams(v: ImageryGrading): ShaderParams | null {
  if (Object.values(v).every((x) => x === 0)) return null
  const exposure = 2 ** (BRIGHTNESS_STOPS * clamp(v.brightness, -1, 1))
  const [r, g, b] = whiteBalanceGain(v.warmth, v.tint)
  return {
    gain: [r * exposure, g * exposure, b * exposure],
    saturation: 1 + clamp(v.saturation, -1, 1),
    contrast: 2 ** (CONTRAST_OCTAVES * clamp(v.contrast, -1, 1)),
    greenery: clamp(v.greenery, 0, 1),
  }
}

/** One set shared by every tile; `imageryGradeOn` is 0 when there is nothing to do. */
export const imageryGradingUniforms = {
  imageryGradeOn: new Uniform(0),
  imageryGradeGain: new Uniform(new Vector3(1, 1, 1)),
  imageryGradeSaturation: new Uniform(1),
  imageryGradeContrast: new Uniform(1),
  imageryGradeGreenery: new Uniform(0),
}

/** Set the uniforms from the setting. */
export function setImageryGradingUniforms(v: ImageryGrading): void {
  const grading = shaderParams(v)
  imageryGradingUniforms.imageryGradeOn.value = grading ? 1 : 0
  if (!grading) return
  imageryGradingUniforms.imageryGradeGain.value.set(...grading.gain)
  imageryGradingUniforms.imageryGradeSaturation.value = grading.saturation
  imageryGradingUniforms.imageryGradeContrast.value = grading.contrast
  imageryGradingUniforms.imageryGradeGreenery.value = grading.greenery
}

const fragmentHead = /* glsl */ `
uniform float imageryGradeOn;
uniform vec3 imageryGradeGain;
uniform float imageryGradeSaturation;
uniform float imageryGradeContrast;
uniform float imageryGradeGreenery;
vec3 imageryToSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 imageryToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
// S curve through (0, 0), (0.5, 0.5) and (1, 1), slope "exponent" at 0.5
vec3 imagerySCurve(vec3 x, float exponent) {
  vec3 low = 0.5 * pow(2.0 * x, vec3(exponent));
  vec3 high = 1.0 - 0.5 * pow(2.0 * (1.0 - x), vec3(exponent));
  return mix(low, high, step(0.5, x));
}
vec3 imageryHsv(vec3 c) {
  float v = max(c.r, max(c.g, c.b));
  float d = v - min(c.r, min(c.g, c.b));
  float h = 0.0;
  if (d > 0.0) {
    if (v == c.r) h = mod((c.g - c.b) / d + 6.0, 6.0);
    else if (v == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
  }
  return vec3(h * 60.0, v == 0.0 ? 0.0 : d / v, v);
}
vec3 imageryRgb(vec3 hsv) {
  vec3 k = mod(vec3(5.0, 3.0, 1.0) + hsv.x / 60.0, 6.0);
  return hsv.z - hsv.z * hsv.y * clamp(min(k, 4.0 - k), 0.0, 1.0);
}
// greenerColour above, step by step (c: sRGB colour)
vec3 imageryGreener(vec3 c, float s) {
  vec3 hsv = imageryHsv(c);
  float w = s * clamp((hsv.y - 0.06) / 0.1, 0.0, 1.0) * clamp(1.0 - max(0.0, abs(hsv.x - 50.0) - 10.0) / 15.0, 0.0, 1.0);
  return imageryRgb(vec3(hsv.x + ${GREEN_SHIFT_DEG.toFixed(1)} * w, min(1.0, hsv.y * (1.0 + ${GREEN_SATURATION.toFixed(1)} * w)), hsv.z));
}
// the greenery first, then the order of the film grading: gain, saturation, S curve in sRGB (c: linear colour)
vec3 imageryGrade(vec3 c) {
  if (imageryGradeGreenery > 0.0) c = imageryToLinear(imageryGreener(imageryToSrgb(clamp(c, 0.0, 1.0)), imageryGradeGreenery));
  c *= imageryGradeGain;
  c = clamp(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, imageryGradeSaturation), 0.0, 1.0);
  return imageryToLinear(imagerySCurve(imageryToSrgb(c), imageryGradeContrast));
}
`
// the image only (a tile without one keeps its flat colour); nothing runs at 0: the colour is exactly the image's
const fragmentGrade = /* glsl */ `
#ifdef USE_MAP
if (imageryGradeOn > 0.0) {
  diffuseColor.rgb = imageryGrade(diffuseColor.rgb);
}
#endif
`

/** Extend the material of a tile after `applyContours` (the later a patch is applied, the nearer to the image it runs); every tile shares one program. */
export function applyImageryGrading(material: MeshStandardMaterial): void {
  const previous = material.onBeforeCompile.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer)
    const chunk = '#include <map_fragment>'
    if (!shader.fragmentShader.includes(chunk)) throw new Error(`imagery grading shader: ${chunk} not found`)
    Object.assign(shader.uniforms, imageryGradingUniforms)
    shader.fragmentShader = fragmentHead + shader.fragmentShader.replace(chunk, `${chunk}\n${fragmentGrade}`)
  }
  material.customProgramCacheKey = () => 'openflyover-terrain-snow-contours-imagery-grading'
}
