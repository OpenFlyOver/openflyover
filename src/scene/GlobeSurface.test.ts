import { describe, expect, it } from 'vitest'
import { globeCoverAt, globeTiles } from './GlobeSurface'

describe('globeTiles', () => {
  const corsica = { lon: 9.1, lat: 42.2 }

  it('covers the whole Earth once at zoom 3 on a phone (64 tiles)', () => {
    const tiles = globeTiles(corsica, false)
    expect(tiles).toHaveLength(64)
    expect(new Set(tiles.map((t) => t.z))).toEqual(new Set([3]))
  })

  it('on a computer, zoom 4 on the side seen around the track, zoom 3 on the far side', () => {
    const tiles = globeTiles(corsica, true)
    const fine = tiles.filter((t) => t.z === 4)
    const coarse = tiles.filter((t) => t.z === 3)
    // every zoom 3 cell is covered once: itself or its four children
    expect(coarse.length + fine.length / 4).toBe(64)
    expect(fine.length).toBeGreaterThan(0)
    expect(coarse.length).toBeGreaterThan(0)
    // the tile of the track is fine, the antipode (Pacific, south of New Zealand) is not
    expect(fine.some((t) => t.x === 8 && t.y === 5)).toBe(true)
    expect(coarse.some((t) => t.x === 4 && t.y === 2)).toBe(false)
    expect(coarse.some((t) => t.x === 0 && t.y === 5)).toBe(true)
    // a few MB at most: about 150 tiles
    expect(tiles.length).toBeLessThan(180)
  })
})

describe('globeCoverAt', () => {
  it('lets the terrain show up to 1 500 km, covers it from 3 000 km', () => {
    expect(globeCoverAt(1_000_000)).toBe(0)
    expect(globeCoverAt(1_500_000)).toBe(0)
    expect(globeCoverAt(2_000_000)).toBeGreaterThan(0)
    expect(globeCoverAt(2_000_000)).toBeLessThan(1)
    expect(globeCoverAt(3_000_000)).toBe(1)
    expect(globeCoverAt(12_000_000)).toBe(1)
  })
})
