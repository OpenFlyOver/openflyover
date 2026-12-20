/**
 * Patches of the shaders of `@takram/three-clouds` and `@takram/three-atmosphere` 0.7.6, applied to their source text
 * like the other patches of `CloudsLayer` (the libraries have no option for either). A source that does not contain
 * the expected text is returned unchanged (`cloudShaders.test.ts` checks the installed version).
 *
 * - Cover that varies over the scene: `sampleWeather`, shared by the cloud march and the shadow map, takes the
 *   `coverage` of each layer from a small texture (`CloudField`, weather/sceneClouds.ts) read at the cube-sphere UV of the
 *   sample, instead of the single `coverage` uniform. `regionalAmount` 0 gives back the library's behaviour.
 * - Cloud shadows on the terrain: the aerial perspective already reads the cloud shadow map, but only to dim its own
 *   post-process lighting, which the app does not use (the terrain is lit by three's lights). The sun's transmittance
 *   through the clouds now dims the colour of the pixel by the share of the sun in its light.
 */
import { MAX_COVERAGE } from '../weather/sceneClouds'

const LOCAL_WEATHER_OFFSET = 'uniform vec2 localWeatherOffset;'
const FACTOR = 'vec4 factor = 1.0 - coverage * heightScale;'

/**
 * Cloud or shadow fragment shader reading the coverage of each layer from `regionalCoverage` (RGBA8, one layer per
 * channel, 255 = MAX_COVERAGE; `regionalFrame` = centre UV, 1 / width) where `regionalAmount` is 1; all of it scaled
 * by `coverageFade` (`cloudFadeAt`).
 */
export function patchRegionalCoverage(source: string): string {
  if (!source.includes(LOCAL_WEATHER_OFFSET) || !source.includes(FACTOR) || source.includes('regionalCoverage')) return source
  return source
    .replace(
      LOCAL_WEATHER_OFFSET,
      `${LOCAL_WEATHER_OFFSET}\nuniform sampler2D regionalCoverage;\nuniform vec3 regionalFrame;\nuniform float regionalAmount;\nuniform float coverageFade;`,
    )
    .replace(
      FACTOR,
      `vec4 localCoverage = vec4(coverage);
  if (regionalAmount > 0.0) {
    vec2 regionalUv = (uv - regionalFrame.xy) * regionalFrame.z + 0.5;
    localCoverage = mix(localCoverage, textureLod(regionalCoverage, regionalUv, 0.0) * ${MAX_COVERAGE.toFixed(2)}, regionalAmount);
  }
  localCoverage *= coverageFade;
  vec4 factor = 1.0 - localCoverage * heightScale;`,
    )
}

const NORMAL_BUFFER = 'uniform sampler2D normalBuffer;'
const SHADOW_SAMPLE = `  float stbn = getSTBN();
  float radius = getShadowRadius(worldPosition);
  float opticalDepth = sampleShadowOpticalDepth(worldPosition, positionECEF, radius, stbn);`
const UNLIT = `#else // defined(SUN_LIGHT) || defined(SKY_LIGHT)
  radiance = inputColor.rgb;
  #endif // defined(SUN_LIGHT) || defined(SKY_LIGHT)`

/**
 * Aerial perspective fragment shader dimming the terrain under the clouds: with `cloudShadowStrength` > 0 the
 * shadow map is read (not at all at 0) and the colour is multiplied by 1 − strength · sunShare · (1 − transmittance),
 * sunShare being the sun's part of the irradiance on a horizontal surface there (the shader has no normal of the relief).
 */
export function patchCloudShadow(source: string): string {
  if (!source.includes(NORMAL_BUFFER) || !source.includes(SHADOW_SAMPLE) || !source.includes(UNLIT) || source.includes('cloudShadowStrength')) {
    return source
  }
  return source
    .replace(NORMAL_BUFFER, `uniform float cloudShadowStrength;\n${NORMAL_BUFFER}`)
    .replace(
      SHADOW_SAMPLE,
      `  float opticalDepth = 0.0;
  if (cloudShadowStrength > 0.0) {
    float stbn = getSTBN();
    float radius = getShadowRadius(worldPosition);
    opticalDepth = sampleShadowOpticalDepth(worldPosition, positionECEF, radius, stbn);
  }`,
    )
    .replace(
      UNLIT,
      `#else // defined(SUN_LIGHT) || defined(SKY_LIGHT)
  radiance = inputColor.rgb;
  #ifdef HAS_SHADOW
  if (cloudShadowStrength > 0.0 && sunTransmittance < 1.0) {
    vec3 cloudSkyIrradiance;
    vec3 cloudSunIrradiance = GetSunAndSkyIrradiance(positionECEF, normalECEF, sunDirection, cloudSkyIrradiance);
    float cloudSunShare = dot(cloudSunIrradiance, vec3(1.0)) / max(1e-6, dot(cloudSunIrradiance + cloudSkyIrradiance, vec3(1.0)));
    radiance *= mix(1.0, sunTransmittance, cloudShadowStrength * cloudSunShare);
  }
  #endif // HAS_SHADOW
  #endif // defined(SUN_LIGHT) || defined(SKY_LIGHT)`,
    )
}

const APPLY = 'void applyTransmittanceInscatter('
const TRANSMITTANCE = 'radiance = radiance * transmittance;'
const INSCATTER = 'radiance = radiance + inscatter;'

/**
 * Aerial perspective weighted by `aerialStrength` (1: Takram's own, 0: none): seen from very high (a region or country
 * view, 100 to 400 km up), the whole column of air laid a milky blue veil over the ground. The transmittance tends to 1
 * and the inscatter to 0 together, so the haze thins out without darkening. `aerialStrengthAt` sets it from the height.
 */
export function patchAerialStrength(source: string): string {
  if (!source.includes(APPLY) || !source.includes(TRANSMITTANCE) || !source.includes(INSCATTER) || source.includes('aerialStrength')) {
    return source
  }
  return source
    .replace(APPLY, `uniform float aerialStrength;\n${APPLY}`)
    .replace(TRANSMITTANCE, 'radiance = radiance * mix(vec3(1.0), transmittance, aerialStrength);')
    .replace(INSCATTER, 'radiance = radiance + inscatter * aerialStrength;')
}

const LOG_DEPTH_TO_VIEW =
  /depth = reverseLogDepth\(depth, cameraNear, cameraFar\);(\s*\/\/[^\n]*)?\s*vec3 viewPosition = screenToView\(\s*uv,\s*depth,\s*getViewZ\(depth\),\s*projectionMatrix,\s*inverseProjectionMatrix\s*\);/

/**
 * Position of each pixel read straight from the logarithmic depth (three.js writes log2(1 + w) / log2(far + 1)).
 * Takram turns it back into a perspective depth first, a float near 1 that keeps the distance only to near / distance
 * × 1e-7 or so: with the near plane at 1 m, a view from 400 km up got its distances in steps of about 10 km, and the
 * haze in stripes across the screen, fainter but there lower down (December 2026).
 */
export function patchExactLogDepth(source: string): string {
  if (!LOG_DEPTH_TO_VIEW.test(source) || source.includes('viewRay.z')) return source
  return source.replace(
    LOG_DEPTH_TO_VIEW,
    (original) => `#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  vec4 nearPoint = inverseProjectionMatrix * vec4(uv * 2.0 - 1.0, -1.0, 1.0);
  vec3 viewRay = nearPoint.xyz / nearPoint.w;
  vec3 viewPosition = viewRay * (-(exp2(depth * log2(cameraFar + 1.0)) - 1.0) / viewRay.z);
  #else
  ${original}
  #endif`,
  )
}

/**
 * Aerial perspective kept, all of it up to `AERIAL_FULL_M` above the ground, down to `AERIAL_HIGH_SHARE` from
 * `AERIAL_HIGH_M`, then to `AERIAL_SPACE_SHARE` from `AERIAL_SPACE_M` (each on the log of the height). From space
 * the effect reads the position of each pixel from a depth too coarse at thousands of kilometres: its haze turned
 * into grain and a pink veil over the globe, which draws its own rim of atmosphere (scene/GlobeSurface.tsx).
 */
export const AERIAL_FULL_M = 20_000
export const AERIAL_HIGH_M = 300_000
export const AERIAL_HIGH_SHARE = 0.5
export const AERIAL_SPACE_FROM_M = 600_000
export const AERIAL_SPACE_M = 1_000_000
export const AERIAL_SPACE_SHARE = 0

/** Smoothstep of the log of `heightM` between `from` and `to`. */
function logStep(heightM: number, from: number, to: number): number {
  if (!(heightM > from)) return 0
  const t = Math.min(1, Math.log(heightM / from) / Math.log(to / from))
  return t * t * (3 - 2 * t)
}

export function aerialStrengthAt(heightM: number): number {
  const high = 1 - (1 - AERIAL_HIGH_SHARE) * logStep(heightM, AERIAL_FULL_M, AERIAL_HIGH_M)
  return high - (AERIAL_HIGH_SHARE - AERIAL_SPACE_SHARE) * logStep(heightM, AERIAL_SPACE_FROM_M, AERIAL_SPACE_M)
}

/**
 * Share of the cloud cover kept seen from `heightM` up: all of it up to CLOUD_FADE_FROM_M, none from CLOUD_FADE_TO_M.
 * Beyond the weather of the outing the cover of the library spreads over the whole planet: from space it laid one
 * white sheet over the round Earth (scene/GlobeSurface.tsx).
 */
export const CLOUD_FADE_FROM_M = 250_000
export const CLOUD_FADE_TO_M = 800_000

export function cloudFadeAt(heightM: number): number {
  if (!(heightM > CLOUD_FADE_FROM_M)) return 1
  const t = Math.min(1, Math.log(heightM / CLOUD_FADE_FROM_M) / Math.log(CLOUD_FADE_TO_M / CLOUD_FADE_FROM_M))
  return 1 - t * t * (3 - 2 * t)
}
