import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLAIN_DAY } from '../flyover/sun'
import { DayMix, columnShares, dayShares, fullDayHours } from './dayMix'

afterEach(() => vi.unstubAllGlobals())

describe('fullDayHours', () => {
  it('runs from just after sunrise to just before sunset, evenly, noon in the middle', () => {
    const hours = fullDayHours({ sunrise: 5, sunset: 19, noon: 12, polar: null })
    expect(hours[0]).toBeCloseTo(5.6)
    expect(hours.at(-1)).toBeCloseTo(18.4)
    expect(hours[2]).toBeCloseTo(12)
  })

  it('leaves less out of a short winter day, and follows the sun of a day without sunset', () => {
    expect(fullDayHours({ sunrise: 11, sunset: 13, noon: 12, polar: null })[0]).toBeCloseTo(11.1)
    const polar = fullDayHours({ sunrise: null, sunset: null, noon: 12, polar: 'day' })
    expect([polar[0], polar.at(-1)]).toEqual([expect.closeTo(3.6), expect.closeTo(20.4)])
    expect(fullDayHours({ sunrise: null, sunset: null, noon: 12, polar: 'night' })).toEqual([])
  })
})

describe('dayShares', () => {
  it('shows the first render alone on the left, the last one on the right, and always adds up to 1', () => {
    expect(dayShares(5, 0)).toEqual([1, 0, 0, 0, 0].map((v) => expect.closeTo(v)))
    expect(dayShares(5, 1)).toEqual([0, 0, 0, 0, 1].map((v) => expect.closeTo(v)))
    for (let x = 0; x <= 1; x += 0.01) {
      const shares = dayShares(5, x)
      expect(Math.min(...shares)).toBeGreaterThan(-1e-9)
      expect(shares.reduce((a, b) => a + b)).toBeCloseTo(1, 9)
    }
  })

  it('adds up to 256 in every column once rounded, or the columns would show as stripes', () => {
    const renders = [0, 1, 2, 3, 4].map((k) => columnShares(997, 5, k))
    for (let x = 0; x < 997; x++) expect(renders.reduce((sum, r) => sum + r[x], 0)).toBe(256)
  })
})

describe('DayMix', () => {
  it('leaves a picture that does not change during the day as it is, over more than one band of rows', () => {
    const colour = [200, 17, 255, 255]
    const pixels = (w: number, h: number) => new Uint8ClampedArray(w * h * 4).map((_, i) => colour[i % 4])
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext = () => ({ drawImage: () => undefined, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: pixels(w, h) }) })
      },
    )
    vi.stubGlobal(
      'ImageData',
      class {
        data: Uint8ClampedArray
        constructor(w: number, h: number) {
          this.data = new Uint8ClampedArray(w * h * 4)
        }
      },
    )
    const mix = new DayMix(9, 300, fullDayHours(PLAIN_DAY).length)
    for (let k = 0; k < 5; k++) mix.add({} as CanvasImageSource, k)
    const written: { top: number; data: Uint8ClampedArray }[] = []
    mix.write({ putImageData: ({ data }: ImageData, _x: number, top: number) => written.push({ top, data }) } as unknown as OffscreenCanvasRenderingContext2D)
    expect(written.map(({ top }) => top)).toEqual([0, 256])
    for (const { data } of written) expect(data).toEqual(pixels(9, data.length / 36))
  })
})
