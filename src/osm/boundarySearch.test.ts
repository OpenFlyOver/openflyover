import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LonLatBounds } from '../core/types'
import { keyValueStore } from '../platform'
import { MAX_BOUNDARY_POINTS } from './boundaries'
import {
  boundariesQuery,
  clipLines,
  fetchBoundaries,
  fitLines,
  geoJsonLines,
  parseBoundaries,
  parsePlaces,
  readBoundaryFile,
  searchBoundary,
} from './boundarySearch'
import { clearOverpassMemoryCache, type OverpassDeps } from './overpass'

const BOX: LonLatBounds = { west: 0, south: 40, east: 2, north: 42 }
const at = (lon: number, lat: number) => ({ lon, lat })
const square = (west: number, south: number, east: number, north: number): [number, number][] => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
]

describe('the part kept of a boundary', () => {
  it('cuts the lines at the edge of the box, in as many parts as they pass in it', () => {
    const line: [number, number][] = [
      [-1, 41],
      [1, 41],
      [1, 43],
      [1.5, 43],
      [1.5, 41],
    ]
    expect(clipLines([line], BOX)).toEqual([
      [
        [0, 41],
        [1, 41],
        [1, 42],
      ],
      [
        [1.5, 42],
        [1.5, 41],
      ],
    ])
    expect(clipLines([square(5, 5, 6, 6)], BOX)).toEqual([])
  })

  it('simplifies a boundary with too many points until it fits, and leaves the smallest parts out', () => {
    const wavy = Array.from({ length: 20_000 }, (_, i): [number, number] => [i / 10_000, 41 + 0.05 * Math.sin(i / 60)])
    const [fitted] = fitLines([wavy], BOX)
    expect(fitted.length).toBeGreaterThan(100)
    expect(fitted.length).toBeLessThanOrEqual(MAX_BOUNDARY_POINTS)
    expect(fitted[0]).toEqual([0, 41])
    // squares of 1 km cannot be simplified below five points each
    const islands = Array.from({ length: 30 }, (_, i) => square(0.05 * i, 41, 0.05 * i + 0.01, 41.01))
    expect(fitLines(islands, BOX, 50).flat().length).toBeLessThanOrEqual(50)
  })
})

/** An Overpass answer: a country in two ways and its duplicate, a park, a reserve without a name. */
const OVERPASS = {
  elements: [
    { type: 'way', id: 7, tags: { boundary: 'protected_area', name: 'Réserve' }, geometry: [at(1, 41), at(1.1, 41), at(1.1, 41.1)] },
    {
      type: 'relation',
      id: 1,
      tags: { boundary: 'administrative', admin_level: '2', name: 'Andorra', 'name:fr': 'Andorre' },
      members: [
        { type: 'node', geometry: [at(1, 41)] },
        { type: 'way', geometry: [null, at(0.5, 41), at(1, 41.2)] },
        { type: 'way', geometry: [at(1.5, 41), at(1, 41.2)] },
      ],
    },
    { type: 'relation', id: 2, tags: { boundary: 'national_park' }, members: [{ type: 'way', geometry: [at(1, 41), at(1, 41.5)] }] },
  ],
}

describe('OpenStreetMap', () => {
  beforeEach(() => clearOverpassMemoryCache())

  it('asks for the administrative areas, the parks and the protected areas, cut to the box', () => {
    const query = boundariesQuery(BOX)
    expect(query).toContain('["admin_level"~"^[246]$"]')
    expect(query).toContain('national_park|protected_area')
    expect(query).toMatch(/out geom\(40\.\d+,0\.\d+,42\.\d+,2\.\d+\) qt;/)
  })

  it('reads the boundaries, their ways joined end to end, the widest first; one without a name is left out', () => {
    const shapes = parseBoundaries(OVERPASS, BOX)
    expect(shapes.map((s) => [s.id, s.kind])).toEqual([
      ['relation/1', 'country'],
      ['way/7', 'protege'],
    ])
    expect(shapes[0].lines).toHaveLength(1)
    expect(shapes[0].lines[0]).toHaveLength(3)
    expect(() => parseBoundaries({ remark: 'runtime error: timed out', elements: [] }, BOX)).toThrow()
  })

  /** A Nominatim place. */
  const place = (id: number, name: string, rank: number, coordinates: unknown) => ({
    osm_type: 'relation',
    osm_id: id,
    category: 'boundary',
    type: 'administrative',
    place_rank: rank,
    namedetails: { name },
    geojson: { type: 'Polygon', coordinates },
  })

  it('reads the places of Nominatim that are boundaries and pass around the track', () => {
    const near = place(3, 'Ariège', 12, [square(1, 41, 3, 43)])
    const far = place(4, 'Ailleurs', 8, [square(5, 5, 6, 6)])
    expect(parsePlaces([near, far, { ...near, osm_id: 5, category: 'place' }], BOX).map((s) => [s.id, s.name, s.kind])).toEqual([
      ['relation/3', 'Ariège', 'county'],
    ])
    expect(parsePlaces({ error: 'Unable to geocode' }, BOX)).toEqual([])
  })

  /** Fake servers, recording what is asked: Overpass answers `overpass` or refuses, Nominatim answers a place per zoom. */
  function fakeServers(overpass: object | null, nominatimDown = false) {
    const sent: string[] = []
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.body) {
        sent.push('overpass')
        return overpass ? new Response(JSON.stringify(overpass)) : new Response('', { status: 400 })
      }
      const { pathname, searchParams } = new URL(url)
      const zoom = searchParams.get('zoom')
      sent.push(`${pathname} ${zoom ?? searchParams.get('q')}`)
      if (nominatimDown || zoom === '5') return new Response('', { status: 503 })
      const answer = place(Number(zoom ?? 9), `Zone ${zoom ?? ''}`, 8, [square(1, 41, 3, 43)])
      return new Response(JSON.stringify(zoom ? answer : [answer]))
    })
    const sleep = vi.fn(async () => {})
    const deps: OverpassDeps = { fetch: fetch as unknown as typeof globalThis.fetch, sleep, storage: null, now: () => 0 }
    return { sent, sleep, deps }
  }

  it('lists what Overpass answers, in one request, then from the cache', async () => {
    const { sent, deps } = fakeServers(OVERPASS)
    expect(await fetchBoundaries(BOX, () => {}, undefined, deps)).toMatchObject({ partial: false, shapes: [{ name: 'Andorre' }, { name: 'Réserve' }] })
    await fetchBoundaries(BOX, () => {}, undefined, deps)
    expect(sent).toEqual(['overpass'])
  })

  it('falls back to the areas around the track from Nominatim, a second apart, even when one is missing', async () => {
    const { sent, sleep, deps } = fakeServers(null)
    const { shapes, partial } = await fetchBoundaries(BOX, () => {}, undefined, deps)
    expect(partial).toBe(true)
    expect(shapes.map((s) => s.id)).toEqual(['relation/3', 'relation/8'])
    expect(sent.filter((s) => s !== 'overpass')).toEqual(['/reverse 3', '/reverse 5', '/reverse 8'])
    expect(sleep).toHaveBeenCalledWith(1000, undefined)
  })

  it('gives the areas of Nominatim meanwhile when Overpass is late', async () => {
    vi.useFakeTimers()
    const { deps } = fakeServers(OVERPASS)
    const answer = deps.fetch
    deps.fetch = async (url, init) => {
      if (init?.body) await new Promise((resolve) => setTimeout(resolve, 30_000))
      return answer(url, init)
    }
    const onPartial = vi.fn()
    const all = fetchBoundaries(BOX, onPartial, undefined, deps)
    await vi.advanceTimersByTimeAsync(9_000)
    expect(onPartial).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(onPartial).toHaveBeenCalledWith([expect.objectContaining({ id: 'relation/3' }), expect.objectContaining({ id: 'relation/8' })])
    await vi.advanceTimersByTimeAsync(20_000)
    expect((await all).partial).toBe(false)
    vi.useRealTimers()
  })

  it('fails when neither answers', async () => {
    await expect(fetchBoundaries(BOX, () => {}, undefined, fakeServers(null, true).deps)).rejects.toThrow()
  })

  it('finds a boundary by its name in one request, then from the cache', async () => {
    const { sent, deps } = fakeServers(null)
    const kept = new Map<string, string>()
    deps.storage = keyValueStore({
      getItem: (k) => kept.get(k) ?? null,
      setItem: (k, v) => void kept.set(k, v),
      removeItem: (k) => void kept.delete(k),
      key: () => null,
      length: 0,
    })
    expect(await searchBoundary('Andorre', BOX, undefined, deps)).toHaveLength(1)
    await searchBoundary('Andorre', BOX, undefined, deps)
    expect(sent).toEqual(['/search Andorre'])
  })
})

describe('files', () => {
  const file = (name: string, content: unknown) => new File([typeof content === 'string' ? content : JSON.stringify(content)], name)
  const line = {
    type: 'LineString',
    coordinates: [
      [1, 41, 900],
      [1.5, 41.5, 950],
    ],
  }

  it('reads the lines and outlines of a GeoJSON, whatever its nesting', () => {
    const features = [
      { type: 'Feature', geometry: line },
      { type: 'Feature', geometry: { type: 'GeometryCollection', geometries: [{ type: 'MultiPolygon', coordinates: [[square(0, 40, 1, 41)]] }] } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [1, 41] } },
      { type: 'Feature', geometry: null },
      { type: 'Feature', geometry: { type: 'LineString', coordinates: ['x', [500, 0]] } },
    ]
    const lines = geoJsonLines({ type: 'FeatureCollection', features })
    expect(lines.map((l) => l.length)).toEqual([2, 5, 0])
    expect(lines[0][0]).toEqual([1, 41])
  })

  it('makes one boundary of a file, named after it', async () => {
    const shape = await readBoundaryFile(file('Ma réserve.geojson', line), BOX)
    expect(shape).toMatchObject({ name: 'Ma réserve', lines: [[[1, 41], [1.5, 41.5]]] }) // prettier-ignore
    expect(shape.id).toMatch(/^file\//)
  })

  it('says when a file has no line, or none around the track', async () => {
    await expect(readBoundaryFile(file('a.geojson', '{'), BOX)).rejects.toThrow('aucune ligne')
    await expect(readBoundaryFile(file('a.geojson', { type: 'Point', coordinates: [1, 41] }), BOX)).rejects.toThrow('aucune ligne')
    await expect(readBoundaryFile(file('a.geojson', line), { west: 10, south: 10, east: 11, north: 11 })).rejects.toThrow('ne passe pas près')
  })
})
