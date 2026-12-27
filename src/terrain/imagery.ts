/**
 * Composite imagery texture for one terrain tile: for a tile (z, x, y) and `zoomOffset = k`, the 2^k x 2^k imagery
 * sub-tiles at z + k are drawn into one canvas of `tileSize * 2^k` pixels (an sRGB `CanvasTexture` with mipmaps).
 * Past the source's maxZoom the deepest tiles are cropped / scaled up; sub-tiles outside the source coverage are
 * skipped and failed ones left grey (`userData.incomplete`); the promise rejects only when every sub-tile failed or the
 * signal was aborted.
 *
 * Once the GPU has the pixels (`texture.onUpdate`), the canvas is released (`releaseCanvas`: 0 x 0, reference dropped,
 * `userData.released`): a phone cannot afford ~1 MB of JS memory a resident tile. A new WebGL context has none of them, so
 * the engine redraws a released tile from the sources (`restoreEngineImagery`).
 *
 * `planImagerySubtiles` is pure (and tested); `loadImageryTexture` does the fetching and drawing.
 */
import { errorMessage } from '../core/errors'
import { CanvasTexture, ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace } from 'three'
import type { Texture } from 'three'
import { deviceBudget } from '../core/deviceBudget'
import type { ImagerySource, LoadImageryOptions, LoadImageryTexture, TileFetcher, TileKey } from '../core/types'
import { boundsIntersect, tileBounds, tileKeyString } from '../geo/mercator'
import { buildTileUrl } from './sources'
import { createCanvas } from './dem'
import { TileFetchError, createAbortError, isAbortError } from './fetch'

/** Neutral grey drawn where imagery is missing (failed, aborted or out of coverage). */
export const IMAGERY_FALLBACK_COLOR = '#8a8f94'

/** White-tile probe (32: the thin white strips at the end of a photo show too): the tile drawn at this size, every channel of every pixel at least this bright = a plain white tile. */
const BLANK_PROBE_PX = 32
const BLANK_MIN_LEVEL = 250
/** Coarser tiles tried at most, one level at a time, in place of a blank one (IGN's white tiles span z13 to z17: five levels up to z12). */
const BLANK_FALLBACK_LEVELS = 6
/** A pixel this bright in every channel is cut from a partly white tile (`cutWhite`). */
const CUT_MIN_LEVEL = 240
/** Width of the fade of a cut tile's photo towards its cut (pixels of the tile). */
const CUT_FEATHER_PX = 24

/** Largest zoom offset honoured (2^4 = 16 sub-tiles per side, a 4096 px canvas for 256 px tiles). */
export const MAX_IMAGERY_ZOOM_OFFSET = 4

export interface ImageryDrawOp {
  /** Source tile to fetch. */
  key: TileKey
  /** Destination rectangle in the composite canvas, pixels. */
  dx: number
  dy: number
  dw: number
  dh: number
  /** Source rectangle in the fetched tile, pixels (the whole tile unless cropping a coarser zoom). */
  sx: number
  sy: number
  sw: number
  sh: number
}

export interface ImageryPlan {
  canvasSize: number
  tiles: ImageryDrawOp[]
}

/**
 * Plan which source tiles to draw where, for the terrain tile `key` at `zoomOffset` levels of extra detail.
 *   - z + k <= maxZoom : 2^k x 2^k whole tiles at z + k.
 *   - z + k >  maxZoom : the tiles at maxZoom intersecting the terrain tile, each cropped to the part that
 *     covers it and scaled up (when maxZoom < z a single ancestor tile is cropped).
 *   - effective zoom below minZoom, or sub-tile outside `coverage` : skipped (left grey), unless the source has coarse tiles the
 *     world over (`worldwideMaxZoom`): the part of its ancestor at that zoom instead (the sea and the neighbours around Corsica).
 */
export function planImagerySubtiles(key: TileKey, source: ImagerySource, zoomOffset: number): ImageryPlan {
  const k = Math.min(MAX_IMAGERY_ZOOM_OFFSET, Math.max(0, Math.floor(zoomOffset)))
  const canvasSize = source.tileSize * 2 ** k
  const tiles: ImageryDrawOp[] = []

  const sourceZ = Math.min(key.z + k, source.maxZoom)
  if (sourceZ < source.minZoom) return { canvasSize, tiles }

  // Terrain tile extent in source-tile units at `sourceZ` (exact: powers of two).
  const scale = 2 ** (sourceZ - key.z)
  const left = key.x * scale
  const top = key.y * scale
  const right = left + scale
  const bottom = top + scale
  const pxPerSourceTile = canvasSize / scale

  const colStart = Math.floor(left)
  const colEnd = Math.ceil(right) - 1
  const rowStart = Math.floor(top)
  const rowEnd = Math.ceil(bottom) - 1

  for (let row = rowStart; row <= rowEnd; row++) {
    for (let col = colStart; col <= colEnd; col++) {
      let subKey: TileKey = { z: sourceZ, x: col, y: row }
      // the part of the tile drawn, in units of tile `subKey`
      let f = 1
      if (source.coverage && !boundsIntersect(tileBounds(subKey), source.coverage)) {
        const world = source.worldwideMaxZoom
        if (world === undefined || world < source.minZoom) continue
        if (sourceZ > world) {
          f = 2 ** (sourceZ - world)
          subKey = { z: world, x: Math.floor(col / f), y: Math.floor(row / f) }
        }
      }

      // Intersection of the source tile with the terrain tile, in source-tile units.
      const ix0 = Math.max(col, left)
      const ix1 = Math.min(col + 1, right)
      const iy0 = Math.max(row, top)
      const iy1 = Math.min(row + 1, bottom)

      tiles.push({
        key: subKey,
        sx: (ix0 / f - subKey.x) * source.tileSize,
        sy: (iy0 / f - subKey.y) * source.tileSize,
        sw: ((ix1 - ix0) / f) * source.tileSize,
        sh: ((iy1 - iy0) / f) * source.tileSize,
        dx: (ix0 - left) * pxPerSourceTile,
        dy: (iy0 - top) * pxPerSourceTile,
        dw: (ix1 - ix0) * pxPerSourceTile,
        dh: (iy1 - iy0) * pxPerSourceTile,
      })
    }
  }
  return { canvasSize, tiles }
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

type CompositeCanvas = OffscreenCanvas | HTMLCanvasElement
type Canvas2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/**
 * Wait before freeing an uploaded canvas. WebKit (every iOS browser) can read the canvas after `texImage2D` returns:
 * a canvas emptied at once gave a black terrain on iPhone.
 */
const CANVAS_RELEASE_DELAY_MS = 1000

/** The GPU has the pixels: free the canvas (WebKit keeps a canvas's backing store until the next GC otherwise). */
function releaseCanvas(texture: Texture): void {
  setTimeout(() => {
    const canvas = texture.image as CompositeCanvas | null
    if (!canvas) return
    canvas.width = canvas.height = 0
    texture.image = null
    texture.userData.released = true
  }, CANVAS_RELEASE_DELAY_MS)
}

function createTexture(canvas: CompositeCanvas, key: TileKey): Texture {
  const texture = new CanvasTexture<CompositeCanvas>(canvas)
  texture.name = `imagery ${tileKeyString(key)}`
  texture.colorSpace = SRGBColorSpace
  texture.generateMipmaps = true
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.wrapS = ClampToEdgeWrapping
  texture.wrapT = ClampToEdgeWrapping
  texture.anisotropy = deviceBudget().anisotropy // three clamps it to the GPU's maximum
  texture.flipY = true // canvas row 0 is the north edge; the mesh builder uses uv.y = 1 - v
  texture.onUpdate = releaseCanvas
  texture.needsUpdate = true
  return texture
}

let probe: Canvas2D | undefined

/**
 * True for a plain white tile. A regional source that does not cover a place may answer one (HTTP 200) instead of a 404:
 * IGN does outside France from z13 on (docs/sources.md), where the terrain would turn white next to the coarser tiles'
 * colours. Nearest-neighbour samples: a real tile hardly has them all that bright, and a mistake only costs a blurrier tile.
 */
export function isBlank(bitmap: ImageBitmap): boolean {
  return whiteSamples(bitmap) === BLANK_PROBE_PX * BLANK_PROBE_PX
}

/**
 * True for a tile with a white area: IGN's photos stop in a staircase a few kilometres out at sea, the rest of the tile is
 * plain white (Corsica, December 2026), and the haze turned it into pale patches on the water.
 */
export function isPartlyWhite(bitmap: ImageBitmap): boolean {
  const white = whiteSamples(bitmap)
  return white > 0 && white < BLANK_PROBE_PX * BLANK_PROBE_PX
}

function whiteSamples(bitmap: ImageBitmap): number {
  const known = whiteCounts.get(bitmap)
  if (known !== undefined) return known // a cached bitmap is probed again at every tile that reads it
  const count = probeWhite(bitmap)
  whiteCounts.set(bitmap, count)
  return count
}

const whiteCounts = new WeakMap<ImageBitmap, number>()

function probeWhite(bitmap: ImageBitmap): number {
  try {
    probe ??= createCanvas(BLANK_PROBE_PX, BLANK_PROBE_PX).getContext('2d', { willReadFrequently: true }) as Canvas2D
    probe.imageSmoothingEnabled = false
    // the canvas is reused: without this a transparent tile would be read as the tile probed before it
    probe.clearRect(0, 0, BLANK_PROBE_PX, BLANK_PROBE_PX)
    probe.drawImage(bitmap, 0, 0, BLANK_PROBE_PX, BLANK_PROBE_PX)
    const data = probe.getImageData(0, 0, BLANK_PROBE_PX, BLANK_PROBE_PX).data
    let count = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] >= BLANK_MIN_LEVEL && data[i + 1] >= BLANK_MIN_LEVEL && data[i + 2] >= BLANK_MIN_LEVEL) count++
    return count
  } catch {
    return 0
  }
}

/**
 * The tile with its white areas made transparent, to be drawn over the coarser tile. The JPEG edge of the white is a little
 * darker (240 to 254): pixels from `CUT_MIN_LEVEL`, and one pixel around them, are cut. The photos' sea is darker than the
 * coarse mosaic's: the photo fades out over `CUT_FEATHER_PX` towards the cut instead of a dark staircase.
 */
function cutWhite(bitmap: ImageBitmap): CompositeCanvas {
  const { width, height } = bitmap
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d', { willReadFrequently: true }) as Canvas2D
  context.drawImage(bitmap, 0, 0)
  const image = context.getImageData(0, 0, width, height)
  const data = image.data
  const white = new Uint8Array(width * height)
  for (let i = 0; i < white.length; i++) {
    white[i] = data[i * 4] >= CUT_MIN_LEVEL && data[i * 4 + 1] >= CUT_MIN_LEVEL && data[i * 4 + 2] >= CUT_MIN_LEVEL ? 1 : 0
  }
  const cut = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      cut[i] =
        white[i] || (x > 0 && white[i - 1]) || (x < width - 1 && white[i + 1]) || (y > 0 && white[i - width]) || (y < height - 1 && white[i + width]) ? 1 : 0
    }
  }
  // share of cut pixels around each one (a box of 2 × CUT_FEATHER_PX): 1/2 at the edge of the cut, 0 farther than CUT_FEATHER_PX
  const around = boxBlur(boxBlur(cut, width, height, 1, width), height, width, width, 1)
  for (let i = 0; i < cut.length; i++) {
    data[i * 4 + 3] = cut[i] ? 0 : Math.round(data[i * 4 + 3] * Math.max(0, Math.min(1, 1 - 2 * around[i])))
  }
  context.putImageData(image, 0, 0)
  return canvas
}

/** Mean over ±`r` along lines of `length` values `step` apart, `count` lines `stride` apart (the ends average what they have). */
function boxBlur(values: Float32Array, length: number, count: number, step: number, stride: number, r = CUT_FEATHER_PX): Float32Array {
  const out = new Float32Array(values.length)
  for (let line = 0; line < count; line++) {
    const base = line * stride
    let sum = 0
    for (let k = 0; k < Math.min(r, length); k++) sum += values[base + k * step]
    for (let k = 0; k < length; k++) {
      if (k + r < length) sum += values[base + (k + r) * step]
      if (k - r - 1 >= 0) sum -= values[base + (k - r - 1) * step]
      out[base + k * step] = sum / (Math.min(length - 1, k + r) - Math.max(0, k - r) + 1)
    }
  }
  return out
}

/**
 * The sea of a regional source's fine photos is left to its coarse tiles: IGN's aerial photos stop a few kilometres out
 * at sea in a staircase of another colour, while its tiles up to z12 show the whole sea smoothly (December 2026). The sea
 * is told from Mapterhorn's heights (at most `SEA_LEVEL_M`), the photos are kept over the land and fade out within
 * about `SEA_SHORE_PX` of the shore.
 */
const SEA_DEM_URL = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'
const SEA_LEVEL_M = 0.5
/** Width of the fade of the photos off the shore, in pixels of the 256 px z12 field (about 40 m in France): some 600 m. */
const SEA_SHORE_PX = 8
/** z12 fields kept (256 kB each). */
const SEA_FIELDS_KEPT = 32
const seaFields = new Map<string, Promise<Float32Array | null>>()

/**
 * Share of land around each pixel of z12 tile `key` (256 × 256; 1 inland, about 1/2 on the shore, 0 out at sea), from
 * its heights and its neighbours' (the same value whichever tile asks: no step between tiles); null without sea near it.
 */
function landField(key: TileKey, fetcher: TileFetcher, priority: number | undefined, signal: AbortSignal | undefined): Promise<Float32Array | null> {
  const id = `${key.z}/${key.x}/${key.y}`
  let field = seaFields.get(id)
  if (field) {
    seaFields.delete(id) // most recent last
  } else {
    field = measureLand(key, fetcher, priority, signal)
    field.catch(() => seaFields.delete(id))
  }
  seaFields.set(id, field)
  if (seaFields.size > SEA_FIELDS_KEPT) seaFields.delete(seaFields.keys().next().value as string)
  return field
}

/**
 * Before the nine z12 height tiles of a field (700 kB): is there any low ground around at all? Read in the heights three
 * zooms up (one tile for 64 z12 tiles, the one the relief of the z12 meshes already uses): the lowest height of each z12
 * tile, kept per coarse tile. Inland (the whole of most films) no field then fetches anything more.
 */
const SEA_FAR_ZOOMS = 3
/** every z12 tile around lowest above this (metres, a coarse pixel is a mean over ~150 m): no sea within the field */
const SEA_FAR_M = 10
/** coarse tiles kept (64 numbers each) */
const SEA_LOWEST_KEPT = 64
const seaLowest = new Map<string, Promise<Float32Array | null>>()

/** Lowest height of each of the 8 × 8 z12 tiles of coarse tile (z, x, y); null when the tile cannot be had. */
function lowestHeights(
  z: number,
  x: number,
  y: number,
  fetcher: TileFetcher,
  priority: number | undefined,
  signal: AbortSignal | undefined,
): Promise<Float32Array | null> {
  const id = `${z}/${x}/${y}`
  let lowest = seaLowest.get(id)
  if (lowest) {
    seaLowest.delete(id) // most recent last
  } else {
    const url = SEA_DEM_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
    lowest = fetcher.fetchBitmap(url, { priority, signal }).then((bitmap) => {
      const cells = 2 ** SEA_FAR_ZOOMS
      const n = 256
      const context = createCanvas(n, n).getContext('2d', { willReadFrequently: true }) as Canvas2D
      context.imageSmoothingEnabled = false
      context.drawImage(bitmap, 0, 0, n, n)
      const data = context.getImageData(0, 0, n, n).data
      const per = n / cells
      const out = new Float32Array(cells * cells).fill(Infinity)
      for (let row = 0; row < n; row++) {
        for (let col = 0; col < n; col++) {
          const j = (row * n + col) * 4
          const height = data[j] * 256 + data[j + 1] + data[j + 2] / 256 - 32768
          const cell = Math.floor(row / per) * cells + Math.floor(col / per)
          if (height < out[cell]) out[cell] = height
        }
      }
      return out
    })
    // a tile that cannot be had (or a load cancelled) is not remembered: the field then reads its own nine tiles
    lowest.catch(() => seaLowest.delete(id))
  }
  seaLowest.set(id, lowest)
  if (seaLowest.size > SEA_LOWEST_KEPT) seaLowest.delete(seaLowest.keys().next().value as string)
  return lowest
}

/** True when no z12 tile around `key` (itself and its eight neighbours) has ground near the sea level: its field is all land. */
async function farFromSea(key: TileKey, fetcher: TileFetcher, priority: number | undefined, signal: AbortSignal | undefined): Promise<boolean> {
  if (key.z <= SEA_FAR_ZOOMS) return false
  const count = 2 ** key.z
  const cells = 2 ** SEA_FAR_ZOOMS
  try {
    for (let dy = -1; dy <= 1; dy++) {
      const y = key.y + dy
      if (y < 0 || y >= count) continue
      for (let dx = -1; dx <= 1; dx++) {
        const x = (key.x + dx + count) % count
        const lowest = await lowestHeights(key.z - SEA_FAR_ZOOMS, Math.floor(x / cells), Math.floor(y / cells), fetcher, priority, signal)
        if (!lowest || !(lowest[(y % cells) * cells + (x % cells)] > SEA_FAR_M)) return false
      }
    }
    return true
  } catch (error) {
    if (isAbortError(error)) throw error
    return false
  }
}

async function measureLand(key: TileKey, fetcher: TileFetcher, priority: number | undefined, signal: AbortSignal | undefined): Promise<Float32Array | null> {
  if (await farFromSea(key, fetcher, priority, signal)) return null
  const n = 256
  const count = 2 ** key.z
  const size = 3 * n
  const land = new Float32Array(size * size).fill(1)
  let sea = false
  await Promise.all(
    [0, 1, 2, 3, 4, 5, 6, 7, 8].map(async (i) => {
      const [dx, dy] = [(i % 3) - 1, Math.floor(i / 3) - 1]
      const y = key.y + dy
      if (y < 0 || y >= count) return
      const x = (key.x + dx + count) % count
      const url = SEA_DEM_URL.replace('{z}', String(key.z)).replace('{x}', String(x)).replace('{y}', String(y))
      // no heights there: land (the photos stay)
      const bitmap = await fetcher.fetchBitmap(url, { priority, signal }).catch((error: unknown) => {
        if (isAbortError(error)) throw error
        return null
      })
      if (!bitmap) return
      const context = createCanvas(n, n).getContext('2d', { willReadFrequently: true }) as Canvas2D
      context.imageSmoothingEnabled = false
      context.drawImage(bitmap, 0, 0, n, n)
      const data = context.getImageData(0, 0, n, n).data
      for (let row = 0; row < n; row++) {
        for (let col = 0; col < n; col++) {
          const j = (row * n + col) * 4
          const height = data[j] * 256 + data[j + 1] + data[j + 2] / 256 - 32768
          if (height > SEA_LEVEL_M) continue
          land[((dy + 1) * n + row) * size + (dx + 1) * n + col] = 0
          sea = true
        }
      }
    }),
  )
  if (!sea) return null
  const blurred = boxBlur(boxBlur(land, size, size, 1, size, SEA_SHORE_PX), size, size, size, 1, SEA_SHORE_PX)
  const field = new Float32Array(n * n)
  let any = false
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const v = blurred[(n + row) * size + n + col]
      field[row * n + col] = v
      if (v < 0.999) any = true
    }
  }
  return any ? field : null
}

/** Photo `image` of tile `key` (finer than z12) faded out over the sea of `field`, the land field of its z12 ancestor. */
function withoutSea(image: ImageBitmap | CompositeCanvas, key: TileKey, field: Float32Array): CompositeCanvas {
  const { width, height } = image
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d', { willReadFrequently: true }) as Canvas2D
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, width, height)
  const data = pixels.data
  const n = 256
  const d = 2 ** (key.z - 12)
  const [ox, oy] = [(((key.x % d) + d) % d) / d, (((key.y % d) + d) % d) / d]
  const at = (x: number, y: number) => field[Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))]
  for (let y = 0; y < height; y++) {
    const v = (oy + (y + 0.5) / height / d) * n - 0.5
    const y0 = Math.floor(v)
    const ty = v - y0
    for (let x = 0; x < width; x++) {
      const u = (ox + (x + 0.5) / width / d) * n - 0.5
      const x0 = Math.floor(u)
      const tx = u - x0
      const f = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty
      // the photo in full from a quarter of land around, none out at sea
      const keep = Math.min(1, f * 4)
      if (keep < 1) data[(y * width + x) * 4 + 3] = Math.round(data[(y * width + x) * 4 + 3] * keep * keep * (3 - 2 * keep))
    }
  }
  context.putImageData(pixels, 0, 0)
  return canvas
}

export const loadImageryTexture: LoadImageryTexture = async (
  key: TileKey,
  source: ImagerySource,
  fetcher: TileFetcher,
  options: LoadImageryOptions,
): Promise<Texture | undefined> => {
  const { signal, priority } = options
  if (signal?.aborted) throw createAbortError()

  const plan = planImagerySubtiles(key, source, options.zoomOffset)
  // created when the first sub-tile arrives (a canvas is megabytes: none for a tile that is cancelled or fails)
  let canvas: CompositeCanvas | undefined
  let ctx: Canvas2D | undefined
  const surface = (): Canvas2D => {
    if (ctx) return ctx
    canvas = createCanvas(plan.canvasSize, plan.canvasSize)
    const context = canvas.getContext('2d') as Canvas2D | null
    if (!context) throw new Error('2D canvas context unavailable: cannot composite imagery.')
    context.fillStyle = IMAGERY_FALLBACK_COLOR
    context.fillRect(0, 0, plan.canvasSize, plan.canvasSize)
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    return (ctx = context)
  }

  let drawn = 0
  let failure: unknown
  // Each sub-tile is drawn as soon as it arrives: held until its siblings are in, the fetcher's LRU may evict and close it
  // (a busy export, 16 sub-tiles a tile) and its area would stay grey, from the cache as from the network.
  await Promise.all(
    plan.tiles.map(async (op) => {
      for (let attempt = 0; ; attempt++) {
        let bitmap: ImageBitmap | CompositeCanvas
        let under: { bitmap: ImageBitmap | CompositeCanvas; sx: number; sy: number; sw: number; sh: number } | undefined
        let { sx, sy, sw, sh } = op
        try {
          let key = op.key
          let from = source
          // a tile a dated or regional source does not have (a 404: the year did not fly there, or the ground lies beyond
          // the border) is missing, null, rather than a failure. The Wayback archive answers its 404 without the header that
          // lets the page read it (no `Access-Control-Allow-Origin`, checked in November 2026): the browser only reports a
          // network error. A dated source retries one once only (a brief glitch then does not swap in the latest photos), and
          // after that the latest photos are tried instead (below): when the network is really down they fail too, and the
          // tile is retried as any other
          const fetchOrMissing = (s: ImagerySource, k: TileKey) =>
            fetcher.fetchBitmap(buildTileUrl(s, k), { priority, signal, retryNetworkErrors: !s.fallback }).catch((error: unknown) => {
              if (s.fallback && error instanceof TypeError) return null
              if ((s.fallback || s.coverage) && error instanceof TileFetchError && error.status === 404) return null
              throw error
            })
          let found = await fetchOrMissing(from, key)
          // dated photos where the year did not fly (a blank tile, or a 404): the latest photos instead
          if (from.fallback && (!found || isBlank(found))) {
            from = from.fallback
            found = await fetchOrMissing(from, key)
          }
          // a blank or missing tile (regional sources only, IGN outside France): the same ground from the nearest coarser
          // tile that is there, like a source's own overview
          // (`whole`: a tile without any white either, the coarser tiles of IGN's sea edge stop at the same place)
          const coarser = async (start: ImageBitmap | null, at: TileKey, rect: number[], whole = false) => {
            let [x, y, w, h] = rect
            const lacking = (tile: ImageBitmap | null) => !tile || isBlank(tile) || (whole && isPartlyWhite(tile))
            for (let up = 0; up < BLANK_FALLBACK_LEVELS && at.z > from.minZoom && from.coverage && lacking(start); up++) {
              const half = from.tileSize / 2
              ;[x, y, w, h] = [(at.x & 1) * half + x / 2, (at.y & 1) * half + y / 2, w / 2, h / 2]
              at = { z: at.z - 1, x: at.x >> 1, y: at.y >> 1 }
              start = await fetchOrMissing(from, at)
            }
            return { found: start, key: at, rect: [x, y, w, h] }
          }
          const climbed = await coarser(found, key, [sx, sy, sw, sh])
          ;({ found, key } = climbed)
          ;[sx, sy, sw, sh] = climbed.rect
          if (!found) throw new TileFetchError(buildTileUrl(from, key), 404)
          bitmap = found
          // photos that stop in the tile (IGN out at sea): its white part cut out, over the coarser tile
          if (from.coverage && key.z > from.minZoom && isPartlyWhite(found)) {
            const below = await coarser(null, key, [sx, sy, sw, sh], true)
            if (below.found && !isBlank(below.found)) {
              const [bx, by, bw, bh] = below.rect
              under = { bitmap: below.found, sx: bx, sy: by, sw: bw, sh: bh }
              bitmap = cutWhite(found)
            }
          }
          // the sea from the coarse tiles (IGN's photos stop out at sea in a staircase)
          const world = from.worldwideMaxZoom
          if (world === 12 && key.z > world) {
            const d = 2 ** (key.z - world)
            const coarse = { z: world, x: Math.floor(key.x / d), y: Math.floor(key.y / d) }
            // shared between loads: after another load's cancellation (the failed field is forgotten), asked again
            const field = await landField(coarse, fetcher, priority, signal).catch((error: unknown) => {
              if (signal?.aborted) throw error
              return landField(coarse, fetcher, priority, signal)
            })
            const base = field && (await fetchOrMissing(from, coarse))
            if (field && base && !isBlank(base)) {
              const k = from.tileSize / d
              under = { bitmap: base, sx: (key.x - coarse.x * d) * k + sx / d, sy: (key.y - coarse.y * d) * k + sy / d, sw: sw / d, sh: sh / d }
              bitmap = withoutSea(bitmap, key, field)
            }
          }
        } catch (error) {
          if (!isAbortError(error)) failure = error
          return
        }
        // The plan is expressed in catalogue pixels; scale the source rectangle to the bitmap really received.
        const kx = bitmap.width / source.tileSize
        const ky = bitmap.height / source.tileSize
        const target = surface()
        try {
          if (under) {
            const [ux, uy] = [under.bitmap.width / source.tileSize, under.bitmap.height / source.tileSize]
            target.drawImage(under.bitmap, under.sx * ux, under.sy * uy, under.sw * ux, under.sh * uy, op.dx, op.dy, op.dw, op.dh)
          }
          target.drawImage(bitmap, sx * kx, sy * ky, sw * kx, sh * ky, op.dx, op.dy, op.dw, op.dh)
          drawn++
          return
        } catch (error) {
          // A bitmap closed by the cache meanwhile: ask for it once more, then leave the area grey.
          if (attempt > 0) {
            failure = error
            return
          }
        }
      }
    }),
  )
  if (signal?.aborted) throw createAbortError()

  if (plan.tiles.length > 0 && drawn === 0) {
    // Every sub-tile was cancelled by the fetcher itself (clear() on dispose): report it as an abort, not a failure.
    if (failure === undefined) throw createAbortError()
    const cause = errorMessage(failure)
    throw new Error(`No imagery could be loaded for tile ${tileKeyString(key)} (${source.id}): ${cause}`, {
      cause: failure,
    })
  }
  // nothing to draw (the source starts at a finer zoom): no texture, not a grey canvas of megabytes; the tile gets the grey colour
  if (!ctx) return undefined
  const texture = createTexture(canvas as CompositeCanvas, key)
  // grey patches where a sub-tile failed: the engine tries the tile again before it keeps them
  if (failure !== undefined) texture.userData.incomplete = true
  return texture
}
