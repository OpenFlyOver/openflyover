/**
 * Coloured zones on the terrain tiles (`settings.ground.zones`, a trial): the material of a tile gets one more patch that
 * tints the ground by slope class or by altitude band, over the imagery and the snow and before the lighting, so the
 * relief, the sun and the shadows still read through the tint. No texture is read and nothing is sent per frame.
 *
 * The choice is compiled in, not a uniform: with 'aucune' the shader is exactly the one without this file. Changing it
 * compiles the program once (`setGroundZones`). The position and slope come from the snow's varyings (`snowShader.ts`).
 */
import { Color, Uniform } from 'three'
import type { Material, Mesh, MeshStandardMaterial, Object3D } from 'three'
import type { GroundZones } from './groundZones'
import { GROUND_DROP_PER_M2 } from './snowShader'

/** Lower bound of each slope class (degrees); the last one has no upper bound. */
const SLOPE_CLASSES_DEG = [30, 35, 40]
/** Steeper is darker (steps of the plasma scale). */
const SLOPE_TINTS = ['#FDCA26', '#ED7953', '#B12A90']
export const ALTITUDE_BAND_M = 250
/** Higher is lighter (steps of the viridis scale); ground beyond either end keeps the end's tint. */
const ALTITUDE_TINTS = ['#440154', '#414487', '#2A788E', '#22A884', '#7AD151', '#FDE725']

const groundUniforms = {
  /** altitude where the first band starts (metres) */
  groundFromM: new Uniform(0),
}
let current: GroundZones = 'aucune'

const glslColors = (name: string, tints: readonly string[]) => {
  const values = tints.map((tint) => `vec3(${new Color(tint).toArray().map((c) => c.toFixed(4))})`)
  return `const vec3 ${name}[${tints.length}] = vec3[${tints.length}](${values.join(', ')});`
}

const fragmentHead = /* glsl */ `
uniform float groundFromM;
// the brightness of the photo kept in the tint, so its detail stays readable
vec3 groundTint(vec3 ground, vec3 tint, float amount) {
  float luma = dot(ground, vec3(0.2126, 0.7152, 0.0722));
  return mix(ground, tint * (0.2 + 1.8 * luma), amount);
}
`
/** The edges of the zones are one pixel wide (`fwidth`), so they neither alias nor shimmer far away. */
const FRAGMENT: Record<Exclude<GroundZones, 'aucune'>, { head: string; body: string }> = {
  pente: {
    head: glslColors('groundTints', SLOPE_TINTS),
    body: /* glsl */ `
{
  // the true slope: the exaggeration of the relief taken out
  float up = clamp(vSnowUp, 0.001, 1.0);
  float slope = degrees(atan(sqrt(1.0 - up * up) / (up * snowExaggeration)));
  float edge = max(fwidth(slope), 0.01);
  vec3 tint = groundTints[0];
  ${SLOPE_CLASSES_DEG.slice(1)
    .map((deg, i) => `tint = mix(tint, groundTints[${i + 1}], smoothstep(-edge, edge, slope - ${deg.toFixed(1)}));`)
    .join('\n  ')}
  diffuseColor.rgb = groundTint(diffuseColor.rgb, tint, 0.6 * smoothstep(-edge, edge, slope - ${SLOPE_CLASSES_DEG[0].toFixed(1)}));
}
`,
  },
  altitude: {
    head: glslColors('groundTints', ALTITUDE_TINTS),
    body: /* glsl */ `
{
  float altitude = (vSnowPos.y + dot(vSnowPos.xz, vSnowPos.xz) * ${GROUND_DROP_PER_M2}) / snowExaggeration;
  float band = clamp((altitude - groundFromM) / ${ALTITUDE_BAND_M.toFixed(1)}, 0.0, ${(ALTITUDE_TINTS.length - 1).toFixed(1)} + 0.5);
  int i = int(band);
  float next = smoothstep(1.0 - clamp(fwidth(band), 0.001, 1.0), 1.0, fract(band));
  vec3 tint = mix(groundTints[i], groundTints[min(i + 1, ${ALTITUDE_TINTS.length - 1})], next);
  diffuseColor.rgb = groundTint(diffuseColor.rgb, tint, 0.55);
}
`,
  },
}

/** Extend the material of a tile after the other patches; every tile shares one program per choice. */
export function applyGroundZones(material: MeshStandardMaterial): void {
  const previous = material.onBeforeCompile.bind(material)
  const previousKey = material.customProgramCacheKey.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer)
    if (current === 'aucune') return
    // after <map_fragment>, where the imagery and the snow are blended
    const chunk = '#include <color_fragment>'
    if (!shader.fragmentShader.includes(chunk)) throw new Error(`ground zones shader: ${chunk} not found`)
    Object.assign(shader.uniforms, groundUniforms)
    const { head, body } = FRAGMENT[current]
    shader.fragmentShader = `${head}\n${fragmentHead}${shader.fragmentShader.replace(chunk, `${chunk}\n${body}`)}`
  }
  material.customProgramCacheKey = () => (current === 'aucune' ? previousKey() : `${previousKey()}-ground-${current}`)
}

/** Change the zones of every tile of `tiles` and of those to come; the first altitude band holds `lowestM`. */
export function setGroundZones(zones: GroundZones, lowestM: number, tiles: Object3D): void {
  groundUniforms.groundFromM.value = Math.floor(lowestM / ALTITUDE_BAND_M) * ALTITUDE_BAND_M
  if (zones === current) return
  current = zones
  for (const tile of tiles.children) ((tile as Mesh).material as Material).needsUpdate = true
}
