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
 * - Haze of a clear day in the distance (`patchAerosolHaze`).
 */
import { clamp } from '../core/math'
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

const SKY_PIXEL = '#else // SKY\n    outputColor = inputColor;'
const TERRAIN_PIXEL = 'outputColor = vec4(radiance, inputColor.a);'
const MAIN = 'void mainImage('

/**
 * Share of a pixel hidden by the clear-day haze, 0 to 1: `end` km away, on a ray that is `h0`, `h1` and `h2` km above sea
 * level at the camera, half-way and at the end. Plain numbers only: `cloudShaders.test.ts` runs this very text.
 */
export const AEROSOL_SHARE = `#define AEROSOL_HEIGHT 1.3
#define AEROSOL_NEAR 5.0
#define AEROSOL_HALF 14.0

// mean density of the haze between two heights: it is divided by e every AEROSOL_HEIGHT km
float aerosolMean(const float h0, const float h1) {
  float a = exp(-h0 / AEROSOL_HEIGHT);
  float b = exp(-h1 / AEROSOL_HEIGHT);
  return abs(h1 - h0) < 0.02 ? 0.5 * (a + b) : AEROSOL_HEIGHT * (a - b) / (h1 - h0);
}

float aerosolShare(const float extinction, const float end, const float h0, const float h1, const float h2) {
  // none up to AEROSOL_NEAR km, so that the track, its labels and its relief keep their contrast; half of it AEROSOL_HALF km further
  float beyond = max(0.0, end - AEROSOL_NEAR);
  float fade = beyond * beyond / (beyond * beyond + AEROSOL_HALF * AEROSOL_HALF);
  // two halves of the ray, for the curve of the Earth
  float density = 0.5 * (aerosolMean(h0, h1) + aerosolMean(h1, h2));
  // under 0.4 % nobody sees it: 0 saves the texture reads
  return max(0.0, 1.0 - exp(-extinction * end * density * fade) - 0.004);
}`

/**
 * Haze of a clear day (dust and moisture, thick in the valleys, thin over the summits). Takram's air is very clean:
 * ranges 50 km away stayed sharp, and the ground at the horizon ended on a blue band under a pale sky. The distance now
 * fades to the colour of the sky at the horizon behind each pixel, warm towards a low sun and cool on the other side, so
 * the land and the sky meet without a line. `aerosolExtinctionAt` gives `aerosolExtinction`; at 0 the image is the library's.
 *
 * Cost: a few operations per pixel, and 4 texture reads where there is haze.
 */
export function patchAerosolHaze(source: string): string {
  if (!source.includes(SKY_PIXEL) || !source.includes(TERRAIN_PIXEL) || !source.includes(MAIN) || source.includes('aerosolExtinction')) {
    return source
  }
  return source
    .replace(
      MAIN,
      `uniform float aerosolExtinction;
${AEROSOL_SHARE}

// the low sky with a high sun, whiter: the library computes three wavelengths only, which leaves it pink.
// In proportion to the haze (three quarters with all of it), so that it goes with it as the camera climbs
vec3 aerosolWhite(const vec3 sky, const float aboveHorizon, const float sunHeight) {
  float white = 18.0 * aerosolExtinction * smoothstep(0.2, 0.6, sunHeight) * exp(-aboveHorizon / 0.06);
  return mix(sky, vec3(dot(sky, vec3(0.2126, 0.7152, 0.0722))), white);
}

// \`end\`: km to the terrain along the ray, negative for a pixel of the sky; \`mu\`: sine of an angle above the horizontal
vec3 applyAerosolHaze(const vec3 radiance, const vec3 ray, float end) {
  float bottom = ATMOSPHERE.bottom_radius;
  float r = max(length(vCameraPosition), bottom + 0.001);
  vec3 up = vCameraPosition / r;
  float mu = dot(ray, up);
  float muHorizon = -sqrt(1.0 - bottom * bottom / (r * r));
  float muSun = dot(up, sunDirection);
  if (end < 0.0) {
    if (mu > muHorizon) return aerosolWhite(radiance, mu - muHorizon, muSun);
    // under the horizon beyond the last tile: the bare planet
    end = -r * mu - sqrt(max(0.0, r * r * (mu * mu - 1.0) + bottom * bottom));
  }
  float halfWay = max(0.0, length(vCameraPosition + ray * end * 0.5) - bottom);
  float atEnd = max(0.0, length(vCameraPosition + ray * end) - bottom);
  float share = aerosolShare(aerosolExtinction, end, r - bottom, halfWay, atEnd);
  if (share <= 0.0) return radiance;
  // thin haze takes its colour higher in the sky: a short way through the air has not turned the light red yet
  float muSky = max(mu, muHorizon + 0.0005 + 0.12 * pow(1.0 - share, 3.0));
  vec3 skyRay = normalize(ray - up * mu) * sqrt(1.0 - muSky * muSky) + up * muSky;
  // the library's GetSkyRadiance without its transmittance (one more read), of no use here
  float nu = dot(skyRay, sunDirection);
  vec3 mie;
  vec3 rayleigh = GetCombinedScattering(ATMOSPHERE, scattering_texture, single_mie_scattering_texture, r, muSky, muSun, nu, false, mie);
  vec3 sky = rayleigh * RayleighPhaseFunction(nu) + mie * MiePhaseFunction(ATMOSPHERE.mie_phase_function_g, nu);
  sky *= SKY_SPECTRAL_RADIANCE_TO_LUMINANCE;
  return mix(radiance, aerosolWhite(sky, muSky - muHorizon, muSun), share);
}

${MAIN}`,
    )
    .replace(SKY_PIXEL, `${SKY_PIXEL}\n    if (aerosolExtinction > 0.0) outputColor.rgb = applyAerosolHaze(outputColor.rgb, rayDirection, -1.0);`)
    .replace(
      TERRAIN_PIXEL,
      `if (aerosolExtinction > 0.0) radiance = applyAerosolHaze(radiance, rayDirection, distance(positionECEF, vCameraPosition));\n  ${TERRAIN_PIXEL}`,
    )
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

/** Extinction of the clear-day haze at sea level (1/km): a visibility of about 90 km there, far more in altitude. */
const AEROSOL_EXTINCTION = 0.042
/** No haze seen from there up, under the top of the library's air (60 km): the haze of such views is `aerialStrengthAt`'s. */
const AEROSOL_GONE_M = 50_000

/**
 * `aerosolExtinction` under a sun `elevationRad` high, for a camera `heightM` up. All of it down to −6°, none from −12°: the
 * black sky of the night would put out the land that the night fill keeps readable.
 */
export function aerosolExtinctionAt(elevationRad: number, heightM: number): number {
  const day = clamp((elevationRad * 180) / Math.PI / 6 + 2, 0, 1)
  return AEROSOL_EXTINCTION * day * (1 - logStep(heightM, AERIAL_FULL_M, AEROSOL_GONE_M))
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
