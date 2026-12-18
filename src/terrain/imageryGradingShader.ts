/**
 * « Couleurs de l’imagerie » (`settings.imageryGrading`): brightness, contrast, saturation, temperature and tint of the
 * aerial and satellite images of the relief only. The material of a tile gets one more patch right after the image is sampled (before « Couleurs
 * vives », the snow and the lighting), so the sun, the sky, the haze, the track, the labels and the overlay keep their
 * colours: the film grading (`scene/grading.ts`) acts on the whole image and cannot fix a yellow image alone.
 *
 * The values are turned into three numbers shared by every tile (`imageryGradingUniforms`, set each frame): all at 0 and the
 * patch does nothing, no texture is read. Any imagery source gets it (the plan included: it is its drawn colours that move).
 */
import { Uniform, Vector3 } from 'three'
import type { MeshStandardMaterial } from 'three'
import { whiteBalanceGain } from '../core/color'
import { clamp } from '../core/math'

/** The five sliders, each 0 when neutral, −1..+1. */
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
}

export const DEFAULT_IMAGERY_GRADING: ImageryGrading = { brightness: 0, contrast: 0, saturation: 0, warmth: 0, tint: 0 }

/** Slider bounds, also the validation of a saved project. */
export const IMAGERY_GRADING_RANGE = { min: -1, max: 1, step: 0.01 }

export function isValidImageryGrading(v: ImageryGrading): boolean {
  return Object.values(v).every((x) => x >= IMAGERY_GRADING_RANGE.min && x <= IMAGERY_GRADING_RANGE.max)
}

/** Stops of brightness at ±1. */
const BRIGHTNESS_STOPS = 1
/** Exponent of the S curve at contrast ±1 (2^±1), as in `scene/grading.ts`. */
const CONTRAST_OCTAVES = 1

export interface ShaderParams {
  /** linear RGB multipliers: the white balance (luminance 1) times the brightness */
  gain: [number, number, number]
  /** mix factor from grey (0) through the colour (1) and beyond */
  saturation: number
  /** exponent of the S curve in display space, 1 = unchanged */
  contrast: number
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
  }
}

/** One set shared by every tile; `imageryGradeOn` is 0 when there is nothing to do. */
export const imageryGradingUniforms = {
  imageryGradeOn: new Uniform(0),
  imageryGradeGain: new Uniform(new Vector3(1, 1, 1)),
  imageryGradeSaturation: new Uniform(1),
  imageryGradeContrast: new Uniform(1),
}

/** Set the uniforms from the setting. */
export function setImageryGradingUniforms(v: ImageryGrading): void {
  const grading = shaderParams(v)
  imageryGradingUniforms.imageryGradeOn.value = grading ? 1 : 0
  if (!grading) return
  imageryGradingUniforms.imageryGradeGain.value.set(...grading.gain)
  imageryGradingUniforms.imageryGradeSaturation.value = grading.saturation
  imageryGradingUniforms.imageryGradeContrast.value = grading.contrast
}

const fragmentHead = /* glsl */ `
uniform float imageryGradeOn;
uniform vec3 imageryGradeGain;
uniform float imageryGradeSaturation;
uniform float imageryGradeContrast;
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
// the order of the film grading: gain, saturation, S curve in sRGB (c: linear colour)
vec3 imageryGrade(vec3 c) {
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

/** Extend the material of a tile after `applyVivid` (the later a patch is applied, the nearer to the image it runs); every tile shares one program. */
export function applyImageryGrading(material: MeshStandardMaterial): void {
  const previous = material.onBeforeCompile.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer)
    const chunk = '#include <map_fragment>'
    if (!shader.fragmentShader.includes(chunk)) throw new Error(`imagery grading shader: ${chunk} not found`)
    Object.assign(shader.uniforms, imageryGradingUniforms)
    shader.fragmentShader = fragmentHead + shader.fragmentShader.replace(chunk, `${chunk}\n${fragmentGrade}`)
  }
  material.customProgramCacheKey = () => 'openflyover-terrain-snow-contours-vivid-imagery-grading'
}
