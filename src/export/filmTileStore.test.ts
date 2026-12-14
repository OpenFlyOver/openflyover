import { describe, expect, it } from 'vitest'
import { createFilmTileStore, withFilmTiles } from './filmTileStore'

const blob = (size: number) => new Blob([new Uint8Array(size)])
/** last use of « https://t/<n> » is film second n; « other » URLs are not of the film */
const lastUseOf = (url: string) => (url.startsWith('https://t/') ? Number(url.slice(10)) : undefined)

describe('createFilmTileStore', () => {
  it('holds a tile of the film until its last use, and never a tile the film does not use', async () => {
    const store = createFilmTileStore(lastUseOf, 1000)
    store.put('https://t/5', blob(10))
    store.put('https://other/1', blob(10))
    expect(store.covers('https://t/5')).toBe(true)
    expect(store.covers('https://other/1')).toBe(false)
    expect(await store.get('https://other/1')).toBeNull()
    expect((await store.get('https://t/5'))?.size).toBe(10)
    store.advance(5)
    expect(store.count).toBe(1)
    store.advance(5.1)
    expect(store.count).toBe(0)
    expect(store.bytes).toBe(0)
    expect(await store.get('https://t/5')).toBeNull()
  })

  it('does not keep a tile whose last use is already behind the render', () => {
    const store = createFilmTileStore(lastUseOf, 1000)
    store.advance(8)
    store.put('https://t/5', blob(10))
    store.put('https://t/9', blob(10))
    expect(store.count).toBe(1)
  })

  it('past its size, drops the tile read longest ago and counts the peak', async () => {
    const store = createFilmTileStore(lastUseOf, 25)
    store.put('https://t/1', blob(10))
    store.put('https://t/2', blob(10))
    await store.get('https://t/1')
    store.put('https://t/3', blob(10))
    expect(await store.get('https://t/2')).toBeNull()
    expect((await store.get('https://t/1'))?.size).toBe(10)
    expect((await store.get('https://t/3'))?.size).toBe(10)
    expect(store.bytes).toBe(20)
    expect(store.peakBytes).toBe(20)
    store.put('https://t/4', blob(100))
    expect(store.count).toBe(2)
  })

  it('replaces a tile put twice without counting it twice', () => {
    const store = createFilmTileStore(lastUseOf, 1000)
    store.put('https://t/1', blob(10))
    store.put('https://t/1', blob(30))
    expect(store.bytes).toBe(30)
    store.clear()
    expect(store.bytes).toBe(0)
    expect(store.count).toBe(0)
  })
})

describe('withFilmTiles', () => {
  it('reads the tiles of the film first, then those of the packs', async () => {
    const store = createFilmTileStore(lastUseOf, 1000)
    store.put('https://t/1', blob(10))
    const packs = { covers: (url: string) => url.startsWith('https://pack/'), get: async () => blob(7) }
    const reader = withFilmTiles(store, packs)
    expect(reader.covers('https://t/2')).toBe(true)
    expect(reader.covers('https://pack/1')).toBe(true)
    expect(reader.covers('https://other/1')).toBe(false)
    expect((await reader.get('https://t/1'))?.size).toBe(10)
    expect(await reader.get('https://t/2')).toBeNull()
    expect((await reader.get('https://pack/1'))?.size).toBe(7)
    expect(await withFilmTiles(store, null).get('https://pack/1')).toBeNull()
  })
})
