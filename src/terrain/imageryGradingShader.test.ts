import { describe, expect, it } from 'vitest'
import { MeshStandardMaterial, ShaderLib, type WebGLProgramParametersWithUniforms } from 'three'
import { LUMA_WEIGHTS } from '../core/color'
import {
  DEFAULT_IMAGERY_GRADING,
  IGN_IMAGERY_GRADING,
  applyImageryGrading,
  greenerColour,
  imageryGradingForSource,
  isValidImageryGrading,
  shaderParams,
  imageryGradingUniforms,
  setImageryGradingUniforms,
} from './imageryGradingShader'
import { applySnow } from './snowShader'
import { IMAGERY_SOURCES } from './sources'

const luminance = ([r, g, b]: readonly number[]) => LUMA_WEIGHTS[0] * r + LUMA_WEIGHTS[1] * g + LUMA_WEIGHTS[2] * b

describe('shaderParams', () => {
  it('is skipped (null) at the identity, the default of a new project and of a project saved before', () => {
    expect(shaderParams(DEFAULT_IMAGERY_GRADING)).toBeNull()
    expect(shaderParams({ ...DEFAULT_IMAGERY_GRADING, tint: 0.01 })).not.toBeNull()
  })

  it('brightness is a gain of one stop at ±1; contrast and saturation follow the film grading', () => {
    expect(shaderParams({ ...DEFAULT_IMAGERY_GRADING, brightness: 1 })!.gain).toEqual([2, 2, 2])
    expect(shaderParams({ ...DEFAULT_IMAGERY_GRADING, brightness: -1 })!.gain).toEqual([0.5, 0.5, 0.5])
    expect(shaderParams({ ...DEFAULT_IMAGERY_GRADING, contrast: 1 })!.contrast).toBe(2)
    expect(shaderParams({ ...DEFAULT_IMAGERY_GRADING, contrast: -1 })!.contrast).toBe(0.5)
    expect(shaderParams({ ...DEFAULT_IMAGERY_GRADING, saturation: -1 })!.saturation).toBe(0)
    expect(shaderParams({ ...DEFAULT_IMAGERY_GRADING, saturation: 1 })!.saturation).toBe(2)
  })

  it('the temperature at -1 takes red out of a yellow image, the tint moves green against red and blue, the luminance stays', () => {
    const cold = shaderParams({ ...DEFAULT_IMAGERY_GRADING, warmth: -1 })!.gain
    expect(cold[0]).toBeLessThan(1)
    expect(cold[2]).toBeGreaterThan(1)
    const magenta = shaderParams({ ...DEFAULT_IMAGERY_GRADING, tint: 1 })!.gain
    expect(magenta[1]).toBeLessThan(1)
    expect(magenta[0]).toBeGreaterThan(1)
    for (const gain of [cold, magenta]) expect(luminance(gain)).toBeCloseTo(1, 12)
  })

  it('clamps a value out of range', () => {
    expect(shaderParams({ ...DEFAULT_IMAGERY_GRADING, contrast: 5 })!.contrast).toBe(2)
    expect(shaderParams({ ...DEFAULT_IMAGERY_GRADING, greenery: 3 })!.greenery).toBe(1)
  })

  it('the greenery alone switches the patch on', () => {
    expect(shaderParams({ ...DEFAULT_IMAGERY_GRADING, greenery: 0.5 })).toMatchObject({ gain: [1, 1, 1], saturation: 1, contrast: 1, greenery: 0.5 })
  })
})

const hue = (r: number, g: number, b: number) => {
  const v = Math.max(r, g, b)
  const d = v - Math.min(r, g, b)
  const h = d === 0 ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4
  return h * 60
}

describe('greenerColour', () => {
  const yellowGrass: [number, number, number] = [0.6, 0.55, 0.2]

  it('is the identity at 0', () => {
    for (const c of [yellowGrass, [0, 0, 0], [1, 1, 1], [0.2, 0.3, 0.6]] as const) expect(greenerColour(c, 0)).toEqual([...c])
  })

  it('turns a clear yellow up to 32° towards green, in proportion to the strength', () => {
    const half = hue(...greenerColour(yellowGrass, 0.5)) - hue(...yellowGrass)
    const full = hue(...greenerColour(yellowGrass, 1)) - hue(...yellowGrass)
    expect(half).toBeGreaterThan(0)
    expect(full).toBeCloseTo(2 * half, 6)
    expect(full).toBeLessThanOrEqual(32)
  })

  it('turns a dull beige (dry grass of an aerial image) visibly towards green, and a little more saturated', () => {
    const beige: [number, number, number] = [190 / 255, 175 / 255, 130 / 255]
    expect(greenerColour(beige, 0)).toEqual(beige)
    const out = greenerColour(beige, 1)
    expect(hue(...out) - hue(...beige)).toBeGreaterThan(20)
    expect(out[1]).toBeGreaterThan(out[0])
  })

  it('leaves greys, snow, greens, blues and reds where they are, and pale rock almost', () => {
    for (const c of [
      [0.5, 0.5, 0.5],
      [0.97, 0.97, 0.98],
      [0.2, 0.6, 0.2],
      [0.2, 0.3, 0.6],
      [0.7, 0.2, 0.2],
    ] as const) {
      for (const [i, x] of greenerColour(c, 1).entries()) expect(x).toBeCloseTo(c[i], 6)
    }
    const rock: [number, number, number] = [0.72, 0.7, 0.67]
    expect(Math.abs(hue(...greenerColour(rock, 1)) - hue(...rock))).toBeLessThan(5)
  })
})

describe('imageryGradingForSource', () => {
  const moved = { ...DEFAULT_IMAGERY_GRADING, warmth: -0.2 }

  it('corrects the IGN photos and them alone, and never rewrites the sliders', () => {
    expect(imageryGradingForSource(DEFAULT_IMAGERY_GRADING, 'arcgis-world-imagery', 'ign-ortho')).toEqual(IGN_IMAGERY_GRADING)
    expect(imageryGradingForSource(IGN_IMAGERY_GRADING, 'ign-ortho', 'arcgis-world-imagery')).toEqual(DEFAULT_IMAGERY_GRADING)
    expect(imageryGradingForSource(moved, 'arcgis-world-imagery', 'ign-ortho')).toEqual({ ...moved, ignColours: 1 })
  })

  it('leaves the grading alone between two other sources or when the source stays', () => {
    expect(imageryGradingForSource(moved, 'swisstopo', 'arcgis-world-imagery')).toBe(moved)
    // an older project whose colours were kept
    expect(imageryGradingForSource(moved, 'ign-ortho', 'ign-ortho')).toBe(moved)
  })
})

describe('isValidImageryGrading', () => {
  it('accepts −1..+1 (« Verdure » 0..1) and refuses what is out of range', () => {
    expect(isValidImageryGrading({ ...DEFAULT_IMAGERY_GRADING, brightness: -1, tint: 1 })).toBe(true)
    expect(isValidImageryGrading({ ...DEFAULT_IMAGERY_GRADING, saturation: 1.01 })).toBe(false)
    expect(isValidImageryGrading({ ...DEFAULT_IMAGERY_GRADING, warmth: -2 })).toBe(false)
    expect(isValidImageryGrading({ ...DEFAULT_IMAGERY_GRADING, greenery: 1 })).toBe(true)
    expect(isValidImageryGrading({ ...DEFAULT_IMAGERY_GRADING, greenery: -0.01 })).toBe(false)
    expect(isValidImageryGrading({ ...DEFAULT_IMAGERY_GRADING, greenery: 1.01 })).toBe(false)
    expect(isValidImageryGrading(IGN_IMAGERY_GRADING)).toBe(true)
  })
})

describe('setImageryGradingUniforms', () => {
  it('sets the uniforms of every tile, and switches them off at the identity', () => {
    setImageryGradingUniforms({ ...DEFAULT_IMAGERY_GRADING, warmth: -1, saturation: 0.5 }, 'ign-ortho')
    expect(imageryGradingUniforms.imageryGradeOn.value).toBe(1)
    expect(imageryGradingUniforms.imageryGradeSaturation.value).toBe(1.5)
    expect(imageryGradingUniforms.imageryIgnOn.value).toBe(0)
    setImageryGradingUniforms(IGN_IMAGERY_GRADING, 'ign-ortho')
    expect(imageryGradingUniforms.imageryIgnOn.value).toBe(1)
    expect(imageryGradingUniforms.imageryGradeOn.value).toBe(0)
  })

  it('draws every other source as it is, even with the setting of the IGN photos', () => {
    const others = IMAGERY_SOURCES.filter((source) => source.id !== 'ign-ortho')
    expect(others.length).toBeGreaterThan(5)
    for (const { id } of others) {
      for (const grading of [IGN_IMAGERY_GRADING, imageryGradingForSource(IGN_IMAGERY_GRADING, 'ign-ortho', id)]) {
        setImageryGradingUniforms(grading, id)
        expect([id, imageryGradingUniforms.imageryIgnOn.value, imageryGradingUniforms.imageryGradeOn.value]).toEqual([id, 0, 0])
      }
    }
  })
})

// the patch rewrites the text of three's standard shader: this test fails when an upgrade moves that text

describe('applyImageryGrading', () => {
  function compile(zoom = 13) {
    const material = new MeshStandardMaterial()
    applySnow(material)
    applyImageryGrading(material, zoom)
    const shader = { uniforms: {}, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader }
    material.onBeforeCompile(shader as unknown as WebGLProgramParametersWithUniforms, null as never)
    return { material, shader }
  }

  it('grades the image right after it is sampled, before the snow and the light, and only when switched on', () => {
    const { shader } = compile()
    const f = shader.fragmentShader
    expect(f).toContain('if (imageryGradeOn > 0.0) {')
    expect(f.indexOf('#include <map_fragment>')).toBeLessThan(f.indexOf('imageryGrade(diffuseColor.rgb)'))
    expect(f.indexOf('imageryGrade(diffuseColor.rgb)')).toBeLessThan(f.indexOf('snowCover'))
    expect(f.indexOf('imageryGrade(diffuseColor.rgb)')).toBeLessThan(f.indexOf('#include <lights_physical_fragment>'))
    expect(shader.uniforms).toMatchObject(imageryGradingUniforms)
  })

  it('takes the veil off the tiles from z13 only, before the sliders', () => {
    const f = compile().shader.fragmentShader
    expect(f.indexOf('imageryIgn(diffuseColor.rgb)')).toBeGreaterThan(f.indexOf('#include <map_fragment>'))
    expect(f.indexOf('imageryIgn(diffuseColor.rgb)')).toBeLessThan(f.indexOf('imageryGrade(diffuseColor.rgb)'))
    expect(compile(13).shader.uniforms).toMatchObject({ imageryVeiled: { value: 1 } })
    expect(compile(12).shader.uniforms).toMatchObject({ imageryVeiled: { value: 0 } })
  })

  it('keeps the program of the tiles shared', () => {
    expect(compile(12).material.customProgramCacheKey()).toBe(compile().material.customProgramCacheKey())
  })
})
