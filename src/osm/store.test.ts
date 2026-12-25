import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../core/types'
import { buildTrack } from '../import/stats'
import { useLabelSources } from '../scene/labelSources'
import { recordsOf } from '../import/records'
import { DEFAULT_LANDMARK_SETTINGS } from './landmarks'
import type { LandmarkSettings } from './landmarks'
import { OverpassError, clearOverpassMemoryCache, fetchTrackFeatures } from './overpass'
import type { OverpassDeps } from './overpass'
import {
  candidateId,
  chooseRegion,
  containingRegions,
  fetchRegion,
  holdRegion,
  parseRegionCandidates,
  parseRegionGeometry,
  regionCandidatesQuery,
  regionGeometryQuery,
  retryRegion,
  syncRegion,
  useRegionStore,
} from './region'
import type { AdminCandidate, AdminRegion, RegionAnswer } from './region'
import type { OsmFeature } from './overpass'
import { hasOsmLandmarks, refreshRecords, resetLandmarkStore, syncLandmarks, useLandmarkStore } from './store'

/** Track going south along 6.78° E from 45.9° N, ≈ 1 km per point. */
function makeTrack(id: string, lon = 6.78): Track {
  const track = buildTrack({
    name: id,
    source: 'gpx',
    segments: [{ points: Array.from({ length: 12 }, (_, i) => ({ lon, lat: 45.9 - i * 0.009, ele: 1000 })) }],
  })
  return { ...track, id }
}

const FEATURES: OsmFeature[] = [
  { id: 'node/1', kind: 'pass', name: 'Col de Voza', lon: 6.78, lat: 45.9 - 3 * 0.009, ele: '1650' },
  { id: 'node/2', kind: 'peak', name: 'Le Prarion', lon: 6.79, lat: 45.9 - 6 * 0.009, ele: '1969' },
  { id: 'node/3', kind: 'place', name: 'Les Houches', lon: 6.78, lat: 45.9, detail: 'village' },
]

/** The default kinds without the places. */
const NO_PLACES: LandmarkSettings = { ...DEFAULT_LANDMARK_SETTINGS, kinds: { ...DEFAULT_LANDMARK_SETTINGS.kinds, place: false } }

/** A fetcher whose promises the test settles by hand. */
function deferredFetcher() {
  const calls: { trackId: string; resolve: (f: OsmFeature[]) => void; reject: (e: unknown) => void; signal?: AbortSignal; refresh?: boolean }[] = []
  const fetchFeatures = vi.fn(
    (track: Track, signal?: AbortSignal, _deps?: unknown, refresh?: boolean) =>
      new Promise<OsmFeature[]>((resolve, reject) => calls.push({ trackId: track.id, resolve, reject, signal, refresh })),
  )
  return { calls, deps: { fetchFeatures } }
}

const flush = () => new Promise((r) => setTimeout(r, 0))
const osmLabels = () => useLabelSources.getState().sources.osm ?? []

beforeEach(() => resetLandmarkStore())

describe('syncLandmarks', () => {
  it('stays idle without a track or when disabled', () => {
    const { deps } = deferredFetcher()
    syncLandmarks([], DEFAULT_LANDMARK_SETTINGS, { deps })
    expect(useLandmarkStore.getState().status).toBe('idle')
    syncLandmarks([makeTrack('a')], { ...DEFAULT_LANDMARK_SETTINGS, enabled: false }, { deps })
    expect(useLandmarkStore.getState().status).toBe('idle')
    expect(deps.fetchFeatures).not.toHaveBeenCalled()
    expect(osmLabels()).toEqual([])
  })

  it('fetches each track once, filters by the setting and publishes the labels', async () => {
    const { calls, deps } = deferredFetcher()
    const track = makeTrack('a')
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps })
    expect(useLandmarkStore.getState().status).toBe('loading')
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps })
    expect(deps.fetchFeatures).toHaveBeenCalledTimes(1)

    calls[0].resolve(FEATURES)
    await flush()
    const state = useLandmarkStore.getState()
    expect(state.status).toBe('ready')
    expect(state.features.a).toBe(FEATURES)
    // the village is on by default; ordered along the track, labels by priority
    expect(state.landmarks.a.map((l) => l.name)).toEqual(['Les Houches', 'Col de Voza', 'Le Prarion'])
    expect(osmLabels().map((l) => l.id)).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/3'])
    expect(osmLabels()[0]).toMatchObject({ kind: 'pass', text: 'Col de Voza · 1 650 m', ele: 1650 })

    // changing the kinds or the distance re-filters without a request
    syncLandmarks([track], NO_PLACES, { deps })
    expect(useLandmarkStore.getState().landmarks.a.map((l) => l.name)).toEqual(['Col de Voza', 'Le Prarion'])
    syncLandmarks([track], { ...DEFAULT_LANDMARK_SETTINGS, maxDistanceM: 100 }, { deps })
    expect(useLandmarkStore.getState().landmarks.a.map((l) => l.name)).toEqual(['Les Houches', 'Col de Voza'])
    expect(deps.fetchFeatures).toHaveBeenCalledTimes(1)
  })

  it('publishes the records of a hilly track at once, without OpenStreetMap, and credits OpenStreetMap only for its landmarks', async () => {
    const { calls, deps } = deferredFetcher()
    const hilly = buildTrack({
      name: 'hilly',
      source: 'gpx',
      segments: [
        {
          points: Array.from({ length: 12 }, (_, i) => ({ lon: 6.78, lat: 45.9 - i * 0.009, ele: 1000 + (i > 3 && i < 8 ? (i - 3) * 100 : i >= 8 ? 400 : 0) })),
        },
      ],
    })
    const track = { ...hilly, id: 'h' }
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps })
    const before = useLandmarkStore.getState().landmarks.h
    expect(before.length).toBeGreaterThan(0)
    expect(before.every((l) => l.kind === 'record')).toBe(true)
    expect(hasOsmLandmarks(useLandmarkStore.getState())).toBe(false)
    // the lights of the villages at night come from its places
    expect(hasOsmLandmarks({ landmarks: {}, lights: true })).toBe(true)
    expect(osmLabels().every((l) => l.icon === 'trophee')).toBe(true)

    // « Jamais » puts one aside like any landmark
    const id = before[0].id
    syncLandmarks([track], { ...DEFAULT_LANDMARK_SETTINGS, hiddenIds: [id] }, { deps })
    expect(useLandmarkStore.getState().hidden.h.map((l) => l.id)).toEqual([id])
    expect(osmLabels().map((l) => l.id)).not.toContain(`osm:${id}`)

    calls[0].resolve(FEATURES)
    await flush()
    expect(hasOsmLandmarks(useLandmarkStore.getState())).toBe(true)
  })

  it('« Records de la sortie » off hides the records and their labels, on shows them again; recomputing reads the points again', () => {
    const { deps } = deferredFetcher()
    const hilly = buildTrack({
      name: 'hilly',
      source: 'gpx',
      segments: [
        {
          points: Array.from({ length: 12 }, (_, i) => ({ lon: 6.78, lat: 45.9 - i * 0.009, ele: 1000 + (i > 3 && i < 8 ? (i - 3) * 100 : i >= 8 ? 400 : 0) })),
        },
      ],
    })
    const track = { ...hilly, id: 'h' }
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps })
    const ids = useLandmarkStore.getState().landmarks.h.map((l) => l.id)
    expect(ids.length).toBeGreaterThan(0)
    syncLandmarks([track], { ...DEFAULT_LANDMARK_SETTINGS, records: false }, { deps })
    expect(useLandmarkStore.getState().landmarks.h ?? []).toEqual([])
    expect(useLandmarkStore.getState().hidden.h ?? []).toEqual([])
    expect(osmLabels()).toEqual([])
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps })
    expect(useLandmarkStore.getState().landmarks.h.map((l) => l.id)).toEqual(ids)
    expect(osmLabels()).not.toEqual([])

    // recomputing reads the points again: the same records, found anew and published again
    const known = recordsOf(track)
    refreshRecords()
    expect(recordsOf(track)).not.toBe(known)
    expect(recordsOf(track)).toEqual(known)
    expect(useLandmarkStore.getState().landmarks.h.map((l) => l.id)).toEqual(ids)
  })

  it('reports an error with a French message and retries on demand', async () => {
    const { calls, deps } = deferredFetcher()
    const track = makeTrack('a')
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps })
    calls[0].reject(new OverpassError('HTTP 504', 504))
    await flush()
    expect(useLandmarkStore.getState()).toMatchObject({ status: 'error', message: expect.stringMatching(/saturé/) })

    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps })
    expect(deps.fetchFeatures).toHaveBeenCalledTimes(1)
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps, retry: true })
    expect(deps.fetchFeatures).toHaveBeenCalledTimes(2)
    expect(useLandmarkStore.getState().status).toBe('loading')
    calls[1].resolve(FEATURES)
    await flush()
    expect(useLandmarkStore.getState()).toMatchObject({ status: 'ready', message: null })
  })

  it('refresh asks again for every track even when its features are known, and passes the flag on', async () => {
    const { calls, deps } = deferredFetcher()
    const track = makeTrack('a')
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps })
    calls[0].resolve(FEATURES)
    await flush()
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps })
    expect(deps.fetchFeatures).toHaveBeenCalledTimes(1)
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps, refresh: true })
    expect(deps.fetchFeatures).toHaveBeenCalledTimes(2)
    expect(calls[1].refresh).toBe(true)
    expect(useLandmarkStore.getState().status).toBe('loading')
    calls[1].resolve(FEATURES)
    await flush()
    expect(useLandmarkStore.getState().status).toBe('ready')
  })

  it('shows an answer cached by an earlier version while it is asked again', async () => {
    const track = makeTrack('a')
    const entry = JSON.stringify({ t: Date.now(), features: [...FEATURES, { id: 'way/9', kind: 'lake', name: 'Lac', lon: 6.78, lat: 45.88 }] })
    const storage = { get: () => entry, set: () => true, keys: () => [], remove: () => undefined }
    // the servers do not answer
    const overpass = { fetch: () => new Promise(() => undefined), now: () => Date.now(), sleep: async () => undefined, storage } as unknown as OverpassDeps
    const fetchFeatures: typeof fetchTrackFeatures = (t, signal, _deps, refresh, onStale) => fetchTrackFeatures(t, signal, overpass, refresh, onStale)
    syncLandmarks([track], NO_PLACES, { deps: { fetchFeatures } })
    await flush()
    expect(useLandmarkStore.getState().status).toBe('loading')
    expect(osmLabels().map((l) => l.text)).toEqual(expect.arrayContaining([expect.stringContaining('Col de Voza')]))
    clearOverpassMemoryCache()
  })

  it('keeps the landmarks known when a refresh fails', async () => {
    const { calls, deps } = deferredFetcher()
    const track = makeTrack('a')
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps })
    calls[0].resolve(FEATURES)
    await flush()
    const known = useLandmarkStore.getState().landmarks.a
    syncLandmarks([track], DEFAULT_LANDMARK_SETTINGS, { deps, refresh: true })
    expect(useLandmarkStore.getState().landmarks.a).toEqual(known)
    calls[1].reject(new OverpassError('HTTP 504', 504))
    await flush()
    expect(useLandmarkStore.getState()).toMatchObject({ status: 'error', landmarks: { a: known } })
  })

  it('handles several tracks, forgets a removed one and cancels on disable', async () => {
    const { calls, deps } = deferredFetcher()
    const a = makeTrack('a')
    const b = makeTrack('b', 6.79)
    syncLandmarks([a, b], NO_PLACES, { deps })
    expect(deps.fetchFeatures).toHaveBeenCalledTimes(2)
    calls[0].resolve(FEATURES)
    await flush()
    expect(useLandmarkStore.getState().status).toBe('loading')
    expect(useLandmarkStore.getState().landmarks.a).toHaveLength(2)

    syncLandmarks([a], NO_PLACES, { deps })
    expect(calls[1].signal?.aborted).toBe(true)
    expect(useLandmarkStore.getState().status).toBe('ready')
    expect(Object.keys(useLandmarkStore.getState().features)).toEqual(['a'])

    syncLandmarks([a], { ...DEFAULT_LANDMARK_SETTINGS, enabled: false }, { deps })
    expect(useLandmarkStore.getState()).toMatchObject({ status: 'idle', features: {}, landmarks: {}, hidden: {} })
    expect(osmLabels()).toEqual([])
  })

  it('keeps the landmarks hidden by the user aside, out of the labels, without refetching', async () => {
    const { calls, deps } = deferredFetcher()
    const track = makeTrack('a')
    const hiding: LandmarkSettings = { ...NO_PLACES, hiddenIds: ['node/1', 'node/999'] }
    syncLandmarks([track], hiding, { deps })
    calls[0].resolve(FEATURES)
    await flush()
    let state = useLandmarkStore.getState()
    expect(state.landmarks.a.map((l) => l.id)).toEqual(['node/2'])
    expect(state.hidden.a.map((l) => l.id)).toEqual(['node/1'])
    expect(osmLabels().map((l) => l.id)).toEqual(['osm:node/2'])

    syncLandmarks([track], NO_PLACES, { deps })
    expect(deps.fetchFeatures).toHaveBeenCalledTimes(1)
    state = useLandmarkStore.getState()
    expect(state.landmarks.a.map((l) => l.id)).toEqual(['node/1', 'node/2'])
    expect(state.hidden.a).toEqual([])
    expect(
      osmLabels()
        .map((l) => l.id)
        .sort(),
    ).toEqual(['osm:node/1', 'osm:node/2'])
  })
})

describe('holdRegion', () => {
  const box = { west: 7.0, south: 46.0, east: 7.1, north: 46.1 }
  const region: AdminRegion = { id: 'relation/1', name: 'Valais/Wallis', bounds: { west: 6.7, south: 45.8, east: 8.5, north: 46.7 }, rings: [] }
  const later = () => {
    let resolve: (r: RegionAnswer) => void = () => {}
    const fetch = vi.fn((_track: unknown, _id: string | null) => new Promise<RegionAnswer>((r) => (resolve = r)))
    return { fetch, resolve: (r: AdminRegion | null) => resolve({ region: r, automatic: true }) }
  }

  it('keeps a region arriving during an export aside until it ends', async () => {
    syncRegion(null, false)
    const { fetch, resolve } = later()
    syncRegion(box, true, null, fetch)
    holdRegion(true)
    resolve(region)
    await flush()
    // the export renders the whole film without it
    expect(useRegionStore.getState()).toMatchObject({ status: 'loading', region: null, frame: null })
    holdRegion(false)
    expect(useRegionStore.getState()).toMatchObject({ status: 'ready', region })
    expect(useRegionStore.getState().frame).not.toBeNull()
  })

  it('drops a held answer once the region is no longer wanted', async () => {
    syncRegion(null, false)
    const { fetch, resolve } = later()
    syncRegion(box, true, null, fetch)
    holdRegion(true)
    resolve(region)
    await flush()
    syncRegion(null, false)
    holdRegion(false)
    expect(useRegionStore.getState()).toMatchObject({ key: null, status: 'idle', region: null })
  })

  it('asks again for another place of the same track, keeping the list of places meanwhile', async () => {
    syncRegion(null, false)
    const first = later()
    syncRegion(box, true, null, first.fetch)
    const park: AdminCandidate = { type: 'relation', id: 9, kind: 'protege', level: NaN, name: 'Parc', bounds: box }
    first.fetch.mockClear()
    first.resolve(region)
    await flush()
    useRegionStore.setState({ candidates: [park] })
    const second = later()
    syncRegion(box, true, 'relation/9', second.fetch)
    expect(second.fetch.mock.calls[0][1]).toBe('relation/9')
    expect(useRegionStore.getState()).toMatchObject({ status: 'loading', candidates: [park] })
    // same box and place: nothing asked
    syncRegion(box, true, 'relation/9', second.fetch)
    expect(second.fetch).toHaveBeenCalledTimes(1)
    syncRegion(null, false)
  })

  it('lists the places when they are known, before the region or after it', async () => {
    syncRegion(null, false)
    const park: AdminCandidate = { type: 'relation', id: 9, kind: 'protege', level: NaN, name: 'Parc', bounds: box }
    let list: (candidates: AdminCandidate[]) => void = () => {}
    let settle: (answer: RegionAnswer) => void = () => {}
    const fetch = vi.fn((_t: unknown, _id: string | null, _s: AbortSignal, onListed: typeof list) => {
      list = onListed
      return new Promise<RegionAnswer>((r) => (settle = r))
    })
    syncRegion(box, true, null, fetch)
    settle({ region, automatic: true })
    await flush()
    expect(useRegionStore.getState()).toMatchObject({ status: 'ready', region, autoId: 'relation/1', candidates: [] })
    list([park])
    expect(useRegionStore.getState()).toMatchObject({ status: 'ready', region, candidates: [park] })
    syncRegion(null, false)
  })

  it('keeps the places and the region arriving during an export, both applied when it ends', async () => {
    syncRegion(null, false)
    const park: AdminCandidate = { type: 'relation', id: 9, kind: 'protege', level: NaN, name: 'Parc', bounds: box }
    const fetch = vi.fn(async (_t: unknown, _id: string | null, _s: AbortSignal, onListed: (candidates: AdminCandidate[]) => void) => {
      onListed([park])
      return { region, automatic: true }
    })
    holdRegion(true)
    syncRegion(box, true, null, fetch)
    await flush()
    expect(useRegionStore.getState()).toMatchObject({ status: 'loading', candidates: [] })
    holdRegion(false)
    expect(useRegionStore.getState()).toMatchObject({ status: 'ready', region, candidates: [park] })
    syncRegion(null, false)
  })

  it('asks again after a failure on « Réessayer » only', async () => {
    syncRegion(null, false)
    const fetch = vi.fn(() => Promise.reject(new Error('busy')))
    syncRegion(box, true, null, fetch)
    await flush()
    expect(useRegionStore.getState().status).toBe('error')
    // same box and place: the effects do not ask again
    syncRegion(box, true, null, fetch)
    expect(fetch).toHaveBeenCalledTimes(1)
    retryRegion()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(useRegionStore.getState().status).toBe('loading')
    await flush()
    syncRegion(null, false)
    // nothing to retry once it is no longer wanted
    retryRegion()
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('region candidates', () => {
  const track = { west: 8.9, south: 42.1, east: 9.0, north: 42.2 }
  const element = (type: string, id: number, tags: Record<string, string>, [w, s, e, n]: number[]) => ({
    type,
    id,
    tags,
    bounds: { minlon: w, minlat: s, maxlon: e, maxlat: n },
  })
  const json = {
    elements: [
      element('relation', 1, { boundary: 'administrative', admin_level: '4', name: 'Corse' }, [8.5, 41.3, 9.6, 43.1]),
      element('relation', 2, { boundary: 'administrative', admin_level: '6', name: 'Haute-Corse' }, [8.5, 41.8, 9.6, 43.1]),
      element('relation', 3, { boundary: 'protected_area', protect_class: '5', name: 'Parc naturel régional de Corse' }, [8.55, 41.4, 9.4, 42.9]),
      element('relation', 4, { place: 'island', name: 'Corse', 'name:fr': 'Corse' }, [8.53, 41.33, 9.57, 43.03]),
      element('way', 5, { leisure: 'nature_reserve', name: 'Réserve' }, [8.95, 42.15, 8.96, 42.16]),
      element('way', 6, { boundary: 'administrative', admin_level: '6', name: 'Way boundary' }, [8, 41, 10, 44]),
      element('relation', 7, { natural: 'mountain_range', name: 'Monte Cinto' }, [8.8, 42.0, 9.1, 42.4]),
      element('relation', 8, { boundary: 'administrative', admin_level: '8', name: 'Commune' }, [8.8, 42.0, 9.1, 42.3]),
      element('relation', 9, { boundary: 'national_park' }, [8, 41, 10, 44]),
    ],
  }

  it('asks for every kind of area in one is_in query', () => {
    const query = regionCandidatesQuery({ lon: 8.95, lat: 42.15 })
    expect(query).toContain('is_in(42.15000,8.95000)')
    for (const tag of [
      '"admin_level"~"^[456]$"',
      'national_park|protected_area',
      '"leisure"="nature_reserve"',
      '"place"="island"',
      '"natural"="mountain_range"',
    ]) {
      expect(query).toContain(tag)
    }
    expect(regionGeometryQuery(5, 'way')).toContain('way(5);')
    expect(regionGeometryQuery(3)).toContain('rel(3);')
  })

  it('parses the named areas with their kind, not other boundaries nor unnamed ones', () => {
    const candidates = parseRegionCandidates(json)
    expect(candidates.map((c) => `${candidateId(c)} ${c.kind}`)).toEqual([
      'relation/1 admin',
      'relation/2 admin',
      'relation/3 protege',
      'relation/4 ile',
      'way/5 protege',
      'relation/7 massif',
    ])
    expect(candidates[1].level).toBe(6)
    expect(Number.isNaN(candidates[2].level)).toBe(true)
  })

  it('lists the areas containing the whole track, smallest first; the automatic choice stays administrative', () => {
    const candidates = parseRegionCandidates(json)
    expect(containingRegions(candidates, track).map((c) => c.id)).toEqual([7, 2, 3, 4, 1])
    // the smallest administrative boundary 5 × larger than the track, as before the other kinds were asked
    expect(chooseRegion(candidates, track)?.id).toBe(2)
    expect(
      chooseRegion(
        candidates.filter((c) => c.kind !== 'admin'),
        track,
      ),
    ).toBeNull()
  })

  it('reads the geometry of a closed way as one ring', () => {
    const ring = [
      { lon: 8.95, lat: 42.15 },
      { lon: 8.96, lat: 42.15 },
      { lon: 8.96, lat: 42.16 },
      { lon: 8.95, lat: 42.15 },
    ]
    const [region] = parseRegionGeometry({ elements: [{ type: 'way', id: 5, tags: { name: 'Réserve' }, geometry: ring }] })
    expect(region).toMatchObject({ id: 'way/5', name: 'Réserve' })
    expect(region.rings).toHaveLength(1)
    expect(region.rings[0]).toHaveLength(3)
  })
})

describe('fetchRegion', () => {
  const box = { west: 6.7, south: 45.7, east: 6.9, north: 45.95 }
  /** Savoie-like department around the box, and its region around the department. */
  const COUNTY = { west: 5.5, south: 45.0, east: 7.5, north: 46.5 }
  const STATE = { west: 2, south: 44, east: 8, north: 47 }
  const square = (b: typeof COUNTY) => [
    [b.west, b.south],
    [b.east, b.south],
    [b.east, b.north],
    [b.west, b.north],
    [b.west, b.south],
  ]
  /** A Nominatim place: relation `id` named `name`, of box and outline `b`. */
  const place = (id: number, name: string, b: typeof COUNTY) => ({
    osm_type: 'relation',
    osm_id: id,
    category: 'boundary',
    type: 'administrative',
    namedetails: { name },
    boundingbox: [b.south, b.north, b.west, b.east].map(String),
    geojson: { type: 'Polygon', coordinates: [square(b)] },
  })
  const CANDIDATES = {
    elements: [
      {
        type: 'relation',
        id: 100,
        tags: { boundary: 'administrative', admin_level: '6', name: 'Savoie' },
        bounds: { minlat: COUNTY.south, minlon: COUNTY.west, maxlat: COUNTY.north, maxlon: COUNTY.east },
      },
    ],
  }
  const ring = square(COUNTY).map(([lon, lat]) => ({ lon, lat }))
  const GEOMETRY = { elements: [{ type: 'relation', id: 100, tags: { name: 'Savoie' }, members: [{ type: 'way', role: 'outer', geometry: ring }] }] }

  /**
   * Fake servers, recording the kind of each request in the order sent: Nominatim answers `county` and `state`
   * (« reverse ») and `picked` (« lookup »), or fails when `nominatimDown`; Overpass answers the areas, the geometry of
   * relation 100 and the landmarks (empty), or fails when `overpassDown`.
   */
  function fakeServers(options: { county?: object; state?: object; picked?: object[]; nominatimDown?: boolean; overpassDown?: boolean } = {}) {
    const { county = place(100, 'Savoie', COUNTY), state = place(200, 'Auvergne-Rhône-Alpes', STATE), picked = [] } = options
    const sent: string[] = []
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      await Promise.resolve()
      if (!init?.body) {
        const { pathname, searchParams } = new URL(url)
        const kind = pathname === '/lookup' ? 'lookup' : `reverse ${searchParams.get('zoom')}`
        sent.push(kind)
        if (options.nominatimDown) return new Response('', { status: 503 })
        return new Response(JSON.stringify(kind === 'lookup' ? picked : kind === 'reverse 8' ? county : state))
      }
      const query = String((init.body as URLSearchParams).get('data'))
      const kind = query.includes('is_in') ? 'areas' : query.includes('rel(100)') ? 'geometry' : 'landmarks'
      sent.push(kind)
      if (options.overpassDown) return new Response('', { status: 400 })
      return new Response(JSON.stringify(kind === 'areas' ? CANDIDATES : kind === 'geometry' ? GEOMETRY : { elements: [] }))
    })
    const deps: OverpassDeps = { fetch: fetch as unknown as typeof globalThis.fetch, sleep: async () => {}, storage: null, now: () => 0 }
    return { sent, deps }
  }
  const OUTLINE = [
    [
      [5.5, 45],
      [7.5, 45],
      [7.5, 46.5],
      [5.5, 46.5],
    ],
  ]

  beforeEach(() => clearOverpassMemoryCache())

  it('finds the region in one Nominatim request: the department around the track and its outline', async () => {
    const { sent, deps } = fakeServers()
    const answer = await fetchRegion(box, null, undefined, undefined, deps)
    expect(sent.filter((kind) => kind !== 'areas')).toEqual(['reverse 8'])
    expect(answer).toEqual({ automatic: true, region: { id: 'relation/100', name: 'Savoie', bounds: COUNTY, rings: OUTLINE } })
  })

  it('takes the larger area when the department does not contain the track or is not 5 × larger', async () => {
    const small = { west: 6.6, south: 45.6, east: 7.0, north: 46.0 }
    for (const county of [place(100, 'Petit', small), place(100, 'Voisin', { ...COUNTY, east: 6.8 })]) {
      const { sent, deps } = fakeServers({ county })
      const answer = await fetchRegion(box, null, undefined, undefined, deps)
      expect(sent.filter((kind) => kind !== 'areas')).toEqual(['reverse 8', 'reverse 5'])
      expect(answer.region?.id).toBe('relation/200')
    }
  })

  it('keeps the largest area containing the track when none is 5 × larger, none when no area contains it', async () => {
    const small = { west: 6.6, south: 45.6, east: 7.0, north: 46.0 }
    const kept = await fetchRegion(
      box,
      null,
      undefined,
      undefined,
      fakeServers({ county: place(100, 'Petit', small), state: { error: 'Unable to geocode' } }).deps,
    )
    expect(kept.region?.id).toBe('relation/100')
    const none = await fetchRegion(box, null, undefined, undefined, fakeServers({ county: { error: 'Unable to geocode' }, state: {} }).deps)
    expect(none).toEqual({ region: null, automatic: true })
  })

  it('highlights the place picked while it contains the track, else the automatic region', async () => {
    const park = { ...place(9, 'Parc', COUNTY), category: 'boundary', type: 'national_park' }
    const picked = fakeServers({ picked: [park] })
    expect(await fetchRegion(box, 'relation/9', undefined, undefined, picked.deps)).toMatchObject({
      automatic: false,
      region: { id: 'relation/9', name: 'Parc' },
    })
    expect(picked.sent.filter((kind) => kind !== 'areas')).toEqual(['lookup'])
    const elsewhere = fakeServers({ picked: [place(9, 'Ailleurs', { west: 0, south: 40, east: 1, north: 41 })] })
    expect(await fetchRegion(box, 'relation/9', undefined, undefined, elsewhere.deps)).toMatchObject({ automatic: true, region: { id: 'relation/100' } })
  })

  it('lists the places from Overpass, and finds the region without them when Overpass is down', async () => {
    const onListed = vi.fn()
    const up = fakeServers()
    await fetchRegion(box, null, undefined, onListed, up.deps)
    await flush()
    expect(onListed.mock.calls[0][0].map(candidateId)).toEqual(['relation/100'])
    onListed.mockClear()
    clearOverpassMemoryCache()
    const answer = await fetchRegion(box, null, undefined, onListed, fakeServers({ overpassDown: true }).deps)
    await flush()
    expect(answer.region?.id).toBe('relation/100')
    expect(onListed).not.toHaveBeenCalled()
  })

  it('asks Overpass for the region when Nominatim is down: the areas, then the geometry of the chosen one', async () => {
    const { sent, deps } = fakeServers({ nominatimDown: true })
    const answer = await fetchRegion(box, null, undefined, undefined, deps)
    expect(sent).toEqual(['reverse 8', 'areas', 'geometry'])
    expect(answer).toEqual({ automatic: true, region: { id: 'relation/100', name: 'Savoie', bounds: COUNTY, rings: OUTLINE } })
  })

  it('fails when both servers are down', async () => {
    await expect(fetchRegion(box, null, undefined, undefined, fakeServers({ nominatimDown: true, overpassDown: true }).deps)).rejects.toThrow()
  })

  it('does not wait for the requests of every track: the Overpass queries of the region go right after the one on the wire', async () => {
    const { sent, deps } = fakeServers({ nominatimDown: true })
    // five tracks, as many landmark requests already queued (the first one is on the wire)
    const tracks = ['a', 'b', 'c', 'd', 'e'].map((id, i) => makeTrack(id, 6.7 + i * 0.1))
    const landmarks = tracks.map((track) => fetchTrackFeatures(track, undefined, deps))
    const region = fetchRegion(box, null, undefined, undefined, deps)
    await Promise.all([...landmarks, region])
    expect((await region).region?.id).toBe('relation/100')
    expect(sent.filter((kind) => !kind.startsWith('reverse'))).toEqual(['landmarks', 'areas', 'geometry', 'landmarks', 'landmarks', 'landmarks', 'landmarks'])
  })
})
