/**
 * Distant summits named on the horizon of a 'sommet' stop (« Vue du sommet »): the landmarks stop at 3 km from the
 * track, the skyline at `SKYLINE_RADIUS_M`. See docs/architecture/data.md "Summits on the horizon".
 *
 * Three sources, one request each per stop place: the IGN (BD TOPO, which ranks the summits of France), Overpass (every
 * named peak with its elevation) and Nominatim (50 peaks at most, but in a second: it fills in while Overpass works, and
 * stands in for it when it does not answer). The names of the first source to answer show at once. Asked for only while
 * the film has such a stop, cached 30 days like the landmarks. The 3D labels name them during their stop
 * (scene/labelModel.ts `skylineLabels`), those the relief hides left out.
 */
import { create } from 'zustand'
import type { LonLat } from '../core/types'
import { ignCovers } from '../import/routing'
import { t } from '../i18n'
import { DEDUPE_RADIUS_M, normaliseName, parseEle } from './landmarks'
import { cachedGet, cachedNominatimQuery } from './nominatim'
import { M_PER_DEG, QUERY_TIMEOUT_S, overpassBbox, overpassElements, planarDistanceM, sharedOverpassQuery, type OverpassDeps } from './overpass'

/** How far the summits are looked for around the stop (metres). */
export const SKYLINE_RADIUS_M = 40_000
/** Summits kept per stop: about half of them are hidden by nearer relief, and two that overlap on screen show the first only. */
export const MAX_SKYLINE_SUMMITS = 60
/** Two summits closer than this are one place (metres): the IGN and OpenStreetMap, or a summit and its shoulder. */
export const SAME_SUMMIT_M = 300
/** Peaks kept from one OpenStreetMap answer (the highest): the Alps have thousands in reach. */
const MAX_ANSWER_PEAKS = 400
/** The place of the requests, in steps of this many degrees (about 1 km): a stop moved a little reads the cache. */
const PLACE_DEG = 0.01

/** What a kilometre away takes from the importance of a summit, and what the IGN's rank (1 to 3) adds to it (metres of elevation). */
const FAR_M_PER_KM = 25
const IGN_RANK_M = [1200, 600, 300]

const IGN_WFS_URL = 'https://data.geopf.fr/wfs/ows'

export interface Summit {
  /** "node/123" (OpenStreetMap) or "ign/detail_orographique.123" */
  id: string
  name: string
  lon: number
  lat: number
  /** metres; the IGN names have none */
  ele?: number
  prominence?: number
  /** `importance` of the IGN: 1 (known all over France) to 3 */
  rank?: number
}

/** Box around `place` as [west, south, east, north], degrees. */
function skylineBox({ lon, lat }: LonLat): [number, number, number, number] {
  const dLat = SKYLINE_RADIUS_M / M_PER_DEG
  const dLon = dLat / Math.cos((lat * Math.PI) / 180)
  return [lon - dLon, lat - dLat, lon + dLon, lat + dLat].map((v) => Number(v.toFixed(5))) as [number, number, number, number]
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

/** The summit of an OpenStreetMap node, null without a name (the unnamed peaks of the map are named by their elevation at times). */
function osmSummit(node: { id?: number; lon?: number | string; lat?: number | string }, tags: Record<string, string>): Summit | null {
  const name = (tags['name:fr'] ?? tags.name ?? '').trim()
  const [lon, lat] = [Number(node.lon), Number(node.lat)]
  if (!node.id || !/\p{L}/u.test(name) || !Number.isFinite(lon) || !Number.isFinite(lat)) return null
  const summit: Summit = { id: `node/${node.id}`, name, lon, lat }
  const ele = parseEle(tags.ele)
  const prominence = parseEle(tags.prominence)
  if (ele !== undefined) summit.ele = ele
  if (prominence !== undefined) summit.prominence = prominence
  return summit
}

const isSummit = (summit: Summit | null): summit is Summit => summit !== null

/** The named peaks with an elevation around `place`, nodes only (positions and tags). */
export function peaksQuery(place: LonLat): string {
  const [west, south, east, north] = skylineBox(place)
  return `[out:json][timeout:${QUERY_TIMEOUT_S}];\nnode["natural"~"^(peak|volcano)$"]["name"]["ele"]${overpassBbox({ west, south, east, north })};\nout qt;\n`
}

/** The summits of an Overpass response, the `MAX_ANSWER_PEAKS` highest (what is kept in the cache). */
export function parsePeaks(json: unknown): Summit[] {
  return (overpassElements(json) as { id?: number; lon?: number; lat?: number; tags?: Record<string, string> }[])
    .map((e) => osmSummit(e, e.tags ?? {}))
    .filter(isSummit)
    .sort((a, b) => (b.ele ?? 0) - (a.ele ?? 0) || (a.id < b.id ? -1 : 1))
    .slice(0, MAX_ANSWER_PEAKS)
}

/** The summits of a Nominatim « search » response. */
export function parseNominatimPeaks(json: unknown): Summit[] {
  if (!Array.isArray(json)) return []
  return (json as { osm_type?: string; osm_id?: number; lon?: string; lat?: string; extratags?: object | null; namedetails?: object | null }[])
    .filter((p) => p.osm_type === 'node')
    .map((p) => osmSummit({ id: p.osm_id, lon: p.lon, lat: p.lat }, { ...p.extratags, ...p.namedetails }))
    .filter(isSummit)
}

/** The summits of an IGN response (GeoJSON of `BDTOPO_V3:detail_orographique`). */
export function parseIgnSummits(json: unknown): Summit[] {
  const { features } = json as { features?: { id?: string; geometry?: { coordinates?: number[] }; properties?: { toponyme?: string; importance?: string } }[] }
  if (!Array.isArray(features)) throw new Error('IGN: unexpected response')
  return features.flatMap(({ id, geometry, properties }) => {
    const [lon, lat] = geometry?.coordinates ?? []
    const name = properties?.toponyme
    if (!id || !name || lon === undefined || lat === undefined) return []
    // « la Calbe », « le Picou »: the IGN writes the article in lower case
    return [{ id: `ign/${id}`, name: name[0].toUpperCase() + name.slice(1), lon, lat, rank: Number(properties?.importance) }]
  })
}

/** The IGN request: the summits and peaks of `importance` 1 to 3 (of 6) around `place`. */
export function ignSummitsUrl(place: LonLat): string {
  const [west, south, east, north] = skylineBox(place)
  return `${IGN_WFS_URL}?${new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'BDTOPO_V3:detail_orographique',
    SRSNAME: 'CRS:84',
    OUTPUTFORMAT: 'application/json',
    PROPERTYNAME: 'geometrie,toponyme,importance',
    // the box is in the axis order of the layer: latitude first
    CQL_FILTER: `nature IN ('Sommet','Pic') AND importance IN ('1','2','3') AND BBOX(geometrie,${south},${west},${north},${east})`,
  })}`
}

let nominatimTurn: Promise<unknown> = Promise.resolve()

/**
 * Ask the sources for the summits around `place`; `onAnswer` gets the IGN's and OpenStreetMap's so far each time one arrives
 * (Nominatim's only until Overpass answers, so the final names do not depend on who was first). Rejects once all have
 * answered when names are missing: the IGN failed, or both OpenStreetMap servers did.
 */
export async function fetchSkyline(place: LonLat, onAnswer: (answers: Summit[][]) => void, signal?: AbortSignal, deps?: OverpassDeps): Promise<void> {
  const [west, south, east, north] = skylineBox(place)
  const search = { q: '[natural=peak]', viewbox: [west, north, east, south].join(','), bounded: '1', limit: '50', extratags: '1', namedetails: '1' }
  const got: { ign?: Summit[]; overpass?: Summit[]; nominatim?: Summit[] } = {}
  const keep = (source: keyof typeof got) => (list: Summit[]) => {
    got[source] = list
    onAnswer([got.ign ?? [], got.overpass ?? got.nominatim ?? []])
  }
  // several stops: one Nominatim request after the other (its usage policy)
  const nominatim = nominatimTurn.then(() => cachedNominatimQuery('search', search, parseNominatimPeaks, signal, deps))
  nominatimTurn = nominatim.catch(() => undefined)
  const [ign, ...osm] = await Promise.allSettled([
    ignCovers(place, place) ? cachedGet(ignSummitsUrl(place), parseIgnSummits, signal, deps).then(keep('ign')) : undefined,
    sharedOverpassQuery(peaksQuery(place), parsePeaks, signal, deps).then(keep('overpass')),
    nominatim.then(keep('nominatim')),
  ])
  if (ign.status === 'rejected') throw ign.reason
  if (osm.every((answer) => answer.status === 'rejected')) throw new Error('OpenStreetMap: no answer')
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

/**
 * The summits named from `eye`, most important first: the lists merged (an IGN name gives its rank to the same summit of
 * OpenStreetMap, which has the elevation), sorted by elevation, prominence and IGN rank minus the distance, then one per
 * place (`SAME_SUMMIT_M`, the place of the stop included) up to `max`. Those the relief hides are left to the labels.
 */
export function selectSummits(eye: LonLat & { ele: number }, answers: readonly (readonly Summit[])[], max = MAX_SKYLINE_SUMMITS): Summit[] {
  const all = new Map<string, Summit>()
  for (const s of answers.flat()) if (s.rank === undefined) all.set(s.id, s)
  const osm = [...all.values()].map((summit) => ({ summit, name: normaliseName(summit.name) }))
  for (const s of answers.flat()) {
    if (s.rank === undefined) continue
    const name = normaliseName(s.name)
    const twin =
      osm.find((o) => o.name === name && planarDistanceM(o.summit, s) < DEDUPE_RADIUS_M) ?? osm.find((o) => planarDistanceM(o.summit, s) < SAME_SUMMIT_M)
    if (twin) all.set(twin.summit.id, { ...twin.summit, rank: s.rank })
    else all.set(s.id, s)
  }
  const kept: Summit[] = []
  const sorted = [...all.values()]
    .map((summit) => {
      const distanceM = planarDistanceM(eye, summit)
      // without an elevation (the IGN alone), as high as the stop
      const height = (summit.ele ?? eye.ele) + (summit.prominence ?? 0) + (IGN_RANK_M[(summit.rank ?? 0) - 1] ?? 0)
      return { summit, distanceM, importance: height - (distanceM / 1000) * FAR_M_PER_KM }
    })
    .filter(({ distanceM }) => distanceM > SAME_SUMMIT_M && distanceM <= SKYLINE_RADIUS_M)
    .sort((a, b) => b.importance - a.importance || (a.summit.id < b.summit.id ? -1 : 1))
  for (const { summit } of sorted) {
    if (kept.length >= max) break
    if (!kept.some((k) => planarDistanceM(k, summit) < SAME_SUMMIT_M)) kept.push(summit)
  }
  return kept
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/** A stop of the film with the 'sommet' camera, at its place on the track. */
export interface SkylineStop extends LonLat {
  id: string
  ele: number
}

export interface SkylineState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** the summits named from each stop, by stop id, most important first */
  summits: Readonly<Record<string, readonly Summit[]>>
  /** those of them the relief lets be seen from the stop, by stop id: set by the scene (scene/Labels.tsx) once its relief is loaded */
  inSight: Readonly<Record<string, readonly Summit[]>>
  /** whether some come from each source, for the credits */
  osm: boolean
  ign: boolean
}

const INITIAL: SkylineState = { status: 'idle', summits: {}, inSight: {}, osm: false, ign: false }
export const useSkylineStore = create<SkylineState>()(() => INITIAL)

/** The summits around each place asked for; `tries`: the automatic try (state/retry.ts) it was asked at. */
const places = new Map<string, { answers: Summit[][]; status: 'loading' | 'ready' | 'error'; tries: number; controller: AbortController }>()
let wanted: readonly SkylineStop[] = []
/** the stops and the try of the last `syncSkylines` */
let stamp = ''
let held = false

const placeOf = ({ lon, lat }: LonLat): LonLat => ({ lon: Math.round(lon / PLACE_DEG) * PLACE_DEG, lat: Math.round(lat / PLACE_DEG) * PLACE_DEG })
const keyOf = (place: LonLat) => `${place.lon.toFixed(2)},${place.lat.toFixed(2)}`

function publish(): void {
  if (held) return
  const summits = Object.fromEntries(wanted.map((stop) => [stop.id, selectSummits(stop, places.get(keyOf(placeOf(stop)))?.answers ?? [])]))
  const all = Object.values(summits).flat()
  const statuses = [...places.values()].map((p) => p.status)
  const status = statuses.length === 0 ? 'idle' : statuses.includes('loading') ? 'loading' : statuses.includes('error') ? 'error' : 'ready'
  useSkylineStore.setState({ status, summits, osm: all.some((s) => s.id.startsWith('node/')), ign: all.some((s) => s.rank !== undefined) })
}

/**
 * Bring the skylines in line with the 'sommet' stops of the film (idempotent): each new place is asked for once, a failed
 * one again when `tries` moves on, one that is no longer wanted is forgotten and its requests given up.
 */
export function syncSkylines(stops: readonly SkylineStop[], tries = 0, fetch = fetchSkyline): void {
  const next = stops.length > 0 ? JSON.stringify([stops, tries]) : ''
  if (next === stamp) return
  stamp = next
  wanted = stops
  const keys = new Set(stops.map((stop) => keyOf(placeOf(stop))))
  for (const [key, { controller }] of places) {
    if (keys.has(key)) continue
    controller.abort()
    places.delete(key)
  }
  for (const stop of stops) {
    const place = placeOf(stop)
    const key = keyOf(place)
    const known = places.get(key)
    if (known && (known.status !== 'error' || known.tries === tries)) continue
    const entry: NonNullable<typeof known> = { answers: known?.answers ?? [], status: 'loading', tries, controller: new AbortController() }
    places.set(key, entry)
    const settle = (change: Partial<typeof entry>) => {
      if (places.get(key) !== entry) return
      Object.assign(entry, change)
      publish()
    }
    fetch(place, (answers) => settle({ answers }), entry.controller.signal).then(
      () => settle({ status: 'ready' }),
      () => settle({ status: 'error' }),
    )
  }
  publish()
}

/** While the video export renders, the names stay those it started with; what arrives meanwhile shows afterwards (as `holdRegion`). */
export function holdSkylines(hold: boolean): void {
  held = hold
  if (wanted.length > 0 || useSkylineStore.getState().status !== 'idle') publish()
}

/** Why names are missing (status 'error'). */
export const skylineError = (): string => t('landmarks.store.skylineFailed')
