import { describe, expect, it } from 'vitest'
import { MeshStandardMaterial, ShaderLib, type WebGLProgramParametersWithUniforms } from 'three'
import { LUMA_WEIGHTS } from '../core/color'
import { applyContours } from './contourShader'
import {
  DEFAULT_IMAGERY_GRADING,
  applyImageryGrading,
  isValidImageryGrading,
  shaderParams,
  imageryGradingUniforms,
  setImageryGradingUniforms,
} from './imageryGradingShader'
import { applySnow } from './snowShader'
import { applyVivid, vividUniforms } from './vividShader'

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
  })
})

describe('isValidImageryGrading', () => {
  it('accepts −1..+1 and refuses what is out of range', () => {
    expect(isValidImageryGrading({ ...DEFAULT_IMAGERY_GRADING, brightness: -1, tint: 1 })).toBe(true)
    expect(isValidImageryGrading({ ...DEFAULT_IMAGERY_GRADING, saturation: 1.01 })).toBe(false)
    expect(isValidImageryGrading({ ...DEFAULT_IMAGERY_GRADING, warmth: -2 })).toBe(false)
  })
})

describe('setImageryGradingUniforms', () => {
  it('sets the uniforms of every tile, and switches them off at the identity', () => {
    setImageryGradingUniforms({ ...DEFAULT_IMAGERY_GRADING, warmth: -1, saturation: 0.5 })
    expect(imageryGradingUniforms.imageryGradeOn.value).toBe(1)
    expect(imageryGradingUniforms.imageryGradeSaturation.value).toBe(1.5)
    setImageryGradingUniforms(DEFAULT_IMAGERY_GRADING)
    expect(imageryGradingUniforms.imageryGradeOn.value).toBe(0)
  })
})

// the patch rewrites the text of three's standard shader: this test fails when an upgrade moves that text

describe('applyImageryGrading', () => {
  function compile() {
    const material = new MeshStandardMaterial()
    applySnow(material)
    applyContours(material)
    applyVivid(material)
    applyImageryGrading(material)
    const shader = { uniforms: {}, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader }
    material.onBeforeCompile(shader as unknown as WebGLProgramParametersWithUniforms, null as never)
    return { material, shader }
  }

  it('grades the image right after it is sampled, before « Couleurs vives », the snow and the light, and only when switched on', () => {
    const { shader } = compile()
    const f = shader.fragmentShader
    expect(f).toContain('if (imageryGradeOn > 0.0) {')
    expect(f.indexOf('#include <map_fragment>')).toBeLessThan(f.indexOf('imageryGrade(diffuseColor.rgb)'))
    expect(f.indexOf('imageryGrade(diffuseColor.rgb)')).toBeLessThan(f.indexOf('vividColour(vividToSrgb'))
    expect(f.indexOf('imageryGrade(diffuseColor.rgb)')).toBeLessThan(f.indexOf('snowCover'))
    expect(f.indexOf('imageryGrade(diffuseColor.rgb)')).toBeLessThan(f.indexOf('#include <lights_physical_fragment>'))
    expect(shader.uniforms).toMatchObject({ ...imageryGradingUniforms, imageryVivid: vividUniforms.imageryVivid })
  })

  it('keeps the program of the tiles shared', () => {
    expect(compile().material.customProgramCacheKey()).toBe(compile().material.customProgramCacheKey())
  })
})
