/**
 * Where the boundaries of the « Limites » tab come from: OpenStreetMap (every boundary around the track through Overpass,
 * or through Nominatim when Overpass fails; one by its name through Nominatim) or a file (GeoJSON, GPX, KML). Whatever the
 * source, only the part around the track is kept, simplified to `MAX_BOUNDARY_POINTS` (`fitLines`).
 *
 * Same clients, queue and 30-day cache as the landmarks (`overpass.ts`, `nominatim.ts`): one Overpass query when the tab
 * opens (and three to Nominatim, a second apart, when it is late or fails), one Nominatim request per name searched.
 */
import { isRecord } from '../core/guards'
import type { LonLat, LonLatBounds } from '../core/types'
import { expandBounds } from '../geo/lonLat'
import { MAX_TRACK_FILE_BYTES } from '../import'
import { parseGpx } from '../import/gpx'
import { stripExtension } from '../import/stats'
import { t } from '../i18n'
import { FILE_ID, MAX_BOUNDARY_POINTS, isPosition, type Boundary } from './boundaries'
import { clipSegment } from './coast'
import { cachedNominatimQuery } from './nominatim'
import { QUERY_TIMEOUT_S, cachedOverpassQuery, defaultOverpassDeps, overpassBbox, overpassElements, simplifyLine, type OverpassDeps } from './overpass'
import { regionName } from './region'
import { stitchRings } from './water'

/** Distance kept around the track (metres): most of the relief drawn (`AREA_MARGIN_M`, scene/terrainLayerSetup.ts). */
export const BOUNDARY_MARGIN_M = 20_000
/** Finest simplification (metres), doubled until the boundary fits `MAX_BOUNDARY_POINTS`. */
const TOLERANCE_M = 5
const MAX_TOLERANCE_M = 2000

/** The kinds, from the widest: the order of the list, and of a click where several boundaries run together. */
const KINDS = ['country', 'region', 'county', 'parc', 'protege', 'admin'] as const
export type BoundaryKind = (typeof KINDS)[number]

/** A boundary found, not chosen yet. */
export type BoundaryShape = Pick<Boundary, 'id' | 'name' | 'lines'> & { kind?: BoundaryKind }

type Line = [number, number][]

/** The box the boundaries are kept in, around a track of box `track`. */
export const boundaryArea = (track: LonLatBounds): LonLatBounds => expandBounds(track, BOUNDARY_MARGIN_M)

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** The parts of `lines` inside `box`, cut exactly at its edge. */
export function clipLines(lines: readonly Line[], box: LonLatBounds): Line[] {
  const out: Line[] = []
  for (const line of lines) {
    let part: Line = []
    const end = () => {
      if (part.length > 1) out.push(part)
      part = []
    }
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]]
      const span = clipSegment(a, b, [box.west, box.south, box.east, box.north])
      if (!span) {
        end()
        continue
      }
      const at = (f: number): [number, number] => (f === 0 ? a : f === 1 ? b : [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f])
      if (span[0] > 0 || part.length === 0) {
        end()
        part.push(at(span[0]))
      }
      part.push(at(span[1]))
      if (span[1] < 1) end()
    }
    end()
  }
  return out
}

const round5 = (v: number) => Math.round(v * 1e5) / 1e5

/** What a project keeps of `lines`: the parts inside `box`, simplified until they hold at most `maxPoints` points. */
export function fitLines(lines: readonly Line[], box: LonLatBounds, maxPoints = MAX_BOUNDARY_POINTS): Line[] {
  const parts = clipLines(lines, box).map((line) => line.map(([lon, lat]): LonLat => ({ lon, lat })))
  let kept = parts
  for (let tolerance = TOLERANCE_M; tolerance <= MAX_TOLERANCE_M; tolerance *= 2) {
    kept = parts.map((line) => simplifyLine(line, tolerance))
    if (kept.reduce((n, line) => n + line.length, 0) <= maxPoints) break
  }
  // hundreds of islands or parcels: the longest lines first, as many as fit
  let room = maxPoints
  return kept
    .sort((a, b) => b.length - a.length)
    .filter((line) => (room -= line.length) >= 0)
    .map((line) => line.map((p) => [round5(p.lon), round5(p.lat)]))
}

/** The shapes that pass around the track, once each, the widest kinds first. */
function sorted(shapes: readonly BoundaryShape[]): BoundaryShape[] {
  const rank = (s: BoundaryShape) => KINDS.indexOf(s.kind ?? 'admin')
  return [...new Map(shapes.map((s) => [s.id, s])).values()]
    .filter((s) => s.name !== '' && s.lines.length > 0)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

// ---------------------------------------------------------------------------
// OpenStreetMap
// ---------------------------------------------------------------------------

/** Kind of an administrative boundary by its `admin_level`: 2 country, 4 region, 6 department or province. */
const adminKind = (level: number): BoundaryKind => (level === 2 ? 'country' : level === 4 ? 'region' : level === 6 ? 'county' : 'admin')

/** Overpass QL query of the boundaries that cross `box`: `out geom` sends only the points of the box. */
export function boundariesQuery(box: LonLatBounds): string {
  const bbox = overpassBbox(box)
  return (
    `[out:json][timeout:${QUERY_TIMEOUT_S}];\n(\n` +
    `  rel["boundary"="administrative"]["admin_level"~"^[246]$"]["type"="boundary"]${bbox};\n` +
    `  wr["boundary"~"^(national_park|protected_area)$"]["name"]${bbox};\n` +
    `  wr["leisure"="nature_reserve"]["name"]${bbox};\n` +
    `);\nout geom${bbox} qt;\n`
  )
}

type Geometry = (LonLat | null)[]
interface BoundaryElement {
  type: string
  id: number
  tags?: Record<string, string>
  geometry?: Geometry
  members?: { type: string; geometry?: Geometry }[]
}

/** The runs of known points of a geometry: Overpass writes null for a point outside the box. */
function runsOf(geometry: Geometry): LonLat[][] {
  const runs: LonLat[][] = [[]]
  for (const p of geometry) {
    if (p) runs.at(-1)!.push({ lon: p.lon, lat: p.lat })
    else runs.push([])
  }
  return runs
}

/** The boundaries of an Overpass answer; throws on a server-side error. */
export function parseBoundaries(json: unknown, box: LonLatBounds): BoundaryShape[] {
  const shapes = (overpassElements(json) as BoundaryElement[]).map((e): BoundaryShape => {
    const tags = e.tags ?? {}
    const ways = e.type === 'way' ? [e.geometry] : (e.members ?? []).filter((m) => m.type === 'way').map((m) => m.geometry)
    // the ways joined end to end, so that the dashes run on from one to the next
    const lines = stitchRings(
      ways.flatMap((geometry) => runsOf(geometry ?? [])),
      true,
    ).map((line) => line.map((p): [number, number] => [p.lon, p.lat]))
    const kind = tags.boundary === 'administrative' ? adminKind(Number(tags.admin_level)) : tags.boundary === 'national_park' ? 'parc' : 'protege'
    return { id: `${e.type}/${e.id}`, name: regionName(tags), kind, lines: fitLines(lines, box) }
  })
  return sorted(shapes)
}

interface NominatimPlace {
  osm_type?: string
  osm_id?: number
  category?: string
  type?: string
  place_rank?: number
  name?: string
  namedetails?: Record<string, string> | null
  geojson?: unknown
}

/** The boundaries of a Nominatim answer: a list (« search ») or one place (« reverse »). */
export function parsePlaces(json: unknown, box: LonLatBounds): BoundaryShape[] {
  const places = (Array.isArray(json) ? json : [json]) as NominatimPlace[]
  const shapes = places
    .filter((p) => (p.osm_type === 'relation' || p.osm_type === 'way') && (p.category === 'boundary' || p.type === 'nature_reserve'))
    .map((p): BoundaryShape => {
      // the rank of an administrative area is twice its admin_level
      const kind = p.type === 'administrative' ? adminKind((p.place_rank ?? 0) / 2) : p.type === 'national_park' ? 'parc' : 'protege'
      return {
        id: `${p.osm_type}/${p.osm_id}`,
        name: regionName(p.namedetails ?? {}) || (p.name ?? ''),
        kind,
        lines: fitLines(geoJsonLines(p.geojson), box),
      }
    })
  return sorted(shapes)
}

/** Outlines simplified by the server to ~20 m (a whole country is then under 1 MB). */
const outlineParams = ({ west, south, east, north }: LonLatBounds) => ({
  polygon_geojson: '1',
  polygon_threshold: '0.0002',
  namedetails: '1',
  // « search » prefers the places of the box; « reverse » ignores it, but the answer kept in the cache is cut to that box
  viewbox: [west, south, east, north].map((v) => v.toFixed(3)).join(','),
})

/** Time left to Overpass before asking Nominatim too (milliseconds). */
const OVERPASS_PATIENCE_MS = 10_000
/** Nominatim zooms of the country, the region and the department around a point. */
const FALLBACK_ZOOMS = ['3', '5', '8']

export interface BoundaryList {
  shapes: BoundaryShape[]
  /** Overpass did not answer: only the administrative areas the track lies in, from Nominatim */
  partial: boolean
}

/** The administrative areas at the middle of `box`, from Nominatim; one that does not answer is left out. */
async function fetchAreas(box: LonLatBounds, signal: AbortSignal | undefined, deps: OverpassDeps): Promise<BoundaryShape[]> {
  const at = { lat: ((box.south + box.north) / 2).toFixed(3), lon: ((box.west + box.east) / 2).toFixed(3) }
  const found: BoundaryShape[] = []
  for (const zoom of FALLBACK_ZOOMS) {
    try {
      // the usage policy of Nominatim: one request per second at most
      if (zoom !== FALLBACK_ZOOMS[0]) await deps.sleep(1000, signal)
      found.push(...(await cachedNominatimQuery('reverse', { ...at, zoom, ...outlineParams(box) }, (json) => parsePlaces(json, box), signal, deps)))
    } catch {
      if (signal?.aborted) break
    }
  }
  return sorted(found)
}

/**
 * The boundaries of the area `box` around the track: from Overpass, else from Nominatim; the error of Overpass when neither
 * answers. A busy Overpass takes a minute or two to answer or to give up: past `OVERPASS_PATIENCE_MS`, `onPartial` gives
 * those of Nominatim meanwhile.
 */
export async function fetchBoundaries(
  box: LonLatBounds,
  onPartial: (shapes: BoundaryShape[]) => void,
  signal?: AbortSignal,
  deps = defaultOverpassDeps(),
): Promise<BoundaryList> {
  let areas: Promise<BoundaryShape[]> | null = null
  const fallback = () => (areas ??= fetchAreas(box, signal, deps))
  const late = setTimeout(() => void fallback().then(onPartial), OVERPASS_PATIENCE_MS)
  try {
    // urgent: the user waits for the list, before the layers that load behind the window
    const shapes = await cachedOverpassQuery(boundariesQuery(box), (json) => parseBoundaries(json, box), signal, deps, false, undefined, true)
    return { shapes, partial: false }
  } catch (error) {
    const shapes = signal?.aborted ? [] : await fallback()
    if (shapes.length === 0) throw error
    return { shapes, partial: true }
  } finally {
    clearTimeout(late)
  }
}

/** The boundaries named `name` that pass in the area `box` around the track (one Nominatim request). */
export function searchBoundary(name: string, box: LonLatBounds, signal?: AbortSignal, deps?: OverpassDeps): Promise<BoundaryShape[]> {
  return cachedNominatimQuery('search', { q: name, limit: '10', ...outlineParams(box) }, (json) => parsePlaces(json, box), signal, deps)
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/** Every line and outline of a GeoJSON value, whatever its nesting; what is not one is left out. */
export function geoJsonLines(value: unknown): Line[] {
  if (!isRecord(value)) return []
  const { type, coordinates } = value
  if (type === 'FeatureCollection' && Array.isArray(value.features)) return value.features.flatMap(geoJsonLines)
  if (type === 'Feature') return geoJsonLines(value.geometry)
  if (type === 'GeometryCollection' && Array.isArray(value.geometries)) return value.geometries.flatMap(geoJsonLines)
  if (!Array.isArray(coordinates)) return []
  const lines: unknown[] =
    type === 'LineString' ? [coordinates] : type === 'MultiLineString' || type === 'Polygon' ? coordinates : type === 'MultiPolygon' ? coordinates.flat() : []
  return lines.filter(Array.isArray).map((line: unknown[]) => line.filter(isPosition).map(([lon, lat]): [number, number] => [lon, lat]))
}

/** The boundary drawn by a file (all its lines together), named after its only track or the file; throws a message for the user. */
export async function readBoundaryFile(file: File, box: LonLatBounds): Promise<BoundaryShape> {
  if (file.size > MAX_TRACK_FILE_BYTES) throw new Error(t('landmarks.boundary.fileEmpty', { name: file.name }))
  const text = await file.text()
  let name = stripExtension(file.name)
  let lines: Line[]
  if (/\.(gpx|kml)$/i.test(file.name)) {
    const tracks = /\.gpx$/i.test(file.name) ? parseGpx(text, file.name) : (await import('../import/kml')).parseKml(text, file.name, true)
    if (tracks.length === 1) name = tracks[0].name
    lines = tracks.flatMap((track) => track.segments.map((s) => s.points.map((p): [number, number] => [p.lon, p.lat])))
  } else {
    try {
      lines = geoJsonLines(JSON.parse(text.replace(/^\uFEFF/, '')))
    } catch {
      lines = []
    }
  }
  if (!lines.some((line) => line.length > 1)) throw new Error(t('landmarks.boundary.fileEmpty', { name: file.name }))
  const kept = fitLines(lines, box)
  if (kept.length === 0) throw new Error(t('landmarks.boundary.fileFar', { name: file.name }))
  return { id: `${FILE_ID}${crypto.randomUUID()}`, name, lines: kept }
}
