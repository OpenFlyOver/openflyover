/**
 * Snow on the terrain tiles: the material of a tile (MeshStandardMaterial) extended in `onBeforeCompile` to blend a
 * snow albedo over the imagery above the snow line, so the sun, the shadows, the exposure and the grading treat it as
 * any other ground. See docs/architecture/atmosphere.md "Snow".
 *
 * The line comes from three uniforms shared by every tile (`snowUniforms`, set each frame by scene/SnowLayer.tsx from
 * the settings and the weather): a pure function of the film progress, so the export draws what the preview shows.
 * No texture is read: the ragged limit is a hash noise of the world position, faded out where its cells get smaller
 * than a pixel.
 */
import { Uniform, Vector3 } from 'three'
import type { MeshStandardMaterial } from 'three'
import { LUMA_WEIGHTS } from '../core/color'
import { smoothstep } from '../core/math'

/** `snowLine` value that draws no snow (above every summit). */
export const NO_SNOW_LINE_M = 1e6
/** Earth radius (metres): the local frame is flat at its origin, the ground curves away below it. */
const EARTH_RADIUS_M = 6_371_000
/** Drop of the ground below the local frame per squared metre of distance to its origin (GLSL float literal); shared with the frozen lakes of the water layer. */
export const GROUND_DROP_PER_M2 = (0.5 / EARTH_RADIUS_M).toExponential(6)

/** Linear albedo of the snow, a little blue. */
const SNOW_ALBEDO = new Vector3(0.8, 0.83, 0.88)
/** Linear value on screen of a sunlit snowy slope, before the tone mapping. */
const SNOW_WHITE = 0.95
/** Share of the sunlight on flat snow that the snow around sends back to a slope. */
const SNOW_BOUNCE = 0.12
/** Turns the light of a flat ground under a high sun (sun and sky: 1.69, 1.43, 1.34 in linear sRGB) into white. */
const DAYLIGHT_BALANCE = new Vector3(0.87, 1.02, 1.09)
/** Sine of the sun elevation from which (10°) and up to which (40°) the snow turns to its daylight exposure. */
const DAYLIGHT_SIN = [0.17, 0.64] as const
const _daylight = new Vector3()

export const snowUniforms = {
  /** altitude above sea level of the middle of the transition (metres, not exaggerated) */
  snowLine: new Uniform(NO_SNOW_LINE_M),
  /** width of the transition (metres) */
  snowBand: new Uniform(200),
  /** vertical exaggeration of the relief: the scene's height is the altitude times this */
  snowExaggeration: new Uniform(1),
  /** linear albedo of the snow, the glaciers and the ice of the lakes (`setSnowLight`) */
  snowAlbedo: new Uniform(SNOW_ALBEDO.clone()),
  /** light a snowy slope gets from the sunlit snow around it, over π: what fills its shadows (`setSnowLight`) */
  snowBounce: new Uniform(new Vector3()),
}

type Rgb = { r: number; g: number; b: number }
const luminance = ({ r, g, b }: Rgb) => LUMA_WEIGHTS[0] * r + LUMA_WEIGHTS[1] * g + LUMA_WEIGHTS[2] * b

/**
 * Light the snow for this frame, as a photographer exposes for it. With the exposure of the ground, a true snow albedo is
 * pushed two or three times past white: every slope ends on the same flat white, tinted by the raw daylight, which is
 * reddish in linear sRGB. By day the albedo is lowered so that a slope half-way between the flat and one facing the sun just
 * reaches white, and balanced;
 * under a low sun and at night little burns out and the colour of the light is wanted: the snow keeps its own albedo.
 * `sun` is the irradiance facing the sun, `sky` that of a flat ground, `exposure` the automatic one (without the user's
 * correction, which must still brighten the snow).
 */
export function setSnowLight(sun: Rgb, sky: Rgb, sinElevation: number, exposure: number): void {
  const { snowAlbedo, snowBounce } = snowUniforms
  const sunlit = (exposure * (luminance(sun) * 0.5 * (1 + sinElevation) + luminance(sky))) / Math.PI
  const level = Math.min(1, SNOW_WHITE / Math.max(1e-6, sunlit * SNOW_ALBEDO.y))
  _daylight.copy(SNOW_ALBEDO).multiply(DAYLIGHT_BALANCE).multiplyScalar(level)
  const day = smoothstep(...DAYLIGHT_SIN, sinElevation)
  snowAlbedo.value.lerpVectors(SNOW_ALBEDO, _daylight, day)
  snowBounce.value.set(sun.r, sun.g, sun.b).multiplyScalar((day * SNOW_BOUNCE * sinElevation) / Math.PI)
}

/** Without the atmosphere (fixed lights, no exposure) the snow keeps its own albedo. */
export function resetSnowLight(): void {
  snowUniforms.snowAlbedo.value.copy(SNOW_ALBEDO)
  snowUniforms.snowBounce.value.set(0, 0, 0)
}

const vertexHead = /* glsl */ `
varying vec3 vSnowPos;
varying float vSnowUp;
`
const vertexNormal = /* glsl */ `
// cosine of the slope: 1 on flat ground, 0 on a vertical face
vSnowUp = normalize(mat3(modelMatrix) * objectNormal).y;
`
const vertexPosition = /* glsl */ `
vSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
`

/** `snowHash` and `snowNoise(p, size)`: the hash noise of the snow, shared with the glaciers' crevasses and the frozen lakes of the water layer. */
export const SNOW_NOISE_GLSL = /* glsl */ `
float snowHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
// value noise of cells of size metres, faded to its mean where a cell is under ~2 pixels
float snowNoise(vec2 p, float size) {
  vec2 q = p / size;
  vec2 i = floor(q);
  vec2 f = fract(q);
  f = f * f * (3.0 - 2.0 * f);
  float n = mix(mix(snowHash(i), snowHash(i + vec2(1.0, 0.0)), f.x), mix(snowHash(i + vec2(0.0, 1.0)), snowHash(i + vec2(1.0, 1.0)), f.x), f.y);
  return mix(0.5, n, clamp(size / (2.0 * length(fwidth(p))) - 0.5, 0.0, 1.0));
}
`
/** GLSL expression of the tearing of the limit at the world position `xz` (a vec2), about -0.5 to 0.5. */
export const snowRagGlsl = (xz: string) => `(0.55 * snowNoise(${xz}, 70.0) + 0.3 * snowNoise(${xz}, 25.0) + 0.15 * snowNoise(${xz}, 9.0) - 0.5)`

const fragmentHead = /* glsl */ `
uniform float snowLine;
uniform float snowBand;
uniform float snowExaggeration;
uniform vec3 snowAlbedo;
uniform vec3 snowBounce;
varying vec3 vSnowPos;
varying float vSnowUp;
${SNOW_NOISE_GLSL}`
const fragmentSnow = /* glsl */ `
float snowCover = 0.0;
if (snowLine < ${NO_SNOW_LINE_M.toFixed(1)} * 0.5) {
  // altitude above sea level: the height of the scene, plus the drop of the ground away from the origin
  float snowAlt = (vSnowPos.y + dot(vSnowPos.xz, vSnowPos.xz) * ${GROUND_DROP_PER_M2}) / snowExaggeration;
  float snowRag = ${snowRagGlsl('vSnowPos.xz')};
  // 0 under the transition, 1 above it, its limit torn by the noise
  snowCover = smoothstep(-0.5 * snowBand, 0.5 * snowBand, snowAlt - snowLine + snowRag * snowBand * 0.9);
  // steep faces keep the rock: nothing beyond ~50 degrees, all of it under ~32
  snowCover *= smoothstep(0.62, 0.85, vSnowUp + snowRag * 0.08);
  // white, a little blue (linear), the relief of the photo kept faintly
  float snowLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 snowColor = snowAlbedo * (0.9 + 0.2 * clamp(snowLuma * 2.0, 0.0, 1.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, snowColor, snowCover * 0.94);
}
`
const fragmentBounce = /* glsl */ `
reflectedLight.indirectDiffuse += snowCover * snowBounce * diffuseColor.rgb;
`

/** Replace `chunk` by itself followed by `code`; throws when three's shader no longer has it. */
function after(source: string, chunk: string, code: string): string {
  if (!source.includes(chunk)) throw new Error(`snow shader: ${chunk} not found`)
  return source.replace(chunk, `${chunk}\n${code}`)
}

/** Extend the material of a terrain tile with the snow; every tile shares one program. */
export function applySnow(material: MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, snowUniforms)
    shader.vertexShader =
      vertexHead + after(after(shader.vertexShader, '#include <beginnormal_vertex>', vertexNormal), '#include <begin_vertex>', vertexPosition)
    shader.fragmentShader =
      fragmentHead + after(after(shader.fragmentShader, '#include <map_fragment>', fragmentSnow), '#include <lights_fragment_end>', fragmentBounce)
  }
  material.customProgramCacheKey = () => 'openflyover-terrain-snow'
}
