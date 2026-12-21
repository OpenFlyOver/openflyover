/**
 * Region of an outing from OpenStreetMap, highlighted by a 'situation' shot (scene/RegionHighlight.tsx) and framed by
 * its region view (flyover/filmCamera.ts).
 *
 * The region comes from Nominatim (`nominatim.ts`), in a second or so: the administrative area around the centre of
 * the track (`automaticRegion`), or the place picked in the shot (`regionId`, `regionOutline`). Its outline is
 * simplified to at most REGION_MAX_POINTS points; only that compact result is cached. When Nominatim fails, Overpass
 * gives the same region, slower (`overpassRegion`).
 * The places offered in « Lieu » come from Overpass (same client, queue and cache as the landmarks), which is slower
 * and often busy: they are listed when they arrive and never hold the region back.
 * No area found, offline or a failed request: the shot simply has no highlight.
 */
import { create } from 'zustand'
import type { LonLat, LonLatBounds } from '../core/types'
import { M_PER_DEG, QUERY_TIMEOUT_S, cachedOverpassQuery, overpassElements, simplifyLine, type OverpassDeps } from './overpass'
import { stitchRings } from './water'
import { cachedNominatimQuery } from './nominatim'
import { t } from '../i18n'

/** The chosen region's box diagonal is at least this × the track's (when one is that large). */
export const REGION_MIN_RATIO = 5
/** Points kept over all the rings of the region (the boundary of a canton has tens of thousands). */
export const REGION_MAX_POINTS = 2000

/**
 * What an area is: an administrative boundary (levels 4 to 6), a national park, a protected area or a nature reserve
 * (« Parc naturel régional » in France), an island, a mountain range.
 */
export type RegionKind = 'admin' | 'parc' | 'protege' | 'ile' | 'massif'
export const REGION_KIND_LABELS: Record<RegionKind, string> = {
  get admin() {
    return t('landmarks.regionKind.admin')
  },
  get parc() {
    return t('landmarks.regionKind.parc')
  },
  get protege() {
    return t('landmarks.regionKind.protege')
  },
  get ile() {
    return t('landmarks.regionKind.ile')
  },
  get massif() {
    return t('landmarks.regionKind.massif')
  },
}

/** An area containing the centre of the track: OSM element, kind, admin_level (NaN when not administrative), name and box. */
export interface AdminCandidate {
  type: 'relation' | 'way'
  id: number
  kind: RegionKind
  level: number
  name: string
  bounds: LonLatBounds
}

/** Id of an area as a shot stores it (`regionId`) and as `AdminRegion.id` reads: "relation/123", "way/45". */
export const candidateId = (c: Pick<AdminCandidate, 'type' | 'id'>): string => `${c.type}/${c.id}`

/** The highlighted region: rings open (last point ≠ first), [lon, lat], outer and inner alike (even-odd fill). */
export interface AdminRegion {
  /** "relation/123" */
  id: string
  name: string
  bounds: LonLatBounds
  rings: [number, number][][]
}

/** Name shown: the bilingual `name` as is (« Valais/Wallis »), else the French name when tagged, else `name`. */
export function regionName(tags: Record<string, string>): string {
  const name = (tags.name ?? '').trim()
  if (name.includes('/')) return name
  return (tags['name:fr'] ?? '').trim() || name
}

/** Diagonal of a lon/lat box, metres (equirectangular at its middle latitude). */
export function boxDiagonalM(b: LonLatBounds): number {
  const k = Math.cos((((b.south + b.north) / 2) * Math.PI) / 180)
  return Math.hypot((b.east - b.west) * k, b.north - b.south) * M_PER_DEG
}

/** Box of points (a boundary has too many of them to spread into Math.min). */
function boxOf(points: readonly LonLat[]): LonLatBounds {
  const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity }
  for (const p of points) {
    box.west = Math.min(box.west, p.lon)
    box.east = Math.max(box.east, p.lon)
    box.south = Math.min(box.south, p.lat)
    box.north = Math.max(box.north, p.lat)
  }
  return box
}

const contains = (outer: LonLatBounds, inner: LonLatBounds) =>
  inner.west >= outer.west && inner.east <= outer.east && inner.south >= outer.south && inner.north <= outer.north

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

/** Overpass QL query of the areas around `point` that may situate it (`regionKind`): tags and box only. */
export function regionCandidatesQuery(point: LonLat): string {
  return (
    `[out:json][timeout:${QUERY_TIMEOUT_S}];\n` +
    `is_in(${point.lat.toFixed(5)},${point.lon.toFixed(5)})->.a;\n` +
    `(\n` +
    `  rel(pivot.a)["boundary"="administrative"]["admin_level"~"^[456]$"];\n` +
    `  wr(pivot.a)["boundary"~"^(national_park|protected_area)$"];\n` +
    `  wr(pivot.a)["leisure"="nature_reserve"];\n` +
    `  wr(pivot.a)["place"="island"];\n` +
    `  wr(pivot.a)["natural"="mountain_range"];\n` +
    `);\n` +
    `out tags bb qt;\n`
  )
}

/** Kind of an area from its tags, null when it is none of those asked for. */
export function regionKind(tags: Record<string, string>): RegionKind | null {
  if (tags.boundary === 'administrative') return /^[456]$/.test(tags.admin_level ?? '') ? 'admin' : null
  if (tags.boundary === 'national_park') return 'parc'
  if (tags.boundary === 'protected_area' || tags.leisure === 'nature_reserve') return 'protege'
  if (tags.place === 'island') return 'ile'
  if (tags.natural === 'mountain_range') return 'massif'
  return null
}

type Geometry = ({ lat: number; lon: number } | null)[]

interface RegionElement {
  type: string
  id: number
  tags?: Record<string, string>
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number }
  geometry?: Geometry
  members?: { type: string; role?: string; geometry?: Geometry }[]
}

/** Named areas of a candidates response (relations; closed ways too, except boundaries); throws on a server-side error. */
export function parseRegionCandidates(json: unknown): AdminCandidate[] {
  const out: AdminCandidate[] = []
  for (const e of overpassElements(json) as RegionElement[]) {
    const kind = e.tags ? regionKind(e.tags) : null
    const name = e.tags ? regionName(e.tags) : ''
    const type = e.type === 'relation' ? 'relation' : e.type === 'way' && kind !== 'admin' ? 'way' : null
    if (!type || !kind || !e.bounds || !name) continue
    const { minlat, minlon, maxlat, maxlon } = e.bounds
    const level = kind === 'admin' ? Number(e.tags?.admin_level) : NaN
    out.push({ type, id: e.id, kind, level, name, bounds: { west: minlon, south: minlat, east: maxlon, north: maxlat } })
  }
  return out
}

/** The areas that contain the whole track box `track`, smallest first (box diagonals; ties by id: deterministic). */
export function containingRegions(candidates: readonly AdminCandidate[], track: LonLatBounds): AdminCandidate[] {
  return candidates
    .filter((c) => contains(c.bounds, track))
    .sort((a, b) => boxDiagonalM(a.bounds) - boxDiagonalM(b.bounds) || candidateId(a).localeCompare(candidateId(b)))
}

/**
 * Automatic region among the Overpass `candidates` (`overpassRegion`), by the rule of `automaticRegion`: among the administrative boundaries containing the
 * whole box, the smallest that is REGION_MIN_RATIO × larger (diagonals), else the largest; null when none contains it
 * (a track across a border). Parks, islands and ranges are only offered in the « Lieu » list.
 */
export function chooseRegion(candidates: readonly AdminCandidate[], track: LonLatBounds): AdminCandidate | null {
  const containing = containingRegions(
    candidates.filter((c) => c.kind === 'admin'),
    track,
  )
  const wanted = REGION_MIN_RATIO * boxDiagonalM(track)
  return containing.find((c) => boxDiagonalM(c.bounds) >= wanted) ?? containing.at(-1) ?? null
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** Overpass QL query of the full geometry of the area `id`: a relation, or a closed way. */
export function regionGeometryQuery(id: number, type: AdminCandidate['type'] = 'relation'): string {
  return `[out:json][timeout:${QUERY_TIMEOUT_S}];\n${type === 'way' ? 'way' : 'rel'}(${id});\nout geom qt;\n`
}

const round5 = (v: number) => Math.round(v * 1e5) / 1e5

/**
 * Closed rings simplified together to at most `maxPoints` points: Douglas-Peucker from a tolerance of 1/5000 of the
 * box diagonal, doubled until they fit; rings left with fewer than three points are dropped. Returned open, rounded
 * to 1e-5° (~1 m).
 */
export function simplifyRings(rings: readonly LonLat[][], maxPoints = REGION_MAX_POINTS): [number, number][][] {
  if (rings.length === 0) return []
  let toleranceM = Math.max(1, boxDiagonalM(boxOf(rings.flat())) / 5000)
  for (;;) {
    // a closed ring keeps its first point twice: drop the copy
    const simplified = rings.map((r) => simplifyLine(r, toleranceM).slice(0, -1)).filter((r) => r.length >= 3)
    if (simplified.reduce((n, r) => n + r.length, 0) <= maxPoints) {
      return simplified.map((r) => r.map((p): [number, number] => [round5(p.lon), round5(p.lat)]))
    }
    toleranceM *= 2
  }
}

const toRing = (geometry: Geometry | undefined): LonLat[] => (geometry ?? []).filter((p) => p !== null).map((p) => ({ lon: p.lon, lat: p.lat }))

/** The region of a geometry response (a list of at most one, for the cache); throws on a server-side error. */
export function parseRegionGeometry(json: unknown): AdminRegion[] {
  const element = (overpassElements(json) as RegionElement[]).find((e) => e.type === 'relation' || e.type === 'way')
  if (!element) return []
  const ways = (element.members ?? []).filter((m) => m.type === 'way' && m.role !== 'subarea')
  const rings = simplifyRings(
    element.type === 'way'
      ? stitchRings([toRing(element.geometry)])
      : [
          ...stitchRings(ways.filter((m) => m.role !== 'inner').map((m) => toRing(m.geometry))),
          ...stitchRings(ways.filter((m) => m.role === 'inner').map((m) => toRing(m.geometry))),
        ],
  )
  if (rings.length === 0) return []
  const bounds = boxOf(rings.flat().map(([lon, lat]) => ({ lon, lat })))
  return [{ id: `${element.type}/${element.id}`, name: regionName(element.tags ?? {}), bounds, rings }]
}

// ---------------------------------------------------------------------------
// Nominatim
// ---------------------------------------------------------------------------

/** Tolerance of the outline simplified by Nominatim, degrees (~100 m): `simplifyRings` then caps its points. */
const OUTLINE_TOLERANCE_DEG = 0.001
const OUTLINE_PARAMS = { polygon_geojson: '1', polygon_threshold: String(OUTLINE_TOLERANCE_DEG), namedetails: '1' }
/** Nominatim zoom of the areas tried for the automatic region, smallest first: a county (département, district), then a state (région, canton). */
const AUTOMATIC_ZOOMS = [8, 5]

interface NominatimPlace {
  osm_type?: string
  osm_id?: number
  category?: string
  type?: string
  name?: string
  namedetails?: Record<string, string> | null
  /** [south, north, west, east] */
  boundingbox?: string[]
  geojson?: { type: string; coordinates: unknown }
}

/** The area of a Nominatim place: a way or a relation drawn as polygons; null for anything else (a node, a line). */
function regionOfPlace(place: NominatimPlace): AdminRegion | null {
  const { geojson, boundingbox } = place
  if ((place.osm_type !== 'relation' && place.osm_type !== 'way') || !geojson || boundingbox?.length !== 4) return null
  const polygons = geojson.type === 'Polygon' ? [geojson.coordinates] : geojson.type === 'MultiPolygon' ? geojson.coordinates : null
  if (!polygons) return null
  const rings = simplifyRings((polygons as [number, number][][][]).flat().map((ring) => ring.map(([lon, lat]) => ({ lon, lat }))))
  if (rings.length === 0) return null
  const [south, north, west, east] = boundingbox.map(Number)
  const name = regionName(place.namedetails ?? {}) || (place.name ?? '')
  return { id: `${place.osm_type}/${place.osm_id}`, name, bounds: { west, south, east, north }, rings }
}

/** The administrative area of a « reverse » response (a list of at most one, for the cache): none at sea. */
export function parseReverseRegion(json: unknown): AdminRegion[] {
  const place = json as NominatimPlace
  const region = place?.category === 'boundary' && place.type === 'administrative' ? regionOfPlace(place) : null
  return region ? [region] : []
}

/** The area of a « lookup » response (a list of at most one, for the cache). */
export function parseLookupRegion(json: unknown): AdminRegion[] {
  const region = Array.isArray(json) && json.length > 0 ? regionOfPlace(json[0] as NominatimPlace) : null
  return region ? [region] : []
}

/**
 * Region highlighted automatically for a track of box `track`: among the administrative areas around its centre that
 * contain the whole box, the smallest that is REGION_MIN_RATIO × larger (diagonals), else the largest; null when none
 * contains it (a track across a border, or at sea). One request when the smallest area fits, two otherwise.
 */
async function automaticRegion(track: LonLatBounds, centre: LonLat, signal?: AbortSignal, deps?: OverpassDeps): Promise<AdminRegion | null> {
  const wanted = REGION_MIN_RATIO * boxDiagonalM(track)
  // ~100 m: nearby tracks share the cached answer
  const point = { lat: centre.lat.toFixed(3), lon: centre.lon.toFixed(3) }
  let largest: AdminRegion | null = null
  for (const zoom of AUTOMATIC_ZOOMS) {
    const [area] = await cachedNominatimQuery('reverse', { ...point, zoom: String(zoom), ...OUTLINE_PARAMS }, parseReverseRegion, signal, deps)
    if (!area || !contains(area.bounds, track)) continue
    if (boxDiagonalM(area.bounds) >= wanted) return area
    largest = area
  }
  return largest
}

/**
 * Outline of the area `id` ("relation/123", "way/45"): from Nominatim, else from Overpass for the few areas Nominatim
 * does not index (its full geometry, slower).
 */
async function regionOutline(id: string, signal?: AbortSignal, deps?: OverpassDeps): Promise<AdminRegion | null> {
  const [type, number] = id.split('/')
  if ((type !== 'relation' && type !== 'way') || !/^\d+$/.test(number ?? '')) return null
  const osmId = `${type === 'way' ? 'W' : 'R'}${number}`
  const [known] = await cachedNominatimQuery('lookup', { osm_ids: osmId, ...OUTLINE_PARAMS }, parseLookupRegion, signal, deps)
  if (known) return known
  const [region] = await cachedOverpassQuery(regionGeometryQuery(Number(number), type), parseRegionGeometry, signal, deps, false, undefined, true)
  return region ?? null
}

/** The region to highlight (`fetchRegion`). */
export interface RegionAnswer {
  region: AdminRegion | null
  /** the region is the automatic choice: no place was picked, or the one picked no longer contains the track */
  automatic: boolean
}

/** The region from Nominatim: the area `regionId` while it contains the track, else the automatic choice. */
async function nominatimRegion(track: LonLatBounds, centre: LonLat, regionId: string | null, signal?: AbortSignal, deps?: OverpassDeps): Promise<RegionAnswer> {
  const picked = regionId ? await regionOutline(regionId, signal, deps) : null
  if (picked && contains(picked.bounds, track)) return { region: picked, automatic: false }
  return { region: await automaticRegion(track, centre, signal, deps), automatic: true }
}

/** The same region from Overpass alone, among the areas `all` around the track: the full geometry of the chosen one. */
async function overpassRegion(
  all: AdminCandidate[],
  track: LonLatBounds,
  regionId: string | null,
  signal?: AbortSignal,
  deps?: OverpassDeps,
): Promise<RegionAnswer> {
  const picked = containingRegions(all, track).find((c) => candidateId(c) === regionId)
  const chosen = picked ?? chooseRegion(all, track)
  if (!chosen) return { region: null, automatic: true }
  const [region] = await cachedOverpassQuery(regionGeometryQuery(chosen.id, chosen.type), parseRegionGeometry, signal, deps, false, undefined, true)
  return { region: region ?? null, automatic: !picked }
}

/**
 * Region to highlight for a track of box `track`: the area `regionId` while it contains the track, else the automatic
 * choice. Asked to Nominatim; when Nominatim fails, to Overpass, so that one server down does not leave the shot
 * without its region. `onListed` gets the areas offered in « Lieu » (containing the whole box, smallest first) when
 * Overpass has answered, before or after the region; it is never called when that query fails.
 */
export async function fetchRegion(
  track: LonLatBounds,
  regionId: string | null = null,
  signal?: AbortSignal,
  onListed?: (candidates: AdminCandidate[]) => void,
  deps?: OverpassDeps,
): Promise<RegionAnswer> {
  const centre = { lon: (track.west + track.east) / 2, lat: (track.south + track.north) / 2 }
  const areas = cachedOverpassQuery(regionCandidatesQuery(centre), parseRegionCandidates, signal, deps, false, undefined, true)
  areas.then(
    (all) => onListed?.(containingRegions(all, track)),
    () => undefined,
  )
  try {
    return await nominatimRegion(track, centre, regionId, signal, deps)
  } catch (error) {
    if (signal?.aborted) throw error
    return overpassRegion(await areas, track, regionId, signal, deps)
  }
}

/** Centre and size (metres) of the region's box: what the region view frames (flyover/filmCamera.ts `RegionFrame`). */
export function regionFrame(region: AdminRegion): { centre: LonLat; widthM: number; heightM: number } {
  const { west, south, east, north } = region.bounds
  const k = Math.cos((((south + north) / 2) * Math.PI) / 180)
  return {
    centre: { lon: (west + east) / 2, lat: (south + north) / 2 },
    widthM: (east - west) * k * M_PER_DEG,
    heightM: (north - south) * M_PER_DEG,
  }
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/** 'none': no boundary contains the track; 'error': the query failed (offline, busy server). */
export type RegionStatus = 'idle' | 'loading' | 'ready' | 'none' | 'error'

export interface RegionState {
  /** box of the track the region was asked for ("west,south,east,north") and the place chosen ("|relation/12", "|" for automatic), null when not wanted */
  key: string | null
  status: RegionStatus
  region: AdminRegion | null
  /** `regionFrame(region)`, computed once */
  frame: ReturnType<typeof regionFrame> | null
  /** the areas offered in « Lieu » (smallest first); kept while another place of the same track loads */
  candidates: AdminCandidate[]
  /** id of the automatic region, null when there is none or while it is not known; kept like the areas */
  autoId: string | null
}

const NO_REGION: Omit<RegionState, 'key'> = { status: 'idle', region: null, frame: null, candidates: [], autoId: null }

export const useRegionStore = create<RegionState>()(() => ({ key: null, ...NO_REGION }))

/** Tilt from the vertical, distance and bearing of the region view seen from the 3D camera (flyover/filmCamera.ts `situationFramingOf`). */
export interface CapturedFraming {
  tiltDeg: number
  distanceKm: number
  bearingDeg: number
}
type FramingCapture = (highlighted: boolean) => CapturedFraming | null
let framingCapture: FramingCapture | null = null

/**
 * « Capturer la vue actuelle »: the scene (scene/FlyoverRig.tsx) registers how to read the framing of its camera
 * around the target of the region view (the highlighted region's centre when `highlighted` and loaded, else the
 * track's); returns the unregistration.
 */
export function registerFramingCapture(capture: FramingCapture): () => void {
  framingCapture = capture
  return () => {
    if (framingCapture === capture) framingCapture = null
  }
}

/** Framing of the 3D view as it is now, null while the scene is not there. */
export function captureFraming(highlighted: boolean): CapturedFraming | null {
  return framingCapture?.(highlighted) ?? null
}

let controller: AbortController | null = null
/** arguments of the last `syncRegion`, asked again by `retryRegion` */
let lastSync: Parameters<typeof syncRegion> | null = null
/** `holdRegion`: the answers arriving meanwhile wait in `heldAnswer` */
let holding = false
let heldAnswer: Partial<RegionState> | null = null

/**
 * While the video export renders (`holdRegion(true)` at its start, false at its end), a region answer arriving is
 * kept aside and applied afterwards: the export camera and the highlight keep the region they started with (none if
 * it was still loading), the framing never changes in the middle of a film.
 */
export function holdRegion(hold: boolean): void {
  holding = hold
  if (hold || !heldAnswer) return
  const answer = heldAnswer
  heldAnswer = null
  useRegionStore.setState(answer)
}

/**
 * Bring the region in line with the track box shown, whether a shot highlights it and the place chosen (`regionId`,
 * null: automatic): fetched once per box and place (cached), forgotten when no longer wanted. Idempotent: React
 * effects may call it on every change.
 */
export function syncRegion(
  track: LonLatBounds | null,
  wanted: boolean,
  regionId: string | null = null,
  fetch: (
    track: LonLatBounds,
    regionId: string | null,
    signal: AbortSignal,
    onListed: (candidates: AdminCandidate[]) => void,
  ) => Promise<RegionAnswer> = fetchRegion,
): void {
  lastSync = [track, wanted, regionId, fetch]
  const box = track ? [track.west, track.south, track.east, track.north].join(',') : ''
  const key = wanted && track ? `${box}|${regionId ?? ''}` : null
  const before = useRegionStore.getState()
  if (before.key === key) return
  controller?.abort()
  controller = null
  heldAnswer = null
  if (!track || key === null) {
    useRegionStore.setState({ key: null, ...NO_REGION })
    return
  }
  const ctrl = (controller = new AbortController())
  // another place for the same track: the list stays while it loads
  const listed = before.key?.split('|')[0] === box ? {} : { candidates: [], autoId: null }
  useRegionStore.setState({ key, status: 'loading', region: null, frame: null, ...listed })
  const answer = (state: Partial<RegionState>) => {
    if (controller !== ctrl) return
    if (holding) heldAnswer = { ...heldAnswer, ...state }
    else useRegionStore.setState(state)
  }
  // « Lieu » lists the areas when they arrive, whether the region is there yet or not
  fetch(track, regionId, ctrl.signal, (candidates) => answer({ candidates })).then(
    ({ region, automatic }) =>
      answer({ status: region ? 'ready' : 'none', region, frame: region ? regionFrame(region) : null, ...(automatic && { autoId: region?.id ?? null }) }),
    () => answer({ status: 'error' }),
  )
}

/** « Réessayer » after a failed search: the same track and place asked again (the key alone would make it a no-op). */
export function retryRegion(): void {
  if (useRegionStore.getState().status !== 'error' || !lastSync) return
  useRegionStore.setState({ key: null })
  syncRegion(...lastSync)
}
