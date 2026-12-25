import { afterEach, describe, expect, it } from 'vitest'
import { MeshStandardMaterial, ShaderLib, type WebGLProgramParametersWithUniforms } from 'three'
import { NO_SNOW_LINE_M, applySnow, resetSnowLight, setSnowLight, snowUniforms } from './snowShader'

// the patch rewrites the text of three's standard shader: this test fails when an upgrade moves that text

describe('applySnow', () => {
  function compile(): { vertexShader: string; fragmentShader: string; uniforms: Record<string, unknown> } {
    const material = new MeshStandardMaterial()
    applySnow(material)
    const shader = {
      uniforms: {},
      vertexShader: ShaderLib.standard.vertexShader,
      fragmentShader: ShaderLib.standard.fragmentShader,
    }
    material.onBeforeCompile(shader as unknown as WebGLProgramParametersWithUniforms, null as never)
    return shader
  }

  it('blends the snow over the imagery albedo, from the world position and the slope', () => {
    const { vertexShader, fragmentShader, uniforms } = compile()
    expect(vertexShader).toContain('vSnowUp = normalize(mat3(modelMatrix) * objectNormal).y;')
    expect(vertexShader).toContain('vSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    expect(fragmentShader).toContain('diffuseColor.rgb = mix(diffuseColor.rgb, snowColor, snowCover * 0.94);')
    // after the imagery is read, before the lights
    expect(fragmentShader.indexOf('#include <map_fragment>')).toBeLessThan(fragmentShader.indexOf('snowCover'))
    expect(fragmentShader.indexOf('snowCover')).toBeLessThan(fragmentShader.indexOf('#include <lights_physical_fragment>'))
    // the light of the snow around, once the lights are summed
    expect(fragmentShader.indexOf('#include <lights_fragment_end>')).toBeLessThan(fragmentShader.indexOf('snowCover * snowBounce'))
    // no texture is read for the snow
    expect(fragmentShader).not.toMatch(/texture2D\(snow|sampler2D snow/)
    expect(uniforms.snowLine).toBe(snowUniforms.snowLine)
  })

  it('shares one program between the tiles and draws no snow until a line is set', () => {
    const a = new MeshStandardMaterial()
    const b = new MeshStandardMaterial()
    applySnow(a)
    applySnow(b)
    expect(a.customProgramCacheKey()).toBe(b.customProgramCacheKey())
    expect(snowUniforms.snowLine.value).toBe(NO_SNOW_LINE_M)
  })
})

describe('setSnowLight', () => {
  // the lights of a July noon (sun 65° high) and of a low sun, read in the scene
  const noon = { sun: { r: 1.8, g: 1.49, b: 1.29 }, sky: { r: 0.045, g: 0.074, b: 0.16 }, sin: 0.91, exposure: 5 }
  /** value on screen, before the tone mapping, of a snowy slope receiving `cos` of the sun */
  const onScreen = ({ sun, sky, exposure }: typeof noon, cos: number) => {
    const { x, y, z } = snowUniforms.snowAlbedo.value
    const lit = (albedo: number, s: number, k: number) => (exposure * albedo * (s * cos + k)) / Math.PI
    return [lit(x, sun.r, sky.r), lit(y, sun.g, sky.g), lit(z, sun.b, sky.b)]
  }
  const light = (l: typeof noon, sin = l.sin) => setSnowLight(l.sun, l.sky, sin, l.exposure)
  afterEach(resetSnowLight)

  it('keeps the slopes within white at noon, and the flat snow neutral', () => {
    light(noon)
    const facing = onScreen(noon, 1)
    expect(Math.max(...facing)).toBeLessThan(1.05)
    expect(Math.min(...facing)).toBeGreaterThan(0.85)
    const [r, g, b] = onScreen(noon, noon.sin)
    // a little blue at most, never pink
    expect(r).toBeLessThanOrEqual(g)
    expect(b / r).toBeLessThan(1.1)
    expect(snowUniforms.snowBounce.value.x).toBeGreaterThan(0)
  })

  it('leaves the snow as it is under a low sun, at night and without the atmosphere', () => {
    const own = snowUniforms.snowAlbedo.value.toArray()
    light(noon, 0.05)
    expect(snowUniforms.snowAlbedo.value.toArray()).toEqual(own)
    light({ ...noon, sun: { r: 0, g: 0, b: 0 }, sky: { r: 0, g: 0, b: 0 } }, 0)
    expect(snowUniforms.snowAlbedo.value.toArray()).toEqual(own)
    expect(snowUniforms.snowBounce.value.length()).toBe(0)
    light(noon)
    resetSnowLight()
    expect(snowUniforms.snowAlbedo.value.toArray()).toEqual(own)
  })

  it('does not darken the snow under a veiled sun as much as under a clear one', () => {
    light(noon)
    const clear = snowUniforms.snowAlbedo.value.y
    light({ ...noon, sun: { r: 0.36, g: 0.3, b: 0.26 } })
    expect(snowUniforms.snowAlbedo.value.y).toBeGreaterThan(clear)
  })
})
