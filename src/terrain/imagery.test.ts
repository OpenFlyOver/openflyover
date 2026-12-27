// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CanvasTexture, ClampToEdgeWrapping, LinearMipmapLinearFilter, SRGBColorSpace } from 'three'
import type { ImagerySource, TileFetcher, TileKey } from '../core/types'
import { lonLatToTileFrac } from '../geo/mercator'
import { IMAGERY_FALLBACK_COLOR, loadImageryTexture, planImagerySubtiles } from './imagery'
import { buildTileUrl } from './sources'
import { TileFetchError } from './fetch'

function source(overrides: Partial<ImagerySource> = {}): ImagerySource {
  return {
    kind: 'imagery',
    id: 'test',
    name: 'Test',
    urlTemplate: 'https://tiles.test/{z}/{x}/{y}.jpg',
    minZoom: 0,
    maxZoom: 19,
    tileSize: 256,
    attribution: 'test',
    ...overrides,
  }
}

const KEY: TileKey = { z: 10, x: 530, y: 370 }

describe('planImagerySubtiles', () => {
  it('k = 0: one tile at the same zoom', () => {
    const plan = planImagerySubtiles(KEY, source(), 0)
    expect(plan.canvasSize).toBe(256)
    expect(plan.tiles).toEqual([{ key: KEY, dx: 0, dy: 0, dw: 256, dh: 256, sx: 0, sy: 0, sw: 256, sh: 256 }])
  })

  it('k = 1: the 4 children drawn in a 512 px canvas', () => {
    const plan = planImagerySubtiles(KEY, source(), 1)
    expect(plan.canvasSize).toBe(512)
    expect(plan.tiles).toEqual([
      { key: { z: 11, x: 1060, y: 740 }, dx: 0, dy: 0, dw: 256, dh: 256, sx: 0, sy: 0, sw: 256, sh: 256 },
      { key: { z: 11, x: 1061, y: 740 }, dx: 256, dy: 0, dw: 256, dh: 256, sx: 0, sy: 0, sw: 256, sh: 256 },
      { key: { z: 11, x: 1060, y: 741 }, dx: 0, dy: 256, dw: 256, dh: 256, sx: 0, sy: 0, sw: 256, sh: 256 },
      { key: { z: 11, x: 1061, y: 741 }, dx: 256, dy: 256, dw: 256, dh: 256, sx: 0, sy: 0, sw: 256, sh: 256 },
    ])
  })

  it('k = 2: 16 grandchildren in a 1024 px canvas', () => {
    const plan = planImagerySubtiles(KEY, source(), 2)
    expect(plan.canvasSize).toBe(1024)
    expect(plan.tiles).toHaveLength(16)
    const xs = new Set(plan.tiles.map((t) => t.key.x))
    const ys = new Set(plan.tiles.map((t) => t.key.y))
    expect([...xs].sort()).toEqual([2120, 2121, 2122, 2123])
    expect([...ys].sort()).toEqual([1480, 1481, 1482, 1483])
    for (const t of plan.tiles) {
      expect(t.key.z).toBe(12)
      expect([t.dw, t.dh, t.sw, t.sh]).toEqual([256, 256, 256, 256])
      expect(t.dx).toBe((t.key.x - 2120) * 256)
      expect(t.dy).toBe((t.key.y - 1480) * 256)
      expect([t.sx, t.sy]).toEqual([0, 0])
    }
  })

  it('respects the 512 px tile size of a source', () => {
    const plan = planImagerySubtiles(KEY, source({ tileSize: 512 }), 1)
    expect(plan.canvasSize).toBe(1024)
    expect(plan.tiles[3]).toEqual({
      key: { z: 11, x: 1061, y: 741 },
      dx: 512,
      dy: 512,
      dw: 512,
      dh: 512,
      sx: 0,
      sy: 0,
      sw: 512,
      sh: 512,
    })
  })

  it('beyond maxZoom (one level): uses the deepest tiles, scaled up', () => {
    const plan = planImagerySubtiles(KEY, source({ maxZoom: 11 }), 2)
    expect(plan.canvasSize).toBe(1024)
    expect(plan.tiles).toHaveLength(4)
    expect(plan.tiles[0]).toEqual({
      key: { z: 11, x: 1060, y: 740 },
      dx: 0,
      dy: 0,
      dw: 512,
      dh: 512,
      sx: 0,
      sy: 0,
      sw: 256,
      sh: 256,
    })
    expect(plan.tiles[3]).toMatchObject({ key: { z: 11, x: 1061, y: 741 }, dx: 512, dy: 512, dw: 512, dh: 512 })
  })

  it('beyond maxZoom (coarser than the terrain tile): crops the ancestor tile', () => {
    // maxZoom 9 < z 10: the NW quarter of tile 9/265/185 covers 10/530/370.
    const nw = planImagerySubtiles(KEY, source({ maxZoom: 9 }), 1)
    expect(nw.canvasSize).toBe(512)
    expect(nw.tiles).toEqual([{ key: { z: 9, x: 265, y: 185 }, dx: 0, dy: 0, dw: 512, dh: 512, sx: 0, sy: 0, sw: 128, sh: 128 }])

    // SE quarter for 10/531/371.
    const se = planImagerySubtiles({ z: 10, x: 531, y: 371 }, source({ maxZoom: 9 }), 1)
    expect(se.tiles).toEqual([{ key: { z: 9, x: 265, y: 185 }, dx: 0, dy: 0, dw: 512, dh: 512, sx: 128, sy: 128, sw: 128, sh: 128 }])

    // Two levels up (maxZoom 8): 1/16th of tile 8/132/92.
    const far = planImagerySubtiles({ z: 10, x: 531, y: 371 }, source({ maxZoom: 8 }), 0)
    expect(far.canvasSize).toBe(256)
    expect(far.tiles).toEqual([{ key: { z: 8, x: 132, y: 92 }, dx: 0, dy: 0, dw: 256, dh: 256, sx: 192, sy: 192, sw: 64, sh: 64 }])
  })

  it('skips sub-tiles outside the source coverage', () => {
    const france = { west: -5.6, south: 41.2, east: 10.0, north: 51.3 }
    // Terrain tile 10/540/y straddles lon 10.0: at z 11, column 1080 overlaps France, column 1081 does not.
    const f = lonLatToTileFrac(9.9, 46, 10)
    const key = { z: 10, x: Math.floor(f.x), y: Math.floor(f.y) }
    expect(key.x).toBe(540)
    const plan = planImagerySubtiles(key, source({ coverage: france }), 1)
    expect(plan.tiles).toHaveLength(2)
    expect(plan.tiles.every((t) => t.key.x === 1080)).toBe(true)

    // Entirely outside: nothing to draw.
    const australia = lonLatToTileFrac(133, -25, 10)
    const outside = planImagerySubtiles({ z: 10, x: Math.floor(australia.x), y: Math.floor(australia.y) }, source({ coverage: france }), 1)
    expect(outside.tiles).toEqual([])
    expect(outside.canvasSize).toBe(512)
  })

  it('inside another box of the source (`alsoCovers`: IGN overseas), the tiles themselves, not the coarse ones', () => {
    const france = { west: -5.6, south: 41.2, east: 10.0, north: 51.3 }
    const reunion = { west: 55.18, south: -21.42, east: 55.9, north: -20.82 }
    const at = lonLatToTileFrac(55.48, -21.1, 14)
    const key = { z: 14, x: Math.floor(at.x), y: Math.floor(at.y) }
    const plan = planImagerySubtiles(key, source({ coverage: france, alsoCovers: [reunion], worldwideMaxZoom: 12 }), 1)
    expect(plan.tiles.map((t) => t.key.z)).toEqual([15, 15, 15, 15])
    expect(planImagerySubtiles(key, source({ coverage: france, alsoCovers: [reunion] }), 0).tiles).toHaveLength(1)
  })

  it('outside the coverage, a source with coarse tiles the world over draws them (IGN to z12), cropped below it', () => {
    const france = { west: -5.6, south: 41.2, east: 10.0, north: 51.3 }
    const australia = lonLatToTileFrac(133, -25, 14)
    const key = { z: 14, x: Math.floor(australia.x), y: Math.floor(australia.y) }
    const plan = planImagerySubtiles(key, source({ coverage: france, worldwideMaxZoom: 12 }), 1)
    // four z15 sub-tiles, each an eighth of their z12 ancestor
    expect(plan.tiles).toHaveLength(4)
    expect(plan.tiles.every((t) => t.key.z === 12 && t.key.x === key.x >> 2 && t.key.y === key.y >> 2)).toBe(true)
    expect(plan.tiles.every((t) => t.sw === 32 && t.sh === 32)).toBe(true)
    expect(plan.tiles[0]).toMatchObject({ sx: (key.x % 4) * 64, sy: (key.y % 4) * 64, dx: 0, dy: 0, dw: 256 })
    // at z12 and coarser, the tiles themselves
    const coarse = planImagerySubtiles({ z: 11, x: key.x >> 3, y: key.y >> 3 }, source({ coverage: france, worldwideMaxZoom: 12 }), 1)
    expect(coarse.tiles.map((t) => [t.key.z, t.sw])).toEqual([
      [12, 256],
      [12, 256],
      [12, 256],
      [12, 256],
    ])
  })

  it('returns no tiles when the effective zoom is below minZoom', () => {
    const plan = planImagerySubtiles(KEY, source({ minZoom: 12 }), 1)
    expect(plan.tiles).toEqual([])
  })

  it('clamps the zoom offset to a sane integer range', () => {
    expect(planImagerySubtiles(KEY, source(), -3).tiles).toHaveLength(1)
    expect(planImagerySubtiles(KEY, source(), 1.9).tiles).toHaveLength(4)
    expect(planImagerySubtiles(KEY, source(), 99).canvasSize).toBe(256 * 16)
  })
})

// ---------------------------------------------------------------------------
// loadImageryTexture
// ---------------------------------------------------------------------------

class FakeContext {
  fillStyle = ''
  imageSmoothingEnabled = false
  imageSmoothingQuality = 'low'
  fillRect = vi.fn()
  /** the blank-tile probe reads back what it drew last: white for a bitmap flagged `white`, its first half for `partly` */
  lastDrawn: { white?: boolean; partly?: boolean } | undefined
  clearRect = vi.fn(() => {
    this.lastDrawn = undefined
  })
  /** a bitmap flagged `transparent` leaves the canvas as it was */
  drawImage = vi.fn((bitmap: { white?: boolean; partly?: boolean; transparent?: boolean }, ..._rect: number[]) => {
    if (!bitmap.transparent) this.lastDrawn = bitmap
  })
  getImageData = vi.fn((_x: number, _y: number, w: number, h: number) => {
    const data = new Uint8ClampedArray(w * h * 4).fill(this.lastDrawn?.white ? 255 : 90)
    if (this.lastDrawn?.partly) data.fill(255, 0, data.length / 2)
    return { data }
  })
  putImageData = vi.fn()
}

const OffscreenCanvasInstances: unknown[] = []

class FakeOffscreenCanvas {
  width: number
  height: number
  ctx = new FakeContext()
  constructor(width: number, height: number) {
    this.width = width
    this.height = height
    OffscreenCanvasInstances.push(this)
  }
  getContext() {
    return this.ctx
  }
}

interface FetchCall {
  url: string
  priority: number | undefined
  signal: AbortSignal | undefined
  retryNetworkErrors: boolean | undefined
}

function fakeFetcher(answer: (url: string) => Promise<ImageBitmap>): TileFetcher & { calls: FetchCall[] } {
  const calls: FetchCall[] = []
  return {
    calls,
    fetchBitmap(url, options = {}) {
      calls.push({ url, priority: options.priority, signal: options.signal, retryNetworkErrors: options.retryNetworkErrors })
      if (options.signal?.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'))
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        answer(url).then(resolve, reject)
      })
    },
    stats: { inflight: 0, queued: 0, cached: 0, failed: 0 },
    clear() {},
  }
}

function bitmapFor(url: string, white = false): ImageBitmap {
  return { width: 256, height: 256, url, white, close() {} } as unknown as ImageBitmap
}

/** The texture of a tile that has imagery. */
const load = async (...args: Parameters<typeof loadImageryTexture>) => (await loadImageryTexture(...args))!

describe('loadImageryTexture', () => {
  beforeEach(() => {
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('composites every sub-tile and returns an sRGB mipmapped CanvasTexture', async () => {
    const src = source()
    const fetcher = fakeFetcher((url) => Promise.resolve(bitmapFor(url)))
    const texture = await load(KEY, src, fetcher, { zoomOffset: 1, priority: 7 })

    const plan = planImagerySubtiles(KEY, src, 1)
    expect(fetcher.calls.map((c) => c.url)).toEqual(plan.tiles.map((t) => buildTileUrl(src, t.key)))
    expect(fetcher.calls.every((c) => c.priority === 7)).toBe(true)

    const canvas = texture.image as FakeOffscreenCanvas
    expect(canvas).toBeInstanceOf(FakeOffscreenCanvas)
    expect(canvas.width).toBe(512)
    expect(canvas.ctx.fillStyle).toBe(IMAGERY_FALLBACK_COLOR)
    expect(canvas.ctx.fillRect).toHaveBeenCalledWith(0, 0, 512, 512)
    expect(canvas.ctx.drawImage).toHaveBeenCalledTimes(4)
    plan.tiles.forEach((t, i) => {
      const args = canvas.ctx.drawImage.mock.calls[i]
      expect((args[0] as { url: string }).url).toBe(buildTileUrl(src, t.key))
      expect(args.slice(1)).toEqual([t.sx, t.sy, t.sw, t.sh, t.dx, t.dy, t.dw, t.dh])
    })

    expect(texture).toBeInstanceOf(CanvasTexture)
    expect(texture.colorSpace).toBe(SRGBColorSpace)
    expect(texture.generateMipmaps).toBe(true)
    expect(texture.minFilter).toBe(LinearMipmapLinearFilter)
    expect(texture.anisotropy).toBe(16)
    expect(texture.flipY).toBe(true)
    expect(texture.wrapS).toBe(ClampToEdgeWrapping)
    expect(texture.version).toBeGreaterThan(0) // needsUpdate was set (write-only setter bumping version)
  })

  it('releases the canvas a second after the upload (the renderer calls onUpdate after it; WebKit still reads the canvas)', async () => {
    const fetcher = fakeFetcher((url) => Promise.resolve(bitmapFor(url)))
    const texture = await load(KEY, source(), fetcher, { zoomOffset: 1 })
    const canvas = texture.image as FakeOffscreenCanvas
    expect(canvas.width).toBe(512) // not uploaded yet: still needed
    expect(texture.userData.released).toBeUndefined()
    vi.useFakeTimers()
    texture.onUpdate?.(texture)
    expect(canvas.width).toBe(512) // just uploaded: WebKit may not have copied it yet
    vi.advanceTimersByTime(1000)
    vi.useRealTimers()
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
    expect(texture.image).toBeNull()
    expect(texture.userData.released).toBe(true)
    texture.onUpdate?.(texture) // a second call changes nothing
    expect(texture.image).toBeNull()
  })

  it('leaves failed sub-tiles grey without rejecting', async () => {
    const src = source()
    const fetcher = fakeFetcher((url) => (url.endsWith('/1061/741.jpg') ? Promise.reject(new Error('HTTP 404')) : Promise.resolve(bitmapFor(url))))
    const texture = await load(KEY, src, fetcher, { zoomOffset: 1 })
    const canvas = texture.image as FakeOffscreenCanvas
    expect(canvas.ctx.drawImage).toHaveBeenCalledTimes(3)
  })

  it('leaves the area grey when drawing a (closed) bitmap throws', async () => {
    const src = source()
    const fetcher = fakeFetcher((url) => Promise.resolve(bitmapFor(url)))
    const texture = await load(KEY, src, fetcher, { zoomOffset: 0 })
    expect((texture.image as FakeOffscreenCanvas).ctx.drawImage).toHaveBeenCalledTimes(1)

    // Now make drawImage throw once among four sub-tiles: still resolves.
    class ThrowingCanvas extends FakeOffscreenCanvas {
      constructor(w: number, h: number) {
        super(w, h)
        this.ctx.drawImage.mockImplementationOnce(() => {
          throw new DOMException('detached', 'InvalidStateError')
        })
      }
    }
    vi.stubGlobal('OffscreenCanvas', ThrowingCanvas)
    const texture2 = await load(KEY, src, fetcher, { zoomOffset: 1 })
    // the bitmap that was closed is asked for again and drawn
    expect((texture2.image as FakeOffscreenCanvas).ctx.drawImage).toHaveBeenCalledTimes(5)
    expect(fetcher.calls).toHaveLength(1 + 4 + 1)
    expect(texture2.userData.incomplete).toBeUndefined()
  })

  it('draws each sub-tile as it arrives, not once its siblings are in (the cache may close a bitmap that waits)', async () => {
    const fetcher = fakeFetcher((url) =>
      url.endsWith('/1061/741.jpg') ? new Promise<ImageBitmap>((resolve) => setTimeout(() => resolve(bitmapFor(url)), 20)) : Promise.resolve(bitmapFor(url)),
    )
    const pending = loadImageryTexture(KEY, source(), fetcher, { zoomOffset: 1 })
    await new Promise((resolve) => setTimeout(resolve, 5))
    const drawImage = (OffscreenCanvasInstances.at(-1) as FakeOffscreenCanvas).ctx.drawImage
    expect(drawImage).toHaveBeenCalledTimes(3)
    const texture = (await pending)!
    expect((texture.image as FakeOffscreenCanvas).ctx.drawImage).toHaveBeenCalledTimes(4)
  })

  it('flags a texture with failed sub-tiles as incomplete, a whole one not', async () => {
    const failing = fakeFetcher((url) => (url.endsWith('/1061/741.jpg') ? Promise.reject(new Error('HTTP 400')) : Promise.resolve(bitmapFor(url))))
    expect((await load(KEY, source(), failing, { zoomOffset: 1 })).userData.incomplete).toBe(true)
    const whole = fakeFetcher((url) => Promise.resolve(bitmapFor(url)))
    expect((await load(KEY, source(), whole, { zoomOffset: 1 })).userData.incomplete).toBeUndefined()
  })

  it('rejects when every sub-tile fails', async () => {
    const fetcher = fakeFetcher(() => Promise.reject(new Error('HTTP 404')))
    await expect(loadImageryTexture(KEY, source(), fetcher, { zoomOffset: 1 })).rejects.toThrow(/10\/530\/370/)
  })

  it('rejects with AbortError when the signal is aborted', async () => {
    const controller = new AbortController()
    const fetcher = fakeFetcher(() => new Promise(() => {})) // never settles unless aborted
    const promise = loadImageryTexture(KEY, source(), fetcher, { zoomOffset: 1, signal: controller.signal })
    controller.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })

    // Already aborted: no fetch at all.
    const fetcher2 = fakeFetcher((url) => Promise.resolve(bitmapFor(url)))
    await expect(loadImageryTexture(KEY, source(), fetcher2, { zoomOffset: 1, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetcher2.calls).toHaveLength(0)
  })

  it('rejects with AbortError when the fetcher cancelled every sub-tile (e.g. fetcher.clear())', async () => {
    const fetcher = fakeFetcher(() => Promise.reject(new DOMException('cleared', 'AbortError')))
    await expect(loadImageryTexture(KEY, source(), fetcher, { zoomOffset: 1 })).rejects.toMatchObject({
      name: 'AbortError',
    })
  })

  it('scales the source rectangle when the server returns a tile size other than the catalogue one', async () => {
    // Cropping case (maxZoom 9 < z 10): the plan reads the 128 px NW quarter of a 256 px tile...
    const src = source({ maxZoom: 9 })
    const fetcher = fakeFetcher((url) => Promise.resolve({ width: 512, height: 512, url, close() {} } as unknown as ImageBitmap))
    const texture = await load(KEY, src, fetcher, { zoomOffset: 1 })
    const args = (texture.image as FakeOffscreenCanvas).ctx.drawImage.mock.calls[0]
    // ...which is the 256 px NW quarter of the 512 px bitmap actually received.
    expect(args.slice(1)).toEqual([0, 0, 256, 256, 0, 0, 512, 512])
  })

  it('returns no texture when the tile is outside the coverage (the tile is drawn grey, no canvas is made)', async () => {
    const fetcher = fakeFetcher((url) => Promise.resolve(bitmapFor(url)))
    const australia = lonLatToTileFrac(133, -25, 10)
    const key = { z: 10, x: Math.floor(australia.x), y: Math.floor(australia.y) }
    const src = source({ coverage: { west: -5.6, south: 41.2, east: 10.0, north: 51.3 } })
    expect(await loadImageryTexture(key, src, fetcher, { zoomOffset: 1 })).toBeUndefined()
    expect(fetcher.calls).toHaveLength(0)
  })

  describe('plain white tiles (a regional source outside its country)', () => {
    const covered = () => source({ coverage: { west: -5.6, south: 41.2, east: 10.0, north: 51.3 } })
    const whiteAt = (tile: string) => (url: string) => Promise.resolve(bitmapFor(url, url.endsWith(tile)))

    it('draws the same ground from the coarser tile instead', async () => {
      const fetcher = fakeFetcher(whiteAt('/11/1061/741.jpg'))
      const texture = await load(KEY, covered(), fetcher, { zoomOffset: 1 })
      expect(fetcher.calls.map((c) => c.url)).toContain('https://tiles.test/10/530/370.jpg')
      expect(fetcher.calls).toHaveLength(5)
      const calls = (texture.image as FakeOffscreenCanvas).ctx.drawImage.mock.calls
      expect(calls).toHaveLength(4)
      // the SE child (1061, 741) is the SE quarter of its parent: 128 px of it fill the 256 px square
      const drawn = calls.find((args) => args[5] === 256 && args[6] === 256)!
      expect((drawn[0] as { url: string }).url).toBe('https://tiles.test/10/530/370.jpg')
      expect(drawn.slice(1)).toEqual([128, 128, 128, 128, 256, 256, 256, 256])
      expect(texture.userData.incomplete).toBeUndefined()
    })

    it('climbs while the tiles stay white, up to a limit, then draws the last one', async () => {
      const fetcher = fakeFetcher((url) => Promise.resolve(bitmapFor(url, true)))
      const texture = await load(KEY, covered(), fetcher, { zoomOffset: 0 })
      expect(fetcher.calls.map((c) => c.url)).toEqual(
        ['10/530/370', '9/265/185', '8/132/92', '7/66/46', '6/33/23', '5/16/11', '4/8/5'].map((t) => `https://tiles.test/${t}.jpg`),
      )
      expect((texture.image as FakeOffscreenCanvas).ctx.drawImage).toHaveBeenCalledTimes(1)
    })

    it('a transparent tile is not judged on the white tile probed before it', async () => {
      await load(
        KEY,
        covered(),
        fakeFetcher((url) => Promise.resolve(bitmapFor(url, true))),
        { zoomOffset: 0 },
      )
      const fetcher = fakeFetcher((url) => Promise.resolve({ ...bitmapFor(url), transparent: true } as unknown as ImageBitmap))
      await load(KEY, covered(), fetcher, { zoomOffset: 0 })
      // not taken for white: no climb to the coarser tiles
      expect(fetcher.calls.map((c) => c.url)).toEqual(['https://tiles.test/10/530/370.jpg'])
    })

    it('dated photos: a blank tile is drawn from the fallback (the latest photos) at the same place', async () => {
      const latest = source({ urlTemplate: 'https://latest.test/{z}/{x}/{y}.jpg' })
      const dated = { ...covered(), fallback: latest }
      const fetcher = fakeFetcher((url) => Promise.resolve(bitmapFor(url, url.startsWith('https://tiles.test/'))))
      const texture = await load(KEY, dated, fetcher, { zoomOffset: 0 })
      expect(fetcher.calls.map((c) => c.url)).toEqual(['https://tiles.test/10/530/370.jpg', 'https://latest.test/10/530/370.jpg'])
      const calls = (texture.image as FakeOffscreenCanvas).ctx.drawImage.mock.calls
      expect((calls[0][0] as { url: string }).url).toBe('https://latest.test/10/530/370.jpg')
    })

    it('dated photos: a 404 is drawn from the fallback too', async () => {
      const latest = source({ urlTemplate: 'https://latest.test/{z}/{x}/{y}.jpg' })
      const dated = { ...covered(), fallback: latest }
      const fetcher = fakeFetcher((url) =>
        url.startsWith('https://tiles.test/') ? Promise.reject(new TileFetchError(url, 404)) : Promise.resolve(bitmapFor(url)),
      )
      const texture = await load(KEY, dated, fetcher, { zoomOffset: 0 })
      expect(fetcher.calls.map((c) => c.url)).toEqual(['https://tiles.test/10/530/370.jpg', 'https://latest.test/10/530/370.jpg'])
      expect(texture.userData.incomplete).toBeUndefined()
    })

    it('dated photos: a network error (the Wayback 404 the browser cannot read) is drawn from the fallback, without retries', async () => {
      const latest = source({ urlTemplate: 'https://latest.test/{z}/{x}/{y}.jpg' })
      const dated = { ...source(), fallback: latest }
      const fetcher = fakeFetcher((url) =>
        url.startsWith('https://tiles.test/') ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(bitmapFor(url)),
      )
      const texture = await load(KEY, dated, fetcher, { zoomOffset: 0 })
      expect(fetcher.calls.map((c) => [c.url, c.retryNetworkErrors])).toEqual([
        ['https://tiles.test/10/530/370.jpg', false],
        ['https://latest.test/10/530/370.jpg', true],
      ])
      expect(texture.userData.incomplete).toBeUndefined()
    })

    it('dated photos: when the latest photos fail too, the tile is incomplete (retried by the engine)', async () => {
      const latest = source({ urlTemplate: 'https://latest.test/{z}/{x}/{y}.jpg' })
      const dated = { ...source(), fallback: latest }
      const fetcher = fakeFetcher((url) =>
        url.startsWith('https://tiles.test/') ? Promise.reject(new TypeError('Failed to fetch')) : Promise.reject(new TypeError('Failed to fetch')),
      )
      await expect(loadImageryTexture(KEY, dated, fetcher, { zoomOffset: 0 })).rejects.toThrow(/No imagery/)
    })

    it('a tile the regional source does not have (404, beyond the border) is drawn from the coarser tile too, not a failure', async () => {
      const fetcher = fakeFetcher((url) => (url.endsWith('/11/1061/741.jpg') ? Promise.reject(new TileFetchError(url, 404)) : Promise.resolve(bitmapFor(url))))
      const texture = await load(KEY, covered(), fetcher, { zoomOffset: 1 })
      expect(fetcher.calls.map((c) => c.url)).toContain('https://tiles.test/10/530/370.jpg')
      expect((texture.image as FakeOffscreenCanvas).ctx.drawImage).toHaveBeenCalledTimes(4)
      expect(texture.userData.incomplete).toBeUndefined()
    })

    it('a tile whose photos stop part way (IGN out at sea): its white part cut out, over the coarser tile', async () => {
      const partly = (url: string) => Object.assign(bitmapFor(url), { partly: url.endsWith('/10/530/370.jpg') })
      const fetcher = fakeFetcher((url) => Promise.resolve(partly(url)))
      const texture = await load(KEY, covered(), fetcher, { zoomOffset: 0 })
      expect(fetcher.calls.map((c) => c.url)).toEqual(['https://tiles.test/10/530/370.jpg', 'https://tiles.test/9/265/185.jpg'])
      const calls = (texture.image as FakeOffscreenCanvas).ctx.drawImage.mock.calls
      expect((calls[0][0] as { url: string }).url).toBe('https://tiles.test/9/265/185.jpg')
      expect(calls[0].slice(1, 5)).toEqual([0, 0, 128, 128])
      const cut = calls[1][0] as unknown as FakeOffscreenCanvas
      expect(cut).toBeInstanceOf(FakeOffscreenCanvas)
      const pixels = cut.ctx.putImageData.mock.calls[0][0] as { data: Uint8ClampedArray }
      // the white half and one row past it are transparent, the photo fades in over 24 rows, the rest kept
      const alpha = (row: number) => pixels.data[row * 256 * 4 + 3]
      expect([alpha(0), alpha(128)]).toEqual([0, 0])
      expect(alpha(129)).toBeLessThan(alpha(140))
      expect(alpha(140)).toBeLessThan(90)
      expect(alpha(160)).toBe(90)
    })

    it('the sea of a fine IGN photo comes from its z12 tile (the photos stop out at sea in a staircase)', async () => {
      const ign = source({ coverage: { west: -5.6, south: 41.2, east: 10.0, north: 51.3 }, worldwideMaxZoom: 12 })
      // the fake heights decode to far below sea level: all sea
      const fetcher = fakeFetcher((url) => Promise.resolve(bitmapFor(url)))
      const texture = await load({ z: 13, x: 4241, y: 2961 }, ign, fetcher, { zoomOffset: 0 })
      const urls = fetcher.calls.map((c) => c.url)
      expect(urls).toContain('https://tiles.mapterhorn.com/12/2120/1480.webp')
      expect(urls.filter((u) => u.startsWith('https://tiles.mapterhorn.com/12/'))).toHaveLength(9)
      const calls = (texture.image as FakeOffscreenCanvas).ctx.drawImage.mock.calls
      // the z12 tile first (its south-east quarter), then the photo, transparent over the sea
      expect((calls[0][0] as { url: string }).url).toBe('https://tiles.test/12/2120/1480.jpg')
      expect(calls[0].slice(1, 5)).toEqual([128, 128, 128, 128])
      const photo = calls[1][0] as unknown as FakeOffscreenCanvas
      const pixels = photo.ctx.putImageData.mock.calls[0][0] as { data: Uint8ClampedArray }
      expect(pixels.data[3]).toBe(0)
      expect(pixels.data[(256 * 256 - 1) * 4 + 3]).toBe(0)
    })

    it('inland, the heights three zooms up say so: the nine z12 height tiles are not fetched, the photo is drawn as is', async () => {
      const ign = source({ coverage: { west: -5.6, south: 41.2, east: 10.0, north: 51.3 }, worldwideMaxZoom: 12 })
      // the fake heights of a white bitmap decode to 32 767 m: no low ground anywhere
      const fetcher = fakeFetcher((url) => Promise.resolve(Object.assign(bitmapFor(url), { white: url.startsWith('https://tiles.mapterhorn.com/') })))
      // another z12 tile than the test above (the fields are kept from one load to the next)
      const texture = await load({ z: 13, x: 4301, y: 2961 }, ign, fetcher, { zoomOffset: 0 })
      const heights = fetcher.calls.map((c) => c.url).filter((u) => u.startsWith('https://tiles.mapterhorn.com/'))
      // z12 tiles 2149..2151 × 1479..1481 are in z9 tile 268/185 but for the row 1479 (184) and none of the nine themselves
      expect(new Set(heights)).toEqual(new Set(['https://tiles.mapterhorn.com/9/268/184.webp', 'https://tiles.mapterhorn.com/9/268/185.webp']))
      const calls = (texture.image as FakeOffscreenCanvas).ctx.drawImage.mock.calls
      expect(calls).toHaveLength(1)
      expect((calls[0][0] as { url: string }).url).toBe('https://tiles.test/13/4301/2961.jpg')
    })

    it('leaves a source without coverage alone', async () => {
      const fetcher = fakeFetcher(whiteAt('/11/1061/741.jpg'))
      await loadImageryTexture(KEY, source(), fetcher, { zoomOffset: 1 })
      expect(fetcher.calls).toHaveLength(4)
    })
  })

  it('falls back to a DOM canvas when OffscreenCanvas is unavailable', async () => {
    vi.stubGlobal('OffscreenCanvas', undefined)
    const ctx = new FakeContext()
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    try {
      const fetcher = fakeFetcher((url) => Promise.resolve(bitmapFor(url)))
      const texture = await load(KEY, source(), fetcher, { zoomOffset: 0 })
      expect(texture.image).toBeInstanceOf(HTMLCanvasElement)
      expect((texture.image as HTMLCanvasElement).width).toBe(256)
      expect(ctx.drawImage).toHaveBeenCalledTimes(1)
    } finally {
      getContext.mockRestore()
    }
  })
})
