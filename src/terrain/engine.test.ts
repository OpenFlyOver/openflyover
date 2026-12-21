import { afterEach, describe, expect, it, vi } from 'vitest'
import { Frustum, Matrix4, Mesh, PerspectiveCamera, Texture, Vector3 } from 'three'
import type { MeshStandardMaterial } from 'three'
import type { HeightGrid, ImagerySource, LonLatBounds, TerrainEngineOptions, TerrainSource, TileFetcher, TileKey } from '../core/types'
import { DEFAULT_SETTLE, settle as settleView } from '../export/capture'
import { createLocalFrame } from '../geo/ellipsoid'
import { tileKeyString, tileXToLon, tileYToLat, tilesForBounds, zoomForTileBudget } from '../geo/mercator'
import { lineOfSightClearance } from '../scene/labelModel'
import { reliefClearance } from '../scene/markerSprite'
import {
  DEFAULT_TUNING,
  LOD_STEP,
  NO_IMAGERY_COLOR,
  createTerrainEngine,
  describeTileError,
  hostOf,
  restoreEngineImagery,
  viewTileFailures,
  type EngineDeps,
  type EngineTuning,
  type HeightFieldLike,
} from './engine'
import { TileFetchError } from './fetch'
import { buildTileMesh } from './mesh'
import { runMeshJob, type MeshJob, type TileJob, type TileResult } from './tileJob'

// The engine wires these as defaults; the tests inject every dependency, so keep them inert.
// `./dem` is NOT mocked: mesh.ts needs its real `sampleGrid`, and `decodeDem` is always injected.
vi.mock('./fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./fetch')>()),
  createTileFetcher: vi.fn(() => ({ fetchBitmap: vi.fn(), stats: {}, clear: vi.fn() })),
}))
vi.mock('./heightField', () => ({ HeightField: class {} }))
vi.mock('./imagery', () => ({ loadImageryTexture: vi.fn() }))

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const TERRAIN: TerrainSource = {
  kind: 'terrain',
  id: 'fake-dem',
  name: 'DEM factice',
  urlTemplate: 'https://dem.test/{z}/{x}/{y}.png',
  minZoom: 0,
  maxZoom: 15,
  // as many pixels as cells (segments 16): each tile reads its own elevation tile (the cut from higher up, `demSourceTile`,
  // has its own tests below)
  tileSize: 16,
  encoding: 'terrarium',
  attribution: 'test',
}
const TERRAIN_B: TerrainSource = { ...TERRAIN, id: 'fake-dem-b', urlTemplate: 'https://dem-b.test/{z}/{x}/{y}.png' }
const IMAGERY: ImagerySource = {
  kind: 'imagery',
  id: 'fake-ortho',
  name: 'Ortho factice',
  urlTemplate: 'https://ortho.test/{z}/{x}/{y}.jpg',
  minZoom: 0,
  maxZoom: 19,
  tileSize: 256,
  attribution: 'test',
}
/** ~46 km x 44 km around the Mont Blanc massif */
const AREA: LonLatBounds = { west: 6.6, south: 45.7, east: 7.2, north: 46.1 }
const FRAME = createLocalFrame(6.9, 45.9)
const ROOT_ZOOM = zoomForTileBudget(AREA, 16, TERRAIN.minZoom, TERRAIN.maxZoom)
const ROOT_KEYS = tilesForBounds(AREA, ROOT_ZOOM)

interface FakeDeps extends EngineDeps {
  /** DEM URLs requested, in order; `signals[i]` is the AbortSignal passed with `fetched[i]` */
  fetched: string[]
  signals: AbortSignal[]
  textures: Texture[]
  /** textures on which `dispose()` was called */
  disposedTextures: Texture[]
  field: Map<string, HeightGrid>
}

interface FakeDepsOptions {
  /** reject DEM fetches whose URL matches */
  failDem?: (url: string) => boolean
  /** error used for a rejected DEM fetch (default: a plain, retryable Error) */
  demError?: (url: string) => Error
  /** reject imagery loads */
  failImagery?: boolean
  /** hold every DEM fetch until `release()` is called */
  deferDem?: boolean
}

function createFakeDeps(options: FakeDepsOptions = {}): FakeDeps & { release: () => void } {
  const fetched: string[] = []
  const textures: Texture[] = []
  const disposedTextures: Texture[] = []
  const signals: AbortSignal[] = []
  const field = new Map<string, HeightGrid>()
  const pending: Array<() => void> = []

  const fetcher: TileFetcher = {
    fetchBitmap: vi.fn((url: string, opts?: { signal?: AbortSignal }) => {
      fetched.push(url)
      if (opts?.signal) signals.push(opts.signal)
      const run = (): Promise<ImageBitmap> => {
        if (opts?.signal?.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'))
        if (options.failDem?.(url)) return Promise.reject(options.demError?.(url) ?? new Error(`HTTP 404 ${url}`))
        return Promise.resolve({ width: 4, height: 4, close() {} } as unknown as ImageBitmap)
      }
      if (!options.deferDem) return run()
      return new Promise<ImageBitmap>((resolve, reject) => {
        pending.push(() => run().then(resolve, reject))
      })
    }),
    stats: { inflight: 0, queued: 0, cached: 0, failed: 0 },
    clear: vi.fn(),
  }
  const decodeDem = vi.fn((): HeightGrid => ({ width: 4, height: 4, data: new Float32Array(16) }))
  const loadImageryTexture = vi.fn(async () => {
    if (options.failImagery) throw new Error('imagery down')
    const texture = new Texture()
    texture.addEventListener('dispose', () => disposedTextures.push(texture))
    textures.push(texture)
    return texture
  })
  const heightField: HeightFieldLike = {
    set: (key: TileKey, grid: HeightGrid) => {
      field.set(tileKeyString(key), grid)
    },
    delete: (key: TileKey) => field.delete(tileKeyString(key)),
    has: (key: TileKey) => field.has(tileKeyString(key)),
    sampleHeight: vi.fn((lon: number, lat: number) => (field.size > 0 ? lon + lat : undefined)),
    prune: vi.fn((max: number) => {
      let evicted = 0
      while (field.size > max) {
        const first = field.keys().next().value
        if (first === undefined) break
        field.delete(first)
        evicted++
      }
      return evicted
    }),
    clear: vi.fn(() => field.clear()),
  }
  return {
    fetcher,
    decodeDem,
    loadImageryTexture,
    heightField,
    fetched,
    textures,
    disposedTextures,
    signals,
    field,
    release: () => {
      const runs = pending.splice(0)
      for (const run of runs) run()
    },
  }
}

function makeOptions(partial: Partial<TerrainEngineOptions> = {}): TerrainEngineOptions {
  return {
    frame: FRAME,
    terrain: TERRAIN,
    imagery: IMAGERY,
    imageryZoomOffset: 1,
    area: AREA,
    exaggeration: 1,
    errorTargetPx: 8,
    segments: 16,
    ...partial,
  }
}

/** Camera looking straight down at the frame origin from `heightM`. */
function cameraAbove(heightM: number, fov = 50): PerspectiveCamera {
  const camera = new PerspectiveCamera(fov, 1, 1, 5e6)
  camera.position.set(0, heightM, 0)
  camera.up.set(0, 0, -1)
  camera.lookAt(new Vector3(0, 0, 0))
  camera.updateProjectionMatrix()
  return camera
}

function viewFrustum(camera: PerspectiveCamera): Frustum {
  camera.updateMatrixWorld()
  return new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
}

/** Let every pending promise chain settle. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function meshesOf(engine: { group: { children: unknown[] } }): Mesh[] {
  return engine.group.children.filter((o): o is Mesh => o instanceof Mesh)
}

const engines: Array<{ dispose(): void }> = []
function engineWith(deps: EngineDeps, options: Partial<TerrainEngineOptions> = {}, tuning: Partial<EngineTuning> = {}) {
  const engine = createTerrainEngine(makeOptions(options), deps, tuning)
  engines.push(engine)
  return engine
}

afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose()
  vi.restoreAllMocks()
})

/** Measured with the code before the allocation-free sampler (`sampleHeight`), on the relief of the test below. */
const GOLDEN_HEIGHTS = [3155.2381257334173, 2235.8323928189325, 2385.5599238246637, 1665.2910642942363, 1979.4281493185972, 2216.650056721362]
const GOLDEN_CLEARANCES = [
  -273.8769027401613, 85.57436192387104, -563.3075770864134, -245.59193430973846, 120.7502592295159, 119.81120563374316, -355.1026891223364, 166.07386544786095,
]

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('createTerrainEngine', () => {
  it('exposes a group named terrain and empty stats before the first update', () => {
    const engine = engineWith(createFakeDeps())
    expect(engine.group.name).toBe('terrain')
    expect(engine.group.children).toHaveLength(0)
    expect(engine.stats).toEqual({
      visibleTiles: 0,
      loadedTiles: 0,
      pendingTiles: 0,
      failedTiles: 0,
      pendingVisibleTiles: 0,
      missingVisibleTiles: 0,
      lodFactor: 1,
    })
  })

  it('counts apart the tiles the view waits for (pendingVisibleTiles excludes culled tiles)', async () => {
    const deps = createFakeDeps({ deferDem: true })
    const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 1 })
    const camera = cameraAbove(600_000, 2) // narrow view: most roots are culled but still queued

    engine.update(camera, 1000)
    expect(engine.stats.pendingVisibleTiles).toBeGreaterThan(0)
    expect(engine.stats.pendingVisibleTiles).toBeLessThan(engine.stats.pendingTiles)

    for (let i = 0; i < 6 && engine.stats.pendingVisibleTiles! > 0; i++) {
      deps.release()
      await settle()
      engine.update(camera, 1000)
    }
    expect(engine.stats.pendingVisibleTiles).toBe(0)
  })

  it('deferCulledLoads: the tiles outside the view start only once the view has none pending', async () => {
    const camera = cameraAbove(600_000, 2) // narrow view: most roots are culled but queued
    const firstWave = async (deferCulledLoads: boolean) => {
      const deps = createFakeDeps({ deferDem: true })
      const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 1 }, { maxConcurrentLoads: 24, deferCulledLoads })
      engine.update(camera, 1000)
      return { deps, engine, started: deps.fetched.length }
    }
    const eager = await firstWave(false)
    const deferred = await firstWave(true)
    expect(deferred.started).toBeGreaterThan(0)
    expect(deferred.started).toBeLessThan(eager.started)

    for (let i = 0; i < 6 && deferred.engine.stats.pendingVisibleTiles! > 0; i++) {
      deferred.deps.release()
      await settle()
      deferred.engine.update(camera, 1000)
    }
    expect(deferred.engine.stats.pendingVisibleTiles).toBe(0)
    deferred.engine.update(camera, 1000)
    expect(deferred.deps.fetched.length).toBeGreaterThan(deferred.started)
  })

  it('prefetches the tiles of another camera after the view, within its share of the load budget', async () => {
    const deps = createFakeDeps({ deferDem: true })
    const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 4 }, { maxConcurrentLoads: 24, prefetchLoadShare: 0.5 })
    const high = cameraAbove(600_000)
    engine.update(high, 1000)
    for (let i = 0; i < 8 && engine.stats.pendingTiles > 0; i++) {
      deps.release()
      await settle()
      engine.update(high, 1000)
    }
    expect(engine.stats.pendingVisibleTiles).toBe(0)
    const before = { ...engine.stats }
    const visibleBefore = meshesOf(engine).filter((m) => m.visible).length
    const fetchedBefore = deps.fetched.length

    const started = engine.prefetch?.(cameraAbove(4000), 1000) ?? 0
    expect(started).toBeGreaterThan(0)
    expect(started).toBeLessThanOrEqual(12)
    const prefetched = deps.fetched.slice(fetchedBefore)
    expect(prefetched).toHaveLength(started)
    const zoomOf = (url: string) => Number(url.split('/')[3])
    const deepestBefore = Math.max(...deps.fetched.slice(0, fetchedBefore).map(zoomOf))
    for (const url of prefetched) expect(zoomOf(url)).toBeGreaterThan(deepestBefore)
    // ranked after any request of the current view
    const ranks = (deps.fetcher.fetchBitmap as ReturnType<typeof vi.fn>).mock.calls.slice(fetchedBefore).map((c) => c[1]?.priority)
    for (const rank of ranks) expect(rank).toBeGreaterThanOrEqual(1_000_000)
    // nothing drawn or reported changes
    expect(engine.stats).toEqual(before)
    expect(meshesOf(engine).filter((m) => m.visible)).toHaveLength(visibleBefore)

    // a second call does not exceed the share while those loads are in flight
    expect(engine.prefetch?.(cameraAbove(4000), 1000)).toBe(0)
  })

  describe('look-ahead of an export', () => {
    /** the roots loaded, then a deeper view whose own loads are held (the frame is waiting for tiles) */
    async function busyView(exporting: boolean) {
      const deps = createFakeDeps({ deferDem: true })
      const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 4 }, { maxConcurrentLoads: 4, prefetchLoadShare: 0.5 })
      engine.setExporting?.(exporting)
      const high = cameraAbove(600_000)
      for (let i = 0; i < 8 && engine.stats.pendingTiles > 0; i++) {
        engine.update(high, 1000)
        deps.release()
        await settle()
      }
      engine.update(cameraAbove(600_000, 2), 1000) // a narrow view: its children, even outside it, hold every slot
      expect(engine.stats.pendingTiles).toBeGreaterThanOrEqual(4)
      return { deps, engine }
    }

    it('starts its loads while the view holds every slot, within its own share', async () => {
      const { engine } = await busyView(true)
      const started = engine.prefetch?.(cameraAbove(4000), 1000) ?? 0
      expect(started).toBe(2)
      expect(engine.prefetch?.(cameraAbove(4000), 1000)).toBe(0) // its share is used
    })

    it('does not, in the preview: the view comes first', async () => {
      const { engine } = await busyView(false)
      expect(engine.prefetch?.(cameraAbove(4000), 1000)).toBe(0)
    })

    it('ranks the off-screen children of the view after the look-ahead, and not in the preview', async () => {
      const ranksOf = async (exporting: boolean) => {
        const deps = createFakeDeps({ deferDem: true })
        const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 3 }, { maxConcurrentLoads: 64 })
        engine.setExporting?.(exporting)
        const narrow = cameraAbove(600_000, 2)
        const wide = cameraAbove(600_000)
        for (let i = 0; i < 6; i++) {
          engine.update(wide, 1000)
          deps.release()
          await settle()
        }
        const calls = (deps.fetcher.fetchBitmap as ReturnType<typeof vi.fn>).mock.calls
        const before = calls.length
        // the look-ahead looks at the centre, deeper than the wide view; a narrow view then queues off-screen children
        engine.prefetch?.(cameraAbove(4000), 1000)
        engine.update(narrow, 1000)
        return calls.slice(before).map((c) => c[1]?.priority as number)
      }
      const exported = await ranksOf(true)
      const previewed = await ranksOf(false)
      const lookAhead = exported.filter((r) => r >= 1_000_000 && r < 1_010_000)
      const culled = exported.filter((r) => r >= 1_010_000)
      expect(lookAhead.length).toBeGreaterThan(0)
      expect(culled.length).toBeGreaterThan(0)
      expect(Math.max(...lookAhead)).toBeLessThan(Math.min(...culled))
      expect(previewed.filter((r) => r >= 1_010_000)).toHaveLength(0)
    })
  })

  it('loads the root tiles after a few updates and renders them', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps)
    const camera = cameraAbove(600_000)

    engine.update(camera, 1000)
    expect(engine.stats.loadedTiles).toBe(0)
    expect(engine.stats.pendingTiles).toBe(ROOT_KEYS.length)
    expect(deps.fetched).toHaveLength(ROOT_KEYS.length)
    for (const key of ROOT_KEYS) expect(deps.fetched).toContain(`https://dem.test/${key.z}/${key.x}/${key.y}.png`)

    await settle()
    engine.update(camera, 1000)

    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
    expect(engine.stats.visibleTiles).toBe(ROOT_KEYS.length)
    expect(engine.stats.pendingTiles).toBe(0)
    expect(engine.stats.failedTiles).toBe(0)
    const meshes = meshesOf(engine)
    expect(meshes).toHaveLength(ROOT_KEYS.length)
    for (const mesh of meshes) {
      expect(mesh.visible).toBe(true)
      expect(mesh.name).toMatch(new RegExp(`^${ROOT_ZOOM}/`))
      const material = mesh.material as MeshStandardMaterial
      expect(material.map).toBeInstanceOf(Texture)
      expect(material.roughness).toBe(1)
      expect(material.metalness).toBe(0)
    }
    expect(deps.decodeDem).toHaveBeenCalledTimes(ROOT_KEYS.length)
    expect(deps.loadImageryTexture).toHaveBeenCalledTimes(ROOT_KEYS.length)
    expect(deps.field.size).toBe(ROOT_KEYS.length)
  })

  it('refines by replacement: the parent disappears once its children are ready', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps, { errorTargetPx: 1, maxZoom: ROOT_ZOOM + 1 })
    const camera = cameraAbove(4000)

    engine.update(camera, 1000)
    // unloaded roots already want refinement, so children are queued right behind them
    expect(engine.stats.pendingTiles).toBeGreaterThan(ROOT_KEYS.length)
    await settle()
    engine.update(camera, 1000)
    expect(engine.stats.visibleTiles).toBeGreaterThan(0)

    await settle()
    engine.update(camera, 1000)
    await settle()
    engine.update(camera, 1000)

    const visible = meshesOf(engine).filter((m) => m.visible)
    const childVisible = visible.filter((m) => m.name.startsWith(`${ROOT_ZOOM + 1}/`))
    expect(childVisible.length).toBeGreaterThan(0)
    // every visible child's parent is hidden
    for (const mesh of childVisible) {
      const [z, x, y] = mesh.name.split('/').map(Number)
      const parentName = `${z - 1}/${x >> 1}/${y >> 1}`
      const parent = meshesOf(engine).find((m) => m.name === parentName)
      expect(parent?.visible ?? false).toBe(false)
    }
    // the visible meshes outside the view are shadow casters, not counted as drawn tiles
    const view = viewFrustum(camera)
    const drawn = visible.filter((m) => view.intersectsSphere(m.geometry.boundingSphere!))
    expect(drawn.length).toBeLessThan(visible.length)
    expect(engine.stats.visibleTiles).toBe(drawn.length)
    // the finer imagery level only on the tiles at the deepest zoom: a root draws its own level
    const offsets = new Map((deps.loadImageryTexture as ReturnType<typeof vi.fn>).mock.calls.map(([key, , , options]) => [key.z, options.zoomOffset]))
    expect(offsets.get(ROOT_ZOOM)).toBe(0)
    expect(offsets.get(ROOT_ZOOM + 1)).toBe(1)
    expect(engine.stats.loadedTiles).toBe(meshesOf(engine).length)
  })

  it('gives a tile at the deepest zoom the imagery level the screen shows, finer as the camera comes closer, never coarser', async () => {
    const deps = createFakeDeps()
    const load = deps.loadImageryTexture as ReturnType<typeof vi.fn>
    const offsetsAsked = () => load.mock.calls.map(([, , , options]) => options.zoomOffset as number)
    // the roots are the deepest zoom: the relief stops there, only the imagery goes on
    const engine = engineWith(deps, { maxZoom: ROOT_ZOOM, imageryZoomOffset: 2 })
    const settleView = async (camera: PerspectiveCamera) => {
      for (let i = 0; i < 6; i++) {
        engine.update(camera, 1000)
        await settle()
      }
      engine.update(camera, 1000)
    }
    // from very far, a grid cell is under the error target: the tile's own imagery level
    await settleView(cameraAbove(5_000_000))
    expect(engine.stats.pendingVisibleTiles).toBe(0)
    expect(new Set(offsetsAsked())).toEqual(new Set([0]))
    const first = deps.textures.length

    // close: the view is not final until the finer textures are there, then the old ones are freed
    const near = cameraAbove(20_000)
    engine.update(near, 1000)
    expect(engine.stats.pendingVisibleTiles).toBeGreaterThan(0)
    await settleView(near)
    expect(engine.stats.pendingVisibleTiles).toBe(0)
    expect(Math.max(...offsetsAsked())).toBe(2)
    expect(deps.textures.length).toBeGreaterThan(first)
    expect(deps.disposedTextures.length).toBeGreaterThan(0)
    const drawn = meshesOf(engine).filter((m) => m.visible)
    expect(drawn.some((m) => deps.textures.indexOf((m.material as MeshStandardMaterial).map!) >= first)).toBe(true)

    // far again: nothing is loaded again, the finer textures stay
    const calls = load.mock.calls.length
    await settleView(cameraAbove(5_000_000))
    expect(load.mock.calls.length).toBe(calls)
  })

  it('keeps the texture it has when a finer one fails, and stops waiting for it after the last attempt', async () => {
    const deps = createFakeDeps()
    const load = deps.loadImageryTexture as ReturnType<typeof vi.fn>
    let clock = 0
    const engine = createTerrainEngine(
      makeOptions({ maxZoom: ROOT_ZOOM, imageryZoomOffset: 1 }),
      { ...deps, now: () => clock },
      { maxLoadAttempts: 2, retryDelayMs: 1000 },
    )
    engines.push(engine)
    const far = cameraAbove(5_000_000)
    for (let i = 0; i < 4; i++) {
      engine.update(far, 1000)
      await settle()
    }
    const kept = meshesOf(engine).map((m) => (m.material as MeshStandardMaterial).map)
    load.mockImplementation(async () => {
      throw new Error('imagery down')
    })
    const near = cameraAbove(20_000)
    for (let i = 0; i < 6; i++) {
      engine.update(near, 1000)
      await settle()
      clock += 2000
    }
    engine.update(near, 1000)
    expect(engine.stats.pendingVisibleTiles).toBe(0)
    expect(engine.stats.missingVisibleTiles).toBe(0)
    expect(meshesOf(engine).map((m) => (m.material as MeshStandardMaterial).map)).toEqual(kept)
  })

  it('makes every tile cast and receive shadows, frustum-culled by three', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps)
    engine.update(cameraAbove(600_000), 1000)
    await settle()
    engine.update(cameraAbove(600_000), 1000)
    const meshes = meshesOf(engine)
    expect(meshes.length).toBeGreaterThan(0)
    for (const mesh of meshes) {
      expect(mesh.castShadow).toBe(true)
      expect(mesh.receiveShadow).toBe(true)
      expect(mesh.frustumCulled).toBe(true)
    }
  })

  it('coalesces onChange to once per update and supports unsubscribe', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps)
    const camera = cameraAbove(600_000)
    const cb = vi.fn()
    const off = engine.onChange(cb)

    engine.update(camera, 1000)
    expect(cb).not.toHaveBeenCalled()
    await settle()
    engine.update(camera, 1000)
    expect(cb).toHaveBeenCalledTimes(1)
    engine.update(camera, 1000)
    expect(cb).toHaveBeenCalledTimes(1)

    off()
    engine.setOptions({ exaggeration: 2 })
    engine.update(camera, 1000)
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('retries a tile whose imagery fails, and keeps it grey once every attempt is used', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const deps = createFakeDeps({ failImagery: true })
    let t = 0
    deps.now = () => t
    const engine = engineWith(deps, {}, { retryDelayMs: 1000, maxLoadAttempts: 3 })
    const camera = cameraAbove(600_000)
    engine.update(camera, 1000)
    await settle()
    engine.update(camera, 1000)
    // the first attempt is not kept: no grey tile on screen while the parent (here nothing) could do better
    expect(engine.stats.loadedTiles).toBe(0)
    expect(engine.stats.failedTiles).toBe(ROOT_KEYS.length)
    for (let i = 0; i < 2; i++) {
      t += 1000
      engine.update(camera, 1000)
      await settle()
    }
    t += 1000
    engine.update(camera, 1000)
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
    expect(engine.stats.failedTiles).toBe(0)
    expect(deps.loadImageryTexture).toHaveBeenCalledTimes(3 * ROOT_KEYS.length)
    for (const mesh of meshesOf(engine)) {
      const material = mesh.material as MeshStandardMaterial
      expect(material.map).toBeNull()
      expect(material.color.getHex()).toBe(NO_IMAGERY_COLOR)
    }
  })

  it('marks a tile failed when the DEM fails, retries after the delay, then gives up', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const badUrl = `https://dem.test/${ROOT_KEYS[0].z}/${ROOT_KEYS[0].x}/${ROOT_KEYS[0].y}.png`
    const deps = createFakeDeps({ failDem: (url) => url === badUrl })
    let t = 0
    deps.now = () => t
    const engine = engineWith(deps, {}, { retryDelayMs: 3000, maxLoadAttempts: 2 })
    const camera = cameraAbove(600_000)
    const badFetches = () => deps.fetched.filter((u) => u === badUrl).length
    // one update per second
    const tick = () => {
      t += 1000
      engine.update(camera, 1000)
    }

    engine.update(camera, 1000) // 0 s: first attempt
    await settle() // fails at 0 s -> retry allowed from 3 s
    tick() // 1 s
    expect(engine.stats.failedTiles).toBe(1)
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length - 1)
    expect(badFetches()).toBe(1)
    // The texture fetched alongside the failed DEM is released, not attached to a mesh, and the
    // imagery request of that node is cancelled (shared signal) while the others keep theirs.
    expect(deps.disposedTextures).toHaveLength(1)
    expect(meshesOf(engine).some((m) => (m.material as MeshStandardMaterial).map === deps.disposedTextures[0])).toBe(false)
    const badIndex = deps.fetched.indexOf(badUrl)
    expect(deps.signals[badIndex].aborted).toBe(true)
    expect(deps.signals.filter((s) => s.aborted)).toHaveLength(1)

    tick() // 2 s: retry time not reached yet
    expect(badFetches()).toBe(1)
    tick() // 3 s: second attempt
    expect(badFetches()).toBe(2)
    expect(engine.stats.pendingTiles).toBe(1)
    // the view (the export) does not wait for a retry, fetched after every first attempt and prefetch
    expect(engine.stats.pendingVisibleTiles).toBe(0)
    const ranks = vi
      .mocked(deps.fetcher.fetchBitmap)
      .mock.calls.filter(([url]) => url === badUrl)
      .map(([, o]) => o?.priority ?? 0)
    expect(ranks[0]).toBeLessThan(1_000_000)
    expect(ranks[1]).toBeGreaterThanOrEqual(2_000_000)
    await settle()
    for (let i = 0; i < 8; i++) tick()
    // two attempts allowed: no third request, the tile stays failed
    expect(badFetches()).toBe(2)
    expect(engine.stats.failedTiles).toBe(1)
    expect(engine.stats.pendingTiles).toBe(0)
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it('treats an HTTP 4xx on the DEM as "no data": a leaf that is never retried nor counted as failed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const badUrl = `https://dem.test/${ROOT_KEYS[0].z}/${ROOT_KEYS[0].x}/${ROOT_KEYS[0].y}.png`
    const deps = createFakeDeps({ failDem: (url) => url === badUrl, demError: (url) => new TileFetchError(url, 404) })
    let t = 0
    deps.now = () => t
    const engine = engineWith(deps, {}, { retryDelayMs: 2000, maxLoadAttempts: 3 })
    const camera = cameraAbove(600_000)
    const badFetches = () => deps.fetched.filter((u) => u === badUrl).length

    engine.update(camera, 1000)
    await settle()
    for (let i = 0; i < 12; i++) {
      t += 1000 // well past every retry delay
      engine.update(camera, 1000)
    }
    expect(badFetches()).toBe(1)
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length - 1)
    expect(engine.stats.failedTiles).toBe(0)
    expect(engine.stats.pendingTiles).toBe(0)
    expect(deps.disposedTextures).toHaveLength(1) // the orphan imagery of the no-data tile is released
    expect(warn).not.toHaveBeenCalled()
  })

  it('fails the tile (and frees its load slot) when the geometry cannot be built from the grid', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const deps = createFakeDeps()
    let corrupt = true
    const goodGrid = (): HeightGrid => ({ width: 4, height: 4, data: new Float32Array(16) })
    deps.decodeDem = vi.fn((): HeightGrid => {
      if (!corrupt) return goodGrid()
      corrupt = false
      return { width: 4, height: 4, data: undefined as unknown as Float32Array } // crashes the sampler
    })
    let t = 0
    deps.now = () => t
    const engine = engineWith(deps, {}, { retryDelayMs: 4000, maxConcurrentLoads: ROOT_KEYS.length })
    const camera = cameraAbove(600_000)

    engine.update(camera, 1000) // 0 s
    await settle()
    t = 1000
    engine.update(camera, 1000)
    expect(engine.stats.failedTiles).toBe(1)
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length - 1)
    expect(engine.stats.pendingTiles).toBe(0) // not stuck in 'loading'
    expect(deps.disposedTextures).toHaveLength(1) // the orphan texture of the failed node
    expect(warn).toHaveBeenCalledTimes(1)

    // Retry after the delay: the next decode is fine and the tile recovers.
    engine.update(camera, 1000) // any number of updates before the delay: no retry
    expect(engine.stats.pendingTiles).toBe(0)
    t = 4000 // retry at 4 s
    engine.update(camera, 1000)
    expect(engine.stats.pendingTiles).toBe(1)
    await settle()
    engine.update(camera, 1000)
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
    expect(engine.stats.failedTiles).toBe(0)
    expect(engine.stats.pendingTiles).toBe(0)
  })

  it('rebuilds loaded geometries lazily when the exaggeration changes', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps, {}, { rebuildsPerFrame: 2 })
    const camera = cameraAbove(600_000)
    engine.update(camera, 1000)
    await settle()
    engine.update(camera, 1000)
    const before = meshesOf(engine).map((m) => m.geometry)
    const disposeSpies = before.map((g) => vi.spyOn(g, 'dispose'))
    const cb = vi.fn()
    engine.onChange(cb)

    engine.setOptions({ exaggeration: 2 })
    expect(cb).not.toHaveBeenCalled()
    const frames = Math.ceil(ROOT_KEYS.length / 2)
    for (let i = 0; i < frames; i++) engine.update(camera, 1000)

    const after = meshesOf(engine).map((m) => m.geometry)
    expect(after).toHaveLength(before.length)
    for (let i = 0; i < before.length; i++) {
      expect(after[i]).not.toBe(before[i])
      expect(disposeSpies[i]).toHaveBeenCalledTimes(1)
    }
    expect(cb).toHaveBeenCalled()
    expect(cb.mock.calls.length).toBeLessThanOrEqual(frames)
    // all geometries are rebuilt within the budget: 2 per frame
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
  })

  it('rebuilds the meshes in a worker after an exaggeration change, and meshes them itself where it cannot', async () => {
    const camera = cameraAbove(600_000)
    const run = async (buildMesh: EngineDeps['buildMesh']) => {
      const deps = createFakeDeps()
      deps.buildMesh = buildMesh
      const engine = engineWith(deps, {}, { rebuildsPerFrame: 1 })
      engine.update(camera, 1000)
      await settle()
      engine.update(camera, 1000)
      engine.setOptions({ exaggeration: 2 })
      for (let i = 0; i < 3; i++) {
        engine.update(camera, 1000)
        await settle()
      }
      for (let i = 0; i < ROOT_KEYS.length + 2; i++) engine.update(camera, 1000)
      return engine
    }
    const worker = vi.fn(async (job: MeshJob) => runMeshJob(job))
    const viaWorker = await run(worker)
    // every tile went to the worker at once (not one per frame), and none is left dirty
    expect(worker).toHaveBeenCalledTimes(ROOT_KEYS.length)
    expect(worker.mock.calls[0][0].geometry.exaggeration).toBe(2)
    const none = await run(async () => undefined)
    for (const mesh of meshesOf(viaWorker)) {
      const same = meshesOf(none).find((m) => m.name === mesh.name)!
      expect(mesh.geometry.getAttribute('position').array).toEqual(same.geometry.getAttribute('position').array)
    }
  })

  describe('tiles built by a worker', () => {
    /** What `tileWorker` gives back: the same functions, run here. */
    const inProcess = vi.fn(async (job: TileJob): Promise<TileResult> => {
      const grid: HeightGrid = { width: 4, height: 4, data: new Float32Array(16).fill(321) }
      return { grid, mesh: buildTileMesh(job.key, grid, createLocalFrame(job.origin.lon, job.origin.lat), job.geometry) }
    })

    it('uses the grid and the mesh it sends back, without decoding on the main thread', async () => {
      const deps = createFakeDeps()
      deps.buildTile = inProcess
      const engine = engineWith(deps)
      const camera = cameraAbove(600_000)
      engine.update(camera, 1000)
      await settle()
      engine.update(camera, 1000)

      expect(deps.decodeDem).not.toHaveBeenCalled()
      expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
      expect(deps.field.size).toBe(ROOT_KEYS.length)
      expect(inProcess.mock.calls[0][0].origin).toEqual(FRAME.origin)
      const mesh = meshesOf(engine)[0]
      expect(mesh.geometry.getAttribute('normal').count).toBe(mesh.geometry.getAttribute('position').count)
      expect(mesh.geometry.boundingSphere).not.toBeNull()
    })

    it('decodes on the main thread when the worker cannot', async () => {
      const deps = createFakeDeps()
      deps.buildTile = vi.fn(async () => undefined)
      const engine = engineWith(deps)
      const camera = cameraAbove(600_000)
      engine.update(camera, 1000)
      await settle()
      engine.update(camera, 1000)

      expect(deps.decodeDem).toHaveBeenCalledTimes(ROOT_KEYS.length)
      expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
    })

    it('builds the mesh again when the exaggeration changed while the tile was in the worker', async () => {
      const deps = createFakeDeps()
      const jobs: TileJob[] = []
      const answers: Array<() => void> = []
      deps.buildTile = vi.fn(
        (job) =>
          new Promise<TileResult>((resolve) => {
            jobs.push(job)
            answers.push(() => resolve(inProcess(job)))
          }),
      )
      const engine = engineWith(deps)
      const camera = cameraAbove(600_000)
      engine.update(camera, 1000)
      await settle()
      expect(jobs).toHaveLength(ROOT_KEYS.length)
      engine.setOptions({ exaggeration: 3 })
      answers.forEach((answer) => answer())
      await settle()
      engine.update(camera, 1000)

      expect(jobs[0].geometry.exaggeration).toBe(1)
      expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
      // the same tiles as an engine that had 3 from the start
      const direct = createFakeDeps()
      vi.mocked(direct.decodeDem).mockImplementation(() => ({ width: 4, height: 4, data: new Float32Array(16).fill(321) }))
      const reference = engineWith(direct, { exaggeration: 3 })
      reference.update(camera, 1000)
      await settle()
      reference.update(camera, 1000)
      const expected = new Map(meshesOf(reference).map((m) => [m.name, m.geometry.getAttribute('position').array]))
      expect(expected.size).toBe(ROOT_KEYS.length)
      for (const mesh of meshesOf(engine)) expect(mesh.geometry.getAttribute('position').array).toEqual(expected.get(mesh.name))
    })
  })

  it('rebuilds everything from the new sources when the terrain source changes', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps)
    const camera = cameraAbove(600_000)
    engine.update(camera, 1000)
    await settle()
    engine.update(camera, 1000)
    const oldMeshes = meshesOf(engine)
    const oldTextures = deps.textures.slice()
    const textureDispose = oldTextures.map((t) => vi.spyOn(t, 'dispose'))

    engine.setOptions({ terrain: TERRAIN_B })
    expect(engine.group.children).toHaveLength(0)
    expect(deps.heightField.clear).toHaveBeenCalled()
    for (const spy of textureDispose) expect(spy).toHaveBeenCalled()
    // stats reflect the empty tree right away, not only after the next update()
    expect(engine.stats).toEqual({
      visibleTiles: 0,
      loadedTiles: 0,
      pendingTiles: 0,
      failedTiles: 0,
      pendingVisibleTiles: 0,
      missingVisibleTiles: 0,
      lodFactor: 1,
    })

    engine.update(camera, 1000)
    expect(engine.stats.loadedTiles).toBe(0)
    expect(deps.fetched.some((u) => u.startsWith('https://dem-b.test/'))).toBe(true)
    await settle()
    engine.update(camera, 1000)
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
    const newMeshes = meshesOf(engine)
    expect(newMeshes).toHaveLength(ROOT_KEYS.length)
    for (const mesh of newMeshes) expect(oldMeshes).not.toContain(mesh)
  })

  it('decodes again with the cleaning chosen when it changes, and only then', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps)
    const camera = cameraAbove(600_000)
    engine.update(camera, 1000)
    await settle()
    expect(deps.decodeDem).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), { enabled: false, seaToZero: false }, expect.any(Number))

    // `seaToZero` means nothing while the cleaning is off: nothing to rebuild
    engine.setOptions({ demClean: { enabled: false, seaToZero: true } })
    expect(deps.heightField.clear).not.toHaveBeenCalled()

    engine.setOptions({ demClean: { enabled: true, seaToZero: false } })
    expect(engine.group.children).toHaveLength(0)
    expect(deps.heightField.clear).toHaveBeenCalled()
    engine.update(camera, 1000)
    await settle()
    expect(deps.decodeDem).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), { enabled: true, seaToZero: false }, expect.any(Number))
  })

  it('does not refetch when an unrelated option changes', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps)
    const camera = cameraAbove(600_000)
    engine.update(camera, 1000)
    await settle()
    engine.update(camera, 1000)
    const fetchCount = deps.fetched.length
    engine.setOptions({ errorTargetPx: 5 })
    engine.update(camera, 1000)
    expect(deps.fetched).toHaveLength(fetchCount)
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
  })

  it('unloads nodes that are no longer visited and keeps their ancestors', async () => {
    const deps = createFakeDeps()
    let t = 0
    deps.now = () => t
    // errorTargetPx 8: the 4 km camera refines (it sits inside the root spheres), the 600 km one does not
    const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 1 }, { unloadAfterMs: 3000, sweepEveryFrames: 1 })
    const near = cameraAbove(4000)
    for (let i = 0; i < 4; i++) {
      engine.update(near, 1000)
      await settle()
    }
    engine.update(near, 1000)
    const childMeshes = meshesOf(engine).filter((m) => m.name.startsWith(`${ROOT_ZOOM + 1}/`))
    expect(childMeshes.length).toBeGreaterThan(0)
    const loadedBefore = engine.stats.loadedTiles

    // Move far away: children are no longer refined, so they stop being visited.
    const far = cameraAbove(600_000)
    const cb = vi.fn()
    engine.onChange(cb)
    for (let i = 0; i < 6; i++) {
      engine.update(far, 1000)
      await settle() // a root that was never on screen while zoomed in loads now
    }
    // the delay is a time, not a number of updates (the export's tile waits update every 16 ms)
    for (const mesh of childMeshes) expect(engine.group.children).toContain(mesh)
    t = 3001
    engine.update(far, 1000)

    const remaining = meshesOf(engine)
    expect(remaining.every((m) => m.name.startsWith(`${ROOT_ZOOM}/`))).toBe(true)
    expect(remaining).toHaveLength(ROOT_KEYS.length)
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
    expect(engine.stats.loadedTiles).toBeLessThan(loadedBefore)
    expect(cb).toHaveBeenCalled()
    for (const mesh of childMeshes) expect(engine.group.children).not.toContain(mesh)
  })

  it('keeps the tiles of a prefetch for prefetchKeepMs, longer than the unload delay of the view', async () => {
    const deps = createFakeDeps()
    let t = 0
    deps.now = () => t
    const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 1 }, { unloadAfterMs: 1000, prefetchKeepMs: 10_000, sweepEveryFrames: 1 })
    const far = cameraAbove(600_000)
    engine.update(far, 1000)
    await settle()
    expect(engine.prefetch?.(cameraAbove(4000), 1000)).toBeGreaterThan(0)
    await settle()
    const prefetched = meshesOf(engine).filter((m) => m.name.startsWith(`${ROOT_ZOOM + 1}/`))
    expect(prefetched.length).toBeGreaterThan(0)

    t = 5000 // a frame of the export still waiting for its own tiles
    engine.update(far, 1000)
    for (const mesh of prefetched) expect(engine.group.children).toContain(mesh)
    t = 10_001
    engine.update(far, 1000)
    for (const mesh of prefetched) expect(engine.group.children).not.toContain(mesh)
  })

  it('aborts in-flight loads and ignores their late results on dispose', async () => {
    const deps = createFakeDeps({ deferDem: true })
    const engine = engineWith(deps)
    const camera = cameraAbove(600_000)
    engine.update(camera, 1000)
    expect(deps.signals.length).toBe(ROOT_KEYS.length)
    expect(engine.stats.pendingTiles).toBe(ROOT_KEYS.length)

    engine.dispose()
    for (const signal of deps.signals) expect(signal.aborted).toBe(true)
    deps.release()
    await settle()

    expect(engine.group.children).toHaveLength(0)
    expect(engine.stats).toEqual({
      visibleTiles: 0,
      loadedTiles: 0,
      pendingTiles: 0,
      failedTiles: 0,
      pendingVisibleTiles: 0,
      missingVisibleTiles: 0,
      lodFactor: 1,
    })
    expect(deps.heightField.clear).toHaveBeenCalled()
    // the injected fetcher is not owned by the engine
    expect(deps.fetcher.clear).not.toHaveBeenCalled()
    // update after dispose is a no-op
    engine.update(camera, 1000)
    expect(engine.group.children).toHaveLength(0)
  })

  it('frees geometries, textures and materials on dispose', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps)
    const camera = cameraAbove(600_000)
    engine.update(camera, 1000)
    await settle()
    engine.update(camera, 1000)
    const meshes = meshesOf(engine)
    const geometrySpies = meshes.map((m) => vi.spyOn(m.geometry, 'dispose'))
    const materialSpies = meshes.map((m) => vi.spyOn(m.material as MeshStandardMaterial, 'dispose'))
    const textureSpies = deps.textures.map((t) => vi.spyOn(t, 'dispose'))

    engine.dispose()

    for (const spy of [...geometrySpies, ...materialSpies, ...textureSpies]) expect(spy).toHaveBeenCalledTimes(1)
    expect(engine.group.children).toHaveLength(0)
    expect(deps.field.size).toBe(0)
  })

  it('samples the drawn tile (true-scale heights), not the grids cached in the height field', async () => {
    const deps = createFakeDeps()
    vi.mocked(deps.decodeDem).mockImplementation(() => ({ width: 4, height: 4, data: new Float32Array(16).fill(1234) }))
    const engine = engineWith(deps, { exaggeration: 2.5 })
    expect(engine.sampleHeight(6.9, 45.9)).toBeUndefined()
    const camera = cameraAbove(600_000)
    engine.update(camera, 1000)
    await settle()
    // the fake height field answers lon + lat: a finer or older grid than the tile on screen
    expect(engine.sampleHeight(6.9, 45.9)).toBeCloseTo(1234, 3)
    engine.update(camera, 1000)
    expect(engine.sampleHeight(6.9, 45.9)).toBeCloseTo(1234, 3)
    // the height field still answers where no tile is loaded (tree rebuilt for new imagery)
    engine.setOptions({ imageryZoomOffset: 2 })
    expect(engine.sampleHeight(6.9, 45.9)).toBeCloseTo(6.9 + 45.9, 9)
  })

  it('samples the same heights, and lines of sight over them, as the first version did (hot path of the labels)', async () => {
    const hill = (lon: number, lat: number) => 2200 + 1200 * Math.sin(lon * 90) * Math.cos(lat * 120) + 400 * Math.sin(lon * 700 + lat * 500)
    const deps = createFakeDeps()
    vi.mocked(deps.fetcher.fetchBitmap).mockImplementation(async (url: string) => {
      const [z, x, y] = new URL(url).pathname.slice(1).replace('.png', '').split('/').map(Number)
      return { width: 4, height: 4, key: { z, x, y }, close() {} } as unknown as ImageBitmap
    })
    vi.mocked(deps.decodeDem).mockImplementation((bitmap) => {
      const key = (bitmap as unknown as { key: TileKey }).key
      const n = 128
      const data = new Float32Array(n * n)
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const p = { lon: tileXToLon(key.x + (i + 0.5) / n, key.z), lat: tileYToLat(key.y + (j + 0.5) / n, key.z) }
          data[j * n + i] = hill(p.lon, p.lat)
        }
      }
      return { width: n, height: n, data }
    })
    const engine = engineWith(deps, { maxZoom: 13 })
    const camera = new PerspectiveCamera(50, 16 / 9, 5, 5e6)
    camera.position.set(-9000, 3500, 9000)
    camera.lookAt(new Vector3(0, 1500, 0))
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    for (let i = 0; i < 40; i++) {
      engine.update(camera, 1000)
      await settle()
    }
    // inside the tiles drawn, and (last two) outside the area: the height field's answer (the fake one: lon + lat)
    const points: Array<[number, number]> = [
      [6.9, 45.9],
      [6.75, 45.8],
      [7.05, 46.0],
      [6.61, 45.71],
      [7.19, 46.09],
      [6.9123, 45.8777],
    ]
    points.forEach(([lon, lat], i) => expect(engine.sampleHeight(lon, lat)).toBeCloseTo(GOLDEN_HEIGHTS[i], 9))
    expect(engine.sampleHeight(7.5, 46.5)).toBeCloseTo(7.5 + 46.5, 9)
    // lines of sight: cameras 4 to 12 km up, to labels 60 m over the relief
    const clearanceAt = reliefClearance(engine, FRAME, 1)!
    const clearances = [
      [
        [-9000, 5200, 9000],
        [6.9, 45.9],
      ],
      [
        [-6000, 6500, 6000],
        [6.75, 45.8],
      ],
      [
        [-2000, 9000, 3000],
        [7.05, 46.0],
      ],
      [
        [5000, 7000, -2000],
        [6.9123, 45.8777],
      ],
      [
        [-9000, 4400, 9000],
        [6.7, 45.85],
      ],
      [
        [-9000, 12000, 9000],
        [6.9, 45.9],
      ],
      [
        [-3000, 8000, 4000],
        [6.95, 45.92],
      ],
      [
        [-9000, 6000, 8000],
        [6.82, 45.86],
      ],
    ].map(([from, [lon, lat]]) =>
      lineOfSightClearance(new Vector3(...(from as [number, number, number])), FRAME.toLocal(lon, lat, hill(lon, lat) + 60), clearanceAt),
    )
    clearances.forEach((clearance, i) => expect(clearance).toBeCloseTo(GOLDEN_CLEARANCES[i], 6))
  })

  it('reports a change when the drawn tiles change without any load', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 1 })
    const near = cameraAbove(4000)
    for (let i = 0; i < 4; i++) {
      engine.update(near, 1000)
      await settle()
    }
    engine.update(near, 1000)
    const cb = vi.fn()
    engine.onChange(cb)
    // back up: the roots are drawn again instead of their loaded children
    engine.update(cameraAbove(600_000), 1000)
    expect(cb).toHaveBeenCalledTimes(1)
    engine.update(cameraAbove(600_000), 1000)
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('prunes the height field cache to the configured number of grids', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps, { terrain: { ...TERRAIN, tileSize: 256 }, segments: 256 }, { heightCacheEntries: 2 })
    const camera = cameraAbove(600_000)
    engine.update(camera, 1000)
    await settle()
    expect(deps.heightField.prune).toHaveBeenCalledWith(2)
    expect(deps.field.size).toBe(2)
  })

  it('counts the height cache budget in 256 px grid equivalents: a 512 px tile cut for 16-cell meshes keeps 16 px grids', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps, { terrain: { ...TERRAIN, tileSize: 512 } }, { heightCacheEntries: 8 })
    engine.update(cameraAbove(600_000), 1000)
    await settle()
    expect(deps.heightField.prune).toHaveBeenCalledWith(8 * 256)
  })

  it('skips imagery requests for tiles outside the imagery coverage', async () => {
    const deps = createFakeDeps()
    const elsewhere: ImagerySource = { ...IMAGERY, coverage: { west: -10, south: 30, east: -5, north: 35 } }
    const engine = engineWith(deps, { imagery: elsewhere })
    const camera = cameraAbove(600_000)
    engine.update(camera, 1000)
    await settle()
    engine.update(camera, 1000)
    expect(deps.loadImageryTexture).not.toHaveBeenCalled()
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
  })
})

// ---------------------------------------------------------------------------
// Tile budget (phone export)
// ---------------------------------------------------------------------------

/** Settle the loads of the fake deps (a few promise hops, no timer): the simulations run thousands of updates. */
async function flush(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

/** Camera `heightM` above (x, z) in the local frame, looking straight down. */
function cameraAt(x: number, z: number, heightM: number): PerspectiveCamera {
  const camera = new PerspectiveCamera(50, 1, 1, 5e6)
  camera.position.set(x, heightM, z)
  camera.up.set(0, 0, -1)
  camera.lookAt(new Vector3(x, 0, z))
  camera.updateProjectionMatrix()
  return camera
}

describe('tile budget', () => {
  const names = (engine: { group: { children: unknown[] } }, onlyVisible = false) =>
    new Set(
      meshesOf(engine)
        .filter((m) => !onlyVisible || m.visible)
        .map((m) => m.name),
    )

  /** Three views side by side, each settled; returns what was loaded and drawn after each, and the engine. */
  async function threeViews(tuning: Partial<EngineTuning>) {
    const engine = engineWith(createFakeDeps(), { maxZoom: ROOT_ZOOM + 2 }, { unloadAfterMs: 1e9, ...tuning })
    const loaded: Array<Set<string>> = []
    const drawn: Array<Set<string>> = []
    for (const x of [-8000, 0, 8000]) {
      const camera = cameraAt(x, 0, 3000)
      for (let i = 0; i < 4; i++) {
        engine.update(camera, 1000)
        await flush()
      }
      loaded.push(names(engine))
      drawn.push(names(engine, true))
    }
    return { engine, loaded, drawn }
  }

  it('evicts, past the cap, the least recently visited tiles first and never those of the current view', async () => {
    const free = await threeViews({})
    const cap = free.engine.stats.loadedTiles - 2
    const capped = await threeViews({ maxResidentTiles: cap })

    expect(capped.engine.stats.loadedTiles).toBe(cap)
    // what the last view draws (tiles and shadow casters) is what it drew without a cap
    expect(capped.drawn[2]).toEqual(free.drawn[2])
    // the two tiles that went were last visited by the first view, not the second one's
    const evicted = [...free.loaded[2]].filter((name) => !capped.loaded[2].has(name))
    expect(evicted).toHaveLength(2)
    const [first, second, third] = free.drawn
    for (const name of evicted) {
      expect(first.has(name) && !second.has(name) && !third.has(name)).toBe(true)
    }
  })

  it('past the texture budget, unloads the tiles no frame draws, never those of the current view (a computer)', async () => {
    const TEXTURE_BYTES = (512 * 512 * 4 * 4) / 3
    const views = async (tuning: Partial<EngineTuning>) => {
      const deps = createFakeDeps()
      deps.loadImageryTexture = vi.fn(async () => new Texture({ width: 512, height: 512 } as unknown as HTMLCanvasElement))
      const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 2 }, { unloadAfterMs: 1e9, ...tuning })
      let drawn = new Set<string>()
      for (const x of [-8000, 0, 8000]) {
        const camera = cameraAt(x, 0, 3000)
        for (let i = 0; i < 4; i++) {
          engine.update(camera, 1000)
          await flush()
        }
        drawn = names(engine, true)
      }
      return { engine, drawn, loaded: names(engine) }
    }
    const free = await views({})
    const budget = (free.drawn.size + 2) * TEXTURE_BYTES
    const bounded = await views({ textureBudgetBytes: budget })
    expect(bounded.drawn).toEqual(free.drawn)
    expect(bounded.loaded.size).toBeLessThan(free.loaded.size)
    expect(bounded.engine.stats.loadedTiles * TEXTURE_BYTES).toBeLessThanOrEqual(budget + ROOT_KEYS.length * TEXTURE_BYTES)
  })

  it('an export makes room for a coming frame from what the rendered frames left behind, then from frames farther ahead, never from a nearer one', async () => {
    const TEXTURE_BYTES = (512 * 512 * 4 * 4) / 3
    const retention = (frame: number) => ({ frame, keepFrames: 1000, prefetchKeepFrames: 1000 })
    // frame 0 over the west; then the film is at frame 10 over the middle and looks ahead at frame 12 (near east) and 40 (far east)
    const film = async (textureBudgetBytes: number, farFirst: boolean) => {
      const deps = createFakeDeps()
      deps.loadImageryTexture = vi.fn(async () => new Texture({ width: 512, height: 512 } as unknown as HTMLCanvasElement))
      const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 2 }, { unloadAfterMs: 1e9, textureBudgetBytes })
      const settleAll = async (run: () => void) => {
        for (let i = 0; i < 5; i++) {
          run()
          await flush()
        }
      }
      engine.setRetention?.(retention(0))
      await settleAll(() => engine.update(cameraAt(-16_000, 0, 3000), 1000))
      const behind = names(engine)
      engine.setRetention?.(retention(10))
      const view = cameraAt(0, 0, 3000)
      await settleAll(() => engine.update(view, 1000))
      const afterView = names(engine)
      const current = names(engine, true)
      const near = () => engine.prefetch?.(cameraAt(8000, 0, 3000), 1000, 12)
      const far = () => engine.prefetch?.(cameraAt(16_000, 0, 3000), 1000, 40)
      await settleAll(farFirst ? far : near)
      const afterFirst = names(engine)
      await settleAll(farFirst ? near : far)
      engine.update(view, 1000)
      return { behind, afterView, current, afterFirst, loaded: names(engine), drawn: names(engine, true) }
    }
    const free = await film(Infinity, false)
    const soon = [...free.afterFirst].filter((n) => !free.afterView.has(n))
    const late = [...free.loaded].filter((n) => !free.afterFirst.has(n))
    const left = [...free.behind].filter((n) => !free.current.has(n))
    expect(soon.length).toBeGreaterThan(0)
    expect(late.length).toBeGreaterThan(0)
    expect(left.length).toBeGreaterThan(0)

    // the look-ahead stops loading past 80 % of the budget: here just under what the film loads in all
    const budget = ((free.loaded.size - 2) * TEXTURE_BYTES) / 0.8
    const bounded = await film(budget, true)
    expect(bounded.drawn).toEqual(free.drawn)
    for (const name of soon) expect(bounded.loaded.has(name)).toBe(true)
    const gone = [...free.loaded].filter((n) => !bounded.loaded.has(n))
    expect(gone.length).toBeGreaterThan(0)
    // what went was left behind by frame 0; a tile of frame 40 only once nothing left behind remains
    const goneLate = gone.filter((n) => late.includes(n))
    if (goneLate.length > 0) expect(left.filter((n) => bounded.loaded.has(n) && !n.startsWith(`${ROOT_ZOOM}/`))).toEqual([])
    expect(gone.every((n) => left.includes(n) || late.includes(n))).toBe(true)
  })

  it('keeps nothing but the current view and the roots with a cap of zero', async () => {
    const free = await threeViews({})
    const { engine, drawn, loaded } = await threeViews({ maxResidentTiles: 0 })
    expect(drawn[2]).toEqual(free.drawn[2])
    expect(loaded[2].size).toBeLessThan(free.loaded[2].size)
    expect(engine.stats.loadedTiles).toBeGreaterThanOrEqual(ROOT_KEYS.length)
  })

  it('starts no prefetch past the cap', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 4 }, { maxResidentTiles: ROOT_KEYS.length })
    const high = cameraAbove(600_000)
    engine.update(high, 1000)
    await settle()
    engine.update(high, 1000)
    expect(engine.stats.loadedTiles).toBe(ROOT_KEYS.length)
    expect(engine.prefetch?.(cameraAbove(4000), 1000)).toBe(0)
  })

  it('counts the retention in film frames, not wall time, until it is switched off', async () => {
    const deps = createFakeDeps()
    let t = 0
    deps.now = () => t
    const engine = engineWith(deps, { maxZoom: ROOT_ZOOM + 1 }, { unloadAfterMs: 1000, sweepEveryFrames: 1 })
    const retention = (frame: number) => ({ frame, keepFrames: 3, prefetchKeepFrames: 10 })
    const near = cameraAbove(4000)
    const far = cameraAbove(600_000)
    const view = async (camera: PerspectiveCamera) => {
      for (let i = 0; i < 4; i++) {
        engine.update(camera, 1000)
        await settle()
      }
      engine.update(camera, 1000)
      return engine.stats.loadedTiles
    }

    engine.setRetention?.(retention(0))
    const withChildren = await view(near)
    expect(withChildren).toBeGreaterThan(ROOT_KEYS.length)

    t = 600_000 // a long tile wait: the film did not move
    engine.setRetention?.(retention(2))
    engine.update(far, 1000)
    expect(engine.stats.loadedTiles).toBe(withChildren)
    engine.setRetention?.(retention(4)) // 0 + 3 frames are behind
    engine.update(far, 1000)
    expect(engine.stats.loadedTiles).toBeLessThan(withChildren)

    // back to wall time: the delay of the view applies again
    engine.setRetention?.(null)
    const again = await view(near)
    expect(again).toBeGreaterThan(ROOT_KEYS.length)
    t += 500
    engine.update(far, 1000)
    expect(engine.stats.loadedTiles).toBe(again)
    t += 1500
    engine.update(far, 1000)
    expect(engine.stats.loadedTiles).toBeLessThan(again)
  })

  it('releases the 2D canvas of an imagery texture with the tile', async () => {
    const deps = createFakeDeps()
    const canvas = { width: 512, height: 512, getContext: () => null }
    deps.loadImageryTexture = vi.fn(async () => {
      const texture = new Texture()
      texture.image = canvas
      return texture
    })
    const engine = engineWith(deps)
    engine.update(cameraAbove(600_000), 1000)
    await settle()
    expect(canvas.width).toBe(512)
    engine.dispose()
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
  })

  describe('after a lost WebGL context', () => {
    type Deps = ReturnType<typeof createFakeDeps>
    /** a texture the way the imagery loader leaves it once uploaded: no canvas, flagged as released */
    function texture(deps: Deps, released: boolean, incomplete = false): Texture {
      const tex = new Texture()
      tex.addEventListener('dispose', () => deps.disposedTextures.push(tex))
      deps.textures.push(tex)
      if (released) tex.userData.released = true
      if (incomplete) tex.userData.incomplete = true
      return tex
    }
    /** the engine keeps the loader it was made with: the tests change what it answers */
    let answer: () => Promise<Texture>
    const callsOf = (deps: Deps) => (deps.loadImageryTexture as ReturnType<typeof vi.fn>).mock.calls.length
    const mapOf = (mesh: Mesh) => (mesh.material as MeshStandardMaterial).map
    const colorOf = (mesh: Mesh) => (mesh.material as MeshStandardMaterial).color.getHex()

    async function loadedEngine(deps: Deps) {
      deps.loadImageryTexture = vi.fn(() => answer())
      const engine = engineWith(deps)
      engine.update(cameraAbove(600_000), 1000)
      await settle()
      const meshes = meshesOf(engine)
      expect(meshes.length).toBeGreaterThan(0)
      return { engine, meshes }
    }

    it('draws a released tile again: grey and missing meanwhile, then the new texture, the old one disposed', async () => {
      const deps = createFakeDeps()
      answer = async () => texture(deps, true)
      const { engine, meshes } = await loadedEngine(deps)
      const before = meshes.map(mapOf)
      const loads = callsOf(deps)

      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      answer = async () => {
        await gate
        return texture(deps, false)
      }
      restoreEngineImagery(engine)
      for (const mesh of meshes) {
        expect(mapOf(mesh)).toBeNull()
        expect(colorOf(mesh)).toBe(NO_IMAGERY_COLOR)
      }
      engine.update(cameraAbove(600_000), 1000)
      expect(engine.stats.missingVisibleTiles).toBeGreaterThan(0)

      release()
      await settle()
      expect(callsOf(deps)).toBe(loads + meshes.length)
      meshes.forEach((mesh, i) => {
        expect(mapOf(mesh)).not.toBeNull()
        expect(mapOf(mesh)).not.toBe(before[i])
        expect(colorOf(mesh)).toBe(0xffffff)
        expect(deps.disposedTextures).toContain(before[i])
      })
      engine.update(cameraAbove(600_000), 1000)
      expect(engine.stats.missingVisibleTiles).toBe(0)
    })

    it('leaves a tile whose canvas is alive alone', async () => {
      const deps = createFakeDeps()
      answer = async () => texture(deps, false)
      const { engine, meshes } = await loadedEngine(deps)
      const before = meshes.map(mapOf)
      const loads = callsOf(deps)
      restoreEngineImagery(engine)
      await settle()
      expect(callsOf(deps)).toBe(loads)
      meshes.forEach((mesh, i) => expect(mapOf(mesh)).toBe(before[i]))
    })

    it('keeps a tile grey when the redraw fails, and tries again at the next restore', async () => {
      const deps = createFakeDeps()
      answer = async () => texture(deps, true)
      const { engine, meshes } = await loadedEngine(deps)
      answer = async () => {
        throw new Error('offline')
      }
      restoreEngineImagery(engine)
      await settle()
      for (const mesh of meshes) {
        expect(mapOf(mesh)).toBeNull()
        expect(colorOf(mesh)).toBe(NO_IMAGERY_COLOR)
      }
      answer = async () => texture(deps, false)
      restoreEngineImagery(engine)
      await settle()
      for (const mesh of meshes) expect(mapOf(mesh)).not.toBeNull()
    })

    it('drops a redraw that arrives after the engine is disposed, and frees its texture', async () => {
      const deps = createFakeDeps()
      answer = async () => texture(deps, true)
      const { engine } = await loadedEngine(deps)
      const late = texture(deps, false)
      answer = async () => late
      restoreEngineImagery(engine)
      engine.dispose()
      await settle()
      expect(deps.disposedTextures).toContain(late)
    })

    it('is a no-op for no engine', () => {
      expect(() => restoreEngineImagery(null)).not.toThrow()
    })
  })

  describe('simulated export: a camera flies along a line, prefetching every 5 frames', () => {
    const AREA_WIDE: LonLatBounds = { west: 5.9, south: 45.3, east: 7.9, north: 46.5 }
    const FRAMES = 900

    /** Resident tiles after every frame of a film flown at `frameMs` per frame (the injected clock). */
    async function fly(tuning: Partial<EngineTuning>, o: { frameMs: number; ahead: number[]; keepFrames?: number }) {
      const deps = createFakeDeps()
      let t = 0
      deps.now = () => t
      const engine = engineWith(deps, { area: AREA_WIDE, maxZoom: 14, segments: 64, errorTargetPx: 8 }, tuning)
      const at = (i: number) => {
        const x = -37_000 + 80 * i
        const z = 3000 * Math.sin(i / 300)
        const camera = new PerspectiveCamera(50, 720 / 1280, 1, 2e6)
        camera.position.set(x, 4000 + 1500 * Math.sin(i / 150), z)
        camera.lookAt(new Vector3(x + 3000, 0, z - 200))
        camera.updateProjectionMatrix()
        return camera
      }
      const resident: number[] = []
      for (let i = 0; i < FRAMES; i++) {
        t += o.frameMs
        if (o.keepFrames) engine.setRetention?.({ frame: i, keepFrames: o.keepFrames, prefetchKeepFrames: Math.max(...o.ahead) + 10 })
        for (let k = 0; k < 3; k++) {
          engine.update(at(i), 720)
          await flush()
        }
        if (i % 5 === 0) {
          for (const ahead of o.ahead) {
            engine.prefetch?.(at(i + ahead), 720)
            await flush()
          }
        }
        resident.push(engine.stats.loadedTiles)
      }
      return resident
    }
    const FULL_AHEAD = [5, 10, 15, 20, 30, 40]

    it('a phone reaches a plateau under its cap; a computer keeps its wall-clock retention', async () => {
      const cap = 120
      const phone = await fly({ maxResidentTiles: cap }, { frameMs: 290, ahead: [5, 10, 20], keepFrames: 6 })
      expect(Math.max(...phone)).toBeLessThanOrEqual(cap)
      // no growth: the last third holds no more than the first
      expect(Math.max(...phone.slice(-300))).toBeLessThanOrEqual(Math.max(...phone.slice(0, 300)) + 5)

      // the former retention (30 s of wall time, every prefetch of the list) holds well above the cap
      const before = await fly({}, { frameMs: 290, ahead: FULL_AHEAD })
      expect(Math.max(...before)).toBeGreaterThan(cap * 1.4)

      // a computer: no cap, no frame retention: the default tuning is the unbounded one
      expect(DEFAULT_TUNING.maxResidentTiles).toBe(Infinity)
      const desktop = await fly({}, { frameMs: 30, ahead: FULL_AHEAD })
      expect(desktop).toEqual(await fly({ maxResidentTiles: Infinity }, { frameMs: 30, ahead: FULL_AHEAD }))
      expect(Math.max(...desktop)).toBeGreaterThan(cap * 1.4)
    }, 60_000)
  })
})

describe('hard tile cap through the level of detail (phone)', () => {
  const AREA_WIDE: LonLatBounds = { west: 5.9, south: 45.3, east: 7.9, north: 46.5 }
  const FRAMES = 150
  const PHONE: Partial<EngineTuning> = { maxResidentTiles: 120, maxConcurrentLoads: 6 }

  /** Portrait 720×1280 film camera at frame `i`: a dive from 6 km to 300 m ending on the horizon, or low from the start. */
  function filmCamera(i: number, low: boolean): PerspectiveCamera {
    const s = low ? 1 : Math.min(1, i / 120)
    const x = -20_000 + 40 * i
    const height = 6000 + (300 - 6000) * s
    const camera = new PerspectiveCamera(50, 720 / 1280, 1, 2e6)
    camera.position.set(x, height, 0)
    // from 45° down to 2° below the horizon
    camera.lookAt(new Vector3(x + height / Math.tan((45 + (2 - 45) * s) * (Math.PI / 180)), 0, 0))
    camera.updateProjectionMatrix()
    return camera
  }

  /**
   * A film rendered as an export does: every frame updated until the view waits for nothing, prefetches every 5 frames.
   * Records, after every update, the tiles loaded and loading (the loads it started are still in flight then).
   */
  async function film(tuning: Partial<EngineTuning>, low: boolean) {
    const deps = createFakeDeps()
    let t = 0
    deps.now = () => t
    const engine = engineWith(deps, { area: AREA_WIDE, maxZoom: 15, segments: 64, errorTargetPx: 3 }, tuning)
    const held: number[] = []
    const factors: number[] = []
    /** share of the tiles in view (before or after) that differ from the previous frame's */
    const redrawn: number[] = []
    const finals: number[] = []
    let drawn: Mesh[] = []
    let before = new Set<string>()
    for (let i = 0; i < FRAMES; i++) {
      t += 290
      if (tuning.maxResidentTiles !== undefined) engine.setRetention?.({ frame: i, keepFrames: 6, prefetchKeepFrames: 30 })
      const camera = filmCamera(i, low)
      for (let k = 0; k < 80; k++) {
        const fetched = deps.fetched.length
        engine.update(camera, 720)
        held.push(engine.stats.loadedTiles + deps.fetched.length - fetched)
        factors.push(engine.stats.lodFactor ?? 1)
        await flush()
        if (k > 0 && engine.stats.pendingVisibleTiles === 0) break
      }
      if (i % 5 === 0) {
        for (const ahead of [5, 10, 20]) {
          engine.prefetch?.(filmCamera(i + ahead, low), 720)
          await flush()
        }
      }
      drawn = meshesOf(engine).filter((m) => m.visible && viewFrustum(camera).intersectsObject(m))
      const now = new Set(drawn.map((m) => m.name))
      const changed = [...now].filter((n) => !before.has(n)).length + [...before].filter((n) => !now.has(n)).length
      redrawn.push(changed / new Set([...now, ...before]).size)
      finals.push(Math.round(Math.log(engine.stats.lodFactor ?? 1) / Math.log(LOD_STEP)))
      before = now
    }
    return { held, factors, drawn, redrawn, finals }
  }

  /** zoom of the drawn tile nearest to the camera, and of the farthest one (horizontal distance) */
  function nearAndFar(meshes: Mesh[], camera: PerspectiveCamera): [number, number] {
    const distance = (m: Mesh) => {
      m.geometry.computeBoundingSphere()
      const c = m.geometry.boundingSphere!.center
      return Math.hypot(c.x - camera.position.x, c.z - camera.position.z)
    }
    const sorted = [...meshes].sort((a, b) => distance(a) - distance(b))
    return [sorted[0], sorted[sorted.length - 1]].map((m) => Number(m.name.split('/')[0])) as [number, number]
  }

  /** Updates `camera` until the view waits for nothing; returns the factors seen and the drawn tiles. */
  async function settleOn(engine: ReturnType<typeof engineWith>, camera: PerspectiveCamera, frame?: number) {
    const factors: number[] = []
    for (let k = 0; k < 80; k++) {
      if (frame !== undefined) engine.setRetention?.({ frame, keepFrames: 6, prefetchKeepFrames: 30 })
      engine.update(camera, 720)
      factors.push(engine.stats.lodFactor ?? 1)
      await flush()
      if (k > 0 && engine.stats.pendingVisibleTiles === 0) break
    }
    // in the view (the shadow casters around it are the ready tiles it visits: they depend on what was loaded before)
    const inView = meshesOf(engine).filter((m) => m.visible && viewFrustum(camera).intersectsObject(m))
    return { factors, drawn: inView.map((m) => m.name).sort() }
  }
  const phoneEngine = () => engineWith(createFakeDeps(), { area: AREA_WIDE, maxZoom: 15, segments: 64, errorTargetPx: 3 }, PHONE)

  it('the preview keeps its level on a still view and goes back to full detail one step at a time', async () => {
    const engine = phoneEngine()
    const low = await settleOn(engine, filmCamera(149, true))
    // once its tiles are in, the view relaxes a step per update to what it needs, then holds: no pumping
    const still: number[] = []
    for (let k = 0; k < 40; k++) {
      engine.update(filmCamera(149, true), 720)
      still.push(engine.stats.lodFactor ?? 1)
      await flush()
    }
    for (let k = 1; k < still.length; k++) expect(still[k]).toBeLessThanOrEqual(still[k - 1])
    expect(new Set(still.slice(-20)).size).toBe(1)
    expect(low.factors.at(-1)).toBeGreaterThan(1)
    expect(still.at(-1)).toBeGreaterThan(1)
    const factors: number[] = []
    for (let k = 0; k < 20; k++) {
      engine.update(cameraAbove(1_000_000), 720)
      factors.push(engine.stats.lodFactor ?? 1)
      await flush()
    }
    expect(factors.at(-1)).toBe(1)
    for (let k = 1; k < factors.length; k++) expect(factors[k]).toBeGreaterThanOrEqual(factors[k - 1] / LOD_STEP - 1e-9)
  })

  for (const low of [false, true]) {
    it(`keeps a phone within its cap on every update, ${low ? 'low from the first frame' : 'through a descent'}`, async () => {
      const free = await film({}, low)
      const phone = await film(PHONE, low)
      // the view alone needs far more than the cap without it
      expect(Math.max(...free.held)).toBeGreaterThan(200)
      // a computer: no budget, full detail, the selections of before (the error target times 1)
      expect(new Set(free.factors)).toEqual(new Set([1]))

      // tiles loaded + loading, after every update
      expect(Math.max(...phone.held)).toBeLessThanOrEqual(120)
      expect(Math.max(...phone.factors)).toBeGreaterThan(1)
      const last = filmCamera(FRAMES - 1, low)
      const [freeNear, freeFar] = nearAndFar(free.drawn, last)
      const [phoneNear, phoneFar] = nearAndFar(phone.drawn, last)
      // the ground under the camera keeps its detail, the distance gets coarser
      expect(phoneNear).toBe(freeNear)
      expect(phoneFar).toBeLessThan(freeFar)
      // the level hovers around the budget: no frame redraws a third of the view (×1.25 steps did, 36 % and 43 %)
      if (!low) expect(Math.max(...phone.redrawn.slice(3))).toBeLessThan(0.35)
      // the level is kept from a frame to the next: the ground does not change definition every few frames (18 changes when each frame solved it from scratch)
      expect(phone.finals.filter((level, k) => k > 0 && level !== phone.finals[k - 1]).length).toBeLessThanOrEqual(5)
    }, 120_000)
  }
})

// ---------------------------------------------------------------------------
// Video export: the view is final when the settle loop returns
// ---------------------------------------------------------------------------

describe('export: the view is final when the settle loop returns', () => {
  /** capture.ts's `settle` driven by the real engine, on a virtual clock (a wait step is a macrotask and at least 1 ms) */
  function exportView(engine: ReturnType<typeof engineWith>, camera: PerspectiveCamera, clock: { t: number }, timeoutMs = DEFAULT_SETTLE.timeoutMs) {
    const counts = { renders: 0, waits: 0 }
    const run = () =>
      settleView(
        {
          advance: () => {
            counts.renders++
            engine.update(camera, 1000)
          },
          updateTiles: () => engine.update(camera, 1000),
          pendingTiles: () => engine.stats.pendingVisibleTiles ?? 0,
          flushDrapes: () => false,
          now: () => clock.t,
          wait: async (ms) => {
            counts.waits++
            clock.t += Math.max(ms, 1)
            await settle()
          },
          isCanceled: () => false,
        },
        { ...DEFAULT_SETTLE, timeoutMs },
      )
    return { counts, run }
  }

  /** the tiles drawn, with whether each has its imagery */
  const drawn = (engine: ReturnType<typeof engineWith>) =>
    meshesOf(engine)
      .filter((m) => m.visible)
      .map((m) => `${m.name}${(m.material as MeshStandardMaterial).map ? '' : ' grey'}`)
      .sort()

  /** another update of the same view changes nothing: no request, same tiles drawn, nothing awaited */
  async function expectFinal(engine: ReturnType<typeof engineWith>, camera: PerspectiveCamera, deps: FakeDeps) {
    // the view only: tiles outside it are never waited for, so a shadow caster may still arrive afterwards
    const inView = () =>
      meshesOf(engine)
        .filter((m) => m.visible && viewFrustum(camera).intersectsObject(m))
        .map((m) => `${m.name}${(m.material as MeshStandardMaterial).map ? '' : ' grey'}`)
    const requests = deps.fetched.length
    const view = inView()
    for (let i = 0; i < 3; i++) {
      engine.update(camera, 1000)
      await settle()
    }
    expect(deps.fetched.length).toBe(requests)
    expect(inView()).toEqual(view)
    expect(engine.stats.pendingVisibleTiles).toBe(0)
  }

  const DEEP = { errorTargetPx: 1, maxZoom: ROOT_ZOOM + 2 }

  it('requests the children of a loaded parent before it returns (cached tiles, answered at once)', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps, DEEP)
    engine.setExporting?.(true)
    const camera = cameraAbove(4000)
    const clock = { t: 0 }
    expect(await exportView(engine, camera, clock).run()).toBe(true)
    expect(drawn(engine).some((name) => name.startsWith(`${ROOT_ZOOM + 2}/`))).toBe(true)
    expect(engine.stats.lodFactor).toBe(1) // a computer: the level of detail never gives way
    await expectFinal(engine, camera, deps)
  })

  it('waits for the imagery of tiles whose bitmaps are cached but whose composite comes a few ms later', async () => {
    const deps = createFakeDeps()
    deps.loadImageryTexture = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 8))
      return new Texture()
    })
    const engine = engineWith(deps, DEEP)
    engine.setExporting?.(true)
    const camera = cameraAbove(4000)
    expect(await exportView(engine, camera, { t: 0 }).run()).toBe(true)
    expect(drawn(engine).length).toBeGreaterThan(0)
    expect(drawn(engine).some((name) => name.endsWith('grey'))).toBe(false)
    await expectFinal(engine, camera, deps)
  })

  it('retries a failed tile of the view quickly and returns once it is drawn', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const bad = ROOT_KEYS[0]
    const badUrl = `https://dem.test/${bad.z}/${bad.x}/${bad.y}.png`
    let failures = 1
    const deps = createFakeDeps({ failDem: (url) => url === badUrl && failures-- > 0 })
    const clock = { t: 0 }
    deps.now = () => clock.t
    const engine = engineWith(deps)
    engine.setExporting?.(true)
    const camera = cameraAbove(600_000)
    expect(await exportView(engine, camera, clock).run()).toBe(true)
    expect(drawn(engine)).toHaveLength(ROOT_KEYS.length)
    expect(clock.t).toBeLessThan(2000) // not the 5 s of the preview
    expect(engine.stats.missingVisibleTiles).toBe(0)
    await expectFinal(engine, camera, deps)
  })

  it('retries a tile whose imagery failed, so no tile is drawn grey', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const deps = createFakeDeps()
    let calls = 0
    deps.loadImageryTexture = vi.fn(async () => {
      if (calls++ === 0) throw new Error('imagery down')
      return new Texture()
    })
    const clock = { t: 0 }
    deps.now = () => clock.t
    const engine = engineWith(deps)
    engine.setExporting?.(true)
    const camera = cameraAbove(600_000)
    expect(await exportView(engine, camera, clock).run()).toBe(true)
    expect(drawn(engine)).toHaveLength(ROOT_KEYS.length)
    expect(drawn(engine).some((name) => name.endsWith('grey'))).toBe(false)
  })

  /** export retries 10 ms apart, doubling up to 80 ms: the same chain as the real one, on a short clock */
  const FAST_RETRIES = { exportRetryDelayMs: 10, exportMaxRetryDelayMs: 80 }

  it('counts a tile it gave up on as missing, after its last attempt, without waiting for the timeout', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const bad = ROOT_KEYS[0]
    const badUrl = `https://dem.test/${bad.z}/${bad.x}/${bad.y}.png`
    const deps = createFakeDeps({ failDem: (url) => url === badUrl })
    const clock = { t: 0 }
    deps.now = () => clock.t
    const engine = engineWith(deps, {}, FAST_RETRIES)
    engine.setExporting?.(true)
    const camera = cameraAbove(600_000)
    expect(await exportView(engine, camera, clock).run()).toBe(true)
    expect(deps.fetched.filter((u) => u === badUrl)).toHaveLength(DEFAULT_TUNING.exportMaxLoadAttempts)
    expect(engine.stats.pendingVisibleTiles).toBe(0)
    expect(engine.stats.missingVisibleTiles).toBe(1)
    // 10 + 20 + 40 + 80 × 4 ms between the attempts, then the last one
    expect(clock.t).toBeGreaterThanOrEqual(390)
    expect(clock.t).toBeLessThan(1000)
    // named in the error of the export: host, tile, cause, attempts
    expect(viewTileFailures(engine)).toEqual([
      { tile: `${bad.z}/${bad.x}/${bad.y}`, host: 'dem.test', layer: 'relief', cause: expect.any(String), attempts: 8, givenUp: true },
    ])
    // later frames do not wait for it again
    const again = exportView(engine, camera, clock)
    await again.run()
    expect(again.counts.waits).toBe(0)
  })

  it('does not use up an attempt while the browser reports the network down, and tries again once it is back', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const bad = ROOT_KEYS[0]
    const badUrl = `https://dem.test/${bad.z}/${bad.x}/${bad.y}.png`
    let down = true
    const deps = createFakeDeps({ failDem: (url) => down && url === badUrl, demError: () => new TypeError('Failed to fetch') })
    const clock = { t: 0 }
    deps.now = () => clock.t
    const engine = engineWith(deps, {}, FAST_RETRIES)
    engine.setExporting?.(true)
    const camera = cameraAbove(600_000)
    vi.stubGlobal('navigator', { onLine: false })
    try {
      const view = exportView(engine, camera, clock)
      const run = view.run()
      // far more failures than the 8 attempts of an export, none counted
      while (deps.fetched.filter((u) => u === badUrl).length < 3 * DEFAULT_TUNING.exportMaxLoadAttempts) await settle()
      expect(engine.stats.missingVisibleTiles).toBe(0)
      down = false
      vi.stubGlobal('navigator', { onLine: true })
      expect(await run).toBe(true)
      expect(engine.stats.missingVisibleTiles).toBe(0)
      expect(meshesOf(engine).some((m) => m.name === `${bad.z}/${bad.x}/${bad.y}`)).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('counts the attempts as before when the network is up, or when the server answered', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const bad = ROOT_KEYS[0]
    const badUrl = `https://dem.test/${bad.z}/${bad.x}/${bad.y}.png`
    vi.stubGlobal('navigator', { onLine: false })
    try {
      // offline, but the error is the server's answer (a 503): counted
      const deps = createFakeDeps({ failDem: (url) => url === badUrl, demError: (url) => new TileFetchError(url, 503) })
      const clock = { t: 0 }
      deps.now = () => clock.t
      const engine = engineWith(deps, {}, FAST_RETRIES)
      engine.setExporting?.(true)
      expect(await exportView(engine, cameraAbove(600_000), clock).run()).toBe(true)
      expect(deps.fetched.filter((u) => u === badUrl)).toHaveLength(DEFAULT_TUNING.exportMaxLoadAttempts)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('counts a tile drawn with some imagery missing, once its attempts are used', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const deps = createFakeDeps()
    deps.loadImageryTexture = vi.fn(async () => {
      const texture = new Texture()
      texture.userData.incomplete = true
      return texture
    })
    const clock = { t: 0 }
    deps.now = () => clock.t
    const engine = engineWith(deps, {}, FAST_RETRIES)
    engine.setExporting?.(true)
    const camera = cameraAbove(600_000)
    expect(await exportView(engine, camera, clock).run()).toBe(true)
    expect(deps.loadImageryTexture).toHaveBeenCalledTimes(DEFAULT_TUNING.exportMaxLoadAttempts * ROOT_KEYS.length)
    expect(drawn(engine)).toHaveLength(ROOT_KEYS.length)
    expect(engine.stats.missingVisibleTiles).toBe(ROOT_KEYS.length)
    expect(viewTileFailures(engine).map((f) => [f.layer, f.cause, f.givenUp])).toEqual(ROOT_KEYS.map(() => ['imagerie', 'imagerie incomplète', true]))
  })

  it('gives up at the timeout when tiles never arrive: not settled, still pending', async () => {
    const deps = createFakeDeps({ deferDem: true })
    const clock = { t: 0 }
    const engine = engineWith(deps)
    engine.setExporting?.(true)
    const camera = cameraAbove(600_000)
    expect(await exportView(engine, camera, clock, 3000).run()).toBe(false)
    expect(clock.t).toBeGreaterThanOrEqual(3000)
    expect(engine.stats.pendingVisibleTiles).toBeGreaterThan(0)
  })

  it('tries again, when an export starts, the tiles that had given up', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const bad = ROOT_KEYS[0]
    const badUrl = `https://dem.test/${bad.z}/${bad.x}/${bad.y}.png`
    let down = true
    const deps = createFakeDeps({ failDem: (url) => url === badUrl && down })
    const clock = { t: 0 }
    deps.now = () => clock.t
    const engine = engineWith(deps)
    const camera = cameraAbove(600_000)
    for (let i = 0; i < 4; i++) {
      engine.update(camera, 1000)
      await settle()
      clock.t += 6000
    }
    expect(engine.stats.failedTiles).toBe(1)
    down = false
    engine.setExporting?.(true)
    expect(await exportView(engine, camera, clock).run()).toBe(true)
    expect(drawn(engine)).toHaveLength(ROOT_KEYS.length)
  })

  it('tries again, when an export starts, the tiles the preview kept with grey patches', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const deps = createFakeDeps()
    let down = true
    deps.loadImageryTexture = vi.fn(async () => {
      const texture = new Texture()
      if (down) texture.userData.incomplete = true
      return texture
    })
    const clock = { t: 0 }
    deps.now = () => clock.t
    const engine = engineWith(deps)
    const camera = cameraAbove(600_000)
    for (let i = 0; i < 4; i++) {
      engine.update(camera, 1000)
      await settle()
      clock.t += 6000
    }
    // the preview gave up after its attempts and draws them grey
    expect(engine.stats.missingVisibleTiles).toBe(ROOT_KEYS.length)
    down = false
    engine.setExporting?.(true)
    expect(await exportView(engine, camera, clock).run()).toBe(true)
    expect(drawn(engine)).toHaveLength(ROOT_KEYS.length)
    expect(engine.stats.missingVisibleTiles).toBe(0)
  })

  it('costs nothing more when every tile is there: one render, no wait, no request', async () => {
    const deps = createFakeDeps()
    const engine = engineWith(deps, DEEP)
    engine.setExporting?.(true)
    const camera = cameraAbove(4000)
    await exportView(engine, camera, { t: 0 }).run()
    const requests = deps.fetched.length
    const next = exportView(engine, camera, { t: 0 })
    expect(await next.run()).toBe(true)
    expect(next.counts).toEqual({ renders: 1, waits: 0 })
    expect(deps.fetched.length).toBe(requests)
  })

  it('leaves the preview as it was: the retry of a failed tile is not awaited', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const bad = ROOT_KEYS[0]
    const badUrl = `https://dem.test/${bad.z}/${bad.x}/${bad.y}.png`
    const deps = createFakeDeps({ failDem: (url) => url === badUrl })
    const clock = { t: 0 }
    deps.now = () => clock.t
    const engine = engineWith(deps)
    const camera = cameraAbove(600_000)
    expect(await exportView(engine, camera, clock).run()).toBe(true)
    expect(drawn(engine)).toHaveLength(ROOT_KEYS.length - 1)
  })
})

describe('tile failures', () => {
  it('names the host of a tile, or the proxy path of a source without CORS', () => {
    expect(hostOf('https://data.geopf.fr/wmts?x=1')).toBe('data.geopf.fr')
    expect(hostOf('/tiles/ign-ortho/14/1/2.jpg')).toBe('/tiles/ign-ortho')
  })

  it('reads the HTTP status of the request, through the error the imagery wraps it in', () => {
    const http = new TileFetchError('https://tiles.mapterhorn.com/12/1/2.webp', 503)
    expect(describeTileError(http, 'https://other.test/x', 'élévation')).toEqual({ host: 'tiles.mapterhorn.com', layer: 'élévation', cause: 'HTTP 503' })
    const wrapped = new Error('No imagery could be loaded', { cause: new TileFetchError('https://data.geopf.fr/a', 400) })
    expect(describeTileError(wrapped, 'https://x.test/b', 'imagerie')).toMatchObject({ host: 'data.geopf.fr', cause: 'HTTP 400' })
  })

  it('says « erreur réseau » for a request that never got an answer', () => {
    expect(describeTileError(new TypeError('Failed to fetch'), 'https://tiles.test/1/2/3.png', 'imagerie')).toEqual({
      host: 'tiles.test',
      layer: 'imagerie',
      cause: 'erreur réseau (Failed to fetch)',
    })
  })

  it('waits longer and longer between the attempts of an export, not in the preview', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const bad = ROOT_KEYS[0]
    const badUrl = `https://dem.test/${bad.z}/${bad.x}/${bad.y}.png`
    const deps = createFakeDeps({ failDem: (url) => url === badUrl })
    let t = 0
    deps.now = () => t
    const engine = engineWith(deps, {}, { exportRetryDelayMs: 1000, exportMaxRetryDelayMs: 4000 })
    engine.setExporting?.(true)
    const camera = cameraAbove(600_000)
    /** times of the requests of the bad tile, with one update every 100 ms */
    const times: number[] = []
    for (; t <= 30_000; t += 100) {
      const before = deps.fetched.filter((u) => u === badUrl).length
      engine.update(camera, 1000)
      await settle()
      if (deps.fetched.filter((u) => u === badUrl).length > before) times.push(t)
    }
    const gaps = times.slice(1).map((time, i) => time - times[i])
    expect(gaps).toEqual([1000, 2000, 4000, 4000, 4000, 4000, 4000])
    expect(viewTileFailures(engine)[0]).toMatchObject({ givenUp: true, attempts: 8 })
  })
})
