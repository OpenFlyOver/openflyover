import { describe, expect, it } from 'vitest'
import { AerialPerspectiveEffect } from '@takram/three-atmosphere'
import { CloudsEffect } from '@takram/three-clouds'
import { aerialStrengthAt, cloudFadeAt, patchAerialStrength, patchCloudShadow, patchExactLogDepth, patchRegionalCoverage } from './cloudShaders'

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
