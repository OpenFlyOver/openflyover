import { describe, expect, it } from 'vitest'
import { AerialPerspectiveEffect } from '@takram/three-atmosphere'
import { CloudsEffect } from '@takram/three-clouds'
import {
  AEROSOL_SHARE,
  aerialStrengthAt,
  aerosolExtinctionAt,
  cloudFadeAt,
  patchAerialStrength,
  patchAerosolHaze,
  patchCloudShadow,
  patchExactLogDepth,
  patchRegionalCoverage,
} from './cloudShaders'

// the patches rewrite the text of the libraries' shaders: these tests fail when an upgrade moves that text

describe('patchRegionalCoverage', () => {
  const effect = new CloudsEffect()

  it.each([
    ['clouds', effect.cloudsPass.currentMaterial.fragmentShader],
    ['shadow map', effect.shadowPass.currentMaterial.fragmentShader],
  ])('reads the coverage of each layer from the field in the %s shader', (_name, source) => {
    const patched = patchRegionalCoverage(source)
    expect(patched).not.toBe(source)
    expect(patched).toContain('uniform sampler2D regionalCoverage;')
    expect(patched).toContain('textureLod(regionalCoverage')
    expect(patched).toContain('vec4 factor = 1.0 - localCoverage * heightScale;')
    expect(patched).not.toContain('1.0 - coverage * heightScale')
    // applied once
    expect(patchRegionalCoverage(patched)).toBe(patched)
  })

  it('leaves another shader alone', () => {
    expect(patchRegionalCoverage('void main() {}')).toBe('void main() {}')
  })
})

describe('patchCloudShadow', () => {
  const source = new AerialPerspectiveEffect().getFragmentShader()

  it('dims the unlit colour by the sun share and the transmittance of the clouds, reading the shadow map only when asked', () => {
    const patched = patchCloudShadow(source)
    expect(patched).not.toBe(source)
    expect(patched).toContain('uniform float cloudShadowStrength;')
    expect(patched).toContain('if (cloudShadowStrength > 0.0) {')
    expect(patched).toContain('radiance *= mix(1.0, sunTransmittance, cloudShadowStrength * cloudSunShare);')
    expect(patchCloudShadow(patched)).toBe(patched)
  })

  it('leaves another shader alone', () => {
    expect(patchCloudShadow('void main() {}')).toBe('void main() {}')
  })
})

describe('patchAerialStrength', () => {
  const source = new AerialPerspectiveEffect().getFragmentShader()

  it('weights the transmittance and the inscatter of the aerial perspective, once', () => {
    const patched = patchAerialStrength(patchCloudShadow(source))
    expect(patched).toContain('uniform float aerialStrength;')
    expect(patched).toContain('radiance = radiance * mix(vec3(1.0), transmittance, aerialStrength);')
    expect(patched).toContain('radiance = radiance + inscatter * aerialStrength;')
    expect(patchAerialStrength(patched)).toBe(patched)
  })

  it('reads the distance of each pixel straight from the logarithmic depth, once', () => {
    const patched = patchExactLogDepth(patchAerialStrength(patchCloudShadow(source)))
    expect(patched).toContain('vec3 viewPosition = viewRay * (-(exp2(depth * log2(cameraFar + 1.0)) - 1.0) / viewRay.z);')
    // the perspective depth is still read when the depth is not logarithmic
    expect(patched).toMatch(/#else\s*depth = reverseLogDepth/)
    expect(patchExactLogDepth(patched)).toBe(patched)
  })

  it('keeps all of it in flight, half of it from 300 km up, none from 1 000 km', () => {
    expect(aerialStrengthAt(3_000)).toBe(1)
    expect(aerialStrengthAt(20_000)).toBe(1)
    expect(aerialStrengthAt(80_000)).toBeGreaterThan(0.5)
    expect(aerialStrengthAt(80_000)).toBeLessThan(1)
    expect(aerialStrengthAt(400_000)).toBe(0.5)
    expect(aerialStrengthAt(600_000)).toBe(0.5)
    expect(aerialStrengthAt(1_000_000)).toBe(0)
    expect(aerialStrengthAt(12_000_000)).toBe(0)
  })
})

describe('cloudFadeAt', () => {
  it('keeps the clouds up to 250 km, none from 800 km (the globe)', () => {
    expect(cloudFadeAt(10_000)).toBe(1)
    expect(cloudFadeAt(250_000)).toBe(1)
    expect(cloudFadeAt(450_000)).toBeGreaterThan(0)
    expect(cloudFadeAt(450_000)).toBeLessThan(1)
    expect(cloudFadeAt(800_000)).toBe(0)
    expect(cloudFadeAt(12_000_000)).toBe(0)
  })
})

describe('patchAerosolHaze', () => {
  it('hazes the terrain and the bare planet under the horizon, once', () => {
    const patched = patchAerosolHaze(new AerialPerspectiveEffect().getFragmentShader())
    expect(patched).toContain('applyAerosolHaze(outputColor.rgb, rayDirection, -1.0)')
    expect(patched).toContain('applyAerosolHaze(radiance, rayDirection, distance(positionECEF, vCameraPosition))')
    expect(patchAerosolHaze(patched)).toBe(patched)
  })

  it('leaves another shader alone', () => {
    expect(patchAerosolHaze('void main() {}')).toBe('void main() {}')
  })
})

describe('AEROSOL_SHARE', () => {
  // the GLSL of the shader itself, turned into JavaScript: it only uses numbers and three functions
  const script = AEROSOL_SHARE.replace(/#define (\w+) (\S+)/g, 'const $1 = $2')
    .replace(/^float (\w+)\(/gm, 'function $1(')
    .replace(/const float /g, '')
    .replace(/\bfloat /g, 'let ')
  type Share = (extinction: number, end: number, h0: number, h1: number, h2: number) => number
  const share = new Function('exp', 'abs', 'max', `${script}\nreturn aerosolShare`)(Math.exp, Math.abs, Math.max) as Share
  const day = aerosolExtinctionAt(Math.PI / 4, 2_000)
  /** at `km`, all along the ray at `heightKm` */
  const level = (km: number, heightKm: number) => share(day, km, heightKm, heightKm, heightKm)

  it('is none in the first 5 km, then grows with the distance', () => {
    expect(level(5, 0)).toBe(0)
    expect(level(10, 1)).toBeGreaterThan(0)
    for (const km of [10, 20, 50, 100]) expect(level(km * 1.5, 1)).toBeGreaterThan(level(km, 1))
    expect(level(10, 1)).toBeLessThan(0.05)
    expect(level(300, 0)).toBeGreaterThan(0.99)
  })

  it('is thicker in the valleys than over the summits', () => {
    expect(level(30, 0.5)).toBeGreaterThan(2 * level(30, 2.5))
    // from a summit, down to a valley or across to another summit
    expect(share(day, 30, 2.5, 1.5, 0.5)).toBeGreaterThan(level(30, 2.5))
  })

  it('is none without extinction', () => {
    expect(share(0, 300, 0, 0, 0)).toBe(0)
  })
})

describe('aerosolExtinctionAt', () => {
  const DEG = Math.PI / 180

  it('lasts through the dusk and is gone at night', () => {
    expect(aerosolExtinctionAt(-6 * DEG, 2_000)).toBeCloseTo(aerosolExtinctionAt(40 * DEG, 2_000))
    expect(aerosolExtinctionAt(-9 * DEG, 2_000)).toBeCloseTo(aerosolExtinctionAt(40 * DEG, 2_000) / 2)
    expect(aerosolExtinctionAt(-12 * DEG, 2_000)).toBe(0)
  })

  it('is gone seen from very high', () => {
    expect(aerosolExtinctionAt(40 * DEG, 20_000)).toBe(aerosolExtinctionAt(40 * DEG, 0))
    expect(aerosolExtinctionAt(40 * DEG, 50_000)).toBe(0)
  })
})
