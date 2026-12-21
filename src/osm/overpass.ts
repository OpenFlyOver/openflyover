/**
 * OpenStreetMap landmarks near a track, through the public Overpass API (no key, ODbL data).
 *
 * One bounded query per track (a bounding box, or a few along it past `MAX_BOX_SPAN_M`): a plain box is by far the
 * cheapest Overpass form, where `around:` on a polyline times out on the public server (docs/sources.md); the exact
 * distance to the track is computed here (`landmarks.ts`). Changing the kinds or the distance only filters the cache.
 *
 * Usage policy: one request at a time (the public server grants two slots per address and answers 429 beyond: running
 * two of ours would take both, and the retry logic would then fail more often than the queue costs; docs/sources.md),
 * cached in memory and in the platform storage (at most `MAX_CACHE_TOTAL_CHARS` in all, oldest dropped first), one retry on a
 * busy answer (429 / 502 / 503 / 504, or a 200 whose `remark` says the query failed) then the next of `OVERPASS_ENDPOINTS`.
 * The POST body is form-encoded so the browser sends a "simple" CORS request: overpass-api.de answers the OPTIONS preflight with 406.
 */
import { cyrb53 } from '../core/math'
import type { LonLat, LonLatBounds, Track } from '../core/types'
import { getPlatform, type KeyValueStore } from '../platform'
import { t } from '../i18n'

/** Main public instance, then VK Maps (no rate limit stated, listed on the OSM wiki); both send CORS headers. */
export const OVERPASS_ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'] as const

export function osmAttribution(): string {
  return t('landmarks.attribution')
}

/** Largest landmark distance offered by the UI (metres): the query covers it once and for all. */
export const MAX_LANDMARK_DISTANCE_M = 3000
/** Largest side of one query box before the margin (metres): a longer track gets several boxes along it. */
export const MAX_BOX_SPAN_M = 40_000
/** Simplification tolerance of the track before chunking it into boxes (metres). */
const SIMPLIFY_TOLERANCE_M = 200
/** Server-side time limit of the query (seconds). */
export const QUERY_TIMEOUT_S = 60
/** Wait before retrying a busy server when it sends no Retry-After (milliseconds). */
export const BUSY_RETRY_DELAY_MS = 15_000
/** HTTP statuses of a busy server: retried, then the next endpoint (a full overpass-api.de answers 502). */
export const BUSY_STATUSES: readonly number[] = [429, 502, 503, 504]
/** A result serialised beyond this many characters is not written to the persistent cache (it would evict the others). */
export const MAX_CACHE_ENTRY_CHARS = 1_500_000
/** All the persistent cache together (characters): the browser grants about 5 M to everything the application stores. */
export const MAX_CACHE_TOTAL_CHARS = 3_000_000
/** Persistent cache lifetime (milliseconds): OSM names and summits change slowly. */
export const CACHE_TTL_MS = 30 * 24 * 3600 * 1000

const CACHE_PREFIX = 'openflyover.osm.v1.'

export type OsmKind = 'peak' | 'pass' | 'hut' | 'lake' | 'waterfall' | 'place' | 'viewpoint' | 'glacier' | 'waterPoint'

export const OSM_KINDS: readonly OsmKind[] = ['peak', 'pass', 'hut', 'lake', 'waterfall', 'place', 'viewpoint', 'glacier', 'waterPoint']

/** Name of a drinking water point without one (most fountains and taps have none). */
export const unnamedDrinkingWater = (): string => t('landmarks.overpass.drinkingWater')

/** A named OSM element, reduced to what the landmarks need. */
export interface OsmFeature {
  /** "node/123", "way/45", "relation/6" */
  id: string
  kind: OsmKind
  /** French name when tagged (`name:fr`), else `name` */
  name: string
  /** node position, or the centre of the bounding box of a way / relation (`out bb`) */
  lon: number
  lat: number
  /** raw `ele` tag (parsed by `landmarks.ts`) */
  ele?: string
  /** finer type: `place` value (city / town / village / hamlet), `volcano`, `wilderness_hut`, `water` value… */
  detail?: string
  /** places only: bounding box of a place mapped as a way or relation (its distance to the track is measured to it) */
  area?: LonLatBounds
  /** places only: raw `population` tag (parsed by `landmarks.ts`) */
  population?: string
}

// ---------------------------------------------------------------------------
// Query
// ---------------------------------------------------------------------------

/** Metres per degree of latitude (and of longitude at the equator), for the planar approximations below. */
export const M_PER_DEG = 111_320

/** Distance (metres) between two nearby points, equirectangular around `a`. */
export function planarDistanceM(a: LonLat, b: LonLat): number {
  const k = Math.cos((a.lat * Math.PI) / 180)
  return Math.hypot((b.lon - a.lon) * k, b.lat - a.lat) * M_PER_DEG
}

/** Perpendicular distance (metres) of p to segment ab, equirectangular around a. */
export function segmentDistanceM(p: LonLat, a: LonLat, b: LonLat): number {
  const k = Math.cos((a.lat * Math.PI) / 180)
  const bx = (b.lon - a.lon) * k
  const by = b.lat - a.lat
  const px = (p.lon - a.lon) * k
  const py = p.lat - a.lat
  const len2 = bx * bx + by * by
  const t = len2 > 0 ? Math.min(1, Math.max(0, (px * bx + py * by) / len2)) : 0
  return Math.hypot(px - t * bx, py - t * by) * M_PER_DEG
}

/** Douglas-Peucker simplification (iterative); keeps the first and last points. */
export function simplifyLine(points: readonly LonLat[], toleranceM: number): LonLat[] {
  if (points.length <= 2) return points.slice()
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length > 0) {
    const [first, last] = stack.pop()!
    let maxD = -1
    let index = -1
    for (let i = first + 1; i < last; i++) {
      const d = segmentDistanceM(points[i], points[first], points[last])
      if (d > maxD) {
        maxD = d
        index = i
      }
    }
    if (index >= 0 && maxD > toleranceM) {
      keep[index] = 1
      stack.push([first, index], [index, last])
    }
  }
  return points.filter((_, i) => keep[i] === 1)
}

/** Insert points so that no segment is longer than `stepM` (a straight track still gets several boxes). */
function subdivide(points: readonly LonLat[], stepM: number): LonLat[] {
  const out: LonLat[] = []
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (i > 0) {
      const a = points[i - 1]
      const n = Math.ceil(planarDistanceM(a, p) / stepM)
      for (let k = 1; k < n; k++) out.push({ lon: a.lon + ((p.lon - a.lon) * k) / n, lat: a.lat + ((p.lat - a.lat) * k) / n })
    }
    out.push(p)
  }
  return out
}

function spanM(b: LonLatBounds): number {
  const k = Math.cos((((b.south + b.north) / 2) * Math.PI) / 180)
  return Math.max((b.east - b.west) * k, b.north - b.south) * M_PER_DEG
}

function expand(b: LonLatBounds, marginM: number): LonLatBounds {
  const dLat = marginM / M_PER_DEG
  const dLon = marginM / (M_PER_DEG * Math.cos((((b.south + b.north) / 2) * Math.PI) / 180))
  return { west: b.west - dLon, south: b.south - dLat, east: b.east + dLon, north: b.north + dLat }
}

/**
 * Boxes covering the track with `marginM` around it: one box, or several along the (simplified) track when
 * it spans more than `maxSpanM`, consecutive boxes sharing a vertex so the corridor has no gap.
 */
export function corridorBoxes(track: Track, marginM = MAX_LANDMARK_DISTANCE_M, maxSpanM = MAX_BOX_SPAN_M): LonLatBounds[] {
  const points = subdivide(
    simplifyLine(
      track.segments.flatMap((s) => s.points),
      SIMPLIFY_TOLERANCE_M,
    ),
    maxSpanM / 4,
  )
  if (points.length === 0) return []
  const boxes: LonLatBounds[] = []
  let box: LonLatBounds = { west: points[0].lon, south: points[0].lat, east: points[0].lon, north: points[0].lat }
  for (let i = 1; i < points.length; i++) {
    const p = points[i]
    const grown: LonLatBounds = {
      west: Math.min(box.west, p.lon),
      south: Math.min(box.south, p.lat),
      east: Math.max(box.east, p.lon),
      north: Math.max(box.north, p.lat),
    }
    if (spanM(grown) > maxSpanM && (box.west !== box.east || box.south !== box.north)) {
      boxes.push(box)
      const prev = points[i - 1]
      box = {
        west: Math.min(prev.lon, p.lon),
        south: Math.min(prev.lat, p.lat),
        east: Math.max(prev.lon, p.lon),
        north: Math.max(prev.lat, p.lat),
      }
    } else {
      box = grown
    }
  }
  boxes.push(box)
  return boxes.map((b) => expand(b, marginM))
}

/** Overpass statements of the kinds; every one requires a name except drinking water (named `UNNAMED_DRINKING_WATER`). */
const STATEMENTS: readonly string[] = [
  'node["natural"~"^(peak|volcano|saddle)$"]["name"]',
  'node["mountain_pass"="yes"]["name"]',
  'nwr["tourism"~"^(alpine_hut|wilderness_hut)$"]["name"]',
  'nwr["natural"="water"]["name"]["water"!~"^(river|stream|canal|ditch|drain|wastewater|moat)$"]',
  'node["waterway"="waterfall"]["name"]',
  'nwr["place"~"^(city|town|village|hamlet)$"]["name"]',
  'node["tourism"="viewpoint"]["name"]',
  'nwr["natural"="glacier"]["name"]',
  'node["amenity"="drinking_water"]',
  'node["natural"="spring"]["name"]',
]

/** Overpass bounding box filter `(south,west,north,east)`, 1e-5° (~1 m). */
export function overpassBbox(b: LonLatBounds): string {
  return `(${b.south.toFixed(5)},${b.west.toFixed(5)},${b.north.toFixed(5)},${b.east.toFixed(5)})`
}

/** Overpass QL query for the landmarks inside `boxes` (ways and relations reduced to their bounding box). */
export function buildOverpassQuery(boxes: readonly LonLatBounds[]): string {
  const lines = boxes.flatMap((b) => {
    const bbox = overpassBbox(b)
    return STATEMENTS.map((s) => `  ${s}${bbox};`)
  })
  return `[out:json][timeout:${QUERY_TIMEOUT_S}];\n(\n${lines.join('\n')}\n);\nout tags bb qt;\n`
}

/** The query of a track: its corridor boxes, `MAX_LANDMARK_DISTANCE_M` wide. */
export function trackQuery(track: Track): string {
  return buildOverpassQuery(corridorBoxes(track))
}

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

interface OverpassElement {
  type: string
  id: number
  lat?: number
  lon?: number
  center?: { lat: number; lon: number }
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number }
  tags?: Record<string, string>
}

function classify(tags: Record<string, string>): { kind: OsmKind; detail?: string } | null {
  const natural = tags.natural
  if (tags.mountain_pass === 'yes' || natural === 'saddle') return { kind: 'pass' }
  if (natural === 'peak') return { kind: 'peak' }
  if (natural === 'volcano') return { kind: 'peak', detail: 'volcano' }
  if (tags.tourism === 'alpine_hut' || tags.tourism === 'wilderness_hut') return { kind: 'hut', detail: tags.tourism }
  if (natural === 'water') return { kind: 'lake', detail: tags.water }
  if (tags.waterway === 'waterfall') return { kind: 'waterfall' }
  if (natural === 'glacier') return { kind: 'glacier' }
  if (tags.tourism === 'viewpoint') return { kind: 'viewpoint' }
  if (/^(city|town|village|hamlet)$/.test(tags.place ?? '')) return { kind: 'place', detail: tags.place }
  if (tags.amenity === 'drinking_water') return { kind: 'waterPoint', detail: 'drinking_water' }
  if (natural === 'spring') return { kind: 'waterPoint', detail: 'spring' }
  return null
}

/** Elements of an Overpass JSON response; throws an `OverpassError` on a server-side error or an unexpected shape. */
export function overpassElements(json: unknown): unknown[] {
  const record = json as { elements?: unknown; remark?: unknown }
  // a 200 with a runtime error (timeout, out of memory) is a busy server: 504, so that the next endpoint is tried
  if (typeof record?.remark === 'string' && /error/i.test(record.remark)) throw new OverpassError(record.remark, 504)
  if (!Array.isArray(record?.elements)) throw new OverpassError(t('landmarks.overpass.unexpected'), 0)
  return record.elements
}

/** Named, classified features of an Overpass JSON response; throws on a server-side error. */
export function parseOverpass(json: unknown): OsmFeature[] {
  const out: OsmFeature[] = []
  for (const element of overpassElements(json) as OverpassElement[]) {
    const tags = element.tags
    if (!tags) continue
    const type = classify(tags)
    if (!type) continue
    const tagged = (tags['name:fr'] ?? tags.name ?? '').trim()
    const name = tagged || (type.detail === 'drinking_water' ? unnamedDrinkingWater() : '')
    const b = element.bounds
    // `out bb` gives ways and relations their bounding box; its middle is what `out center` gave
    const lat = element.lat ?? element.center?.lat ?? (b && (b.minlat + b.maxlat) / 2)
    const lon = element.lon ?? element.center?.lon ?? (b && (b.minlon + b.maxlon) / 2)
    if (!name || lat === undefined || lon === undefined) continue
    const feature: OsmFeature = { id: `${element.type}/${element.id}`, kind: type.kind, name, lon, lat }
    if (tags.ele) feature.ele = tags.ele
    if (type.detail) feature.detail = type.detail
    if (type.kind === 'place') {
      if (b && element.type !== 'node') feature.area = { west: b.minlon, south: b.minlat, east: b.maxlon, north: b.maxlat }
      if (tags.population) feature.population = tags.population
    }
    out.push(feature)
  }
  return out
}

// ---------------------------------------------------------------------------
// Fetch, queue, cache
// ---------------------------------------------------------------------------

export class OverpassError extends Error {
  /** HTTP status, 0 for a network or server-side error */
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'OverpassError'
    this.status = status
  }
}

export interface OverpassDeps {
  fetch: typeof fetch
  sleep(ms: number, signal?: AbortSignal): Promise<void>
  storage: KeyValueStore | null
  now(): number
}

function abortError(): Error {
  return new DOMException('Aborted', 'AbortError')
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(abortError())
    })
  })
}

export const defaultOverpassDeps = (): OverpassDeps => ({
  fetch: (...args) => globalThis.fetch(...args),
  sleep: defaultSleep,
  storage: getPlatform().storage,
  now: () => Date.now(),
})

/** The cache key of a query: its 53-bit hash, as hex. */
export function hashQuery(text: string): string {
  return cyrb53(text).toString(16)
}

function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get('Retry-After'))
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 120) * 1000 : BUSY_RETRY_DELAY_MS
}

/**
 * POST `query` to the endpoints in turn: a busy answer (429, 502, 503, 504: a full server answers 502 too) is
 * retried once on the same endpoint after the Retry-After delay (else `BUSY_RETRY_DELAY_MS`), then the next
 * endpoint is tried; a network error moves to the next endpoint at once. Other HTTP errors are final.
 */
export async function runOverpassQuery<T = OsmFeature[]>(
  query: string,
  signal?: AbortSignal,
  deps: OverpassDeps = defaultOverpassDeps(),
  endpoints: readonly string[] = OVERPASS_ENDPOINTS,
  parse: (json: unknown) => T = parseOverpass as unknown as (json: unknown) => T,
): Promise<T> {
  let lastError: unknown = new OverpassError(t('landmarks.overpass.noServer'), 0)
  for (const endpoint of endpoints) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw abortError()
      let response: Response
      let body: unknown
      // a server that never answers must not hold the queue for ever: a little longer than the server's own timeout,
      // over the body as well (a stalled body would freeze the queue)
      const hung = new AbortController()
      const timer = setTimeout(() => hung.abort(), QUERY_TIMEOUT_S * 1000 + 10_000)
      const onAbort = () => hung.abort()
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        response = await deps.fetch(endpoint, { method: 'POST', body: new URLSearchParams({ data: query }), signal: hung.signal })
        if (response.ok) body = await response.json()
      } catch (e) {
        if (signal?.aborted) throw abortError()
        lastError = e
        break
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
      if (response.ok) {
        try {
          return parse(body)
        } catch (e) {
          // « 200 + remark: runtime error »: like a busy server (retry, then the next endpoint)
          if (!(e instanceof OverpassError) || !BUSY_STATUSES.includes(e.status)) throw e
          lastError = e
          if (attempt === 0) await deps.sleep(BUSY_RETRY_DELAY_MS, signal)
          continue
        }
      }
      lastError = new OverpassError(`HTTP ${response.status}`, response.status)
      if (!BUSY_STATUSES.includes(response.status)) throw lastError
      if (attempt === 0) await deps.sleep(retryAfterMs(response), signal)
    }
  }
  throw lastError
}

/**
 * One request at a time for the whole application (usage policy: no parallel queries). Queries wait in the order they
 * were asked; an `urgent` one goes before those that are still waiting (never before the one on the wire).
 */
const waiting: { urgent: boolean; start: () => void }[] = []
let busy = false

function sendNext(): void {
  const next = busy ? undefined : waiting.shift()
  if (!next) return
  busy = true
  next.start()
}

function enqueue<T>(job: () => Promise<T>, urgent: boolean): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () =>
      Promise.resolve()
        .then(job)
        .then(resolve, reject)
        .finally(() => {
          busy = false
          // an urgent answer is followed by the urgent query that depends on it (the region's geometry): let it join first
          if (urgent) setTimeout(sendNext, 0)
          else sendNext()
        })
    const at = urgent ? waiting.findIndex((w) => !w.urgent) : -1
    waiting.splice(at < 0 ? waiting.length : at, 0, { urgent, start })
    sendNext()
  })
}
/** Results kept in memory, the most recently used (a session may open many tracks; the storage keeps them all). */
export const MEMORY_CACHE_ENTRIES = 32
/** Insertion order is the use order: the first key is the least recently used. */
const memoryCache = new Map<string, Promise<unknown[]>>()
/** Queries queued or being sent, by key (until they settle). */
const pending = new Set<string>()
/** Queries being sent now (not just queued), by key. */
const running = new Set<string>()
/** Callers waiting for their (queued) query to be sent, by key. */
const startWaiters = new Map<string, (() => void)[]>()

/** `callback` now if the query is being sent, when it is if it is queued, never for a settled one (a cache hit). */
function whenStarted(key: string, callback: () => void): void {
  if (running.has(key)) callback()
  else if (pending.has(key)) startWaiters.set(key, [...(startWaiters.get(key) ?? []), callback])
}

function remember(key: string, promise: Promise<unknown[]>): void {
  memoryCache.delete(key)
  memoryCache.set(key, promise)
  for (const oldest of memoryCache.keys()) {
    if (memoryCache.size <= MEMORY_CACHE_ENTRIES) break
    memoryCache.delete(oldest)
  }
}

/** The list stored under `key` in the persistent cache, null when absent, unreadable or older than `CACHE_TTL_MS`. */
export function readCache<T>(storage: OverpassDeps['storage'], key: string, now: number): T[] | null {
  try {
    const raw = storage?.get(CACHE_PREFIX + key)
    if (!raw) return null
    const entry = JSON.parse(raw) as { t: number; features: T[] }
    if (!Array.isArray(entry.features) || !(now - entry.t < CACHE_TTL_MS)) return null
    return entry.features
  } catch {
    return null
  }
}

/** Our cache entries, oldest first (`t` is the first field of the stored JSON; an unreadable entry counts as the oldest). */
function ownEntries(storage: KeyValueStore): { key: string; size: number }[] {
  return storage
    .keys(CACHE_PREFIX)
    .map((key) => {
      const raw = storage.get(key) ?? ''
      return { key, size: raw.length, t: Number(/^\{"t":(\d+)/.exec(raw)?.[1] ?? 0) }
    })
    .sort((a, b) => a.t - b.t)
}

/** Store `features` under `key` in the persistent cache (shared with Nominatim, `nominatim.ts`), within its size caps. */
export function writeCache(storage: OverpassDeps['storage'], key: string, features: readonly unknown[], now: number): void {
  if (!storage) return
  const value = JSON.stringify({ t: now, features })
  if (value.length > MAX_CACHE_ENTRY_CHARS) return
  // the whole cache stays under its cap: the oldest entries go first (the other keys are never touched)
  const entries = ownEntries(storage).filter((e) => e.key !== CACHE_PREFIX + key)
  let total = value.length + entries.reduce((sum, e) => sum + e.size, 0)
  for (const e of entries) {
    if (total <= MAX_CACHE_TOTAL_CHARS) break
    storage.remove(e.key)
    total -= e.size
  }
  if (storage.set(CACHE_PREFIX + key, value)) return
  // full: drop our older entries (never other keys) and try once more; if refused again, the memory cache still
  // avoids repeated queries in this session
  for (const k of storage.keys(CACHE_PREFIX)) storage.remove(k)
  storage.set(CACHE_PREFIX + key, value)
}

/**
 * Landmarks near `track` (all kinds, `MAX_LANDMARK_DISTANCE_M` corridor), from the memory cache, the
 * persistent cache or one queued Overpass query (always the query with `refresh`). A failed or aborted query is not cached.
 */
export function fetchTrackFeatures(track: Track, signal?: AbortSignal, deps: OverpassDeps = defaultOverpassDeps(), refresh = false): Promise<OsmFeature[]> {
  return cachedOverpassQuery(trackQuery(track), parseOverpass, signal, deps, refresh)
}

/**
 * Result of `query` parsed by `parse` (a JSON-serialisable list), from the memory cache, the persistent cache or
 * one queued Overpass query (shared by the landmarks and the water, `water.ts`; always the query with `refresh`). A
 * failed or aborted query is not cached. `onStart` is called when the query is actually sent (after the ones queued
 * before it), never for a result already in a cache: a status chip tells « en attente » from « chargement ».
 * `urgent`: the query goes before the ones still waiting (the region, which a shot of the film waits for).
 */
export function cachedOverpassQuery<T>(
  query: string,
  parse: (json: unknown) => T[],
  signal?: AbortSignal,
  deps: OverpassDeps = defaultOverpassDeps(),
  refresh = false,
  onStart?: () => void,
  urgent = false,
): Promise<T[]> {
  const key = hashQuery(query)
  if (refresh) memoryCache.delete(key)
  const cached = memoryCache.get(key) as Promise<T[]> | undefined
  if (cached) {
    remember(key, cached)
    if (onStart) whenStarted(key, onStart)
    return cached
  }
  const stored = refresh ? null : readCache<T>(deps.storage, key, deps.now())
  if (stored) {
    const promise = Promise.resolve(stored)
    remember(key, promise)
    return promise
  }
  pending.add(key)
  const promise = enqueue(() => {
    running.add(key)
    for (const callback of startWaiters.get(key) ?? []) callback()
    startWaiters.delete(key)
    return runOverpassQuery(query, signal, deps, OVERPASS_ENDPOINTS, parse).finally(() => running.delete(key))
  }, urgent).then((features) => {
    writeCache(deps.storage, key, features, deps.now())
    return features
  })
  remember(key, promise)
  if (onStart) whenStarted(key, onStart)
  const settled = () => {
    pending.delete(key)
    startWaiters.delete(key)
  }
  promise.then(settled, settled)
  promise.catch(() => memoryCache.get(key) === promise && memoryCache.delete(key))
  // the promise is tied to this caller's signal: once aborted, a later caller must not get its AbortError
  signal?.addEventListener('abort', () => memoryCache.get(key) === promise && memoryCache.delete(key), { once: true })
  return promise
}

/** Queries of `sharedOverpassQuery` not settled yet: the callers still waiting, and what cancels the query. */
const shared = new Map<string, { promise: Promise<unknown[]>; controller: AbortController; waiters: number }>()

/**
 * `cachedOverpassQuery` for callers that may each give up (a layer switched off, a track removed, a project closed,
 * React's StrictMode running an effect twice): a caller whose `signal` aborts gets an AbortError at once, and the query
 * is cancelled — never sent, if it still waits in the queue — once the last caller waiting for it has given up. Without
 * this, a layer's queries kept the single queue busy (up to 70 s each) after nobody wanted them.
 */
export function sharedOverpassQuery<T>(
  query: string,
  parse: (json: unknown) => T[],
  signal?: AbortSignal,
  deps?: OverpassDeps,
  onStart?: () => void,
): Promise<T[]> {
  if (signal?.aborted) return Promise.reject(abortError())
  const key = hashQuery(query)
  let entry = shared.get(key)
  if (entry) {
    if (onStart) whenStarted(key, onStart)
  } else {
    const controller = new AbortController()
    const created = { promise: cachedOverpassQuery(query, parse, controller.signal, deps, false, onStart), controller, waiters: 0 }
    entry = created
    shared.set(key, created)
    const settled = () => shared.get(key) === created && shared.delete(key)
    created.promise.then(settled, settled)
  }
  const own = entry
  own.waiters++
  return new Promise<T[]>((resolve, reject) => {
    const leave = () => {
      own.waiters--
      if (own.waiters === 0 && shared.get(key) === own) {
        shared.delete(key)
        own.controller.abort()
      }
      reject(abortError())
    }
    signal?.addEventListener('abort', leave, { once: true })
    ;(own.promise as Promise<T[]>).then(
      (value) => {
        signal?.removeEventListener('abort', leave)
        resolve(value)
      },
      (error: unknown) => {
        signal?.removeEventListener('abort', leave)
        reject(error)
      },
    )
  })
}

/** Forget the memory cache and the queue (tests). */
export function clearOverpassMemoryCache(): void {
  shared.clear()
  memoryCache.clear()
  pending.clear()
  running.clear()
  startWaiters.clear()
  waiting.length = 0
  busy = false
}
