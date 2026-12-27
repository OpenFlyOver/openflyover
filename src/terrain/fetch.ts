/**
 * Tile fetcher: `fetch()` + `createImageBitmap()` behind a priority queue, with bounded concurrency, in-flight
 * de-duplication by URL, an LRU cache of decoded bitmaps, AbortSignal support and retries on transient errors.
 *
 * A waiter whose AbortSignal fires is rejected with an AbortError; the network request is only cancelled when its
 * last waiter leaves. Evicted bitmaps are closed (`ImageBitmap.close()`) to release memory promptly.
 * Cache first: a registered reader of stored tiles (offline packs, `setStoredTileReader`) is asked before the
 * network; a miss or an unreadable copy falls back to the network.
 */
import { deviceBudget } from '../core/deviceBudget'
import type { TileFetcher, TileFetcherStats } from '../core/types'
import { noteTileLastModified } from './sourceDates'
import { hostOf, maxRequestsFor } from './sources'

export interface TileFetcherOptions {
  /** Maximum simultaneous network requests. Default 12. */
  concurrency?: number
  /** Maximum decoded bitmaps kept in the LRU cache, counted in 256 px tiles (a 512 px one counts for four). Default 600. */
  maxEntries?: number
  /** Pause before the first automatic retry, in milliseconds (×4 before each next one). Default 250. */
  retryDelayMs?: number
  /** Stored tiles read before the network. Default: the reader given to `setStoredTileReader`, read at each request. */
  storedTiles?: StoredTileReader | null
}

/** A `TileFetcher` that also gives the tiles as downloaded. */
export interface BlobTileFetcher extends TileFetcher {
  /**
   * The tile as downloaded, not decoded and not cached: for a caller that keeps the bytes (the export's preload). It
   * takes the same queues as `fetchBitmap` and joins a request already made for the URL, so a tile is never downloaded
   * twice at once and a server never gets more than its share of requests.
   */
  fetchBlob(url: string, options?: { priority?: number; signal?: AbortSignal; retryNetworkErrors?: boolean }): Promise<Blob>
}

/** Tiles kept on this device (offline packs). `covers` is synchronous and cheap: it gates the asynchronous lookup. */
export interface StoredTileReader {
  /** true when a stored pack may hold this URL (its source is in a pack) */
  covers(url: string): boolean
  /** the stored tile, null when none holds it */
  get(url: string): Promise<Blob | null>
}

let storedTileReader: StoredTileReader | null = null

/** Reader used by every fetcher created without `storedTiles` (the offline packs register here at start-up). */
export function setStoredTileReader(reader: StoredTileReader | null): void {
  storedTileReader = reader
}

/** The reader the offline packs registered, null when none. */
export const getStoredTileReader = (): StoredTileReader | null => storedTileReader

/** Thrown when the server answers with a non-2xx status. Carries the status and the URL. */
export class TileFetchError extends Error {
  readonly url: string
  readonly status: number

  constructor(url: string, status: number) {
    super(`Tile request failed with HTTP ${status}: ${url}`)
    this.name = 'TileFetchError'
    this.url = url
    this.status = status
  }
}

/** True for the DOMException raised when a request is aborted (ours or the platform's). */
export function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}

export function createAbortError(): DOMException {
  return new DOMException('The tile request was aborted.', 'AbortError')
}

/**
 * A 4xx answer on a DEM tile means the source has no data there (Mapterhorn stops at z12 where
 * only Copernicus 30 m exists, swisstopo answers 400 out of bounds...). Such a tile is a leaf:
 * the parent keeps being rendered, nothing is retried and it is not an error for the user. A busy server (408, 429)
 * is not « no data »: the tile is retried later like any failure.
 */
export function isNoDataError(error: unknown): boolean {
  return error instanceof TileFetchError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429
}

/**
 * Network-level failures (`fetch()` rejects with a TypeError on DNS/CORS/connection errors, e.g. a network
 * change), server errors, 429 and 400 are retried; other client errors such as 403/404 are final. Our tile URLs
 * are well formed, so a 400 is a server glitch: the IGN Géoplateforme answered bursts of « Layer … unknown »
 * (400) for valid tiles in October 2026, with `max-age` 21 days, hence the retries bypass the HTTP cache.
 */
function isRetryable(error: unknown): boolean {
  if (error instanceof TileFetchError) return error.status >= 500 || error.status === 429 || error.status === 400
  return error instanceof TypeError || error instanceof TileTimeoutError
}

/**
 * Longest a tile request may take, answer and body included. A connection that stalls (a server that accepts and never
 * answers, a network that drops packets without closing) would otherwise hold its fetch slot until the browser gives
 * up, minutes later, and an export frame would wait for it as long. A tile is a few dozen kilobytes: 30 s is far beyond
 * a slow mobile network.
 */
export const TILE_REQUEST_TIMEOUT_MS = 30_000

/**
 * Longest wait for the server's answer (its status and headers, before the body). The IGN Géoplateforme never answers
 * some requests: measured 2026-12-12, 8 of 120 photos at 6 requests at once (16 of 300 at 24), while every other one
 * answered within 1.2 s and the same tile asked again came in 0.2 s. Each such request held an export frame for the full
 * 30 s. The answer comes before the body, so a slow network does not delay it much: 8 s, then the request is asked again.
 */
export const TILE_ANSWER_TIMEOUT_MS = 8_000

/** Thrown when a tile request outlasts `TILE_ANSWER_TIMEOUT_MS` or `TILE_REQUEST_TIMEOUT_MS`: retried like a network error. */
export class TileTimeoutError extends Error {
  readonly url: string
  /** the limit it outlasted (seconds) */
  readonly seconds: number

  constructor(url: string, timeoutMs = TILE_REQUEST_TIMEOUT_MS) {
    super(`Tile request timed out after ${timeoutMs / 1000} s: ${url}`)
    this.name = 'TileTimeoutError'
    this.url = url
    this.seconds = timeoutMs / 1000
  }
}

/**
 * Retries of a transient error, after 250 ms, 1 s and 4 s by default: a failed imagery sub-tile stays grey for
 * the life of its terrain tile, and a short network outage (or a burst of 502) outlasts a single quick retry.
 */
const MAX_RETRIES = 3

/** Wait `ms`, or reject at once when `signal` aborts (a canceled tile frees its slot without waiting). */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(createAbortError())
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(createAbortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Requests queued at this priority or later (lower numbers go first) are background work, the prefetches and the
 * retries of the terrain engine: the browser fetches them at a low network priority (Priority Hints, ignored where
 * unsupported), after the tiles the view is waiting for.
 */
export const BACKGROUND_PRIORITY = 1_000_000

/**
 * A request still without an answer after this long (at least) is asked a second time, and the first answer of the two
 * is used: the IGN Géoplateforme leaves a few requests without any answer (about 5 % on 2026-12-12, see
 * `TILE_ANSWER_TIMEOUT_MS`), where every other one answers within 1.2 s. Measured on 300 photos at 12 at once: the
 * slowest photo came in 3.3 s instead of 8 to 16 s. Only the late requests are asked twice, the loser is cancelled.
 *
 * Half a second, not two: an unanswered request holds its place in the queue until it is asked again, and at 7 % of the
 * requests those places were half of the queue. The photos that do answer take 0.09 s (median), 0.31 s (95 %) and
 * 0.94 s (99 %), so about 3 % of them are asked twice for nothing. Measured on the first two minutes of a 90 s film
 * over Corsica (1080 × 1920, cold cache): 78 tiles a second instead of 33, 338 frames instead of 231.
 */
export const TILE_HEDGE_MIN_MS = 500
/**
 * The second request waits this many times the usual answer time of the server when that is longer (a slow network), up
 * to `TILE_HEDGE_MAX_MS`. The usual time is the median of the last answers, not their mean, and the wait has a ceiling:
 * with a mean, the slow answers of a busy moment lengthened the wait, the unanswered requests then held their places
 * longer, the queue slowed down and the answers with it. Replayed on recorded tiles (60 answers a second, 7 % of the
 * requests unanswered), the 12 s sample film took 204 s that way, its unanswered requests held 4 s (median) and up to 11 s.
 */
const HEDGE_FACTOR = 4
export const TILE_HEDGE_MAX_MS = 2_000
/**
 * On a mobile network (`onMobileNetwork`) answers take longer and a second request adds load to a thin link:
 * a higher floor and ceiling, and the ceiling for a server that has not answered yet (nothing says what is late).
 */
export const MOBILE_HEDGE_MIN_MS = 1_500
export const MOBILE_HEDGE_MAX_MS = 6_000
/** answers remembered for each server */
const ANSWERS_KEPT = 31
/** last answer times of each server (ms), oldest first */
const answerTimes = new Map<string, number[]>()

type ConnectionScope = { navigator?: { connection?: { type?: string } } }

/**
 * Whether the device is on a mobile network now. Android Chrome tells (`navigator.connection.type`): a phone on Wi-Fi
 * then gets the short waits of a desktop. Elsewhere (Safari, desktop browsers) nothing tells, and a phone is taken to be
 * on a mobile network (`DeviceBudget.mobileNetwork`).
 */
export function onMobileNetwork(scope: ConnectionScope = globalThis as ConnectionScope): boolean {
  const type = scope.navigator?.connection?.type
  if (type === 'cellular') return true
  if (type === 'wifi' || type === 'ethernet') return false
  return deviceBudget().mobileNetwork
}

/** How long a request to `url` waits for its answer before it is asked a second time. */
export function hedgeDelayMs(url: string, mobile = onMobileNetwork()): number {
  const min = mobile ? MOBILE_HEDGE_MIN_MS : TILE_HEDGE_MIN_MS
  const max = mobile ? MOBILE_HEDGE_MAX_MS : TILE_HEDGE_MAX_MS
  const times = answerTimes.get(hostOf(url))
  if (!times || times.length === 0) return mobile ? max : min
  const median = [...times].sort((x, y) => x - y)[times.length >> 1]
  return Math.min(max, Math.max(min, HEDGE_FACTOR * median))
}

function noteAnswerTime(url: string, ms: number): void {
  const host = hostOf(url)
  let times = answerTimes.get(host)
  if (!times) answerTimes.set(host, (times = []))
  times.push(ms)
  if (times.length > ANSWERS_KEPT) times.shift()
}

/** test hook: forget the answer times seen */
export function resetAnswerTimes(): void {
  answerTimes.clear()
}

/**
 * One request of a tile, up to its answer (status and headers): aborted by `parent`, or after TILE_ANSWER_TIMEOUT_MS
 * (a TileTimeoutError). `abort` cancels it, body included.
 */
function askTile(url: string, parent: AbortSignal, fresh: boolean, priority: RequestPriority): { answer: Promise<Response>; abort: () => void } {
  const controller = new AbortController()
  const abort = () => controller.abort()
  parent.addEventListener('abort', abort, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, TILE_ANSWER_TIMEOUT_MS)
  const started = performance.now()
  const init = { signal: controller.signal, priority }
  const answer = fetch(url, fresh ? { ...init, cache: 'reload' } : init).then(
    (response) => {
      clearTimeout(timer)
      noteAnswerTime(url, performance.now() - started)
      return response
    },
    (error: unknown) => {
      clearTimeout(timer)
      parent.removeEventListener('abort', abort)
      throw timedOut && !parent.aborted ? new TileTimeoutError(url, TILE_ANSWER_TIMEOUT_MS) : error
    },
  )
  return { answer, abort }
}

/**
 * The first answer of `url`: a second request goes out when the first one has none after `hedgeDelayMs` (outside the
 * HTTP cache, which may be held by the first). A request that fails before the other is sent, or after the other failed,
 * fails the tile; otherwise the other one may still answer. The request that loses is cancelled. Without `hedge` the
 * tile is asked once (a pack download, which nothing waits for: a second request would double its load on the server).
 */
function firstAnswer(url: string, parent: AbortSignal, reload: boolean, priority: RequestPriority, hedge: boolean): Promise<Response> {
  return new Promise((resolve, reject) => {
    const asked = [askTile(url, parent, reload, priority)]
    let failures = 0
    let done = false
    const second = hedge
      ? setTimeout(() => {
          if (!done) listen(asked[asked.push(askTile(url, parent, true, priority)) - 1])
        }, hedgeDelayMs(url))
      : undefined
    const listen = (request: (typeof asked)[number]) => {
      request.answer.then(
        (response) => {
          if (done) return request.abort()
          done = true
          clearTimeout(second)
          for (const other of asked) if (other !== request) other.abort()
          resolve(response)
        },
        (error: unknown) => {
          if (done) return
          failures++
          if (failures < asked.length) return
          done = true
          clearTimeout(second)
          reject(error)
        },
      )
    }
    listen(asked[0])
  })
}

/**
 * Download one tile as a Blob. Rejects with `TileFetchError` on HTTP errors, with the fetch error otherwise.
 * `reload` skips the HTTP cache (a retry must not get a cached error back); `priority` is the network priority hint;
 * `hedge`: see `firstAnswer`.
 */
export async function fetchTileBlob(url: string, signal?: AbortSignal, reload = false, priority: RequestPriority = 'auto', hedge = true): Promise<Blob> {
  if (signal?.aborted) throw createAbortError()
  // the tile is aborted by the caller's signal or by the timeout of the whole tile, whichever comes first
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, TILE_REQUEST_TIMEOUT_MS)
  try {
    const response = await firstAnswer(url, controller.signal, reload, priority, hedge)
    if (!response.ok) throw new TileFetchError(url, response.status)
    // update date of the IGN layers (Etalab licence), shown in « À propos et mises à jour »
    noteTileLastModified(url, response.headers?.get('Last-Modified'))
    return await response.blob()
  } catch (error) {
    if (timedOut && !signal?.aborted) throw new TileTimeoutError(url)
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * `fetchTileBlob` with the retry policy of the fetcher (network errors, 5xx, 429, 400; 3 retries after
 * `retryDelayMs`, ×4 each time, outside the HTTP cache). Shared by the fetcher and the offline packs.
 */
export async function downloadTile(
  url: string,
  signal?: AbortSignal,
  retryDelayMs = 250,
  priority: RequestPriority = 'auto',
  retryNetworkErrors = true,
  hedge = true,
): Promise<Blob> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetchTileBlob(url, signal, attempt > 0, priority, hedge)
    } catch (error) {
      if (signal?.aborted || attempt >= MAX_RETRIES || !isRetryable(error) || (!retryNetworkErrors && error instanceof TypeError && attempt >= 1)) throw error
      if (retryDelayMs > 0) await delay(retryDelayMs * 4 ** attempt, signal)
    }
  }
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

/** No colour management: elevation tiles must be read back bit-exact; imagery is treated as sRGB anyway. */
export const BITMAP_OPTIONS: ImageBitmapOptions = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }

function decodeBlob(blob: Blob): Promise<ImageBitmap> {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob, BITMAP_OPTIONS)
  return decodeWithImageElement(blob)
}

/**
 * Minimal fallback for environments without `createImageBitmap`: an HTMLImageElement is a valid
 * CanvasImageSource, so we return it with the small part of the ImageBitmap surface we rely on (`close`).
 */
function decodeWithImageElement(blob: Blob): Promise<ImageBitmap> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(Object.assign(image, { close() {} }) as unknown as ImageBitmap)
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('Image decoding failed.'))
    }
    image.src = objectUrl
  })
}

/** Decoded bytes of a 256 px tile: the unit of the cache's budget. */
const TILE_BYTES = 256 * 256 * 4

function closeBitmap(bitmap: ImageBitmap): void {
  if (typeof bitmap.close === 'function') bitmap.close()
}

// ---------------------------------------------------------------------------
// Binary min-heap (priority queue)
// ---------------------------------------------------------------------------

class BinaryHeap<T> {
  private readonly items: T[] = []
  private readonly less: (a: T, b: T) => boolean

  constructor(less: (a: T, b: T) => boolean) {
    this.less = less
  }

  get size(): number {
    return this.items.length
  }

  push(item: T): void {
    const items = this.items
    items.push(item)
    let i = items.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!this.less(items[i], items[parent])) break
      const tmp = items[i]
      items[i] = items[parent]
      items[parent] = tmp
      i = parent
    }
  }

  pop(): T | undefined {
    const items = this.items
    if (items.length === 0) return undefined
    const top = items[0]
    const last = items.pop() as T
    if (items.length > 0) {
      items[0] = last
      let i = 0
      for (;;) {
        const left = 2 * i + 1
        const right = left + 1
        let smallest = i
        if (left < items.length && this.less(items[left], items[smallest])) smallest = left
        if (right < items.length && this.less(items[right], items[smallest])) smallest = right
        if (smallest === i) break
        const tmp = items[i]
        items[i] = items[smallest]
        items[smallest] = tmp
        i = smallest
      }
    }
    return top
  }

  clear(): void {
    this.items.length = 0
  }
}

// ---------------------------------------------------------------------------
// Fetcher
// ---------------------------------------------------------------------------

interface Waiter {
  /** what the caller asked for: the decoded bitmap (`fetchBitmap`) or the bytes as downloaded (`fetchBlob`) */
  wants: 'bitmap' | 'blob'
  resolve: (tile: never) => void
  reject: (error: unknown) => void
  signal?: AbortSignal
  onAbort?: () => void
}

interface PendingRequest {
  url: string
  priority: number
  /** Identifies the live heap entry: older entries for the same request are stale and skipped. */
  seq: number
  state: 'queued' | 'inflight' | 'done'
  waiters: Set<Waiter>
  controller: AbortController
  /** false: a network error is retried once only, the caller has a fallback (`fetchBitmap`'s `retryNetworkErrors`) */
  retryNetworkErrors: boolean
}

interface HeapEntry {
  priority: number
  seq: number
  request: PendingRequest
}

export function createTileFetcher(options: TileFetcherOptions = {}): BlobTileFetcher {
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 12))
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? deviceBudget().tileBitmaps))
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 250)

  /** Insertion order doubles as LRU order: the first key is the least recently used. */
  const cache = new Map<string, ImageBitmap>()
  /**
   * The cache is held in bytes, `maxEntries` tiles of 256 px: a 512 px tile (the relief) weighs 1 MB decoded, four times
   * a 256 px one, and 600 of them were 600 MB. A bitmap never counts for less than a 256 px tile.
   */
  const maxBytes = maxEntries * TILE_BYTES
  const weights = new Map<string, number>()
  let cachedWeight = 0
  const requests = new Map<string, PendingRequest>()
  /**
   * One queue per server: each server takes `concurrency` requests at once, or its own `maxRequests` when that is lower
   * (Esri: the browser's 6 connections). A single queue of 12 for every server made the relief (100 kB a tile) and the
   * photos wait for each other: a tile needs both, so the slower of the two set the pace of the whole film.
   */
  /** the server of a URL; a URL without one (a relative path) shares a single queue */
  const serverOf = (url: string) => (/^https?:\/\//.test(url) ? hostOf(url) : '')
  const heaps = new Map<string, BinaryHeap<HeapEntry>>()
  const heapOf = (host: string): BinaryHeap<HeapEntry> => {
    let heap = heaps.get(host)
    if (!heap) heaps.set(host, (heap = new BinaryHeap<HeapEntry>((a, b) => a.priority < b.priority || (a.priority === b.priority && a.seq < b.seq))))
    return heap
  }

  /** requests in flight per server, to hold each one within its `maxRequests` (the export's preload does the same) */
  const inflightByHost = new Map<string, number>()
  const capByHost = new Map<string, number>()
  const capOf = (host: string, url: string): number => {
    let cap = capByHost.get(host)
    if (cap === undefined) capByHost.set(host, (cap = Math.min(concurrency, maxRequestsFor(url))))
    return cap
  }
  let sequence = 0
  let inflight = 0
  let queued = 0
  let failed = 0

  function touch(url: string, bitmap: ImageBitmap): void {
    cache.delete(url)
    cache.set(url, bitmap)
  }

  function store(url: string, bitmap: ImageBitmap): void {
    const previous = cache.get(url)
    if (previous && previous !== bitmap) closeBitmap(previous)
    touch(url, bitmap)
    const weight = Math.max(TILE_BYTES, bitmap.width * bitmap.height * 4 || 0)
    cachedWeight += weight - (weights.get(url) ?? 0)
    weights.set(url, weight)
    // the bitmap just stored stays, even alone over the budget: its caller draws it next
    while (cachedWeight > maxBytes && cache.size > 1) {
      const oldest = cache.keys().next().value as string
      const evicted = cache.get(oldest) as ImageBitmap
      cache.delete(oldest)
      cachedWeight -= weights.get(oldest) ?? 0
      weights.delete(oldest)
      closeBitmap(evicted)
    }
  }

  /** Answers the waiters of a request, all of them or only those that asked for `wants`, and lets them go. */
  function settle(request: PendingRequest, outcome: (waiter: Waiter) => void, wants?: Waiter['wants']): void {
    for (const waiter of request.waiters) {
      if (wants && waiter.wants !== wants) continue
      if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort)
      request.waiters.delete(waiter)
      outcome(waiter)
    }
  }

  /**
   * Called when the last waiter of a request has gone away (or on clear()). The request is unregistered
   * immediately, so a new call for the same URL starts afresh instead of joining a dying request.
   * An in-flight request is aborted and cleans up after itself in `run()`.
   */
  function cancel(request: PendingRequest): void {
    if (request.state === 'done') return
    if (requests.get(request.url) === request) requests.delete(request.url)
    if (request.state === 'queued') {
      request.state = 'done'
      queued--
    } else {
      request.controller.abort()
    }
  }

  /**
   * The bytes of the tile: from the stored tiles when they hold it, else from the network. A stored copy is decoded here
   * when a bitmap is wanted (`bitmap`), so that one that cannot be decoded falls back to the network like one that
   * cannot be read.
   */
  async function loadWithRetry(request: PendingRequest): Promise<{ blob: Blob; bitmap?: ImageBitmap }> {
    const signal = request.controller.signal
    // no await before the network when no pack covers the URL (same timing as without packs)
    const stored = options.storedTiles === undefined ? storedTileReader : options.storedTiles
    if (stored?.covers(request.url)) {
      try {
        const blob = await stored.get(request.url)
        if (signal.aborted) throw createAbortError()
        if (blob) {
          const wantsBitmap = [...request.waiters].some((waiter) => waiter.wants === 'bitmap')
          return wantsBitmap ? { blob, bitmap: await decodeBlob(blob) } : { blob }
        }
      } catch (error) {
        if (signal.aborted) throw error
        // unreadable stored copy: the network below
      }
    }
    const priority = request.priority >= BACKGROUND_PRIORITY ? 'low' : 'auto'
    return { blob: await downloadTile(request.url, signal, retryDelayMs, priority, request.retryNetworkErrors) }
  }

  async function run(request: PendingRequest): Promise<void> {
    request.state = 'inflight'
    queued--
    inflight++
    const host = serverOf(request.url)
    inflightByHost.set(host, (inflightByHost.get(host) ?? 0) + 1)
    try {
      const loaded = await loadWithRetry(request)
      settle(request, (waiter) => waiter.resolve(loaded.blob as never), 'blob')
      if (request.waiters.size === 0) {
        // only the bytes were wanted (or the others went away): nothing to keep, the request ends here (`finally`)
        if (loaded.bitmap) closeBitmap(loaded.bitmap)
        return
      }
      const bitmap = loaded.bitmap ?? (await decodeBlob(loaded.blob))
      if (request.controller.signal.aborted) {
        // Cancelled while decoding (last waiter gone or clear()): nobody wants it, release it now.
        closeBitmap(bitmap)
        throw createAbortError()
      }
      store(request.url, bitmap)
      settle(request, (waiter) => waiter.resolve(bitmap as never))
    } catch (error) {
      if (!request.controller.signal.aborted) failed++
      settle(request, (waiter) => waiter.reject(error))
    } finally {
      inflight--
      const left = (inflightByHost.get(host) ?? 1) - 1
      if (left > 0) inflightByHost.set(host, left)
      else inflightByHost.delete(host)
      request.state = 'done'
      if (requests.get(request.url) === request) requests.delete(request.url)
      pump()
    }
  }

  function pump(): void {
    for (const [host, heap] of heaps) {
      while (heap.size > 0) {
        const cap = capByHost.get(host)
        if (cap !== undefined && (inflightByHost.get(host) ?? 0) >= cap) break
        const entry = heap.pop()
        if (!entry) break
        const request = entry.request
        if (request.state !== 'queued' || entry.seq !== request.seq) continue // stale entry
        if ((inflightByHost.get(host) ?? 0) >= capOf(host, request.url)) {
          heap.push(entry)
          break
        }
        void run(request)
      }
    }
  }

  type AskOptions = { priority?: number; signal?: AbortSignal; retryNetworkErrors?: boolean }

  function fetchBitmap(url: string, options: AskOptions = {}): Promise<ImageBitmap> {
    if (options.signal?.aborted) return Promise.reject(createAbortError())

    const hit = cache.get(url)
    if (hit) {
      touch(url, hit)
      return Promise.resolve(hit)
    }
    return ask<ImageBitmap>(url, 'bitmap', options)
  }

  function fetchBlob(url: string, options: AskOptions = {}): Promise<Blob> {
    if (options.signal?.aborted) return Promise.reject(createAbortError())
    return ask<Blob>(url, 'blob', options)
  }

  /** Queue a request for `url`, or join the one already made for it. */
  function ask<T extends ImageBitmap | Blob>(url: string, wants: Waiter['wants'], { priority = 0, signal, retryNetworkErrors = true }: AskOptions): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let request = requests.get(url)
      if (!request) {
        request = {
          url,
          priority,
          seq: ++sequence,
          state: 'queued',
          waiters: new Set(),
          controller: new AbortController(),
          retryNetworkErrors,
        }
        requests.set(url, request)
        queued++
        heapOf(serverOf(url)).push({ priority, seq: request.seq, request })
      } else if (request.state === 'queued' && priority < request.priority) {
        // Re-prioritise: push a fresh entry, the older one becomes stale.
        request.priority = priority
        request.seq = ++sequence
        heapOf(serverOf(url)).push({ priority, seq: request.seq, request })
      }

      const waiter: Waiter = { wants, resolve, reject }
      request.waiters.add(waiter)
      if (signal) {
        const owner = request
        waiter.signal = signal
        waiter.onAbort = () => {
          owner.waiters.delete(waiter)
          reject(createAbortError())
          if (owner.waiters.size === 0) cancel(owner)
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      pump()
    })
  }

  /** Drops every cached bitmap and cancels all queued / in-flight requests (their waiters get an AbortError). */
  function clear(): void {
    for (const bitmap of cache.values()) closeBitmap(bitmap)
    cache.clear()
    weights.clear()
    cachedWeight = 0
    for (const request of Array.from(requests.values())) {
      const wasQueued = request.state === 'queued'
      cancel(request)
      // A queued request has no run() to settle its waiters; an in-flight one settles them when its fetch aborts.
      if (wasQueued) settle(request, (waiter) => waiter.reject(createAbortError()))
    }
    heaps.clear()
    failed = 0
  }

  return {
    fetchBitmap,
    fetchBlob,
    get stats(): TileFetcherStats {
      return { inflight, queued, cached: cache.size, failed }
    },
    get cachedBytes(): number {
      // RGBA of each decoded bitmap: read for the export's breadcrumb, not per frame
      let bytes = 0
      for (const bitmap of cache.values()) bytes += bitmap.width * bitmap.height * 4 || 0
      return bytes
    },
    clear,
  }
}

let sessionFetcher: BlobTileFetcher | undefined

/**
 * The fetcher of the 3D view, one for the session: every engine and the export's preload ask through it, so they share
 * its decoded tiles, its requests in flight and each server's limit.
 */
export function sessionTileFetcher(): BlobTileFetcher {
  return (sessionFetcher ??= createTileFetcher())
}
