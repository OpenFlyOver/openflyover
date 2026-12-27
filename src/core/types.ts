/**
 * OpenFlyover — shared contracts between modules.
 * Do NOT change the shape of an exported interface without updating ARCHITECTURE.md and every consumer.
 *
 * Coordinate conventions (details: docs/architecture/overview.md "Coordinate conventions")
 * - lon/lat are WGS84 decimal degrees. Scene heights are metres above mean sea level, placed by the local frame as if
 *   they were ellipsoid heights: the scene sits N (geoid undulation) too low, which only matters to what reads it in
 *   true ECEF (atmosphere, clouds: `mslLocalToEcef` in src/geo/geoid.ts).
 * - ECEF is Earth-Centred Earth-Fixed (metres), right-handed, X through lon=0/lat=0, Z through the north pole.
 * - The Three.js scene lives in a LOCAL FRAME tangent to the ellipsoid at the trip centroid: +X east, +Y up, +Z south,
 *   origin at height 0. ECEF -> local conversions run in JS doubles so float32 GPU buffers keep millimetre precision.
 * - Tile keys use the Google/XYZ Web Mercator scheme: y = 0 at the north edge.
 */
import type { BufferGeometry, Group, Matrix4, PerspectiveCamera, Texture, Vector3 } from 'three'

// ---------------------------------------------------------------------------
// Geography
// ---------------------------------------------------------------------------

export interface LonLat {
  lon: number
  lat: number
}

export interface LonLatBounds {
  west: number
  south: number
  east: number
  north: number
}

/** Local tangent frame (X east, Y up, Z south) centred on `origin`. */
export interface LocalFrame {
  origin: LonLat
  /** ECEF position of the origin (height 0). */
  originEcef: Vector3
  /** local -> ECEF */
  localToEcef: Matrix4
  /** ECEF -> local */
  ecefToLocal: Matrix4
  /** lon/lat in degrees, height in metres -> local Three.js coordinates. */
  toLocal(lon: number, lat: number, height: number, target?: Vector3): Vector3
  /** local Three.js coordinates -> lon/lat degrees + ellipsoid height. */
  toLonLat(local: Vector3): { lon: number; lat: number; height: number }
}

// ---------------------------------------------------------------------------
// Tracks (GPX / FIT)
// ---------------------------------------------------------------------------

export interface TrackPoint {
  lon: number
  lat: number
  /** metres, as recorded by the device (may be undefined) */
  ele?: number
  /** milliseconds since epoch */
  time?: number
  hr?: number
  cad?: number
  power?: number
  temp?: number
}

export interface TrackSegment {
  points: TrackPoint[]
}

export interface TrackStats {
  distanceM: number
  ascentM: number
  descentM: number
  durationS?: number
  minEle?: number
  maxEle?: number
  startTime?: number
  endTime?: number
  pointCount: number
}

export interface Track {
  /** stable unique id (e.g. crypto.randomUUID()) */
  id: string
  name: string
  source: 'gpx' | 'fit' | 'strava'
  activityType?: string
  segments: TrackSegment[]
  stats: TrackStats
  bounds: LonLatBounds
  /** CSS colour used for the 3D line and the UI swatch */
  color: string
  /** named points of the file (GPX <wpt>), attached to the first track of the file; absent when none */
  waypoints?: Waypoint[]
  /**
   * minutes the local clock of the recording was ahead of UTC (FIT activity local timestamp, GPX times written with
   * an offset); absent when the file does not say
   */
  utcOffsetMin?: number
  /** the point times are estimated from a planned departure (« Prévoir la sortie », src/plan/timing.ts), not recorded */
  timesEstimated?: boolean
  /**
   * elevations read from the terrain source (« Calculer l'altitude », src/terrain/elevation.ts), not recorded: 'all'
   * when the file had none, 'gaps' when only the points without one were filled
   */
  elevationEstimated?: 'all' | 'gaps'
  /** with 'gaps': the points filled, `[segment, first, last]` index ranges (absent for completions made by earlier versions) */
  elevationFilled?: [number, number, number][]
  /** stretches flown above the ground (paragliding…), found at import (src/flyover/flights.ts); absent when none */
  flights?: Flight[]
  /** figures typed by hand over those of the points (« Corriger les chiffres »); absent when none is corrected */
  statsOverride?: StatsOverride
}

/** Figures of a track corrected by hand (a summit the GPS missed…): each one absent keeps the value of the points. */
export interface StatsOverride {
  distanceM?: number
  ascentM?: number
  maxEle?: number
  durationS?: number
  maxSpeedKmh?: number
}

/**
 * A stretch of a track in the air: drawn at its recorded height instead of on the ground. Distances on the scale of
 * `buildTrackPath` (metres).
 */
export interface Flight {
  startM: number
  endM: number
  /** constant error of the device's elevation (recorded minus ground where the track is on the ground), removed in the air */
  offsetM: number
  /** greatest height above the ground reached (metres) and where (metres along the track), measured at detection against the ground then; absent on flights saved before the records of flights */
  maxHeightM?: number
  maxHeightAtM?: number
}

/** A named point stored with a track (GPX <wpt>), not part of the path. */
export interface Waypoint {
  lon: number
  lat: number
  /** metres, as recorded (may be undefined) */
  ele?: number
  name: string
}

// ---------------------------------------------------------------------------
// Tile sources
// ---------------------------------------------------------------------------

/** Google/XYZ scheme, y = 0 at the north edge. */
export interface TileKey {
  z: number
  x: number
  y: number
}

export interface TileSourceBase {
  id: string
  name: string
  /**
   * URL template. Placeholders: {z} {x} {y}, {-y} (TMS-flipped y), {s} (one of `subdomains`).
   * May be a relative path starting with "/" when the Vite dev proxy is used (see vite.config.ts).
   */
  urlTemplate: string
  subdomains?: string[]
  minZoom: number
  maxZoom: number
  /** pixel size of one tile (256 or 512) */
  tileSize: number
  /** attribution text that MUST be displayed in the UI */
  attribution: string
  /** where the source has data; undefined = worldwide */
  coverage?: LonLatBounds
  /** other boxes with data, away from `coverage` (IGN: the French overseas territories) */
  alsoCovers?: readonly LonLatBounds[]
  /** outside `coverage`, the coarse tiles it still has the world over, up to this zoom (IGN: z12); finer ones are cropped from them */
  worldwideMaxZoom?: number
  /**
   * most requests at once to its server, to each of them with `subdomains` (`maxRequestsFor`, looked up by host: a
   * source on the same host as this one shares the limit); one that only speaks HTTP/1.1 gets 6 connections from the browser, and more requests would only
   * wait in our queues, ahead of the other sources'; undefined = no limit of ours
   */
  maxRequests?: number
}

/** How elevation is encoded in RGB tiles. */
export type DemEncoding = 'terrarium' | 'mapbox'

export interface TerrainSource extends TileSourceBase {
  kind: 'terrain'
  encoding: DemEncoding
}

export interface ImagerySource extends TileSourceBase {
  kind: 'imagery'
  /** photos drawn where this source's tile is blank (dated IGN photos: the latest ones, `imageryDates.ts`) */
  fallback?: ImagerySource
  /** a drawn map (topographic), not photos: listed apart in the picker */
  map?: true
}

/** Decoded elevation tile. Row-major, row 0 = north edge, metres (NaN = nodata). */
export interface HeightGrid {
  width: number
  height: number
  /** Float64 for the heights at the mesh vertices (`vertices`): the exact doubles the full grid gave there */
  data: Float32Array | Float64Array
  /**
   * The grid holds only the heights at the vertices of a tile mesh of this many segments a side ((vertices + 1)² values,
   * vertex i at u = i / vertices, `meshVertexGrid`): what a loaded tile keeps, since its mesh and the heights read on it
   * (`sampleTileMeshAt`) only ever sample those points. `sampleGrid` returns them as they are.
   */
  vertices?: number
}

// ---------------------------------------------------------------------------
// Terrain engine (framework-agnostic, drives a THREE.Group)
// ---------------------------------------------------------------------------

export interface TerrainEngineOptions {
  frame: LocalFrame
  terrain: TerrainSource
  imagery: ImagerySource
  /**
   * Imagery is fetched at zoom (terrain tile z + imageryZoomOffset) and composited into ONE texture
   * per terrain tile (2^offset x 2^offset sub-tiles). 0, 1 or 2. Default 1.
   */
  imageryZoomOffset: number
  /** area of interest (lon/lat); tiles entirely outside are never created */
  area: LonLatBounds
  /**
   * when set, only the tiles touching it refine down to `maxZoom`; the rest of `area` (the distant landscape of a
   * view from very high) stops at a coarse zoom
   */
  detailArea?: LonLatBounds
  /** vertical exaggeration, 1 = true scale */
  exaggeration: number
  /** screen-space error threshold in pixels (refine when error is larger). Default 3. */
  errorTargetPx: number
  /** clamp refinement; default = terrain.maxZoom */
  maxZoom?: number
  /** grid segments per tile edge; default 64 */
  segments?: number
  /** clean the elevation data of the sea when decoding (spikes, optional flattening to 0 m); default off */
  demClean?: DemCleanOptions
}

/** « Nettoyer le relief en mer »: how decoded elevation tiles are cleaned (see terrain/demClean.ts). */
export interface DemCleanOptions {
  /** replace isolated spikes standing out of a low (sea level) neighbourhood by the median of that neighbourhood */
  enabled: boolean
  /** also bring heights below 0 m to 0 m (flattens real depressions: off by default) */
  seaToZero: boolean
}

export interface TerrainStats {
  visibleTiles: number
  loadedTiles: number
  pendingTiles: number
  failedTiles: number
  /**
   * Tiles the current view still waits for before what it draws is final (in the frustum, loading or
   * queued); excludes shadow casters, off-screen children, prefetches and the retries of failed tiles. Used by the
   * video export.
   */
  pendingVisibleTiles?: number
  /**
   * Tiles of the view that will not get any better: given up on after every attempt (the parent is drawn instead), or
   * drawn with some imagery missing. Counted in a video export only: it reports the frame as incomplete.
   */
  missingVisibleTiles?: number
  /** error target multiplier that keeps the view within the tile budget of a phone or tablet (1 = full detail) */
  lodFactor?: number
}

/** Decoded data the engine keeps beside its tiles. */
export interface TerrainCaches {
  /** bitmaps in the fetcher's LRU (elevation and imagery) */
  bitmaps: number
  bitmapBytes?: number
  /** decoded elevation grids */
  heightGrids: number
}

/** Tile retention counted in film frames (video export on a phone) instead of wall time. */
export interface TerrainRetention {
  /** film frame being rendered (the engine's clock: it only has to grow) */
  frame: number
  /** frames the tiles of a view are kept after the last frame that visited them */
  keepFrames: number
  /** same for the tiles of a prefetch */
  prefetchKeepFrames: number
}

export interface TerrainEngine {
  /** add this to the scene once */
  readonly group: Group
  /** call once per frame before rendering */
  update(camera: PerspectiveCamera, viewportHeightPx: number): void
  /**
   * Terrain height at lon/lat as drawn (the mesh of the tile on screen there, else the deepest loaded tile), in
   * metres (true scale, NOT exaggerated), or undefined if no tile covering the point is loaded yet.
   */
  sampleHeight(lon: number, lat: number): number | undefined
  setOptions(partial: Partial<Omit<TerrainEngineOptions, 'frame' | 'area'>>): void
  /** subscribe to "something became ready/removed" (coalesced to at most once per frame). Returns unsubscribe. */
  onChange(cb: () => void): () => void
  readonly stats: TerrainStats
  /**
   * Request, after the current view's tiles, the missing tiles another camera would draw (e.g. an upcoming
   * frame of the video export). Changes neither what is drawn nor the stats; bounded to part of the load
   * budget. Returns the number of loads started.
   */
  prefetch?(camera: PerspectiveCamera, viewportHeightPx: number, atFrame?: number): number
  /**
   * Count the retention of the tiles in film frames (`TerrainRetention`, set again for every frame) instead of wall
   * time; `null` goes back to wall time. The export's tile waits and a phone's slow frames then no longer decide how
   * many tiles stay loaded.
   */
  setRetention?(retention: TerrainRetention | null): void
  /**
   * Video export: `pendingVisibleTiles` also waits for the retries of failed tiles of the view (fetched at once, after
   * `exportRetryDelayMs`, not last), and tiles that had given up are tried again. `false` at the end of the export.
   */
  setExporting?(exporting: boolean): void
  /** sizes of the decoded caches, for the export's breadcrumb (diagnostic) */
  caches?(): TerrainCaches
  dispose(): void
}

// ---------------------------------------------------------------------------
// Lower-level terrain building blocks (so quadtree/engine and data modules can be built in parallel)
// ---------------------------------------------------------------------------

export interface TileFetcherStats {
  inflight: number
  queued: number
  cached: number
  failed: number
}

/** Fetches and caches decoded ImageBitmaps with concurrency limiting and in-flight de-duplication. */
export interface TileFetcher {
  /**
   * Resolve to a decoded bitmap. `priority` lower = sooner. Rejects on HTTP/network error or abort.
   * Cached results are returned synchronously-resolved. `retryNetworkErrors: false`: a network error is retried once only (the
   * caller has a fallback; a request already queued for the URL keeps its own policy).
   */
  fetchBitmap(url: string, options?: { priority?: number; signal?: AbortSignal; retryNetworkErrors?: boolean }): Promise<ImageBitmap>
  readonly stats: TileFetcherStats
  /** approximate memory of the cached bitmaps (diagnostic) */
  readonly cachedBytes?: number
  clear(): void
}

export interface BuildTileGeometryOptions {
  /** grid segments per tile edge (vertices = (segments+1)^2 before skirts) */
  segments: number
  exaggeration: number
  /** how far the skirt hangs below the edge, metres (hides cracks between LOD levels) */
  skirtDepthM: number
}

export interface TileGeometryResult {
  geometry: BufferGeometry
  /** min / max of the (exaggerated) heights used, metres */
  minHeight: number
  maxHeight: number
}

export interface LoadImageryOptions {
  zoomOffset: number
  signal?: AbortSignal
  priority?: number
}

export type LoadImageryTexture = (key: TileKey, source: ImagerySource, fetcher: TileFetcher, options: LoadImageryOptions) => Promise<Texture | undefined>
