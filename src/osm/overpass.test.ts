import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LonLat, Track } from '../core/types'
import { buildTrack } from '../import/stats'
import { keyValueStore, type KeyValueStore } from '../platform'
import {
  MAX_CACHE_ENTRY_CHARS,
  MAX_CACHE_TOTAL_CHARS,
  PREFERRED_SERVER_TTL_MS,
  QUERY_TIMEOUT_S,
  SERVER_REST_MS,
  MAX_LANDMARK_DISTANCE_M,
  MEMORY_CACHE_ENTRIES,
  OverpassError,
  buildOverpassQuery,
  cachedOverpassQuery,
  clearOverpassMemoryCache,
  sharedOverpassQuery,
  corridorBoxes,
  fetchTrackFeatures,
  hashQuery,
  parseOverpass,
  runOverpassQuery,
  simplifyLine,
  trackQuery,
  writeCache,
} from './overpass'
import type { OverpassDeps } from './overpass'

/** Track going north along `lon` from 45.8° N, `count` points `stepM` apart. */
function northTrack(count: number, stepM: number, lon = 6.78): Track {
  const points = Array.from({ length: count }, (_, i) => ({ lon, lat: 45.8 + (i * stepM) / 111_320, ele: 1000 }))
  return buildTrack({ name: 't', source: 'gpx', segments: [{ points }] })
}

const RESPONSE = {
  version: 0.6,
  elements: [
    { type: 'node', id: 1, lat: 45.8768, lon: 6.7614, tags: { ele: '1650', mountain_pass: 'yes', name: 'Col de Voza', natural: 'saddle' } },
    { type: 'node', id: 2, lat: 45.8942, lon: 6.7505, tags: { ele: '1969.1', name: 'Le Prarion', natural: 'peak' } },
    { type: 'node', id: 3, lat: 45.9, lon: 6.7, tags: { name: 'Etna', 'name:fr': 'Mont Etna', natural: 'volcano' } },
    { type: 'way', id: 4, center: { lat: 45.8561, lon: 6.7996 }, tags: { ele: '2372', name: "Refuge du Nid d'Aigle", tourism: 'alpine_hut' } },
    {
      type: 'relation',
      id: 5,
      center: { lat: 45.89, lon: 6.78 },
      bounds: { minlat: 45.889, minlon: 6.778, maxlat: 45.891, maxlon: 6.782 },
      tags: { name: 'Lac des Chavants', natural: 'water', water: 'lake' },
    },
    { type: 'node', id: 6, lat: 45.9, lon: 6.8, tags: { name: 'Les Houches', place: 'village' } },
    { type: 'node', id: 7, lat: 45.9, lon: 6.8, tags: { natural: 'peak', ele: '2303' } },
    { type: 'node', id: 8, lat: 45.9, lon: 6.8, tags: { name: 'Bellevue', aerialway: 'station' } },
    { type: 'way', id: 9, tags: { name: 'Sans centre', natural: 'water' } },
  ],
}

describe('simplifyLine / corridorBoxes', () => {
  it('keeps the ends and drops near-collinear points', () => {
    const line: LonLat[] = [
      { lon: 6.78, lat: 45.8 },
      { lon: 6.7801, lat: 45.81 },
      { lon: 6.78, lat: 45.82 },
      { lon: 6.85, lat: 45.83 },
      { lon: 6.78, lat: 45.84 },
    ]
    const out = simplifyLine(line, 200)
    expect(out[0]).toEqual(line[0])
    expect(out[out.length - 1]).toEqual(line[4])
    expect(out).toContainEqual(line[3])
    expect(out).not.toContainEqual(line[1])
    expect(simplifyLine(line.slice(0, 2), 200)).toEqual(line.slice(0, 2))
  })

  it('covers a short track with one box, the margin around it', () => {
    const track = northTrack(5, 1000)
    const boxes = corridorBoxes(track)
    expect(boxes).toHaveLength(1)
    const margin = MAX_LANDMARK_DISTANCE_M / 111_320
    expect(boxes[0].south).toBeCloseTo(45.8 - margin, 4)
    expect(boxes[0].north).toBeCloseTo(track.bounds.north + margin, 4)
    expect(boxes[0].west).toBeLessThan(6.78 - margin)
    expect(boxes[0].east).toBeGreaterThan(6.78 + margin)
  })

  it('chunks a long track into boxes of bounded span that overlap', () => {
    const track = northTrack(21, 5000) // 100 km
    const boxes = corridorBoxes(track)
    expect(boxes.length).toBeGreaterThanOrEqual(3)
    const maxSideDeg = (40_000 + 2 * MAX_LANDMARK_DISTANCE_M) / 111_320
    for (const b of boxes) expect(b.north - b.south).toBeLessThanOrEqual(maxSideDeg + 1e-6)
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].south).toBeLessThan(boxes[i - 1].north)
    for (const p of track.segments[0].points) {
      expect(boxes.some((b) => p.lat >= b.south && p.lat <= b.north && p.lon >= b.west && p.lon <= b.east)).toBe(true)
    }
  })

  it('writes one statement per kind and per box', () => {
    const query = buildOverpassQuery([
      { west: 6.7, south: 45.8, east: 6.8, north: 45.9 },
      { west: 6.8, south: 45.9, east: 6.9, north: 46 },
    ])
    expect(query.startsWith('[out:json][timeout:60];')).toBe(true)
    expect(query.trim().endsWith('out tags bb qt;')).toBe(true)
    expect(query.match(/\(45\.80000,6\.70000,45\.90000,6\.80000\)/g)).toHaveLength(10)
    expect(query.match(/\(45\.90000,6\.80000,46\.00000,6\.90000\)/g)).toHaveLength(10)
    expect(query).toContain('node["natural"~"^(peak|volcano|saddle)$"]["name"]')
    expect(query).toContain('nwr["natural"="water"]["name"]')
    expect(query).toContain('nwr["place"~"^(city|town|village|hamlet)$"]["name"]')
    expect(trackQuery(northTrack(3, 1000)).match(/\n  /g)).toHaveLength(10)
  })

  it('hashes queries stably', () => {
    expect(hashQuery('abc')).toBe(hashQuery('abc'))
    expect(hashQuery('abc')).not.toBe(hashQuery('abd'))
    expect(hashQuery(trackQuery(northTrack(3, 1000)))).toMatch(/^[0-9a-f]+$/)
  })
})

describe('parseOverpass', () => {
  it('classifies the named elements, prefers name:fr and uses the centre of ways and relations', () => {
    const features = parseOverpass(RESPONSE)
    expect(features.map((f) => f.id)).toEqual(['node/1', 'node/2', 'node/3', 'way/4', 'relation/5', 'node/6'])
    expect(features[0]).toEqual({ id: 'node/1', kind: 'pass', name: 'Col de Voza', lon: 6.7614, lat: 45.8768, ele: '1650' })
    expect(features[1]).toMatchObject({ kind: 'peak', ele: '1969.1' })
    expect(features[2]).toMatchObject({ kind: 'peak', name: 'Mont Etna', detail: 'volcano' })
    expect(features[3]).toMatchObject({ kind: 'hut', detail: 'alpine_hut', lon: 6.7996, lat: 45.8561 })
    expect(features[4]).toMatchObject({ kind: 'lake', detail: 'lake' })
    expect(features[5]).toMatchObject({ kind: 'place', detail: 'village' })
  })

  it('keeps the box of the places mapped as areas and their population', () => {
    const features = parseOverpass({
      elements: [
        {
          type: 'relation',
          id: 10,
          bounds: { minlat: 45.9, minlon: 6.8, maxlat: 46, maxlon: 7 },
          tags: { name: 'Ville', place: 'city', population: '120 000' },
        },
        { type: 'way', id: 11, bounds: { minlat: 45.8, minlon: 6.7, maxlat: 45.82, maxlon: 6.74 }, tags: { name: 'Lac', natural: 'water' } },
        { type: 'node', id: 12, lat: 45.91, lon: 6.81, tags: { name: 'Bourg', place: 'town', population: '9000' } },
        { type: 'node', id: 13, lat: 45.91, lon: 6.81, tags: { name: 'Lieu-dit', place: 'locality' } },
      ],
    })
    expect(features).toHaveLength(3)
    const [city, lake, town] = features
    expect(city).toEqual({
      id: 'relation/10',
      kind: 'place',
      name: 'Ville',
      lon: 6.9,
      lat: 45.95,
      detail: 'city',
      area: { west: 6.8, south: 45.9, east: 7, north: 46 },
      population: '120 000',
    })
    // a lake keeps its box too: it gives its size and its distance to the track
    expect(lake).toEqual({
      id: 'way/11',
      kind: 'lake',
      name: 'Lac',
      lon: (6.7 + 6.74) / 2,
      lat: (45.8 + 45.82) / 2,
      area: { west: 6.7, south: 45.8, east: 6.74, north: 45.82 },
    })
    expect(town).toEqual({ id: 'node/12', kind: 'place', name: 'Bourg', lon: 6.81, lat: 45.91, detail: 'town', population: '9000' })
  })

  it('keeps drinking water without a name, not an unnamed spring', () => {
    const water = parseOverpass({
      elements: [
        { type: 'node', id: 10, lat: 45.88, lon: 6.77, tags: { amenity: 'drinking_water' } },
        { type: 'node', id: 11, lat: 45.88, lon: 6.78, tags: { name: 'Source du Prarion', natural: 'spring' } },
        { type: 'node', id: 12, lat: 45.88, lon: 6.79, tags: { natural: 'spring' } },
      ],
    })
    expect(water).toEqual([
      { id: 'node/10', kind: 'waterPoint', name: 'Eau potable', lon: 6.77, lat: 45.88, detail: 'drinking_water' },
      { id: 'node/11', kind: 'waterPoint', name: 'Source du Prarion', lon: 6.78, lat: 45.88, detail: 'spring' },
    ])
  })

  it('throws on a server-side error or an unexpected body', () => {
    expect(() => parseOverpass({ elements: [], remark: 'runtime error: Query timed out in "query" at line 10 after 80 seconds.' })).toThrow(OverpassError)
    expect(() => parseOverpass({ version: 0.6 })).toThrow(/inattendue/)
    expect(() => parseOverpass('<html>')).toThrow(OverpassError)
  })
})

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers })
}

/** localStorage-like map behind the platform store, refusing new values past `capacity` entries. */
function memoryStorage(capacity = Infinity): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>()
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (!map.has(k) && map.size >= capacity) throw new DOMException('full', 'QuotaExceededError')
      map.set(k, v)
    },
    removeItem: (k: string) => void map.delete(k),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size
    },
  }
  return Object.assign(keyValueStore(storage), { map })
}

function makeDeps(responses: (Response | Error)[], storage: OverpassDeps['storage'] = null): OverpassDeps & { fetch: ReturnType<typeof vi.fn> } {
  const fetchMock = vi.fn(async () => {
    const next = responses.shift()
    if (!next) throw new Error('no more responses')
    if (next instanceof Error) throw next
    return next
  })
  return { fetch: fetchMock as unknown as OverpassDeps['fetch'] & ReturnType<typeof vi.fn>, sleep: vi.fn(async () => {}), storage, now: () => 1_000_000 }
}

const ENDPOINTS = ['https://a.example/api', 'https://b.example/api']

const askedUrls = (deps: { fetch: ReturnType<typeof vi.fn> }) => deps.fetch.mock.calls.map((c) => c[0] as string)

describe('runOverpassQuery', () => {
  beforeEach(() => clearOverpassMemoryCache())

  it('posts the form-encoded query and parses the answer', async () => {
    const deps = makeDeps([json(RESPONSE)])
    const features = await runOverpassQuery('Q', undefined, deps, ENDPOINTS)
    expect(features).toHaveLength(6)
    expect(deps.fetch).toHaveBeenCalledTimes(1)
    const [url, init] = deps.fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(ENDPOINTS[0])
    expect(init.method).toBe('POST')
    expect((init.body as URLSearchParams).get('data')).toBe('Q')
  })

  it('asks the next server at once when one is busy, and comes back to it once, after its Retry-After', async () => {
    const [a, b] = ENDPOINTS
    const deps = makeDeps([new Response('busy', { status: 429, headers: { 'Retry-After': '2' } }), new Response('busy', { status: 502 }), json(RESPONSE)])
    await runOverpassQuery('Q', undefined, deps, ENDPOINTS)
    expect(askedUrls(deps)).toEqual([a, b, a])
    expect(deps.sleep).toHaveBeenCalledTimes(1)
    expect((deps.sleep as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(2000)

    clearOverpassMemoryCache()
    const free = makeDeps([new Response('busy', { status: 429 }), json(RESPONSE)])
    await runOverpassQuery('Q', undefined, free, ENDPOINTS)
    expect(askedUrls(free)).toEqual([a, b])
    expect(free.sleep).not.toHaveBeenCalled()
  })

  it('treats a 200 with a runtime error remark like a busy server', async () => {
    const [a, b] = ENDPOINTS
    const timedOut = () => json({ elements: [], remark: 'runtime error: Query timed out in "query" at line 10 after 60 seconds.' })
    const deps = makeDeps([timedOut(), timedOut(), json(RESPONSE)])
    expect(await runOverpassQuery('Q', undefined, deps, ENDPOINTS)).toHaveLength(6)
    expect(askedUrls(deps)).toEqual([a, b, a])
    clearOverpassMemoryCache()
    const all = makeDeps([timedOut(), timedOut(), timedOut(), timedOut()])
    await expect(runOverpassQuery('Q', undefined, all, ENDPOINTS)).rejects.toMatchObject({ status: 504 })
  })

  it('keeps the time limit over the body: a stalled body is cut', async () => {
    vi.useFakeTimers()
    try {
      const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
        if (fetchMock.mock.calls.length > 1) return json(RESPONSE)
        // headers arrived, the body never does: it fails only when the time limit aborts the request
        return {
          ok: true,
          status: 200,
          json: () => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))),
        } as unknown as Response
      })
      const deps = { ...makeDeps([]), fetch: fetchMock as unknown as OverpassDeps['fetch'] }
      const run = runOverpassQuery('Q', undefined, deps, ENDPOINTS)
      await vi.advanceTimersByTimeAsync(QUERY_TIMEOUT_S * 1000 + 11_000)
      expect(await run).toHaveLength(6)
      expect(fetchMock).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up with the last busy status when every endpoint is busy, after two requests to each', async () => {
    const deps = makeDeps([
      new Response('', { status: 504 }),
      new Response('', { status: 429 }),
      new Response('', { status: 504 }),
      new Response('', { status: 429 }),
    ])
    await expect(runOverpassQuery('Q', undefined, deps, ENDPOINTS)).rejects.toMatchObject({ status: 429 })
    expect(askedUrls(deps)).toEqual([...ENDPOINTS, ...ENDPOINTS])
    expect(deps.sleep).toHaveBeenCalledTimes(2)
    expect((deps.sleep as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(15_000)
  })

  it('stops at a refused query, passes a server that is unreachable, broken or closed to us, and honours abort', async () => {
    const bad = makeDeps([new Response('', { status: 400 })])
    await expect(runOverpassQuery('Q', undefined, bad, ENDPOINTS)).rejects.toMatchObject({ status: 400 })
    expect(bad.fetch).toHaveBeenCalledTimes(1)

    // a server whose database is down answers 200 with a web page
    for (const failure of [new TypeError('Failed to fetch'), new Response('<html>open64: 2 No such file</html>'), new Response('', { status: 403 })]) {
      clearOverpassMemoryCache()
      const deps = makeDeps([failure, json(RESPONSE)])
      expect(await runOverpassQuery('Q', undefined, deps, ENDPOINTS)).toHaveLength(6)
      expect(askedUrls(deps)).toEqual(ENDPOINTS)
      expect(deps.sleep).not.toHaveBeenCalled()
    }

    const ctrl = new AbortController()
    ctrl.abort()
    const aborted = makeDeps([json(RESPONSE)])
    await expect(runOverpassQuery('Q', ctrl.signal, aborted, ENDPOINTS)).rejects.toMatchObject({ name: 'AbortError' })
    expect(aborted.fetch).not.toHaveBeenCalled()
  })

  /** The servers asked by a query sent at `now`, one per entry of `responses`. */
  async function asked(now: number, responses: (Response | Error)[], storage: KeyValueStore | null = null): Promise<string[]> {
    const deps = { ...makeDeps(responses, storage), now: () => now }
    await runOverpassQuery('Q', undefined, deps, ENDPOINTS).catch(() => undefined)
    return askedUrls(deps)
  }

  it('asks the server that answered first, in the next session too, until its hour is over', async () => {
    const [a, b] = ENDPOINTS
    const storage = memoryStorage()
    expect(await asked(0, [new TypeError('reset'), json(RESPONSE)], storage)).toEqual([a, b])
    clearOverpassMemoryCache() // a new session: only the storage remembers
    expect(await asked(PREFERRED_SERVER_TTL_MS / 2, [json(RESPONSE)], storage)).toEqual([b])
    expect(await asked(PREFERRED_SERVER_TTL_MS, [json(RESPONSE)], storage)).toEqual([a])
    // the first of the list answers again: nothing left to remember
    expect(storage.map.size).toBe(0)
  })

  it('leaves out a server that did not answer, for SERVER_REST_MS, even when the other one is busy', async () => {
    const [a, b] = ENDPOINTS
    const busy = () => new Response('', { status: 504 })
    expect(await asked(0, [new TypeError('reset'), json(RESPONSE)])).toEqual([a, b])
    expect(await asked(1000, [busy(), busy()])).toEqual([b, b])
    expect(await asked(2000, [busy(), json(RESPONSE)])).toEqual([b, b])
    // neither answers any more: both are asked
    expect(await asked(3000, [new TypeError('reset')])).toEqual([b])
    expect(await asked(4000, [new TypeError('reset'), new TypeError('reset')])).toEqual([b, a])
    expect(await asked(4000 + SERVER_REST_MS, [json(RESPONSE)])).toEqual([b])
  })

  it('asks a server that was busy after the others, for SERVER_REST_MS', async () => {
    const [a, b] = ENDPOINTS
    expect(await asked(0, [new Response('', { status: 429 }), new TypeError('reset'), json(RESPONSE)])).toEqual([a, b, a])
    expect(await asked(1000, [new Response('', { status: 429 }), new Response('', { status: 429 })])).toEqual([a, a])
    expect(await asked(SERVER_REST_MS, [json(RESPONSE)])).toEqual([b])
  })
})

describe('fetchTrackFeatures', () => {
  beforeEach(() => clearOverpassMemoryCache())

  it('two tracks of the same line share one query: removing the first does not cancel the landmarks of the second', async () => {
    let release!: (r: Response) => void
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (release = resolve)))
    const deps: OverpassDeps = { fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, storage: null, now: () => 0 }
    const removed = new AbortController()
    const first = fetchTrackFeatures(northTrack(3, 1000), removed.signal, deps)
    const second = fetchTrackFeatures(northTrack(3, 1000), new AbortController().signal, deps)
    removed.abort()
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    release(json(RESPONSE))
    expect(await second).toHaveLength(6)
  })

  it('queries a track once (memory cache) and stores the result persistently', async () => {
    const storage = memoryStorage()
    const deps = makeDeps([json(RESPONSE)], storage)
    const track = northTrack(3, 1000)
    const a = await fetchTrackFeatures(track, undefined, deps)
    const b = await fetchTrackFeatures(track, undefined, deps)
    expect(a).toHaveLength(6)
    expect(b).toBe(a)
    expect(deps.fetch).toHaveBeenCalledTimes(1)
    expect(storage.map.size).toBe(1)
    expect([...storage.map.keys()][0]).toContain(hashQuery(trackQuery(track)))

    // a new session reads the persistent cache, without a request
    clearOverpassMemoryCache()
    const fresh = makeDeps([], storage)
    expect(await fetchTrackFeatures(track, undefined, fresh)).toEqual(a)
    expect(fresh.fetch).not.toHaveBeenCalled()

    // an expired entry is ignored
    clearOverpassMemoryCache()
    const later = { ...makeDeps([json(RESPONSE)], storage), now: () => 1_000_000 + 31 * 24 * 3600 * 1000 }
    await fetchTrackFeatures(track, undefined, later)
    expect(later.fetch).toHaveBeenCalledTimes(1)
  })

  it('asks again, once, for an answer cached before the lakes kept their box', async () => {
    const storage = memoryStorage()
    const track = northTrack(3, 1000)
    const old = { id: 'way/4', kind: 'lake' as const, name: 'Lac', lon: 6.78, lat: 45.89 }
    const key = hashQuery(trackQuery(track))
    const store = () => writeCache(storage, key, [old], 1_000_000)
    store()
    const deps = makeDeps([json(RESPONSE)], storage)
    expect(await fetchTrackFeatures(track, undefined, deps)).toHaveLength(6)
    expect(deps.fetch).toHaveBeenCalledTimes(1)

    // offline: the cached answer is kept
    clearOverpassMemoryCache()
    store()
    const offline = makeDeps([new TypeError('offline'), new TypeError('offline'), new TypeError('offline'), new TypeError('offline')], storage)
    expect(await fetchTrackFeatures(track, undefined, offline)).toEqual([old])
  })

  it('refresh skips the memory and the persistent cache', async () => {
    const storage = memoryStorage()
    const track = northTrack(3, 1000)
    await fetchTrackFeatures(track, undefined, makeDeps([json(RESPONSE)], storage))
    const deps = makeDeps([json(RESPONSE)], storage)
    await fetchTrackFeatures(track, undefined, deps, true)
    expect(deps.fetch).toHaveBeenCalledTimes(1)
    // and the answer is cached again
    await fetchTrackFeatures(track, undefined, deps)
    expect(deps.fetch).toHaveBeenCalledTimes(1)
  })

  it('does not cache a failed query and survives a broken storage', async () => {
    const broken = keyValueStore({
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('quota')
      },
      removeItem: () => {},
      key: () => null,
      length: 0,
    })
    const deps = makeDeps([new Response('', { status: 400 }), json(RESPONSE)], broken)
    const track = northTrack(3, 1000)
    await expect(fetchTrackFeatures(track, undefined, deps)).rejects.toBeInstanceOf(OverpassError)
    expect(await fetchTrackFeatures(track, undefined, deps)).toHaveLength(6)
    expect(deps.fetch).toHaveBeenCalledTimes(2)
  })

  it('frees its own older entries when the storage is full, never other keys', async () => {
    const storage = memoryStorage(2)
    storage.set('openflyover.prefs', '{}')
    storage.set('openflyover.osm.v1.old', '{}')
    const deps = makeDeps([json(RESPONSE)], storage)
    const track = northTrack(3, 1000)
    await fetchTrackFeatures(track, undefined, deps)
    expect([...storage.map.keys()]).toEqual(['openflyover.prefs', `openflyover.osm.v1.${hashQuery(trackQuery(track))}`])
  })

  it('keeps the whole cache under its cap, dropping the oldest entries first and never other keys', async () => {
    const storage = memoryStorage()
    storage.set('openflyover.prefs', '{}')
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ i }))
    const deps = makeDeps([json({ elements: [] })], storage)
    const entry = (t: number) => JSON.stringify({ t, features: rows(70_000) })
    storage.set('openflyover.osm.v1.a', entry(1))
    storage.set('openflyover.osm.v1.b', entry(2))
    storage.set('openflyover.osm.v1.c', entry(3))
    const size = entry(1).length
    expect(size * 4).toBeGreaterThan(MAX_CACHE_TOTAL_CHARS)
    await cachedOverpassQuery('q-new', () => rows(70_000), undefined, deps)
    const keys = [...storage.map.keys()]
    expect(keys).not.toContain('openflyover.osm.v1.a')
    expect(keys).toContain('openflyover.osm.v1.c')
    expect(keys).toContain('openflyover.prefs')
    const total = keys.filter((k) => k.startsWith('openflyover.osm.')).reduce((n, k) => n + storage.map.get(k)!.length, 0)
    expect(total).toBeLessThanOrEqual(MAX_CACHE_TOTAL_CHARS)
  })

  it('does not write a result too large for the cache, and keeps the entries already there', async () => {
    const storage = memoryStorage()
    storage.set('openflyover.osm.v1.old', '{}')
    const big = [{ text: 'x'.repeat(MAX_CACHE_ENTRY_CHARS) }]
    const deps = makeDeps([json({ elements: [] })], storage)
    expect(await cachedOverpassQuery('q-big', () => big, undefined, deps)).toBe(big)
    expect([...storage.map.keys()]).toEqual(['openflyover.osm.v1.old'])
  })

  it('keeps the most recently used results in memory', async () => {
    const fetchMock = vi.fn(async () => json({ elements: [] }))
    const deps: OverpassDeps = { fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, storage: null, now: () => 0 }
    const query = (k: number) => cachedOverpassQuery(`Q${k}`, parseOverpass, undefined, deps)
    for (let k = 0; k < MEMORY_CACHE_ENTRIES; k++) await query(k)
    await query(0)
    await query(MEMORY_CACHE_ENTRIES)
    expect(fetchMock).toHaveBeenCalledTimes(MEMORY_CACHE_ENTRIES + 1)
    // Q1, the least recently used, was dropped; Q0, used again, was kept
    await query(0)
    expect(fetchMock).toHaveBeenCalledTimes(MEMORY_CACHE_ENTRIES + 1)
    await query(1)
    expect(fetchMock).toHaveBeenCalledTimes(MEMORY_CACHE_ENTRIES + 2)
  })

  it('sends the queries one after the other', async () => {
    let release!: (r: Response) => void
    const first = new Promise<Response>((resolve) => (release = resolve))
    const fetchMock = vi.fn()
    fetchMock.mockReturnValueOnce(first).mockResolvedValueOnce(json(RESPONSE))
    const deps: OverpassDeps = { fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, storage: null, now: () => 0 }
    const pa = fetchTrackFeatures(northTrack(3, 1000), undefined, deps)
    const pb = fetchTrackFeatures(northTrack(3, 1000, 6.9), undefined, deps)
    await Promise.resolve()
    await Promise.resolve()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    release(json({ elements: [] }))
    expect(await pa).toEqual([])
    expect(await pb).toHaveLength(6)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('sends an urgent query before the ones still waiting, never before the one on the wire', async () => {
    let release!: (r: Response) => void
    const first = new Promise<Response>((resolve) => (release = resolve))
    const fetchMock = vi.fn()
    fetchMock.mockReturnValueOnce(first).mockImplementation(async () => json({ elements: [] }))
    const deps: OverpassDeps = { fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, storage: null, now: () => 0 }
    const sentOrder = () => fetchMock.mock.calls.map((c) => (c[1] as RequestInit).body as URLSearchParams).map((b) => b.get('data'))
    const all = [
      cachedOverpassQuery('A', parseOverpass, undefined, deps),
      cachedOverpassQuery('B', parseOverpass, undefined, deps),
      cachedOverpassQuery('C', parseOverpass, undefined, deps),
      cachedOverpassQuery('U1', parseOverpass, undefined, deps, false, undefined, true),
      cachedOverpassQuery('U2', parseOverpass, undefined, deps, false, undefined, true),
    ]
    release(json({ elements: [] }))
    await Promise.all(all)
    expect(sentOrder()).toEqual(['A', 'U1', 'U2', 'B', 'C'])
  })

  it('tells when a queued query is actually sent, never for a result already cached', async () => {
    let release!: (r: Response) => void
    const first = new Promise<Response>((resolve) => (release = resolve))
    const fetchMock = vi.fn()
    fetchMock.mockReturnValueOnce(first).mockResolvedValueOnce(json({ elements: [] }))
    const deps: OverpassDeps = { fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, storage: null, now: () => 0 }
    const started: string[] = []
    const pa = cachedOverpassQuery('A', parseOverpass, undefined, deps, false, () => started.push('A'))
    const pb = cachedOverpassQuery('B', parseOverpass, undefined, deps, false, () => started.push('B'))
    // the same query asked again while it waits (StrictMode, a setting toggled) is told too
    cachedOverpassQuery('B', parseOverpass, undefined, deps, false, () => started.push('B again'))
    await Promise.resolve()
    await Promise.resolve()
    expect(started).toEqual(['A'])
    release(json({ elements: [] }))
    await Promise.all([pa, pb])
    expect(started).toEqual(['A', 'B', 'B again'])
    await cachedOverpassQuery('A', parseOverpass, undefined, deps, false, () => started.push('cached'))
    expect(started).toEqual(['A', 'B', 'B again'])
  })

  it('calls back at once for a query already being sent, and parks nothing for a cache hit', async () => {
    let release!: (r: Response) => void
    const first = new Promise<Response>((resolve) => (release = resolve))
    const fetchMock = vi.fn()
    fetchMock.mockReturnValueOnce(first).mockResolvedValue(json({ elements: [] }))
    const deps: OverpassDeps = { fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, storage: null, now: () => 0 }
    const started: string[] = []
    const pa = cachedOverpassQuery('A', parseOverpass, undefined, deps)
    await Promise.resolve()
    await Promise.resolve()
    // A is on the wire: a second caller is told straight away
    cachedOverpassQuery('A', parseOverpass, undefined, deps, false, () => started.push('running'))
    expect(started).toEqual(['running'])
    release(json({ elements: [] }))
    await pa
    // settled: a cache hit never « starts », and leaves no waiter that a later run of the same query would wake
    await cachedOverpassQuery('A', parseOverpass, undefined, deps, false, () => started.push('cache hit'))
    await cachedOverpassQuery('A', parseOverpass, undefined, deps, true, () => started.push('refresh'))
    expect(started).toEqual(['running', 'refresh'])
  })
})

describe('sharedOverpassQuery', () => {
  beforeEach(() => clearOverpassMemoryCache())

  /** A first query holding the queue until `release`, then empty answers. */
  function heldQueue() {
    let release!: (r: Response) => void
    const fetchMock = vi.fn()
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (release = resolve))).mockResolvedValue(json({ elements: [] }))
    const deps: OverpassDeps = { fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, storage: null, now: () => 0 }
    return { deps, fetchMock, release: () => release(json({ elements: [] })) }
  }

  it('a caller that gives up gets an AbortError; the query goes on for the others', async () => {
    const { deps, fetchMock, release } = heldQueue()
    const leaving = new AbortController()
    const a = sharedOverpassQuery('A', parseOverpass, leaving.signal, deps)
    const b = sharedOverpassQuery('A', parseOverpass, new AbortController().signal, deps)
    leaving.abort()
    await expect(a).rejects.toMatchObject({ name: 'AbortError' })
    release()
    expect(await b).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a queued query nobody waits for any more is never sent, and is sent again when asked again', async () => {
    const { deps, fetchMock, release } = heldQueue()
    const first = sharedOverpassQuery('A', parseOverpass, undefined, deps)
    const gone = new AbortController()
    const b = sharedOverpassQuery('B', parseOverpass, gone.signal, deps)
    gone.abort()
    await expect(b).rejects.toMatchObject({ name: 'AbortError' })
    release()
    await first
    await Promise.resolve()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(await sharedOverpassQuery('B', parseOverpass, undefined, deps)).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
