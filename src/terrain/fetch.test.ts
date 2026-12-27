import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BACKGROUND_PRIORITY,
  MOBILE_HEDGE_MAX_MS,
  MOBILE_HEDGE_MIN_MS,
  TILE_ANSWER_TIMEOUT_MS,
  TILE_HEDGE_MAX_MS,
  TILE_HEDGE_MIN_MS,
  TILE_REQUEST_TIMEOUT_MS,
  TileFetchError,
  TileTimeoutError,
  createTileFetcher,
  downloadTile,
  fetchTileBlob,
  hedgeDelayMs,
  onMobileNetwork,
  resetAnswerTimes,
  setStoredTileReader,
} from './fetch'
import type { StoredTileReader } from './fetch'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface PendingFetch {
  url: string
  signal: AbortSignal | undefined
  d: Deferred<Response>
}

interface FakeBitmap {
  width: number
  height: number
  close: ReturnType<typeof vi.fn>
}

function okResponse(): Response {
  return { ok: true, status: 200, blob: () => Promise.resolve(new Blob(['tile'])) } as unknown as Response
}

function httpResponse(status: number): Response {
  return { ok: false, status, blob: () => Promise.resolve(new Blob()) } as unknown as Response
}

/** Let every pending microtask / macrotask settle. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

let pending: PendingFetch[]
let bitmaps: FakeBitmap[]
let fetchMock: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>

beforeEach(() => {
  resetAnswerTimes()
  pending = []
  bitmaps = []
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const d = deferred<Response>()
    const signal = init?.signal ?? undefined
    signal?.addEventListener('abort', () => d.reject(new DOMException('aborted', 'AbortError')))
    pending.push({ url, signal, d })
    return d.promise
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => {
      const bitmap: FakeBitmap = { width: 256, height: 256, close: vi.fn() }
      bitmaps.push(bitmap)
      return bitmap
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Request a URL whose fetch is answered immediately with 200. */
async function load(fetcher: ReturnType<typeof createTileFetcher>, url: string): Promise<ImageBitmap> {
  const promise = fetcher.fetchBitmap(url)
  pending[pending.length - 1].d.resolve(okResponse())
  return promise
}

describe('fetchTileBlob', () => {
  it('returns the response blob on success', async () => {
    const promise = fetchTileBlob('https://tiles.test/1/2/3.png')
    pending[0].d.resolve(okResponse())
    await expect(promise).resolves.toBeInstanceOf(Blob)
    expect(fetchMock).toHaveBeenCalledWith('https://tiles.test/1/2/3.png', { signal: expect.any(AbortSignal), priority: 'auto' })
  })

  it('asks a second time a request without an answer after TILE_HEDGE_MIN_MS, outside the cache, and keeps the first answer', async () => {
    vi.useFakeTimers()
    try {
      const promise = fetchTileBlob('https://tiles.test/late.png')
      await vi.advanceTimersByTimeAsync(TILE_HEDGE_MIN_MS - 1)
      expect(pending).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(pending).toHaveLength(2)
      expect(fetchMock.mock.calls[1][1]).toMatchObject({ cache: 'reload' })
      pending[1].d.resolve(okResponse())
      await expect(promise).resolves.toBeInstanceOf(Blob)
      expect(pending[0].signal?.aborted).toBe(true)
      expect(pending[1].signal?.aborted).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('asks once when the answer comes in time, and fails at once when the request fails before the second one', async () => {
    vi.useFakeTimers()
    try {
      const fine = fetchTileBlob('https://tiles.test/fine.png')
      pending[0].d.resolve(okResponse())
      await expect(fine).resolves.toBeInstanceOf(Blob)
      const broken = fetchTileBlob('https://tiles.test/broken.png')
      const outcome = expect(broken).rejects.toBeInstanceOf(TypeError)
      pending[1].d.reject(new TypeError('Failed to fetch'))
      await outcome
      await vi.advanceTimersByTimeAsync(TILE_HEDGE_MIN_MS * 2)
      expect(pending).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the wait for the second request short when some answers are slow, and under its ceiling when all are', async () => {
    vi.useFakeTimers()
    try {
      const answerAfter = async (url: string, ms: number): Promise<void> => {
        const from = pending.length
        const promise = fetchTileBlob(url)
        await vi.advanceTimersByTimeAsync(ms)
        for (const p of pending.slice(from)) p.d.resolve(okResponse())
        await promise
      }
      // one slow answer among quick ones: the usual time is the median, the wait stays at its floor
      for (let i = 0; i < 6; i++) await answerAfter(`https://quick.test/${i}.png`, 20)
      await answerAfter('https://quick.test/slow.png', 3_000)
      expect(hedgeDelayMs('https://quick.test/next.png')).toBe(TILE_HEDGE_MIN_MS)
      // a server slow for every answer: the wait grows, up to its ceiling
      for (let i = 0; i < 6; i++) await answerAfter(`https://slow.test/${i}.png`, 1_500)
      expect(hedgeDelayMs('https://slow.test/next.png')).toBe(TILE_HEDGE_MAX_MS)
    } finally {
      vi.useRealTimers()
    }
  })

  it('on a mobile network, hedges later than a computer, and latest for a host that has not answered yet', async () => {
    vi.useFakeTimers()
    try {
      expect(hedgeDelayMs('https://phone.test/0.png', true)).toBe(MOBILE_HEDGE_MAX_MS)
      expect(hedgeDelayMs('https://phone.test/0.png', false)).toBe(TILE_HEDGE_MIN_MS)
      const answerAfter = async (url: string, ms: number): Promise<void> => {
        const from = pending.length
        const promise = fetchTileBlob(url)
        await vi.advanceTimersByTimeAsync(ms)
        for (const p of pending.slice(from)) p.d.resolve(okResponse())
        await promise
      }
      await answerAfter('https://phone.test/0.png', 20)
      // quick answers: the floor, higher than a computer's; slow ones: the ceiling
      expect(hedgeDelayMs('https://phone.test/1.png', true)).toBe(MOBILE_HEDGE_MIN_MS)
      expect(hedgeDelayMs('https://phone.test/1.png', false)).toBe(TILE_HEDGE_MIN_MS)
      for (let i = 0; i < 6; i++) await answerAfter(`https://slow-phone.test/${i}.png`, 2_000)
      expect(hedgeDelayMs('https://slow-phone.test/next.png', true)).toBe(MOBILE_HEDGE_MAX_MS)
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for the other request when one of the two fails', async () => {
    vi.useFakeTimers()
    try {
      const promise = fetchTileBlob('https://tiles.test/half.png')
      await vi.advanceTimersByTimeAsync(TILE_HEDGE_MIN_MS)
      pending[1].d.reject(new TypeError('Failed to fetch'))
      await vi.advanceTimersByTimeAsync(10)
      pending[0].d.resolve(okResponse())
      await expect(promise).resolves.toBeInstanceOf(Blob)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up when neither request answers within TILE_ANSWER_TIMEOUT_MS, as a TileTimeoutError (retried like a network error)', async () => {
    vi.useFakeTimers()
    try {
      const promise = fetchTileBlob('https://tiles.test/stall.png')
      const outcome = expect(promise).rejects.toMatchObject({ name: 'TileTimeoutError', seconds: TILE_ANSWER_TIMEOUT_MS / 1000 })
      await vi.advanceTimersByTimeAsync(TILE_ANSWER_TIMEOUT_MS)
      expect(pending[0].signal?.aborted).toBe(true)
      expect(pending[1].signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(TILE_HEDGE_MIN_MS)
      expect(pending[1].signal?.aborted).toBe(true)
      await outcome
    } finally {
      vi.useRealTimers()
    }
  })

  it('lets an answer bring its body until TILE_REQUEST_TIMEOUT_MS', async () => {
    vi.useFakeTimers()
    try {
      const body = deferred<Blob>()
      const promise = fetchTileBlob('https://tiles.test/slow-body.png')
      const outcome = expect(promise).rejects.toBeInstanceOf(TileTimeoutError)
      pending[0].d.resolve({ ...okResponse(), blob: () => body.promise } as unknown as Response)
      await vi.advanceTimersByTimeAsync(TILE_ANSWER_TIMEOUT_MS)
      expect(pending).toHaveLength(1)
      expect(pending[0].signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(TILE_REQUEST_TIMEOUT_MS - TILE_ANSWER_TIMEOUT_MS)
      expect(pending[0].signal?.aborted).toBe(true)
      body.reject(new DOMException('aborted', 'AbortError'))
      await outcome
    } finally {
      vi.useRealTimers()
    }
  })

  it('passes on the abort of its caller, not as a timeout', async () => {
    const controller = new AbortController()
    const promise = fetchTileBlob('https://tiles.test/a.png', controller.signal)
    controller.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('throws a TileFetchError carrying status and url on HTTP errors', async () => {
    const promise = fetchTileBlob('https://tiles.test/x.png')
    pending[0].d.resolve(httpResponse(403))
    const error = await promise.catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TileFetchError)
    expect(error).toMatchObject({ status: 403, url: 'https://tiles.test/x.png' })
    expect((error as Error).message).toContain('403')
    expect((error as Error).message).toContain('https://tiles.test/x.png')
  })
})

describe('createTileFetcher', () => {
  it('caps concurrency and starts queued requests as slots free up', async () => {
    const fetcher = createTileFetcher({ concurrency: 2, retryDelayMs: 0 })
    const urls = ['a', 'b', 'c', 'd', 'e']
    const promises = urls.map((u) => fetcher.fetchBitmap(u))

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetcher.stats).toEqual({ inflight: 2, queued: 3, cached: 0, failed: 0 })

    for (let i = 0; i < urls.length; i++) {
      pending[i].d.resolve(okResponse())
      await flush()
      expect(fetchMock).toHaveBeenCalledTimes(Math.min(urls.length, i + 3))
      expect(fetcher.stats.inflight).toBeLessThanOrEqual(2)
    }

    const results = await Promise.all(promises)
    expect(results).toHaveLength(5)
    expect(fetcher.stats).toEqual({ inflight: 0, queued: 0, cached: 5, failed: 0 })
    expect(fetcher.cachedBytes).toBe(5 * 256 * 256 * 4)
  })

  it('holds a server to its maxRequests and lets the other servers use the free slots', async () => {
    const fetcher = createTileFetcher({ concurrency: 8, retryDelayMs: 0 })
    const esri = (n: number) => `https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/5/${n}/1`
    const promises = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => fetcher.fetchBitmap(esri(n), { priority: n }))
    promises.push(fetcher.fetchBitmap('https://other.example/a', { priority: 100 }))
    // the six Esri requests first, then the other server's one although it ranks last
    expect(fetchMock).toHaveBeenCalledTimes(7)
    expect(pending.filter((p) => p.url.includes('arcgisonline'))).toHaveLength(6)
    pending[0].d.resolve(okResponse())
    await flush()
    expect(pending.filter((p) => p.url.includes('arcgisonline'))).toHaveLength(7)
    for (const p of pending) p.d.resolve(okResponse())
    await flush()
    for (const p of pending) p.d.resolve(okResponse())
    await Promise.all(promises)
  })

  it('gives every server its own queue: one server at its limit does not hold the requests of another', async () => {
    const fetcher = createTileFetcher({ concurrency: 2, retryDelayMs: 0 })
    const promises = ['https://dem.example/a', 'https://dem.example/b', 'https://dem.example/c'].map((u) => fetcher.fetchBitmap(u))
    promises.push(fetcher.fetchBitmap('https://photos.example/a'), fetcher.fetchBitmap('https://photos.example/b'))
    // two requests at once to each server, not two in all
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(pending.filter((p) => p.url.includes('dem.example'))).toHaveLength(2)
    expect(fetcher.stats).toMatchObject({ inflight: 4, queued: 1 })
    for (let i = 0; i < 3; i++) {
      for (const p of pending) p.d.resolve(okResponse())
      await flush()
    }
    await Promise.all(promises)
    expect(fetcher.stats).toMatchObject({ inflight: 0, queued: 0, cached: 5 })
  })

  it('serves the lowest priority first and re-prioritises a repeated URL', async () => {
    const fetcher = createTileFetcher({ concurrency: 1, retryDelayMs: 0 })
    void fetcher.fetchBitmap('busy')
    void fetcher.fetchBitmap('p5', { priority: 5 })
    void fetcher.fetchBitmap('p1', { priority: 1 })
    void fetcher.fetchBitmap('p3', { priority: 3 })
    void fetcher.fetchBitmap('p5', { priority: 0 }) // same URL, more urgent -> moves to the front
    void fetcher.fetchBitmap('p1', { priority: 9 }) // same URL, less urgent -> keeps priority 1

    expect(fetchMock).toHaveBeenCalledTimes(1)
    for (const expected of ['p5', 'p1', 'p3']) {
      pending[pending.length - 1].d.resolve(okResponse())
      await flush()
      expect(pending[pending.length - 1].url).toBe(expected)
    }
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('asks the browser for a low network priority for background requests (prefetches, retries)', async () => {
    const fetcher = createTileFetcher({ concurrency: 2, retryDelayMs: 0 })
    void fetcher.fetchBitmap('view', { priority: 3 })
    void fetcher.fetchBitmap('ahead', { priority: BACKGROUND_PRIORITY + 3 })
    await flush()
    const init = (url: string) => fetchMock.mock.calls.find(([u]) => u === url)?.[1]
    expect(init('view')).toMatchObject({ priority: 'auto' })
    expect(init('ahead')).toMatchObject({ priority: 'low' })
  })

  it('de-duplicates concurrent requests for the same URL', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const a = fetcher.fetchBitmap('u')
    const b = fetcher.fetchBitmap('u')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    pending[0].d.resolve(okResponse())
    const [ba, bb] = await Promise.all([a, b])
    expect(ba).toBe(bb)
    expect(bitmaps).toHaveLength(1)
  })

  it('serves cached bitmaps without refetching', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const first = await load(fetcher, 'u')
    const second = await fetcher.fetchBitmap('u')
    expect(second).toBe(first)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetcher.stats.cached).toBe(1)
  })

  it('evicts least recently used bitmaps and closes them', async () => {
    const fetcher = createTileFetcher({ maxEntries: 2, retryDelayMs: 0 })
    await load(fetcher, 'a')
    await load(fetcher, 'b')
    await fetcher.fetchBitmap('a') // touch: a becomes the most recently used
    await load(fetcher, 'c') // evicts b

    expect(fetcher.stats.cached).toBe(2)
    expect(bitmaps[0].close).not.toHaveBeenCalled() // a
    expect(bitmaps[1].close).toHaveBeenCalledTimes(1) // b
    expect(bitmaps[2].close).not.toHaveBeenCalled() // c

    await load(fetcher, 'b') // refetched: not in cache any more
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1) // a was the oldest this time
  })

  it('holds the cache in bytes: a 512 px bitmap counts for four of 256 px', async () => {
    const fetcher = createTileFetcher({ maxEntries: 4, retryDelayMs: 0 })
    for (const url of ['a', 'b', 'c', 'd']) await load(fetcher, url)
    expect(fetcher.stats.cached).toBe(4) // 256 px tiles: as many as `maxEntries`, as before
    expect(bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 0)).toBe(true)

    vi.mocked(createImageBitmap).mockImplementationOnce(async () => {
      const bitmap: FakeBitmap = { width: 512, height: 512, close: vi.fn() }
      bitmaps.push(bitmap)
      return bitmap as unknown as ImageBitmap
    })
    const large = await load(fetcher, 'large')
    expect(fetcher.stats.cached).toBe(1)
    expect(fetcher.cachedBytes).toBe(4 * 256 * 256 * 4)
    expect(bitmaps.slice(0, 4).every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true)
    expect(bitmaps[4].close).not.toHaveBeenCalled()
    expect(await fetcher.fetchBitmap('large')).toBe(large) // still served from the cache

    await load(fetcher, 'e') // over the budget with the large one, which goes: never the bitmap just stored
    expect(fetcher.stats.cached).toBe(1)
    expect(bitmaps[4].close).toHaveBeenCalledTimes(1)
    expect(bitmaps[5].close).not.toHaveBeenCalled()
  })

  it('retries once on a network error (TypeError)', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const promise = fetcher.fetchBitmap('u')
    pending[0].d.reject(new TypeError('Failed to fetch'))
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    pending[1].d.resolve(okResponse())
    const bitmap = await promise
    expect(bitmap).toBe(bitmaps[0])
    expect(fetcher.stats.failed).toBe(0)
  })

  it('retries a network error once only when asked (the caller has a fallback)', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const promise = fetcher.fetchBitmap('u', { retryNetworkErrors: false })
    pending[0].d.reject(new TypeError('Failed to fetch'))
    await flush()
    pending[1].d.reject(new TypeError('Failed to fetch'))
    await expect(promise).rejects.toBeInstanceOf(TypeError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('gives up after three retries of a network error', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const promise = fetcher.fetchBitmap('u')
    for (let i = 0; i < 3; i++) {
      pending[i].d.reject(new TypeError('Failed to fetch'))
      await flush()
    }
    pending[3].d.reject(new TypeError('Failed to fetch'))
    await expect(promise).rejects.toBeInstanceOf(TypeError)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(fetcher.stats).toEqual({ inflight: 0, queued: 0, cached: 0, failed: 1 })
  })

  it('retries on server errors (5xx) and 429', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const promise = fetcher.fetchBitmap('u')
    pending[0].d.resolve(httpResponse(502))
    await flush()
    pending[1].d.resolve(httpResponse(429))
    await flush()
    pending[2].d.resolve(httpResponse(400))
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(4)
    // retries bypass the HTTP cache (a cached error would come back)
    expect(fetchMock).toHaveBeenLastCalledWith('u', expect.objectContaining({ cache: 'reload' }))
    pending[3].d.resolve(okResponse())
    const bitmap = await promise
    expect(bitmap).toBe(bitmaps[0])
  })

  it('does not retry on HTTP 404 and rejects with status and url', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const promise = fetcher.fetchBitmap('https://tiles.test/missing.png')
    pending[0].d.resolve(httpResponse(404))
    const error = await promise.catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TileFetchError)
    expect(error).toMatchObject({ status: 404, url: 'https://tiles.test/missing.png' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetcher.stats.failed).toBe(1)
    expect(fetcher.stats.cached).toBe(0)
  })

  it('rejects a queued request on abort without ever fetching it', async () => {
    const fetcher = createTileFetcher({ concurrency: 1, retryDelayMs: 0 })
    void fetcher.fetchBitmap('busy')
    const controller = new AbortController()
    const promise = fetcher.fetchBitmap('later', { signal: controller.signal })
    expect(fetcher.stats.queued).toBe(1)

    controller.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetcher.stats.queued).toBe(0)

    pending[0].d.resolve(okResponse())
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetcher.stats.failed).toBe(0)
  })

  it('keeps a shared in-flight request alive while other waiters remain', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const c1 = new AbortController()
    const c2 = new AbortController()
    const p1 = fetcher.fetchBitmap('u', { signal: c1.signal })
    const p2 = fetcher.fetchBitmap('u', { signal: c2.signal })

    c1.abort()
    await expect(p1).rejects.toMatchObject({ name: 'AbortError' })
    expect(pending[0].signal?.aborted).toBe(false)

    pending[0].d.resolve(okResponse())
    const bitmap = await p2
    expect(bitmap).toBe(bitmaps[0])
    expect(fetcher.stats.cached).toBe(1)
  })

  it('cancels the network request when its last waiter aborts', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const c1 = new AbortController()
    const c2 = new AbortController()
    const p1 = fetcher.fetchBitmap('u', { signal: c1.signal })
    const p2 = fetcher.fetchBitmap('u', { signal: c2.signal })
    c1.abort()
    c2.abort()
    await expect(p1).rejects.toMatchObject({ name: 'AbortError' })
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' })
    expect(pending[0].signal?.aborted).toBe(true)
    await flush()
    expect(fetcher.stats).toEqual({ inflight: 0, queued: 0, cached: 0, failed: 0 })

    // The URL can be requested again afterwards.
    void fetcher.fetchBitmap('u')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('starts a fresh request when a URL is re-requested right after its in-flight request was cancelled', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const c1 = new AbortController()
    const p1 = fetcher.fetchBitmap('u', { signal: c1.signal })
    c1.abort()
    // Synchronously, before the aborted fetch has had a chance to reject: a tile culled then
    // visible again in the same frame must not inherit the cancelled request's AbortError.
    const p2 = fetcher.fetchBitmap('u')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(pending[0].signal?.aborted).toBe(true)
    expect(pending[1].signal?.aborted).toBe(false)

    await expect(p1).rejects.toMatchObject({ name: 'AbortError' })
    pending[1].d.resolve(okResponse())
    const bitmap = await p2
    expect(bitmap).toBe(bitmaps[0])
    expect(fetcher.stats).toEqual({ inflight: 0, queued: 0, cached: 1, failed: 0 })
  })

  it('closes and discards a bitmap whose request was cancelled while it was being decoded', async () => {
    const decode = deferred<FakeBitmap>()
    const createImageBitmap = vi.fn(() => decode.promise)
    vi.stubGlobal('createImageBitmap', createImageBitmap)
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const controller = new AbortController()
    const promise = fetcher.fetchBitmap('u', { signal: controller.signal })
    pending[0].d.resolve(okResponse())
    await flush() // the blob is downloaded, decoding is in progress
    expect(createImageBitmap).toHaveBeenCalledTimes(1)

    controller.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    const bitmap: FakeBitmap = { width: 256, height: 256, close: vi.fn() }
    decode.resolve(bitmap)
    await flush()

    expect(bitmap.close).toHaveBeenCalledTimes(1)
    expect(fetcher.stats).toEqual({ inflight: 0, queued: 0, cached: 0, failed: 0 })
  })

  it('rejects immediately when the signal is already aborted', async () => {
    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const controller = new AbortController()
    controller.abort()
    await expect(fetcher.fetchBitmap('u', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('clear() closes cached bitmaps and aborts pending work', async () => {
    const fetcher = createTileFetcher({ concurrency: 1, retryDelayMs: 0 })
    await load(fetcher, 'cached')
    const inflight = fetcher.fetchBitmap('inflight')
    const queued = fetcher.fetchBitmap('queued')

    fetcher.clear()

    expect(bitmaps[0].close).toHaveBeenCalledTimes(1)
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    await expect(inflight).rejects.toMatchObject({ name: 'AbortError' })
    expect(pending[1].signal?.aborted).toBe(true)
    await flush()
    expect(fetcher.stats).toEqual({ inflight: 0, queued: 0, cached: 0, failed: 0 })
  })

  it('falls back to an HTMLImageElement when createImageBitmap is unavailable', async () => {
    vi.stubGlobal('createImageBitmap', undefined)
    class FakeImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      width = 256
      height = 256
      set src(_value: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', FakeImage)
    const createObjectURL = vi.fn(() => 'blob:tile')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }))

    const fetcher = createTileFetcher({ retryDelayMs: 0 })
    const bitmap = await load(fetcher, 'u')

    expect(bitmap).toBeInstanceOf(FakeImage)
    expect(bitmap.width).toBe(256)
    expect(typeof bitmap.close).toBe('function')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:tile')
  })

  describe('stored tiles first (offline packs)', () => {
    const reader = (stored: Record<string, Blob>, covered = (url: string) => url.startsWith('pack/')) => {
      const get = vi.fn(async (url: string) => stored[url] ?? null)
      return { covers: vi.fn(covered), get } satisfies StoredTileReader
    }

    afterEach(() => setStoredTileReader(null))

    it('decodes a stored tile without asking the network', async () => {
      const stored = reader({ 'pack/1': new Blob(['tile']) })
      const fetcher = createTileFetcher({ storedTiles: stored })
      const bitmap = await fetcher.fetchBitmap('pack/1')
      expect(bitmap).toBe(bitmaps[0])
      expect(fetchMock).not.toHaveBeenCalled()
      expect(stored.get).toHaveBeenCalledWith('pack/1')
    })

    it('goes to the network on a miss, and never asks the cache for a URL no pack covers', async () => {
      const stored = reader({})
      const fetcher = createTileFetcher({ storedTiles: stored })
      const missed = fetcher.fetchBitmap('pack/2')
      await flush()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      pending[0].d.resolve(okResponse())
      await missed
      // not covered: the network at once, as without packs (same timing)
      const other = fetcher.fetchBitmap('elsewhere/1')
      expect(fetchMock).toHaveBeenCalledTimes(2)
      pending[1].d.resolve(okResponse())
      await other
      expect(stored.get).toHaveBeenCalledTimes(1)
    })

    it('falls back to the network when the stored copy cannot be read or decoded', async () => {
      const stored = reader({ 'pack/3': new Blob(['bad']) })
      stored.get.mockRejectedValueOnce(new Error('disk'))
      const fetcher = createTileFetcher({ storedTiles: stored, maxEntries: 1 })
      const first = fetcher.fetchBitmap('pack/3')
      await flush()
      pending[0].d.resolve(okResponse())
      await first
      fetcher.clear()
      vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValueOnce(new DOMException('bad', 'InvalidStateError')).mockResolvedValue({ close: vi.fn() }))
      const second = fetcher.fetchBitmap('pack/3')
      await flush()
      expect(fetchMock).toHaveBeenCalledTimes(2)
      pending[1].d.resolve(okResponse())
      await expect(second).resolves.toBeDefined()
    })

    it('uses the reader registered for the app when none is given, read at each request', async () => {
      const fetcher = createTileFetcher()
      const stored = reader({ 'pack/4': new Blob(['tile']) })
      setStoredTileReader(stored)
      await fetcher.fetchBitmap('pack/4')
      expect(fetchMock).not.toHaveBeenCalled()
      setStoredTileReader(null)
      const later = fetcher.fetchBitmap('pack/5')
      expect(fetchMock).toHaveBeenCalledTimes(1)
      pending[0].d.resolve(okResponse())
      await later
    })

    it('stops on abort while reading the stored copy', async () => {
      const stored = reader({ 'pack/6': new Blob(['tile']) })
      const fetcher = createTileFetcher({ storedTiles: stored })
      const controller = new AbortController()
      const promise = fetcher.fetchBitmap('pack/6', { signal: controller.signal })
      controller.abort()
      await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
      await flush()
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })
})

describe('downloadTile', () => {
  it('retries transient errors like the fetcher and gives up on a 404', async () => {
    const blob = downloadTile('u', undefined, 0)
    pending[0].d.resolve(httpResponse(503))
    await flush()
    pending[1].d.resolve(okResponse())
    expect(await blob).toBeInstanceOf(Blob)
    const missing = downloadTile('v', undefined, 0)
    pending[2].d.resolve(httpResponse(404))
    await expect(missing).rejects.toMatchObject({ status: 404 })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})

describe('fetchBlob', () => {
  it('gives the bytes without decoding them, and keeps no bitmap', async () => {
    const fetcher = createTileFetcher()
    const promise = fetcher.fetchBlob('https://tiles.test/a.png')
    pending[0].d.resolve(okResponse())
    await expect(promise).resolves.toBeInstanceOf(Blob)
    expect(bitmaps).toHaveLength(0)
    expect(fetcher.stats).toMatchObject({ cached: 0, inflight: 0 })
  })

  it('shares one download with a bitmap asked for the same tile', async () => {
    const fetcher = createTileFetcher()
    const blob = fetcher.fetchBlob('https://tiles.test/a.png', { priority: BACKGROUND_PRIORITY })
    const bitmap = fetcher.fetchBitmap('https://tiles.test/a.png')
    expect(pending).toHaveLength(1)
    pending[0].d.resolve(okResponse())
    await expect(blob).resolves.toBeInstanceOf(Blob)
    await expect(bitmap).resolves.toBe(bitmaps[0])
    expect(fetcher.stats.cached).toBe(1)
  })

  it('counts in the limit of its server with the bitmaps', async () => {
    const fetcher = createTileFetcher({ concurrency: 2 })
    void fetcher.fetchBlob('https://tiles.test/a.png').catch(() => {})
    void fetcher.fetchBitmap('https://tiles.test/b.png').catch(() => {})
    void fetcher.fetchBlob('https://tiles.test/c.png').catch(() => {})
    expect(pending.map((p) => p.url)).toEqual(['https://tiles.test/a.png', 'https://tiles.test/b.png'])
    fetcher.clear()
  })
})

describe('onMobileNetwork', () => {
  it('follows the network the browser reports, whatever the device', () => {
    expect(onMobileNetwork({ navigator: { connection: { type: 'cellular' } } })).toBe(true)
    expect(onMobileNetwork({ navigator: { connection: { type: 'wifi' } } })).toBe(false)
    expect(onMobileNetwork({ navigator: { connection: { type: 'ethernet' } } })).toBe(false)
  })

  it('falls back to the kind of device when the browser does not tell', () => {
    // the tests run as a desktop
    expect(onMobileNetwork({ navigator: {} })).toBe(false)
    expect(onMobileNetwork({ navigator: { connection: { type: 'unknown' } } })).toBe(false)
  })
})
