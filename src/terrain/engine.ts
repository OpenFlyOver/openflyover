/**
 * Terrain engine: owns the quadtree, streams DEM + imagery tiles, builds meshes into a THREE.Group and drives the
 * level of detail once per frame. Framework-agnostic (no React). Design: docs/architecture/terrain.md "Terrain engine".
 *
 * Data access (fetcher, DEM decoding, height field, imagery compositing) is injected through `EngineDeps` so the engine
 * can be driven in tests without network, canvas or WebGL.
 */
import { FrontSide, Group, Mesh, MeshStandardMaterial } from 'three'
import type { PerspectiveCamera, Texture } from 'three'
import type {
  BuildTileGeometryOptions,
  DemCleanOptions,
  DemEncoding,
  HeightGrid,
  LoadImageryTexture,
  TerrainCaches,
  TerrainEngine,
  TerrainEngineOptions,
  TerrainRetention,
  TerrainStats,
  TileFetcher,
  TileKey,
} from '../core/types'
import { deviceBudget } from '../core/deviceBudget'
import { boundsIntersect, lonLatToTileFrac, tileGroundSizeM } from '../geo/mercator'
import { cropGrids, decodeDem as defaultDecodeDem, demSourceTile } from './dem'
import { DEFAULT_DEM_CLEAN, sameDemClean } from './demClean'
import { errorMessage } from '../core/errors'
import { BACKGROUND_PRIORITY, TileFetchError, TileTimeoutError, createTileFetcher, isAbortError, isNoDataError } from './fetch'
import { HeightField } from './heightField'
import { loadImageryTexture as defaultLoadImageryTexture } from './imagery'
import { buildTileGeometry, disposeTileGeometry, geometryFromArrays, meshVertexGrid, sampleTileMeshAt, type TileMeshArrays } from './mesh'
import {
  TileNode,
  countSelection,
  createCameraState,
  createRootNodes,
  createSelectionResult,
  forEachNode,
  imageryLevels,
  selectTiles,
  updateCameraState,
  type QuadtreeContext,
  type SelectionParams,
  type TileFailureCause,
} from './quadtree'
import { applySnow } from './snowShader'
import { applyGroundZones } from './groundZonesShader'
import { applyImageryGrading } from './imageryGradingShader'
import { buildTileUrl, hostOf } from './sources'
import type { MeshJob, TileJob, TileResult } from './tileJob'
import { buildMeshOffThread, buildTileOffThread } from './tileWorker'
import { t } from '../i18n'

// ---------------------------------------------------------------------------
// Dependencies and tuning
// ---------------------------------------------------------------------------

/** The subset of `HeightField` the engine relies on: the field keeps its own LRU (`prune`). */
export interface HeightFieldLike {
  set(key: TileKey, grid: HeightGrid): void
  delete(key: TileKey): boolean | void
  has(key: TileKey): boolean
  sampleHeight(lon: number, lat: number): number | undefined
  /** evict least recently used grids down to `maxEntries`; returns the number evicted */
  prune(maxEntries: number): number
  clear(): void
  readonly size?: number
}

/** A decoded elevation tile: its grid and, when a worker built it, the mesh arrays with the options they were built for. */
interface DecodedTile {
  grid: HeightGrid
  /** the heights of the mesh vertices, when the relief was cut from a tile higher up (`demSourceTile`) */
  vertexGrid?: HeightGrid
  arrays?: TileResult['mesh']
  geometry: BuildTileGeometryOptions
}

export interface EngineDeps {
  fetcher: TileFetcher
  decodeDem: (bitmap: ImageBitmap, encoding: DemEncoding, clean?: DemCleanOptions, tileWidthM?: number) => HeightGrid
  /**
   * Decodes and meshes a tile off the main thread (`tileWorker.ts`); resolves with undefined where it cannot, and the
   * tile is then built here with `decodeDem`. Default: the workers, unless `decodeDem` is injected.
   */
  buildTile?: (job: TileJob) => Promise<TileResult | undefined>
  /** Meshes a loaded grid again off the main thread (exaggeration change); undefined resolves to the page's own build. */
  buildMesh?: (job: MeshJob) => Promise<TileMeshArrays | undefined>
  loadImageryTexture: LoadImageryTexture
  heightField: HeightFieldLike
  /** clock (ms) of the retry and unload delays; default `performance.now` */
  now?: () => number
}

/** Knobs that do not belong to the public `TerrainEngineOptions` (mostly for tests and tuning). */
export interface EngineTuning {
  /** nodes loading at the same time (24 on a computer, fewer on a phone: core/deviceBudget.ts) */
  maxConcurrentLoads: number
  /** a node not visited by the selection for more than this long (ms) is unloaded */
  unloadAfterMs: number
  /** how long (ms) the nodes a prefetch visits are kept, even when no view visits them */
  prefetchKeepMs: number
  /**
   * tiles loaded or loading above which the least recently visited ones outside the current view are unloaded, and
   * prefetches stop; the level of detail coarsens so the view fits (unbounded on a computer, fewer on a phone:
   * core/deviceBudget.ts)
   */
  maxResidentTiles: number
  /** how often the unload sweep runs, in frames */
  sweepEveryFrames: number
  /** dirty geometries rebuilt per frame after an exaggeration change */
  rebuildsPerFrame: number
  /**
   * Decoded grids kept in the height field (LRU), counted in 256 px tile equivalents: a 512 px
   * grid (Mapterhorn, 1 MB of Float32) weighs four entries, so the memory budget stays the same
   * whatever the terrain source (400 x 256 KB = 100 MB).
   */
  heightCacheEntries: number
  /** maximum number of root tiles */
  rootTileBudget: number
  /** a failed node is retried at most this many times */
  maxLoadAttempts: number
  /** wait (ms) before retrying a failed node */
  retryDelayMs: number
  /** attempts of a node during a video export, where the view waits for every retry (it fails the export after the last) */
  exportMaxLoadAttempts: number
  /** wait (ms) before the first retry during a video export, doubled after each failure up to `exportMaxRetryDelayMs` */
  exportRetryDelayMs: number
  exportMaxRetryDelayMs: number
  /**
   * GPU memory (bytes) the imagery textures of the loaded tiles may take before the tiles no frame is drawing are
   * unloaded, the least needed first (`enforceTextureBudget`); prefetches stop at 80 % of it. The view itself is never
   * coarsened for it. Infinity: no budget (phones and tablets have `maxResidentTiles`).
   */
  textureBudgetBytes: number
  /**
   * preview: the tiles outside the view start loading only once the view has none pending, at the background priority
   * (a phone's few load slots and its network go to the tiles on screen first; false on a computer)
   */
  deferCulledLoads: boolean
  /** share of `maxConcurrentLoads` that prefetches may use (the rest stays free for the current view) */
  prefetchLoadShare: number
  /** skirt depth as a fraction of the tile ground size */
  skirtRatio: number
  /** minimum skirt depth, metres */
  minSkirtDepthM: number
}

export const DEFAULT_TUNING: Readonly<EngineTuning> = {
  maxConcurrentLoads: deviceBudget().maxTileLoads,
  // time-based, so the export's tile waits (an update every 16 ms, no render) do not hurry them:
  // 2 s and 5 s are the former 120 and 300 updates of the preview at 60 fps
  unloadAfterMs: 2_000,
  // 5 rendered frames (the export prefetches every 5) waiting the full 5 s each
  prefetchKeepMs: 30_000,
  maxResidentTiles: deviceBudget().maxResidentTiles,
  textureBudgetBytes: deviceBudget().tileTextureBytes,
  sweepEveryFrames: 30,
  rebuildsPerFrame: 4,
  // 400 on a computer, fewer on a phone (core/deviceBudget.ts)
  heightCacheEntries: deviceBudget().heightGrids,
  rootTileBudget: 16,
  maxLoadAttempts: 3,
  retryDelayMs: 5_000,
  // an export waits as long as a tile may still come (a server overloaded for a minute or two), then fails: 8 attempts
  // 1, 2, 4, 8, 16, 30, 30 s apart, ~1.5 min of waits plus the fetcher's own retries (~5 s per attempt), ~2.2 min in all
  exportMaxLoadAttempts: 8,
  exportRetryDelayMs: 1_000,
  exportMaxRetryDelayMs: 30_000,
  deferCulledLoads: deviceBudget().mobileNetwork,
  prefetchLoadShare: 0.5,
  skirtRatio: 0.015,
  minSkirtDepthM: 20,
}

/** Margin added around the union of the track bounds to define the terrain area of interest. */
export const AREA_MARGIN_M = 25_000
/** Minimum size of the terrain area across, so short tracks still get a landscape around them. */
export const AREA_MIN_SIZE_M = 40_000
export const DEFAULT_SEGMENTS = 64
export const DEFAULT_ERROR_TARGET_PX = 3
export const DEFAULT_IMAGERY_ZOOM_OFFSET = 1
/**
 * Deepest zoom outside `detailArea` (~14 km tiles at 45°, imagery at z12 with the default offset): seen from very
 * high or far away, finer tiles would not show, and the distant landscape of the flight stays cheap.
 */
export const OUTER_MAX_ZOOM = 11
/**
 * With a tile budget, the error target is multiplied by LOD_STEP ** level, level in [0, MAX_LOD_LEVEL] (×14.4 at most).
 * The step is small: the level hovers around the budget (the count wobbles with what is loaded) and each change
 * redraws the tiles whose error lies in the band it crosses: ×1.25 redrew a third of the view, ×1.1 a few tiles.
 */
export const LOD_STEP = 1.1
export const MAX_LOD_LEVEL = 28
/** `enforceTextureBudget` unloads down to this share of the budget, so it does not run again at the next load */
export const TEXTURE_BUDGET_FLOOR = 0.9
/** prefetches stop starting loads past this share of `textureBudgetBytes` */
export const PREFETCH_BUDGET_SHARE = 0.8
/** the preview goes one level finer only when that selection holds within this share of the budget (hysteresis) */
export const LOD_RELAX_SHARE = 0.9
/** material colour when a tile has no imagery (neutral grey) */
export const NO_IMAGERY_COLOR = 0x8a8f94

interface ResolvedOptions {
  frame: TerrainEngineOptions['frame']
  area: TerrainEngineOptions['area']
  detailArea: TerrainEngineOptions['detailArea']
  terrain: TerrainEngineOptions['terrain']
  imagery: TerrainEngineOptions['imagery']
  imageryZoomOffset: number
  exaggeration: number
  errorTargetPx: number
  /** effective refinement limit (never above the terrain source) */
  maxZoom: number
  segments: number
  demClean: DemCleanOptions
}

function resolveOptions(raw: TerrainEngineOptions): ResolvedOptions {
  const terrainMax = raw.terrain.maxZoom
  return {
    frame: raw.frame,
    area: raw.area,
    detailArea: raw.detailArea,
    terrain: raw.terrain,
    imagery: raw.imagery,
    imageryZoomOffset: raw.imageryZoomOffset ?? DEFAULT_IMAGERY_ZOOM_OFFSET,
    exaggeration: raw.exaggeration ?? 1,
    errorTargetPx: raw.errorTargetPx ?? DEFAULT_ERROR_TARGET_PX,
    maxZoom: Math.max(raw.terrain.minZoom, Math.min(raw.maxZoom ?? terrainMax, terrainMax)),
    segments: Math.max(1, Math.floor(raw.segments ?? DEFAULT_SEGMENTS)),
    demClean: raw.demClean ?? DEFAULT_DEM_CLEAN,
  }
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export function createTerrainEngine(options: TerrainEngineOptions, deps: Partial<EngineDeps> = {}, tuning: Partial<EngineTuning> = {}): TerrainEngine {
  const cfg: EngineTuning = { ...DEFAULT_TUNING, ...tuning }
  const ownsFetcher = deps.fetcher === undefined
  const now = deps.now ?? (() => performance.now())
  const io: EngineDeps = {
    fetcher: deps.fetcher ?? createTileFetcher(),
    decodeDem: deps.decodeDem ?? defaultDecodeDem,
    buildTile: deps.buildTile ?? (deps.decodeDem ? undefined : buildTileOffThread),
    buildMesh: deps.buildMesh ?? (deps.decodeDem ? undefined : buildMeshOffThread),
    loadImageryTexture: deps.loadImageryTexture ?? defaultLoadImageryTexture,
    heightField: deps.heightField ?? new HeightField(),
  }

  let raw: TerrainEngineOptions = { ...options }
  let opts = resolveOptions(raw)

  const group = new Group()
  group.name = 'terrain'
  group.matrixAutoUpdate = false

  const stats: TerrainStats = { visibleTiles: 0, loadedTiles: 0, pendingTiles: 0, failedTiles: 0, pendingVisibleTiles: 0, missingVisibleTiles: 0, lodFactor: 1 }
  const listeners = new Set<() => void>()

  // Hot-path scratch state, allocated once.
  const cameraState = createCameraState()
  const selection = createSelectionResult()
  const prefetchCameraState = createCameraState()
  const prefetchSelection = createSelectionResult()
  const selectionParams: SelectionParams = {
    errorTargetPx: 0,
    maxZoom: 0,
    frame: 0,
    maxLoadAttempts: cfg.maxLoadAttempts,
    exporting: false,
    outerMaxZoom: OUTER_MAX_ZOOM,
  }
  const geometryOptions: BuildTileGeometryOptions = { segments: 0, exaggeration: 1, skirtDepthM: 0 }
  /** nodes whose mesh is currently drawn */
  const rendered: TileNode[] = []
  /** ready nodes outside the view frustum, kept visible for the shadow pass only */
  const casters: TileNode[] = []
  /** `rendered` of the previous update */
  const renderedBefore: TileNode[] = []

  let ctx: QuadtreeContext = { frame: opts.frame, segments: opts.segments, exaggeration: opts.exaggeration }
  let roots: TileNode[] = []
  let frame = 0
  let loadingCount = 0
  let readyCount = 0
  let failedCount = 0
  let dirtyCount = 0
  let changed = false
  let disposed = false
  /** export retention in film frames; null = wall time */
  let retention: TerrainRetention | null = null
  /** video export: the view waits for the retries of its failed tiles too (`setExporting`) */
  let exporting = false
  /** coarsening of the level of detail that keeps the view within `maxResidentTiles` (0 = none) */
  let lodLevel = 0

  // --- tree -------------------------------------------------------------------

  function buildTree(): void {
    ctx = { frame: opts.frame, segments: opts.segments, exaggeration: opts.exaggeration }
    roots = createRootNodes(opts.area, opts.terrain.minZoom, opts.maxZoom, ctx, cfg.rootTileBudget)
  }

  function skirtDepthFor(node: TileNode): number {
    return Math.max(cfg.minSkirtDepthM, tileGroundSizeM(node.key) * cfg.skirtRatio) * opts.exaggeration
  }

  function buildGeometryFor(node: TileNode, grid: HeightGrid) {
    geometryOptions.segments = opts.segments
    geometryOptions.exaggeration = opts.exaggeration
    geometryOptions.skirtDepthM = skirtDepthFor(node)
    return buildTileGeometry(node.key, grid, opts.frame, geometryOptions)
  }

  function createMaterial(texture: Texture | undefined): MeshStandardMaterial {
    const material = new MeshStandardMaterial({
      map: texture ?? null,
      color: texture ? 0xffffff : NO_IMAGERY_COLOR,
      roughness: 1,
      metalness: 0,
      side: FrontSide,
    })
    applySnow(material)
    applyImageryGrading(material)
    applyGroundZones(material)
    return material
  }

  // --- height field cache ----------------------------------------------------

  /** `heightCacheEntries` is expressed in 256 px tiles: scale it by the grid area of the source. */
  function heightCacheLimit(): number {
    // the grids kept are the pixels of a tile, cut from an elevation tile higher up (`demSourceTile`): 64 px of a 512 px tile
    const gridPx = demSourceTile(opts.terrain, { z: opts.terrain.minZoom + 30, x: 0, y: 0 }, opts.segments).crop?.size ?? opts.terrain.tileSize
    const scale = (256 / gridPx) ** 2
    return Math.max(1, Math.round(cfg.heightCacheEntries * scale))
  }

  function rememberGrid(key: TileKey, grid: HeightGrid): void {
    io.heightField.set(key, grid)
    io.heightField.prune(heightCacheLimit())
  }

  function clearHeightField(): void {
    io.heightField.clear()
  }

  // --- loading ------------------------------------------------------------------

  /** attempts of a node before it is given up: more during an export, which waits for them (`setExporting`) */
  const attemptLimit = () => (exporting ? cfg.exportMaxLoadAttempts : cfg.maxLoadAttempts)

  /** wait before the next attempt after `attempts` failures: fixed in the preview, doubling during an export */
  function retryDelay(attempts: number): number {
    if (!exporting) return cfg.retryDelayMs
    return Math.min(cfg.exportMaxRetryDelayMs, cfg.exportRetryDelayMs * 2 ** Math.max(0, attempts - 1))
  }

  /**
   * Imagery levels drawn finer than a tile's own (« Détail de l'imagerie »), for the view that last selected it (`sse`):
   * only on a tile at the deepest zoom of the relief (`maxZoom`), and only as many as the screen shows (`imageryLevels`).
   * Not on a tile only held back by the outer zoom of a « situation » view (`zoomLimit`, OUTER_MAX_ZOOM): that landscape
   * is seen from afar. Any other tile is drawn only while its grid cells look under `errorTargetPx` (3 px): its own level
   * already gives more than one image pixel per screen pixel (256 px over 64 cells), a finer one would be averaged away.
   * At the deepest zoom the cells grow on screen as the camera comes closer: the tile then takes a finer texture
   * (`upgradeImagery`), never a coarser one.
   */
  function imageryOffsetOf(node: TileNode): number {
    return node.key.z >= opts.maxZoom ? imageryLevels(node.sse, errorTarget(), opts.imageryZoomOffset) : 0
  }

  /** the browser says the network is down (`navigator.onLine`); unknown counts as online */
  const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false
  /** a failure of the network itself (not an answer of the server), while the browser reports it down: not the tile's fault */
  const outageDuringExport = (error: unknown) => exporting && error !== undefined && !(error instanceof TileFetchError) && !isAbortError(error) && offline()

  function startLoad(node: TileNode, rank: number): void {
    if (node.state === 'failed' && !node.noData) failedCount--
    // a retry may well fail again: in the background, after every first attempt (it would hold their fetch slots)
    if (node.failedAttempts > 0 && !exporting) rank += RETRY_RANK
    const { terrain, imagery, demClean } = opts
    if (terrain.coverage && !boundsIntersect(terrain.coverage, node.bounds)) {
      // No elevation data there: fail permanently without a request (the parent stays rendered).
      markFailed(node, true)
      return
    }
    const token = ++node.loadToken
    const controller = new AbortController()
    const { signal } = controller
    node.abortController = controller
    node.state = 'loading'
    loadingCount++

    // the relief of the tile, cut from an elevation tile higher up: one pixel per cell of the mesh (`demSourceTile`)
    const demTile = demSourceTile(terrain, node.key, opts.segments)
    const demPromise = io.fetcher.fetchBitmap(buildTileUrl(terrain, demTile.key), { priority: rank, signal }).then(async (bitmap): Promise<DecodedTile> => {
      const tileWidthM = tileGroundSizeM(node.key)
      const geometry = { segments: opts.segments, exaggeration: opts.exaggeration, skirtDepthM: skirtDepthFor(node) }
      const origin = opts.frame.origin
      const { crop } = demTile
      const built = await io.buildTile?.({ bitmap, encoding: terrain.encoding, clean: demClean, tileWidthM, key: node.key, origin, geometry, crop })
      if (built) return { grid: built.grid, vertexGrid: built.vertexGrid, arrays: built.mesh, geometry }
      if (!crop) return { grid: io.decodeDem(bitmap, terrain.encoding, demClean, tileWidthM), geometry }
      // without workers: the whole elevation tile, then the tile's pixels
      const whole = io.decodeDem(bitmap, terrain.encoding, demClean, (tileWidthM * bitmap.width) / crop.size)
      return { ...cropGrids(whole, 0, 0, crop, opts.segments), geometry }
    })

    const wantsImagery = !imagery.coverage || imagery.worldwideMaxZoom !== undefined || boundsIntersect(imagery.coverage, node.bounds)
    const offset = imageryOffsetOf(node)
    node.imageryOffset = offset
    // an imagery failure is a transient failure of the node too (below): the parent keeps its imagery meanwhile
    let imageryFailed = false
    let imageryError: unknown
    const texturePromise: Promise<Texture | undefined> = wantsImagery
      ? io.loadImageryTexture(node.key, imagery, io.fetcher, { zoomOffset: offset, signal, priority: rank }).catch((error: unknown) => {
          if (!isAbortError(error)) {
            imageryFailed = true
            imageryError = error
          }
          return undefined
        })
      : Promise.resolve(undefined)
    const imageryFailure = () =>
      describeTileError(imageryError ?? new Error(t('terrain.cause.incompleteImagery')), buildTileUrl(imagery, node.key), t('terrain.layer.imagery'))

    Promise.all([demPromise, texturePromise]).then(
      ([dem, texture]) => {
        if (node.loadToken !== token || disposed) {
          if (texture) disposeTexture(texture)
          return
        }
        node.abortController = undefined
        loadingCount--
        imageryFailed ||= texture?.userData.incomplete === true
        if (imageryFailed && (node.failedAttempts + 1 < attemptLimit() || outageDuringExport(imageryError))) {
          if (texture) disposeTexture(texture)
          markFailed(node, false, imageryError, imageryFailure())
          return
        }
        try {
          // the last attempt keeps what arrived: grey where the imagery is missing, counted by the export
          finishLoad(node, dem, texture)
          countTexture(node, texture)
          node.imageryMissing = imageryFailed
          if (imageryFailed) node.failure = imageryFailure()
        } catch (error) {
          // A grid the mesh builder rejects must not leave the node 'loading' forever.
          if (texture) disposeTexture(texture)
          markFailed(node, false, error, describeTileError(error, buildTileUrl(terrain, demTile.key), t('terrain.layer.elevation')))
        }
      },
      (error: unknown) => {
        const cancelled = signal.aborted
        // The DEM is gone: the imagery still in flight is not worth finishing (the texture promise
        // then resolves to undefined), and a texture that already resolved must not leak.
        if (!cancelled) controller.abort()
        void texturePromise.then((texture) => texture && disposeTexture(texture))
        if (node.loadToken !== token || disposed) return
        node.abortController = undefined
        loadingCount--
        if (cancelled) {
          node.state = 'empty'
          return
        }
        markFailed(node, isNoDataError(error), error, describeTileError(error, buildTileUrl(terrain, demTile.key), t('terrain.layer.elevation')))
      },
    )
  }

  /** Attach a decoded tile to the tree (geometry, material, mesh). Throws if the geometry cannot be built. */
  function finishLoad(node: TileNode, { grid, vertexGrid, arrays, geometry }: DecodedTile, texture: Texture | undefined): void {
    // the mesh a worker built holds unless the exaggeration (or the grid size) changed while the tile was loading
    const current = arrays && geometry.segments === opts.segments && geometry.exaggeration === opts.exaggeration && geometry.skirtDepthM === skirtDepthFor(node)
    const vertices = vertexGrid && vertexGrid.vertices === opts.segments ? vertexGrid : meshVertexGrid(grid, opts.segments)
    const result = current ? geometryFromArrays(arrays) : buildGeometryFor(node, vertices)
    const mesh = new Mesh(result.geometry, createMaterial(texture))
    mesh.name = node.id
    // three culls too: the shadow casters outside the view (see update) must not cost a draw in the main pass
    mesh.frustumCulled = true
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    mesh.visible = false
    node.geometry = result.geometry
    node.texture = texture
    node.mesh = mesh
    node.setGeometryBounds(result.geometry)
    group.add(mesh)

    node.setHeightRangeFromGrid(grid)
    rememberGrid(node.key, grid)
    // the full elevation tile goes to the height field (bounded); the tile keeps the heights of its mesh vertices only
    node.grid = vertices
    node.state = 'ready'
    node.failedAttempts = 0
    node.failure = undefined
    readyCount++
    changed = true
  }

  /**
   * `permanent` = the source has no data for this tile (outside its coverage, HTTP 4xx): the node
   * becomes a leaf that is never retried and is NOT counted in `stats.failedTiles`. Otherwise the
   * failure is transient (network, 5xx, corrupt tile) and the node is retried after a delay.
   */
  function markFailed(node: TileNode, permanent: boolean, error?: unknown, failure?: TileFailureCause): void {
    node.abortController = undefined
    node.state = 'failed'
    node.noData = permanent
    // an export during a network outage: the attempt is not used up, the tile is tried again soon (and at once when the
    // network comes back, `onOnline`); the frame's own timeout (capture.ts) still ends an outage that lasts
    const outage = !permanent && outageDuringExport(error)
    node.failedAttempts = permanent ? Math.max(cfg.maxLoadAttempts, cfg.exportMaxLoadAttempts) : outage ? node.failedAttempts : node.failedAttempts + 1
    node.retryAt = now() + (outage ? cfg.exportRetryDelayMs : retryDelay(node.failedAttempts))
    if (permanent) return
    node.failure = failure
    failedCount++
    if (import.meta.env.DEV && error !== undefined) {
      console.warn(`[terrain] tuile ${node.id} : chargement échoué (tentative ${node.failedAttempts})`, error)
    }
  }

  /** Cancel an in-flight load; stale results are ignored through `loadToken`. */
  function cancelLoad(node: TileNode): void {
    node.loadToken++
    if (node.imageryUpgrade) {
      node.imageryUpgrade.controller.abort()
      node.imageryUpgrade = undefined
      upgradingCount--
    }
    node.upgradeFailures = 0
    node.upgradeRetryAt = 0
    if (node.abortController) {
      node.abortController.abort()
      node.abortController = undefined
    }
    if (node.state === 'loading') {
      loadingCount--
      node.state = 'empty'
    }
  }

  /** Free a tile's texture and its 2D canvas (WebKit keeps a canvas's backing store until the next GC otherwise). */
  function disposeTexture(texture: Texture): void {
    texture.dispose()
    const image = texture.image as { width: number; height: number; getContext?: unknown } | null | undefined
    if (image && typeof image.getContext === 'function') image.width = image.height = 0
  }

  /**
   * After a lost WebGL context: the textures of the tiles are gone from the GPU and their released canvases
   * (`userData.released`, terrain/imagery.ts) cannot be uploaded again, so each is drawn anew from the sources (the
   * fetcher's cache first). Meanwhile the tile is grey and counts as missing (an export frame then says so); a draw that
   * fails leaves it so, and the next restore tries again. Tiles whose canvas is still alive upload it by themselves.
   */
  function restoreImagery(): void {
    if (disposed) return
    const { imagery } = opts
    forEachNode(roots, (node) => {
      const stale = node.texture
      const material = node.mesh?.material
      if (!stale?.userData.released || !material) return
      material.map = null
      material.color.setHex(NO_IMAGERY_COLOR)
      material.needsUpdate = true
      node.imageryMissing = true
      changed = true
      io.loadImageryTexture(node.key, imagery, io.fetcher, { zoomOffset: node.imageryOffset, priority: 0 }).then(
        (fresh) => {
          // the tile went away (or the engine was rebuilt) while the imagery was coming
          if (disposed || node.texture !== stale) {
            if (fresh) disposeTexture(fresh)
            return
          }
          if (!fresh) return
          material.map = fresh
          material.color.setHex(0xffffff)
          material.needsUpdate = true
          node.texture = fresh
          node.imageryMissing = fresh.userData.incomplete === true
          disposeTexture(stale)
          changed = true
        },
        () => {},
      )
    })
  }

  /** finer textures on their way (`upgradeImagery`) */
  let upgradingCount = 0

  /**
   * A drawn tile at the deepest zoom whose cells grew on screen (`imageryOffsetOf` above what its texture holds): true
   * while a finer texture is still to come, started here at fetch rank `rank` unless `start` is false or one is on its
   * way. The tile keeps its texture meanwhile, and for good when every attempt failed: the picture is whole, only less
   * sharp there.
   */
  function upgradeImagery(node: TileNode, rank: number, start: boolean): boolean {
    const wanted = imageryOffsetOf(node)
    if (wanted <= node.imageryOffset || !node.texture || !node.mesh || node.imageryMissing) return false
    if (node.upgradeFailures >= attemptLimit()) return false
    const running = node.imageryUpgrade
    if (running && running.offset >= wanted) return true
    if (!start || now() < node.upgradeRetryAt) return true
    running?.controller.abort()
    if (!running) upgradingCount++
    const controller = new AbortController()
    const upgrade = { offset: wanted, controller }
    node.imageryUpgrade = upgrade
    const stale = node.texture
    const material = node.mesh.material
    const settle = (fresh: Texture | undefined, failed: boolean) => {
      if (node.imageryUpgrade !== upgrade || disposed) {
        if (fresh) disposeTexture(fresh)
        return
      }
      node.imageryUpgrade = undefined
      upgradingCount--
      if (failed || !fresh || fresh.userData.incomplete === true || node.texture !== stale) {
        if (fresh) disposeTexture(fresh)
        node.upgradeFailures++
        node.upgradeRetryAt = now() + retryDelay(node.upgradeFailures)
        return
      }
      material.map = fresh
      material.needsUpdate = true
      node.texture = fresh
      node.imageryOffset = wanted
      node.upgradeFailures = 0
      disposeTexture(stale)
      countTexture(node, fresh)
      changed = true
    }
    io.loadImageryTexture(node.key, opts.imagery, io.fetcher, { zoomOffset: wanted, signal: controller.signal, priority: rank }).then(
      (fresh) => settle(fresh, false),
      (error: unknown) => {
        if (!isAbortError(error)) settle(undefined, true)
      },
    )
    return true
  }

  /** GPU bytes of each loaded tile's imagery texture (mipmaps included), and their sum (`textureBudgetBytes`) */
  const textureBytes = new WeakMap<TileNode, number>()
  let totalTextureBytes = 0
  function countTexture(node: TileNode, texture: Texture | undefined): void {
    const image = texture?.image as { width?: number; height?: number } | null | undefined
    const bytes = image?.width && image.height ? (image.width * image.height * 4 * 4) / 3 : 0
    totalTextureBytes += bytes - (textureBytes.get(node) ?? 0)
    textureBytes.set(node, bytes)
  }

  /** Free GPU resources and cached grid of one node; the node stays in the tree. */
  function unloadNode(node: TileNode): void {
    cancelLoad(node)
    countTexture(node, undefined)
    if (node.mesh) {
      group.remove(node.mesh)
      node.mesh.material.dispose()
      node.mesh = undefined
      changed = true
    }
    if (node.geometry) {
      disposeTileGeometry(node.geometry)
      node.geometry = undefined
    }
    if (node.texture) {
      disposeTexture(node.texture)
      node.texture = undefined
    }
    if (node.state === 'ready') readyCount--
    else if (node.state === 'failed' && !node.noData) failedCount--
    if (node.dirty) {
      node.dirty = false
      dirtyCount--
    }
    node.grid = undefined // the height field keeps its own (LRU) copy
    node.state = 'empty'
    node.noData = false
    node.imageryMissing = false
    node.imageryOffset = 0
    node.failure = undefined
    node.resetBounds()
  }

  function disposeSubtree(root: TileNode): void {
    forEachNode([root], unloadNode, true)
    root.children = undefined
  }

  function disposeTree(): void {
    for (let i = 0; i < roots.length; i++) disposeSubtree(roots[i])
    roots = []
    rendered.length = 0
    casters.length = 0
    selection.toRender.length = 0
    selection.toLoad.length = 0
    selection.pendingVisible = 0
    loadingCount = 0
    readyCount = 0
    failedCount = 0
    dirtyCount = 0
  }

  // --- unloading ------------------------------------------------------------------

  function hasRenderedDescendant(node: TileNode): boolean {
    for (let i = 0; i < rendered.length; i++) {
      if (node.isAncestorOf(rendered[i])) return true
    }
    return false
  }

  /** clock of `keepUntil`: the film frame during an export with frame retention, else wall time */
  const retentionTime = () => (retention ? retention.frame : now())

  /**
   * Post-order sweep. Unloads stale nodes (past their `keepUntil` and not
   * an ancestor of a rendered node) and collapses idle subtrees. Returns true if the node can be
   * dropped from the tree.
   */
  function sweepNode(node: TileNode, time: number): boolean {
    const stale = node.keepUntil < time
    const children = node.children
    if (children) {
      let allDroppable = true
      for (let i = 0; i < 4; i++) {
        if (!sweepNode(children[i], time)) allDroppable = false
      }
      if (allDroppable && stale) {
        for (let i = 0; i < 4; i++) {
          if (children[i].state === 'failed' && !children[i].noData) failedCount--
        }
        node.children = undefined
      }
    }
    if (stale && node.parent !== undefined && (node.state === 'ready' || node.state === 'loading')) {
      if (!hasRenderedDescendant(node)) unloadNode(node)
    }
    return stale && node.children === undefined && (node.state === 'empty' || node.state === 'failed')
  }

  function sweep(): void {
    const time = retentionTime()
    for (let i = 0; i < roots.length; i++) sweepNode(roots[i], time)
  }

  /** Least recently visited first (a prefetch counts half a frame after its update); the deeper first on a tie. */
  function leastRecent(a: TileNode, b: TileNode): number {
    return a.lastVisitedFrame - b.lastVisitedFrame || b.key.z - a.key.z
  }

  /**
   * Hard cap: past `maxResidentTiles` tiles loaded or loading (plus `reserve` loads about to start), unload or cancel
   * the tiles the current selection did not visit (so neither a drawn tile, a shadow caster nor an ancestor of one),
   * least recently visited first. Roots stay, like in the sweep. The view itself fits through `solveLodLevel`.
   */
  /**
   * Past `textureBudgetBytes`, unload the tiles this frame does not draw, the least needed first: the ones the retention
   * no longer keeps for a coming frame (`keepUntil`), then the least recently visited. During a dive the coarse levels
   * left behind go first; a prefetched tile goes only when nothing else is left, and is loaded again when its frame comes.
   */
  function enforceTextureBudget(): void {
    const budget = cfg.textureBudgetBytes
    if (!(totalTextureBytes > budget)) return
    evictTextures(budget * TEXTURE_BUDGET_FLOOR)
  }

  /**
   * Unload tiles this frame does not draw until the textures weigh `target` at most, the least needed first. During an
   * export the film says which: the tiles the frames already rendered left behind first, then the ones needed the
   * farthest ahead (`neededAt`), so the frames about to be rendered keep theirs. `laterThan`: only the left-behind tiles
   * and those needed after that film frame (room for a look-ahead is never taken from an earlier frame's tiles). The
   * preview has no such order: the tiles its retention no longer keeps first (`keepUntil`), then the least recently visited.
   */
  function evictTextures(target: number, laterThan = -Infinity): void {
    const viewFrame = retention ? retention.frame : undefined
    const past = (node: TileNode) => viewFrame !== undefined && node.neededAt < viewFrame
    const evictable: TileNode[] = []
    forEachNode(roots, (node) => {
      if (node.state !== 'ready' || node.parent === undefined || node.lastVisitedFrame === frame || node.mesh?.visible) return
      if (viewFrame !== undefined && !past(node) && node.neededAt <= laterThan) return
      evictable.push(node)
    })
    if (viewFrame === undefined) evictable.sort((a, b) => a.keepUntil - b.keepUntil || leastRecent(a, b))
    else evictable.sort((a, b) => Number(past(b)) - Number(past(a)) || (past(a) ? a.neededAt - b.neededAt : b.neededAt - a.neededAt) || leastRecent(a, b))
    for (let i = 0; i < evictable.length && totalTextureBytes > target; i++) {
      if (!hasRenderedDescendant(evictable[i])) unloadNode(evictable[i])
    }
  }

  function enforceCap(reserve: number): void {
    const cap = cfg.maxResidentTiles - reserve
    if (readyCount + loadingCount <= cap) return
    const evictable: TileNode[] = []
    forEachNode(roots, (node) => {
      if ((node.state === 'ready' || node.state === 'loading') && node.parent !== undefined && node.lastVisitedFrame !== frame) {
        evictable.push(node)
      }
    })
    evictable.sort(leastRecent)
    for (let i = 0; i < evictable.length && readyCount + loadingCount > cap; i++) unloadNode(evictable[i])
  }

  /** error target of the selections at the current level of detail (exactly `errorTargetPx` at level 0) */
  const errorTarget = () => opts.errorTargetPx * LOD_STEP ** lodLevel

  /** true if the selection at `level` holds at most `limit` tiles (`selectionParams` set for this update) */
  function fits(level: number, limit: number): boolean {
    selectionParams.errorTargetPx = opts.errorTargetPx * LOD_STEP ** level
    return countSelection(roots, cameraState, selectionParams, limit) <= limit
  }

  /**
   * With a tile budget, a level of detail whose selection fits `maxResidentTiles`: a larger error target coarsens the
   * distant tiles first, the near ones stay at their level. The level is kept from one update to the next and goes finer
   * only when that fits within `LOD_RELAX_SHARE` of the budget (no back and forth): one step per update in the preview,
   * as many as fit in an export. An export used to solve it from scratch at every update: the level then moved every few
   * frames, both ways, and the ground changed definition in the film (18 changes over the 150 frames of the test dive, 3 now).
   */
  function solveLodLevel(): void {
    const budget = cfg.maxResidentTiles
    if (budget === Infinity) return
    let level = lodLevel
    const relaxed = Math.floor(budget * LOD_RELAX_SHARE)
    while (level > 0 && fits(level - 1, relaxed)) {
      level--
      // the preview: one step per update. An export goes as fine as the margin allows, so the frame it waits for gets its level
      if (!retention) break
    }
    if (!fits(level, budget)) {
      // fits() only gets easier with the level: bisect for the first one that does (MAX_LOD_LEVEL if none)
      let low = Math.min(level + 1, MAX_LOD_LEVEL)
      let high = MAX_LOD_LEVEL
      while (low < high) {
        const mid = (low + high) >> 1
        if (fits(mid, budget)) high = mid
        else low = mid + 1
      }
      level = low
    }
    lodLevel = level
  }

  // --- dirty geometries (exaggeration change) -------------------------------------

  function markAllDirty(): void {
    ctx.exaggeration = opts.exaggeration
    forEachNode(roots, (node) => {
      if (node.state === 'ready' && node.grid) {
        if (!node.dirty) {
          node.dirty = true
          dirtyCount++
        }
      } else if (!node.geometry) {
        node.resetBounds()
      }
    })
  }

  function rebuildGeometry(node: TileNode): void {
    node.dirty = false
    dirtyCount--
    if (!node.grid || !node.mesh) return
    const result = buildGeometryFor(node, node.grid)
    if (node.geometry) disposeTileGeometry(node.geometry)
    node.geometry = result.geometry
    node.mesh.geometry = result.geometry
    node.setGeometryBounds(result.geometry)
    changed = true
  }

  /** nodes whose mesh a worker is building again, and whether the workers can do it (false once one failed) */
  const remeshing = new Set<TileNode>()
  let meshWorkers = true

  /** Mesh the node's grid in a worker; the page's own build takes over where the workers cannot. */
  function rebuildOffThread(node: TileNode): void {
    const grid = node.grid
    if (!grid || !io.buildMesh) return
    const geometry = { segments: opts.segments, exaggeration: opts.exaggeration, skirtDepthM: skirtDepthFor(node) }
    remeshing.add(node)
    io.buildMesh({ grid, key: node.key, origin: opts.frame.origin, geometry }).then(
      (arrays) => {
        remeshing.delete(node)
        if (disposed || !node.dirty || !node.mesh || node.grid !== grid) return // gone, or rebuilt meanwhile
        if (!arrays) {
          meshWorkers = false
          return // the next frames mesh it here
        }
        if (geometry.segments !== opts.segments || geometry.exaggeration !== opts.exaggeration || geometry.skirtDepthM !== skirtDepthFor(node)) return // changed again: the next frames mesh it again
        node.dirty = false
        dirtyCount--
        const result = geometryFromArrays(arrays)
        if (node.geometry) disposeTileGeometry(node.geometry)
        node.geometry = result.geometry
        node.mesh.geometry = result.geometry
        node.setGeometryBounds(result.geometry)
        changed = true
      },
      () => {
        remeshing.delete(node)
        meshWorkers = false
      },
    )
  }

  function rebuildDirty(): void {
    let budget = cfg.rebuildsPerFrame
    const useWorkers = meshWorkers && io.buildMesh !== undefined
    const rebuild = (node: TileNode): void => {
      if (!useWorkers) {
        rebuildGeometry(node)
        budget--
      } else if (!remeshing.has(node) && remeshing.size < MAX_REMESHING) {
        rebuildOffThread(node) // in the workers: the page pays only the attachment of the buffers, as the tiles' own build
      }
    }
    for (let i = 0; i < rendered.length && (budget > 0 || useWorkers); i++) {
      if (rendered[i].dirty) rebuild(rendered[i])
    }
    if ((budget > 0 || useWorkers) && dirtyCount > 0) {
      forEachNode(roots, (node) => {
        if ((budget > 0 || useWorkers) && node.dirty) rebuild(node)
      })
    }
  }

  // --- change notifications ---------------------------------------------------------

  /** `pendingTiles` = nodes loading + nodes the last selection wanted but could not start. */
  function refreshStats(pendingTiles: number, pendingVisibleTiles = 0, missingVisibleTiles = 0): void {
    stats.visibleTiles = rendered.length
    stats.loadedTiles = readyCount
    stats.pendingTiles = pendingTiles
    stats.failedTiles = failedCount
    stats.pendingVisibleTiles = pendingVisibleTiles
    stats.missingVisibleTiles = missingVisibleTiles
    stats.lodFactor = LOD_STEP ** lodLevel
  }

  function flushChange(): void {
    if (!changed) return
    changed = false
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        if (import.meta.env.DEV) console.error('[terrain] onChange listener threw', error)
      }
    }
  }

  // --- visibility -------------------------------------------------------------------

  function hideAll(nodes: TileNode[]): void {
    for (let i = 0; i < nodes.length; i++) {
      const mesh = nodes[i].mesh
      if (mesh) mesh.visible = false
    }
    nodes.length = 0
  }

  /**
   * Shadow casters: the ready nodes the selection visited but culled (outside the view frustum) and that no
   * drawn tile covers. A ridge between the view and a low sun is often behind or beside the camera; its
   * mesh stays visible so it reaches the shadow map, and three's frustum culling keeps it out of the main pass.
   */
  function collectCasters(node: TileNode): void {
    if (node.lastVisitedFrame !== frame || node.mesh?.visible) return
    if (!cameraState.frustum.intersectsSphere(node.boundingSphere)) {
      if (node.state === 'ready' && node.mesh) {
        node.mesh.visible = true
        casters.push(node)
      }
      return
    }
    const children = node.children
    if (children) for (let i = 0; i < 4; i++) collectCasters(children[i])
  }

  // --- public API -------------------------------------------------------------------

  function update(camera: PerspectiveCamera, viewportHeightPx: number): void {
    if (disposed) return
    frame++
    updateCameraState(cameraState, camera, viewportHeightPx)
    selectionParams.maxZoom = opts.maxZoom
    selectionParams.detailArea = opts.detailArea
    selectionParams.frame = frame
    selectionParams.exporting = exporting
    selectionParams.now = now()
    selectionParams.keepUntil = retention ? retention.frame + retention.keepFrames : selectionParams.now + cfg.unloadAfterMs
    selectionParams.neededAt = retention?.frame
    selectionParams.viewFrame = retention?.frame
    solveLodLevel()
    selectionParams.errorTargetPx = errorTarget()
    selectTiles(roots, cameraState, selectionParams, selection)

    // Visibility: only the selected nodes draw.
    renderedBefore.length = 0
    for (let i = 0; i < rendered.length; i++) renderedBefore.push(rendered[i])
    hideAll(rendered)
    hideAll(casters)
    const toRender = selection.toRender
    let upgradesPending = 0
    for (let i = 0; i < toRender.length; i++) {
      const node = toRender[i]
      if (node.mesh) {
        node.mesh.visible = true
        rendered.push(node)
        // the view is final once its near tiles have the imagery level the screen shows
        if (node.key.z >= opts.maxZoom && upgradeImagery(node, i, upgradingCount < cfg.maxConcurrentLoads || node.imageryUpgrade !== undefined))
          upgradesPending++
      }
    }
    for (let i = 0; i < roots.length; i++) collectCasters(roots[i])
    // sampleHeight follows the drawn tiles: what is draped on them must follow too
    if (rendered.length !== renderedBefore.length || rendered.some((node, i) => node !== renderedBefore[i])) changed = true

    // Loads, highest priority first, within the concurrency budget; room is made for them under the cap first.
    const toLoad = selection.toLoad
    enforceCap(Math.max(0, Math.min(toLoad.length, cfg.maxConcurrentLoads - loadingCount)))
    enforceTextureBudget()
    const deferCulled = !exporting && cfg.deferCulledLoads && selection.pendingVisible > 0
    let started = 0
    for (let i = 0; i < toLoad.length && loadingCount < cfg.maxConcurrentLoads; i++) {
      const culled = toLoad[i].priority < 0
      // the preview of a phone: the tiles outside the view wait until the view has all its own (toLoad is sorted, they come last)
      if (culled && deferCulled) break
      // an export: the children outside the view are fetched after the look-ahead, not before it
      startLoad(toLoad[i], culled && (exporting || cfg.deferCulledLoads) ? CULLED_RANK + i : i)
      started++
    }

    if (dirtyCount > 0) rebuildDirty()
    if (frame % cfg.sweepEveryFrames === 0) sweep()

    refreshStats(loadingCount + (toLoad.length - started) + upgradesPending, selection.pendingVisible + upgradesPending, selection.missingVisible)
    flushChange()
  }

  /**
   * Fetch ranks of prefetches start here: after any request of the current view (lower rank = sooner), and fetched
   * at a low network priority (`BACKGROUND_PRIORITY`).
   */
  const PREFETCH_RANK = BACKGROUND_PRIORITY
  /** Fetch ranks of retries start here: after the prefetches. */
  const RETRY_RANK = 2 * PREFETCH_RANK
  /** The view's off-screen children are fetched after the look-ahead of an export, and in the background on a phone's preview (the look-ahead's ranks stay far below this). */
  const CULLED_RANK = PREFETCH_RANK + 10_000
  /** Loads the look-ahead of an export started and that are still in flight: its share is counted apart from the view's. */
  const prefetchLoads = new Set<TileNode>()
  function prefetchLoadsInFlight(): number {
    for (const node of prefetchLoads) if (node.state !== 'loading') prefetchLoads.delete(node)
    return prefetchLoads.size
  }

  function prefetch(camera: PerspectiveCamera, viewportHeightPx: number, atFrame?: number): number {
    if (disposed) return 0
    updateCameraState(prefetchCameraState, camera, viewportHeightPx)
    selectionParams.errorTargetPx = errorTarget()
    selectionParams.maxZoom = opts.maxZoom
    selectionParams.detailArea = opts.detailArea
    selectionParams.frame = frame + 0.5 // after the view of this frame: a tile ahead outlasts one behind in the cap's order
    selectionParams.now = now()
    selectionParams.keepUntil = retention ? retention.frame + retention.prefetchKeepFrames : selectionParams.now + cfg.prefetchKeepMs
    selectionParams.neededAt = retention ? (atFrame ?? retention.frame + 1) : undefined
    selectionParams.viewFrame = retention?.frame
    selectTiles(roots, prefetchCameraState, selectionParams, prefetchSelection)
    const limit = Math.max(1, Math.floor(cfg.maxConcurrentLoads * cfg.prefetchLoadShare))
    const toLoad = prefetchSelection.toLoad
    let started = 0
    // An export: the look-ahead has its own share, whatever the frame being waited for loads (the view's loads would
    // otherwise starve it exactly when it matters); the fetcher still serves the view first (rank) within its own
    // connection limit. The preview: the look-ahead only uses what the view leaves of the budget.
    const inFlight = () => (exporting ? prefetchLoadsInFlight() : loadingCount)
    // an export: room for this coming frame is made from what the rendered frames left behind, then from the tiles of
    // frames farther ahead than this one. The look-ahead only stops when everything loaded is needed sooner
    const gate = cfg.textureBudgetBytes * PREFETCH_BUDGET_SHARE
    if (retention && atFrame !== undefined && totalTextureBytes > gate && toLoad.length > 0) evictTextures(gate * TEXTURE_BUDGET_FLOOR, atFrame)
    // only what that camera would draw (priority >= 0, sorted first), never its off-screen children; none past the cap
    for (
      let i = 0;
      i < toLoad.length &&
      inFlight() < limit &&
      readyCount + loadingCount < cfg.maxResidentTiles &&
      !(totalTextureBytes > cfg.textureBudgetBytes * PREFETCH_BUDGET_SHARE) &&
      toLoad[i].priority >= 0;
      i++
    ) {
      startLoad(toLoad[i], PREFETCH_RANK + i)
      if (exporting && toLoad[i].state === 'loading') prefetchLoads.add(toLoad[i])
      started++
    }
    // the finer imagery that camera will show on the tiles already there
    const ahead = prefetchSelection.toRender
    for (let i = 0; i < ahead.length && upgradingCount < limit && !(totalTextureBytes > cfg.textureBudgetBytes * PREFETCH_BUDGET_SHARE); i++) {
      const node = ahead[i]
      if (node.key.z >= opts.maxZoom && node.imageryUpgrade === undefined && upgradeImagery(node, PREFETCH_RANK + i, true) && node.imageryUpgrade !== undefined)
        started++
    }
    return started
  }

  /** Tile drawn at lon/lat, else (off the view, or not drawn yet) the deepest loaded one there. */
  function surfaceNodeAt(f: { x: number; y: number }): TileNode | undefined {
    let node: TileNode | undefined
    let n = 1
    for (let i = 0; i < roots.length; i++) {
      const { z, x, y } = roots[i].key
      n = 2 ** z
      if (x === Math.floor(f.x * n) && y === Math.floor(f.y * n)) {
        node = roots[i]
        break
      }
    }
    let loaded: TileNode | undefined
    while (node) {
      if (node.grid) {
        if (node.mesh?.visible) return node
        loaded = node
      }
      if (!node.children) break
      n *= 2
      node = node.children[(Math.floor(f.x * n) & 1) + 2 * (Math.floor(f.y * n) & 1)]
    }
    return loaded
  }

  function sampleHeight(lon: number, lat: number): number | undefined {
    const f = lonLatToTileFrac(lon, lat, 0, zeroFrac)
    const node = surfaceNodeAt(f)
    // the tile coordinates at zoom z are those at zoom 0 times 2^z, exactly
    if (node?.grid) return sampleTileMeshAt(node.key, node.grid, opts.segments, f.x * 2 ** node.key.z, f.y * 2 ** node.key.z)
    return io.heightField.sampleHeight(lon, lat)
  }

  function setOptions(partial: Partial<Omit<TerrainEngineOptions, 'frame' | 'area'>>): void {
    if (disposed) return
    const prev = opts
    raw = { ...raw, ...partial, frame: raw.frame, area: raw.area }
    opts = resolveOptions(raw)

    const terrainChanged = opts.terrain.id !== prev.terrain.id
    // the decoded grids depend on the cleaning: like a new source, everything is decoded again
    const cleanChanged = !sameDemClean(opts.demClean, prev.demClean)
    const sourcesChanged =
      terrainChanged ||
      cleanChanged ||
      opts.imagery.id !== prev.imagery.id ||
      opts.imageryZoomOffset !== prev.imageryZoomOffset ||
      opts.segments !== prev.segments
    if (sourcesChanged) {
      disposeTree()
      if (terrainChanged || cleanChanged) clearHeightField()
      buildTree()
      refreshStats(0)
      changed = true
      return
    }
    if (opts.exaggeration !== prev.exaggeration) markAllDirty()
    // errorTargetPx and maxZoom are read by the next update()
  }

  function setRetention(next: TerrainRetention | null): void {
    // `keepUntil` was stamped on the other clock: start over, the next views and prefetches stamp it again
    if ((next === null) !== (retention === null)) forEachNode(roots, (node) => (node.keepUntil = 0))
    retention = next && { ...next }
  }

  function setExporting(next: boolean): void {
    if (next === exporting) return
    exporting = next
    selectionParams.maxLoadAttempts = attemptLimit()
    if (!next) return
    // tiles that gave up before the export are tried again: the export waits for them. So are the tiles the preview kept
    // with grey patches after its last attempt (`imageryMissing`): left as they are, the first frame that shows one would
    // stop the export at once, without a single new try
    forEachNode(roots, (node) => {
      if (node.state === 'failed' && !node.noData) {
        node.failedAttempts = 0
        node.retryAt = 0
      } else if (node.state === 'ready' && node.imageryMissing) unloadNode(node)
    })
  }

  function caches(): TerrainCaches {
    return { bitmaps: io.fetcher.stats.cached, bitmapBytes: io.fetcher.cachedBytes, heightGrids: io.heightField.size ?? 0 }
  }

  function onChange(cb: () => void): () => void {
    listeners.add(cb)
    return () => {
      listeners.delete(cb)
    }
  }

  /** the network is back: the tiles waiting for a retry try at once */
  function onOnline(): void {
    if (disposed || !exporting) return
    forEachNode(roots, (node) => {
      if (node.state === 'failed' && !node.noData) node.retryAt = 0
    })
  }
  if (typeof addEventListener === 'function') addEventListener('online', onOnline)

  function dispose(): void {
    if (disposed) return
    disposed = true
    if (typeof removeEventListener === 'function') removeEventListener('online', onOnline)
    disposeTree()
    listeners.clear()
    clearHeightField()
    if (ownsFetcher) io.fetcher.clear()
    group.clear()
    refreshStats(0)
  }

  /** the tiles of the last view that failed: given up on first, then the ones still retried */
  function failures(): TileFailure[] {
    const describe = (node: TileNode, givenUp: boolean): TileFailure => ({
      tile: node.id,
      attempts: node.state === 'ready' ? attemptLimit() : node.failedAttempts,
      givenUp,
      ...(node.failure ?? { host: hostOf(buildTileUrl(opts.terrain, node.key)), layer: t('terrain.layer.elevation'), cause: t('terrain.cause.unknown') }),
    })
    return [...selection.missing.map((node) => describe(node, true)), ...selection.retrying.map((node) => describe(node, false))]
  }

  buildTree()

  const engine: TerrainEngine = { group, update, sampleHeight, setOptions, onChange, stats, prefetch, setRetention, setExporting, caches, dispose }
  failureReaders.set(engine, failures)
  imageryRestorers.set(engine, restoreImagery)
  return engine
}

// ---------------------------------------------------------------------------
// Tile failures (named in the error of an export that could not get its tiles)
// ---------------------------------------------------------------------------

/** A tile of the view that failed. */
export interface TileFailure extends TileFailureCause {
  /** 'z/x/y' */
  tile: string
  /** attempts made */
  attempts: number
  /** every attempt used (or drawn without all its imagery); false: it is still retried */
  givenUp: boolean
}

/** Scratch of `sampleHeight`, called thousands of times a frame by the labels' lines of sight: no allocation. */
const zeroFrac = { x: 0, y: 0 }

const failureReaders = new WeakMap<TerrainEngine, () => TileFailure[]>()
const imageryRestorers = new WeakMap<TerrainEngine, () => void>()

/** Draw again the imagery of the tiles whose canvas was released, once the WebGL context is back (no-op for an engine made elsewhere). */
export function restoreEngineImagery(engine: TerrainEngine | null | undefined): void {
  if (engine) imageryRestorers.get(engine)?.()
}

/** The tiles of the engine's last view that failed (given up on first); empty for an engine made elsewhere. */
export { hostOf }

export function viewTileFailures(engine: TerrainEngine | null | undefined): TileFailure[] {
  return (engine && failureReaders.get(engine)?.()) || []
}

const MAX_CAUSE = 80
/** meshes the workers rebuild at once after an exaggeration change (each one holds a worker for a few milliseconds) */
const MAX_REMESHING = 8

/** Host and short reason of a failed tile request (HTTP status, network error, decoding…). */
export function describeTileError(error: unknown, url: string, layer: string): TileFailureCause {
  let cause = error
  // the imagery wraps the error of its sub-tile
  while (!(cause instanceof TileFetchError) && cause instanceof Error && cause.cause !== undefined) cause = cause.cause
  if (cause instanceof TileFetchError) return { host: hostOf(cause.url), layer, cause: `HTTP ${cause.status}` }
  if (cause instanceof TypeError) return { host: hostOf(url), layer, cause: t('terrain.cause.network', { detail: cause.message.slice(0, MAX_CAUSE) }) }
  if (cause instanceof TileTimeoutError) return { host: hostOf(cause.url), layer, cause: t('terrain.cause.timeout', { seconds: cause.seconds }) }
  return { host: hostOf(url), layer, cause: errorMessage(cause).slice(0, MAX_CAUSE) }
}
