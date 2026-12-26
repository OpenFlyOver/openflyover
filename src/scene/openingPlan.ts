/**
 * Makes what « Début du film » plays (`openingStore`): the skyline the title rises behind, and the flat map of the place.
 * Made once from the project alone, never from the tiles the view has loaded so far: the export finds what the preview showed.
 */
import { MathUtils, Vector3 } from 'three'
import type { HeightGrid, LocalFrame, LonLatBounds, TerrainSource } from '../core/types'
import { filmClockFor } from '../film/clock'
import type { CameraView } from '../flyover/camera'
import { overviewView } from '../flyover/filmCamera'
import type { HeightSampler } from '../flyover/flights'
import { FLAT_LIFT_M, TAN_HALF_FOV, type HorizonPlan, type MapPlan } from '../flyover/openingStyle'
import type { TrackPath } from '../flyover/path'
import { filmTrackOf } from '../flyover/sequence'
import { appliedSmoothingM, smoothedTrackPath } from '../flyover/smooth'
import { COUNTRY_OUTLINES } from '../geo/countryOutlines'
import { createLocalFrame } from '../geo/ellipsoid'
import { expandBounds } from '../geo/lonLat'
import { lonLatToTileUV, tileAt, tileKeyString, tileXToLon, tileYToLat, tilesForBounds } from '../geo/mercator'
import { insideOutline } from '../geo/outlines'
import { useAppStore } from '../state/store'
import { sampleGrid } from '../terrain/dem'
import { createGridLoader, elevationZoom } from '../terrain/elevation'
import { isNoDataError, sessionTileFetcher } from '../terrain/fetch'
import { buildTileUrl, getImagerySource, getTerrainSource } from '../terrain/sources'
import { filmViewAt } from './filmView'
import { SPREAD_GRID, useOpeningStore, type MapSheet, type OpeningState } from './openingStore'
import { getFilmSource } from './usePacing'

const { DEG2RAD: DEG } = MathUtils

// ---------------------------------------------------------------------------
// 'horizon': the crest
// ---------------------------------------------------------------------------

/** Widest the title may be, and how far under the middle of the frame the crest is (shares of the frame, landscape then portrait). */
export const TITLE_WIDTH = [0.66, 0.86] as const
const CREST_BELOW = [0.24, 0.14] as const
export const isPortrait = (aspect: number): 0 | 1 => (aspect < 1 ? 1 : 0)

/** How far a crest is looked for (metres). */
const SIGHT_M = 24_000
/** Lines of sight across the width of the title. */
const COLUMNS = 14
/** A crest lower than this above the horizon (degrees) reads as a plain: the title would stand on a flat line. */
const LOWEST_CREST_DEG = 0.8

/**
 * The view of the title: among cameras behind the start (headings around the flight's, distances, heights), the one that
 * sees the most even crest across the width of the title, a few kilometres away, a little above the horizon, with the least
 * turn to the flight. Null: no crest is high enough.
 */
export function findCrest(
  flight: CameraView,
  start: Vector3,
  frame: LocalFrame,
  sample: HeightSampler,
  exaggeration: number,
  aspect: number,
): HorizonPlan | null {
  const portrait = isPortrait(aspect)
  const toFlight = flight.target.clone().sub(flight.position)
  const ahead = Math.atan2(toFlight.x, -toFlight.z)
  const halfWidth = Math.atan(TAN_HALF_FOV * aspect * TITLE_WIDTH[portrait])
  const distances: number[] = []
  for (let d = 250; d < SIGHT_M; d *= 1.07) distances.push(d)
  const p = new Vector3()
  /** height of the ground at (x, z) of the local frame, NaN where it is not known */
  const groundY = (x: number, z: number) => {
    const at = frame.toLonLat(p.set(x, 0, z))
    const ground = sample(at.lon, at.lat)
    return ground === undefined ? NaN : frame.toLocal(at.lon, at.lat, ground * exaggeration, p).y
  }
  let best: { score: number; eye: Vector3; heading: number; low: number; high: number; far: number } | null = null
  for (let turn = -60; turn <= 60; turn += 10) {
    const heading = ahead + turn * DEG
    for (const backM of [500, 1200, 2500]) {
      const x = start.x - Math.sin(heading) * backM
      const z = start.z + Math.cos(heading) * backM
      const under = groundY(x, z)
      if (Number.isNaN(under)) continue
      // the ground along every line of sight, read once for all the heights of the camera
      const profiles = Array.from({ length: COLUMNS + 1 }, (_, i) => {
        const side = heading + (i / COLUMNS - 0.5) * 2 * halfWidth
        return distances.map((d) => groundY(x + Math.sin(side) * d, z - Math.cos(side) * d))
      })
      for (const upM of [250, 500, 900, 1400]) {
        const y = under + upM
        // the start is in the picture: the camera is over it
        if (y < start.y + 150) continue
        let low = Infinity
        let high = -Infinity
        let near = Infinity
        let far = 0
        for (const profile of profiles) {
          let slope = -Infinity
          let crestM = 0
          profile.forEach((ground, i) => {
            const s = (ground - y) / distances[i]
            if (!(s > slope)) return
            slope = s
            crestM = distances[i]
          })
          const angle = Math.atan(slope)
          low = Math.min(low, angle)
          high = Math.max(high, angle)
          near = Math.min(near, crestM)
          far = Math.max(far, crestM)
        }
        const top = high / DEG
        if (!(top >= LOWEST_CREST_DEG)) continue
        // the lower the better: an even crest, near the flight's heading, 2 to 12 degrees up, 1.5 to 12 km away, seen from low
        const score =
          ((high - low) / DEG) * 0.7 +
          Math.abs(turn) * 0.12 +
          Math.max(0, top - 12) +
          Math.max(0, 2 - top) +
          Math.max(0, 1500 - near) / 200 +
          Math.max(0, far - 12_000) / 1200 +
          upM / 1500
        if (!best || score < best.score) best = { score, eye: new Vector3(x, y, z), heading, low, high, far }
      }
    }
  }
  if (!best) return null
  const { eye, heading, low, high, far } = best
  const pitch = high + Math.atan(CREST_BELOW[portrait] * TAN_HALF_FOV)
  const forward = new Vector3(Math.sin(heading) * Math.cos(pitch), Math.sin(pitch), -Math.cos(heading) * Math.cos(pitch))
  // just behind the farthest crest under the title, so all of them hide it
  const distanceM = far * 1.08
  return {
    view: { position: eye, target: eye.clone().addScaledVector(forward, 3000) },
    aspect,
    crest: new Vector3(eye.x + Math.sin(heading) * distanceM, eye.y + Math.tan(high) * distanceM, eye.z - Math.cos(heading) * distanceM),
    distanceM,
    headingRad: heading,
    dipM: (Math.tan(high) - Math.tan(low)) * distanceM,
  }
}

const MAX_LINES = 3

/** `text` cut into 1 to 3 balanced lines, those that let it be the largest in lines `maxWidth` wide and one unit of `measure` high. */
export function titleLines(text: string, maxWidth: number, measure: (line: string) => number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  let best = { lines: [words.join(' ')], score: 0 }
  const tryCuts = (cuts: number[]) => {
    const lines = [0, ...cuts].map((from, i) => words.slice(from, cuts[i]).join(' '))
    // a line does not end on a small word (« et », « de »)
    const small = cuts.filter((cut) => words[cut - 1].length <= 3).length
    const score = Math.min(1, maxWidth / Math.max(...lines.map(measure))) * (1 - 0.2 * cuts.length) * 0.8 ** small
    if (score > best.score) best = { lines, score }
    if (lines.length < MAX_LINES) for (let i = (cuts[cuts.length - 1] ?? 0) + 1; i < words.length; i++) tryCuts([...cuts, i])
  }
  tryCuts([])
  return best.lines
}

/** Heights around `start`, from the tiles of the terrain two zooms wider than its detail (about 50 m a pixel, enough for a crest kilometres away). */
async function groundAround(start: { lon: number; lat: number }, source: TerrainSource): Promise<HeightSampler> {
  const z = Math.max(source.minZoom, elevationZoom(source) - 2)
  const load = createGridLoader(source, sessionTileFetcher())
  const grids = new Map<string, HeightGrid | null>()
  const around: LonLatBounds = expandBounds({ west: start.lon, east: start.lon, south: start.lat, north: start.lat }, SIGHT_M)
  await Promise.all(tilesForBounds(around, z).map(async (key) => grids.set(tileKeyString(key), await load(key))))
  return (lon, lat) => {
    // the view has no terrain much farther: a crest there would not be drawn
    if (lon < around.west || lon > around.east || lat < around.south || lat > around.north) return undefined
    const key = tileAt({ lon, lat }, z)
    const grid = grids.get(tileKeyString(key))
    if (!grid) return undefined
    const { u, v } = lonLatToTileUV(key, lon, lat)
    const height = sampleGrid(grid, u, v)
    return Number.isNaN(height) ? undefined : height
  }
}

// ---------------------------------------------------------------------------
// 'relief': the map
// ---------------------------------------------------------------------------

/** The map of the opening: it covers France, borders included. */
const MAP_SOURCE_ID = 'ign-plan'
/** Share of the frame the track fills on the map, and the smallest half height it shows (metres). */
const MAP_FILL = 0.72
const MAP_MIN_HALF_M = 700
/** Height of the frame the map is drawn for (pixels): its names keep a readable size at any export size. */
const MAP_FRAME_PX = 900
/** The sheet goes a little past the frame: the camera moves before the photo has replaced it. */
const SHEET_MARGIN = 1.15

/** The whole track lies where the map of the opening has its detail. */
export function mapCovers(path: TrackPath): boolean {
  const outline = COUNTRY_OUTLINES[MAP_SOURCE_ID]
  const step = Math.max(1, Math.floor(path.count / 200))
  for (let i = 0; i < path.count; i += step) if (!insideOutline({ lon: path.lon[i], lat: path.lat[i] }, outline)) return false
  return insideOutline({ lon: path.lon[path.count - 1], lat: path.lat[path.count - 1] }, outline)
}

/** Distance from which the track, seen from above `centre` with `heading` up, fills MAP_FILL of a frame of `aspect`. */
function mapDistanceM(path: TrackPath, frame: LocalFrame, centre: Vector3, heading: number, aspect: number): number {
  const p = new Vector3()
  let across = 0
  let along = 0
  for (let i = 0; i < path.count; i++) {
    frame.toLocal(path.lon[i], path.lat[i], 0, p).sub(centre)
    across = Math.max(across, Math.abs(p.x * Math.cos(heading) + p.z * Math.sin(heading)))
    along = Math.max(along, Math.abs(p.x * Math.sin(heading) - p.z * Math.cos(heading)))
  }
  return Math.max(along, across / aspect, MAP_MIN_HALF_M) / (TAN_HALF_FOV * MAP_FILL)
}

function planMap(path: TrackPath, flight: CameraView, frame: LocalFrame, exaggeration: number, aspect: number): MapPlan {
  // no height sampler: the recorded elevations give the same plan whatever terrain is loaded
  const overview = overviewView(path, frame, null, exaggeration, aspect, flight)
  const target = overview.target
  const distanceM = mapDistanceM(path, frame, target, 0, aspect)
  // not quite straight down: the view keeps a heading (north up)
  const pitch = 89.8 * DEG
  const toFlight = flight.target.clone().sub(flight.position)
  const halfway = Math.atan2(toFlight.x, -toFlight.z) / 2
  return {
    view: { target, position: target.clone().add(new Vector3(0, Math.sin(pitch), Math.cos(pitch)).multiplyScalar(distanceM)) },
    via: { target, position: overview.position },
    stepBack: Math.max(0, mapDistanceM(path, frame, target, halfway, aspect) / distanceM - 1),
  }
}

/** The tiles of the map under `plan`, drawn in one picture. A tile the source does not have leaves the photo. */
async function drawSheet(path: TrackPath, plan: MapPlan, frame: LocalFrame, aspect: number): Promise<MapSheet> {
  const source = getImagerySource(MAP_SOURCE_ID)
  const { target, position } = plan.view
  const halfH = (position.y - target.y) * TAN_HALF_FOV * SHEET_MARGIN
  const halfW = halfH * aspect
  const nw = frame.toLonLat(new Vector3(target.x - halfW, 0, target.z - halfH))
  const se = frame.toLonLat(new Vector3(target.x + halfW, 0, target.z + halfH))
  // the zoom whose pixels are the nearest to those of the frame
  const pixels = (MAP_FRAME_PX * SHEET_MARGIN * aspect * 360) / (se.lon - nw.lon)
  const z = MathUtils.clamp(Math.round(Math.log2(pixels / source.tileSize)), source.minZoom, source.maxZoom)
  const tiles = tilesForBounds({ west: nw.lon, north: nw.lat, east: se.lon, south: se.lat }, z)
  const first = tiles[0]
  const last = tiles[tiles.length - 1]
  const picture = new OffscreenCanvas((last.x - first.x + 1) * source.tileSize, (last.y - first.y + 1) * source.tileSize)
  const ctx = picture.getContext('2d')
  if (!ctx) throw new Error('no 2D canvas')
  const fetcher = sessionTileFetcher()
  await Promise.all(
    tiles.map(async (key) => {
      try {
        ctx.drawImage(await fetcher.fetchBitmap(buildTileUrl(source, key)), (key.x - first.x) * source.tileSize, (key.y - first.y) * source.tileSize)
      } catch (error) {
        if (!isNoDataError(error)) throw error
      }
    }),
  )
  const topLeft = frame.toLocal(tileXToLon(first.x, z), tileYToLat(first.y, z), 0)
  const bottomRight = frame.toLocal(tileXToLon(last.x + 1, z), tileYToLat(last.y + 1, z), 0)
  const sheet = { west: topLeft.x, north: topLeft.z, east: bottomRight.x, south: bottomRight.z }
  return { picture, ...sheet, y: target.y + FLAT_LIFT_M.map, spread: distanceGrid(path, frame, sheet) }
}

/** Distance to the track over the sheet (`MapSheet.spread`): the photo spreads from the track. */
function distanceGrid(path: TrackPath, frame: LocalFrame, { west, north, east, south }: Pick<MapSheet, 'west' | 'north' | 'east' | 'south'>): Uint8Array {
  const points: Vector3[] = []
  for (let i = 0; i < path.count; i += Math.max(1, Math.floor(path.count / 300))) points.push(frame.toLocal(path.lon[i], path.lat[i], 0))
  const farM = Math.max(east - west, south - north) / 2
  const grid = new Uint8Array(SPREAD_GRID * SPREAD_GRID)
  for (let j = 0; j < SPREAD_GRID; j++) {
    const z = north + ((j + 0.5) / SPREAD_GRID) * (south - north)
    for (let i = 0; i < SPREAD_GRID; i++) {
      const x = west + ((i + 0.5) / SPREAD_GRID) * (east - west)
      let nearest = Infinity
      for (const p of points) nearest = Math.min(nearest, (p.x - x) ** 2 + (p.z - z) ** 2)
      grid[j * SPREAD_GRID + i] = Math.min(255, (Math.sqrt(nearest) / farM) * 255)
    }
  }
  return grid
}

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

/** What an opening is made from: the path, its place, and the view the flight starts from. */
function filmStart(aspect: number) {
  const { tracks, settings, frameOrigin } = useAppStore.getState()
  const track = filmTrackOf(tracks, settings.race)
  if (!track || !frameOrigin) return null
  const path = smoothedTrackPath(track, appliedSmoothingM({ tracks, settings }))
  if (path.count === 0) return null
  const frame = createLocalFrame(frameOrigin.lon, frameOrigin.lat)
  const clock = filmClockFor(getFilmSource())
  const flight = filmViewAt(path, clock, 0, clock.openingS, frame, null, aspect)
  return { track, path, frame, flight, exaggeration: settings.exaggeration, terrainSourceId: settings.terrainSourceId }
}

type Start = NonNullable<ReturnType<typeof filmStart>>
type Made<S extends keyof OpeningState> = Promise<Omit<OpeningState[S], 'key'>>

async function makeHorizon({ path, frame, flight, exaggeration, terrainSourceId }: Start, aspect: number): Made<'horizon'> {
  const at = { lon: path.lon[0], lat: path.lat[0] }
  const sample = await groundAround(at, getTerrainSource(terrainSourceId))
  const ground = sample(at.lon, at.lat)
  const start = ground === undefined ? flight.marker : frame.toLocal(at.lon, at.lat, ground * exaggeration)
  const plan = findCrest(flight, start, frame, sample, exaggeration, aspect)
  return { plan, obstacle: plan ? null : 'flat' }
}

async function makeRelief({ path, frame, flight, exaggeration }: Start, aspect: number): Made<'relief'> {
  if (!mapCovers(path)) return { plan: null, obstacle: 'abroad' }
  const plan = planMap(path, flight, frame, exaggeration, aspect)
  return { plan: { ...plan, sheet: await drawSheet(path, plan, frame, aspect) }, obstacle: null }
}

/** What is being made or was made last, by style. */
const latest: { [S in keyof OpeningState]?: { key: string; done: Promise<void> } } = {}

/** Makes `style` for a frame of `aspect` (width / height), or finds out why it cannot be played; nothing to do when it is made already. */
export function prepareOpening(style: keyof OpeningState, aspect: number): Promise<void> {
  const start = filmStart(aspect)
  if (!start) return Promise.resolve()
  const { track, path, frame, flight, exaggeration, terrainSourceId } = start
  const toFlight = flight.target.clone().sub(flight.position)
  // the heading of the flight to 10 degrees: a setting that hardly turns the camera does not start the search again
  const heading = Math.round(Math.atan2(toFlight.x, -toFlight.z) / DEG / 10)
  // one decimal of the aspect tells the formats apart, not a preview that is a pixel narrower
  const key = [track.id, path.lengthM, path.lon[0], path.lat[0], frame.origin.lon, exaggeration, terrainSourceId, heading, aspect.toFixed(1)].join('|')
  const current = latest[style]
  if (current?.key === key) return current.done
  const publish = (made: Awaited<Made<keyof OpeningState>>) => {
    if (latest[style]?.key === key) useOpeningStore.setState({ [style]: { key, ...made } })
  }
  const done = (style === 'horizon' ? makeHorizon(start, aspect) : makeRelief(start, aspect)).then(publish, () => {
    publish({ plan: null, obstacle: 'failed' })
    // asked again, it is tried again
    if (latest[style]?.key === key) delete latest[style]
  })
  latest[style] = { key, done }
  useOpeningStore.setState({ [style]: { key, plan: null, obstacle: null } })
  return done
}

/** Forgets the map, a large picture, with the opening that showed it; that the track is abroad stays known for the panel. */
export function releaseMap(): void {
  if (useOpeningStore.getState().relief.obstacle === 'abroad') return
  delete latest.relief
  useOpeningStore.setState({ relief: { key: '', plan: null, obstacle: null } })
}

/** Finds out whether the two styles can be played, for the panel that offers them (the map itself is not loaded for that). */
export async function checkOpenings(aspect: number): Promise<void> {
  const start = filmStart(aspect)
  // the map is not made for the panel, unless another track, abroad, was the last one looked at
  if (start && (!mapCovers(start.path) || useOpeningStore.getState().relief.obstacle === 'abroad')) void prepareOpening('relief', aspect)
  await prepareOpening('horizon', aspect)
}
