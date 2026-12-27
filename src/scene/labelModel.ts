/**
 * Label model shared by every source of 3D labels on the relief (climbs, GPX waypoints, points of interest placed
 * by hand, external sources registered in `labelSources.ts`), and the pure screen-space rules used by `Labels.tsx`.
 *
 * No React, no renderer: everything here is unit-tested.
 */
import { inRange, withDefaults } from '../core/guards'
import { smoothstep } from '../core/math'
import type { LonLat, Track } from '../core/types'
import type { MediaTable } from '../film/media'
import type { Film, FilmMedia, FilmPoi, PoiIcon } from '../film/model'
import type { Climb } from '../flyover/climbs'
import { samplePath, trackPathOf } from '../flyover/path'
import { haversineM } from '../geo/lonLat'
import { landmarkText } from '../osm/landmarks'
import { planarDistanceM } from '../osm/overpass'
import { SAME_SUMMIT_M, type SkylineStop, type Summit } from '../osm/skyline'
import { formatNumber } from '../ui/format'
import type { Boundary } from '../osm/boundaries'
import { t } from '../i18n'

/**
 * 'poi': a point of interest placed by hand (drawn with a pin instead of the stripe); 'km': a kilometre marker;
 * 'endpoint': the start or the finish of a track (drawn with its pictogram too).
 */
export type LandmarkKind = 'climb' | 'waypoint' | 'peak' | 'pass' | 'hut' | 'water' | 'place' | 'other' | 'poi' | 'km' | 'endpoint'

/** Importance of a label, as on a paper map: a city, a village, a hamlet (`landmarkSize`, osm/landmarks.ts). */
export type LabelSize = 'large' | 'normal' | 'small'

/** Size of the panel and text of a label by importance, before the common size (`settings.labels.size`). */
export const LABEL_SIZE_FACTORS: Readonly<Record<LabelSize, number>> = { large: 1.35, normal: 1, small: 0.85 }

export interface LandmarkLabel {
  /** unique across every source (prefix it with the source id) */
  id: string
  lon: number
  lat: number
  /** recorded elevation (metres), used until the terrain under the label is loaded */
  ele?: number
  text: string
  kind: LandmarkKind
  /** when labels collide on screen, the highest priority is shown */
  priority: number
  /** importance of a landmark; absent = 'normal' */
  size?: LabelSize
  /** pictogram of a point of interest (kind 'poi') */
  icon?: PoiIcon
  /** distance along the film track (metres) where the marker reaches it: hidden before (`revealFade`), a record of the outing */
  revealAtM?: number
  /** « Toujours »: on screen whenever its anchor is in range, in front of the relief and of every label that is not « Toujours » */
  always?: boolean
  /** the 'sommet' stop a distant summit is named for: shown during the look around of this stop alone (osm/skyline.ts) */
  skylineOf?: string
}

/**
 * Accent of each kind (stripe on the label panel and anchor dot), from the « Carte alpine » tokens of
 * src/ui/theme.css that read on the ink panel.
 */
export const LABEL_KIND_ACCENTS: Readonly<Record<LandmarkKind, string>> = {
  climb: '#FF8A5C', // --color-accent-light
  pass: '#FF8A5C', // --color-accent-light
  peak: '#FFFFFF', // --color-white
  waypoint: '#A9CCD9', // --color-glacier
  water: '#A9CCD9', // --color-glacier
  hut: '#EAE4D6', // --color-card
  place: '#D6CDBB', // --color-line
  other: '#D6CDBB', // --color-line
  poi: '#FF8A5C', // --color-accent-light
  km: '#EAE4D6', // --color-card
  endpoint: '#FFFFFF', // --color-white
}
export const LABEL_PANEL_COLOR = '#1C2A33' // --color-ink

/** Priority of waypoint labels. */
export const WAYPOINT_PRIORITY = 50
/** Start and finish come above the waypoints, below the points of interest. */
export const ENDPOINT_PRIORITY = 150
/** Without its text, the flag alone gives way to every label that names something (the landmarks start at 0). */
export const BARE_ENDPOINT_PRIORITY = -1
/** Closer than this (metres), the start and the finish are one label: a loop. */
export const LOOP_GAP_M = 100
/** Kilometre markers give way to every named label. */
export const KM_PRIORITY = 20
/** Spacing of the kilometre markers (km) the user can pick; 0 = none. */
export const KM_MARKER_STEPS = [0, 1, 2, 5, 10, 20, 25, 50, 100] as const
/** Points of interest placed by hand come above every other label: the user named them. */
export const POI_PRIORITY = 200
/** « Montée 2 · cat. 3 · 1 653 m » (no category below catégorie 4); `index` starts at 0. */
export function climbLabelText(climb: Climb, index: number): string {
  const parts = [t('scene.label.climb', { n: index + 1 })]
  if (climb.category) parts.push(climb.category === 'HC' ? 'HC' : t('scene.label.category', { category: climb.category }))
  parts.push(`${formatNumber(climb.topEleM)} m`)
  return parts.join(' · ')
}

/** A marker every `stepKm` along `track` (« 5 km », « 10 km »…), none at the start; same distances as the counters. */
export function kmLabels(track: Track, stepKm: number): LandmarkLabel[] {
  if (!(stepKm > 0)) return []
  const path = trackPathOf(track)
  const out: LandmarkLabel[] = []
  for (let km = stepKm; km * 1000 <= path.lengthM; km += stepKm) {
    const at = samplePath(path, km * 1000)
    out.push({ id: `km:${track.id}:${km}`, lon: at.lon, lat: at.lat, ele: at.ele, text: `${km} km`, kind: 'km', priority: KM_PRIORITY })
  }
  return out
}

/**
 * A flag pin at both ends of `track`, one for a loop; with `withText`, « Départ », « Arrivée » or « Départ et arrivée »
 * beside the flag, otherwise the pin alone (empty text).
 */
export function endpointLabels(track: Track, withText = true): LandmarkLabel[] {
  const path = trackPathOf(track)
  if (path.count === 0) return []
  const start = samplePath(path, 0)
  const end = samplePath(path, path.lengthM)
  const label = (id: string, at: typeof start, text: string): LandmarkLabel => ({
    id: `endpoint:${track.id}:${id}`,
    lon: at.lon,
    lat: at.lat,
    ele: at.ele,
    text: withText ? text : '',
    kind: 'endpoint',
    priority: withText ? ENDPOINT_PRIORITY : BARE_ENDPOINT_PRIORITY,
    icon: 'drapeau',
  })
  if (haversineM(start, end) < LOOP_GAP_M) return [label('loop', start, t('scene.label.loop'))]
  return [label('start', start, t('scene.label.start')), label('finish', end, t('scene.label.finish'))]
}

/** « Étiquettes dans la vue » (`settings.labels`): waypoints on, the rest off, size ×1, range 70 km (`LABEL_FADE_END_M`). */
export const DEFAULT_LABELS = { waypoints: true, kmStep: 0, endpoints: false, photos: false, photoPins: true, size: 1, rangeKm: 70 }

/** Label size of a new project on a phone, whose small preview makes ×1 labels hard to read. */
export const PHONE_LABEL_SIZE = 1.58

/** A new project starts with larger labels on a phone; an older project without a size keeps ×1 (`withLabelDefaults`). */
export function defaultLabelSize(phone: boolean): number {
  return phone ? PHONE_LABEL_SIZE : DEFAULT_LABELS.size
}

/** Labels settings of an older project: the fields added since take their default. */
export const withLabelDefaults = withDefaults(DEFAULT_LABELS)

/**
 * Labels settings read from a saved project: as `withLabelDefaults`, except that a project saved before « Photos sur le
 * terrain » keeps its film as it was (the pins off); a new project has them on.
 */
export function upgradeLabelSettings(raw: unknown): unknown {
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw) && !('photoPins' in raw)) return withLabelDefaults({ ...raw, photoPins: false })
  return withLabelDefaults(raw)
}

/** Value checks of the labels settings (shape already checked). */
export function isValidLabelSettings(v: { kmStep: number; size: number; rangeKm: number }): boolean {
  return (KM_MARKER_STEPS as readonly number[]).includes(v.kmStep) && inRange(v.size, LABEL_SIZE_RANGE) && inRange(v.rangeKm, LABEL_RANGE_KM)
}

/** One label per GPX waypoint of every track. */
export function waypointLabels(tracks: readonly Track[]): LandmarkLabel[] {
  const out: LandmarkLabel[] = []
  for (const track of tracks) {
    track.waypoints?.forEach((w, i) => {
      const label: LandmarkLabel = {
        id: `wpt:${track.id}:${i}`,
        lon: w.lon,
        lat: w.lat,
        text: w.name,
        kind: 'waypoint',
        priority: WAYPOINT_PRIORITY,
      }
      if (w.ele !== undefined) label.ele = w.ele
      out.push(label)
    })
  }
  return out
}

/** Photos of the film pinned where they were taken (EXIF GPS), just below the points of interest. */
export const PHOTO_PRIORITY = 190

/** One pin per photo of the film whose file gives its position: its caption, else « Photo ». */
export function photoLabels(media: readonly FilmMedia[], table: MediaTable): LandmarkLabel[] {
  return media.flatMap((item) => {
    const asset = table[item.src]
    if (item.kind !== 'image' || asset?.lon === undefined || asset.lat === undefined) return []
    const text = item.caption?.trim() || t('film.snap.photo')
    return [{ id: `photo:${item.id}`, lon: asset.lon, lat: asset.lat, text, kind: 'poi', priority: PHOTO_PRIORITY, icon: 'photo' } satisfies LandmarkLabel]
  })
}

/** One label per point of interest placed by hand, except those whose name is blank. */
export function poiLabels(pois: readonly FilmPoi[]): LandmarkLabel[] {
  return pois
    .filter((poi) => poi.name.trim() !== '')
    .map((poi) => ({ id: `poi:${poi.id}`, lon: poi.lon, lat: poi.lat, text: poi.name.trim(), kind: 'poi', priority: POI_PRIORITY, icon: poi.icon }))
}

/** Priority of the boundary names: above the waypoints, below the start and the finish. */
export const BOUNDARY_PRIORITY = 120
/** Boundaries often share a stretch (a country, its region and its department): their names keep this distance (metres). */
const BOUNDARY_LABEL_GAP_M = 2000

/** The name of each boundary at its point nearest to `middle` (the middle of the tracks), away from the names already placed. */
export function boundaryLabels(boundaries: readonly Boundary[], middle: LonLat): LandmarkLabel[] {
  const placed: LandmarkLabel[] = []
  for (const { id, name, lines } of boundaries) {
    if (name.trim() === '') continue
    const points = lines.flat().map(([lon, lat]) => ({ lon, lat }))
    const free = points.filter((p) => placed.every((label) => haversineM(p, label) > BOUNDARY_LABEL_GAP_M))
    const candidates = free.length > 0 ? free : points
    if (candidates.length === 0) continue
    const at = candidates.reduce((best, p) => (haversineM(p, middle) < haversineM(best, middle) ? p : best))
    placed.push({ id: `boundary:${id}`, ...at, text: name.trim(), kind: 'place', priority: BOUNDARY_PRIORITY })
  }
  return placed
}

/**
 * The stops of `film` along `track` whose distant summits are named (osm/skyline.ts): those with the 'sommet' camera, none
 * while « Repères » is off, with the free camera (a stop does not move it) or with the generated stops (never of that camera).
 */
export function skylineStops(
  film: Pick<Film, 'stops' | 'autoStops'>,
  track: Track | undefined,
  { landmarks, camera }: { landmarks: { enabled: boolean }; camera: { style: string } },
): SkylineStop[] {
  if (!track || film.autoStops || !landmarks.enabled || camera.style === 'free') return []
  return film.stops
    .filter((stop) => stop.camera === 'sommet')
    .map(({ id, atM }) => {
      const { lon, lat, ele = 0 } = samplePath(trackPathOf(track), atM)
      return { id, lon, lat, ele }
    })
}

/** Priority of the most important distant summit, among the nearby ones; the others follow, down to the villages (`landmarkPriority`). */
const SKYLINE_PRIORITY = 36

/**
 * The labels of the distant summits of each stop (`skylineOf`), but those that `labels` name already (the flight's) and those
 * the user hid (« Jamais »).
 */
export function skylineLabels(
  byStop: Readonly<Record<string, readonly Summit[]>>,
  labels: readonly LandmarkLabel[],
  hiddenIds: readonly string[],
): LandmarkLabel[] {
  const named = labels.filter((l) => l.kind === 'peak')
  return Object.entries(byStop).flatMap(([stopId, summits]) =>
    summits
      .map((s, i): LandmarkLabel => ({
        id: `skyline:${stopId}:${s.id}`,
        lon: s.lon,
        lat: s.lat,
        ele: s.ele,
        text: landmarkText('peak', s.name, s.ele),
        kind: 'peak',
        priority: SKYLINE_PRIORITY * (1 - i / summits.length),
        skylineOf: stopId,
      }))
      .filter((_, i) => !hiddenIds.includes(summits[i].id) && !named.some((l) => planarDistanceM(l, summits[i]) < SAME_SUMMIT_M)),
  )
}

// ---------------------------------------------------------------------------
// Screen-space rules
// ---------------------------------------------------------------------------

/** Labels are fully opaque up to this camera distance (metres)… */
export const LABEL_FADE_START_M = 35_000
/** …and gone beyond this one (the default « Portée »: half of it fully opaque, see `distanceFade`). */
export const LABEL_FADE_END_M = 70_000
/** Common size (multiplier) and range (km, where they are gone) of every label, « Étiquettes dans la vue ». */
export const LABEL_SIZE_RANGE = { min: 0.6, max: 3, step: 0.02 } as const
export const LABEL_RANGE_KM = { min: 10, max: 150, step: 1 } as const

/**
 * A tall frame is watched on a phone, where labels sized on its short side are too small to read: they grow with
 * the frame's shape, ×1.5 in 9:16, ×1.17 in 4:5, not at all in a square or landscape frame. The preview frame has
 * the film's shape, so it shows them as the film will.
 */
export function portraitLabelBoost(width: number, height: number): number {
  return height > width && width > 0 ? (height / width) ** 0.7 : 1
}

/** Opacity factor of a label at `distanceM` from the camera: opaque up to half of `endM`, gone beyond it. */
export function distanceFade(distanceM: number, endM = LABEL_FADE_END_M): number {
  return 1 - smoothstep(endM / 2, endM, distanceM)
}

/** A label with a `revealAtM` fades in over the last metres the marker covers before it. */
export const REVEAL_LEAD_M = 300

/**
 * Opacity factor of a label the marker reaches at `revealAtM` (metres along the film track) when it is at `progressM`:
 * gone until `REVEAL_LEAD_M` before, whole from there on. A function of the progress alone, as the other factors.
 */
export function revealFade(progressM: number, revealAtM: number): number {
  return smoothstep(revealAtM - REVEAL_LEAD_M, revealAtM, progressM)
}

/**
 * Opacity factor from the smallest clearance (metres) of the line of sight above the relief: what the relief hides is
 * not drawn at all (0), the rest fully (1), never half-transparent. Unknown terrain (Infinity, NaN) hides nothing.
 */
export function occlusionFade(clearanceM: number): number {
  return clearanceM < 0 ? 0 : 1
}

/**
 * Sprite scale (sizeAttenuation off) that makes `px` CSS pixels on screen: three draws such a sprite
 * `scale × projection[5] × viewportHeight / 2` pixels tall (and wide, per unit of scale).
 */
export function spriteScaleForPixels(px: number, viewportHeightPx: number, projectionYY: number): number {
  return (2 * px) / (viewportHeightPx * projectionYY)
}

type Vec = { x: number; y: number; z: number }

/** Clearance of a point above the relief (metres), undefined where the terrain is unknown. */
export type ClearanceAt = (x: number, y: number, z: number) => number | undefined

/** Samples along the line of sight, and how close to the label (metres) the relief is ignored. */
export const LINE_OF_SIGHT_SAMPLES = 24
export const LINE_OF_SIGHT_SKIP_END_M = 150
/**
 * The same towards a summit tens of kilometres away: more samples, denser towards the camera, since the slope next to the
 * eyes hides as much as a far crest. Computed once while the eyes stay there.
 */
export const SKYLINE_SAMPLES = 96
export const SKYLINE_SPREAD = 2
/**
 * The lowest dips of the sampled line closer than LINE_OF_SIGHT_REFINE_BAND_M to the relief (at most
 * LINE_OF_SIGHT_REFINED_DIPS of them) are searched between their two neighbouring samples (golden section,
 * LINE_OF_SIGHT_REFINE_STEPS evaluations): the clearance is then the crest's, not the nearest sample's, so it does not
 * wobble as the samples slide over a ridge and an all-or-nothing cut at 0 does not flicker.
 */
export const LINE_OF_SIGHT_REFINE_BAND_M = 60
export const LINE_OF_SIGHT_REFINED_DIPS = 2
export const LINE_OF_SIGHT_REFINE_STEPS = 8

const GOLDEN = (Math.sqrt(5) - 1) / 2

/** Scratch of `lineOfSightClearance`, called for each label on each frame: its first `samples + 1` values, written before they are read. */
let sightValues = new Float64Array(LINE_OF_SIGHT_SAMPLES + 1)

/**
 * Smallest clearance above the relief of the segment camera → anchor (Infinity when nothing is known),
 * ignoring the last `LINE_OF_SIGHT_SKIP_END_M` so the slope under the label does not hide it. `samples` points,
 * evenly spaced (denser towards the camera with a `spread` above 1), then the dips near the relief refined (LINE_OF_SIGHT_REFINE_BAND_M). A function of the two points alone.
 */
export function lineOfSightClearance(
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  clearanceAt: ClearanceAt,
  samples = LINE_OF_SIGHT_SAMPLES,
  spread = 1,
): number {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const dz = to.z - from.z
  const length = Math.hypot(dx, dy, dz)
  if (length === 0) return Infinity
  const tMax = 1 - Math.min(0.5, LINE_OF_SIGHT_SKIP_END_M / length)
  const tOf = (i: number) => (i / samples) ** spread * tMax
  const at = (t: number) => clearanceAt(from.x + dx * t, from.y + dy * t, from.z + dz * t) ?? Infinity
  // values[0] stands for the camera end: a bracket edge only, never a dip
  if (sightValues.length < samples + 1) sightValues = new Float64Array(samples + 1)
  const values = sightValues
  values[0] = Infinity
  let min = Infinity
  for (let i = 1; i <= samples; i++) {
    values[i] = at(tOf(i))
    min = Math.min(min, values[i])
  }
  if (!(min < LINE_OF_SIGHT_REFINE_BAND_M)) return min
  const dips: number[] = []
  for (let i = 1; i <= samples; i++) {
    if (values[i] < LINE_OF_SIGHT_REFINE_BAND_M && values[i] <= values[i - 1] && (i === samples || values[i] <= values[i + 1])) dips.push(i)
  }
  dips.sort((a, b) => values[a] - values[b])
  for (const i of dips.slice(0, LINE_OF_SIGHT_REFINED_DIPS)) {
    // golden-section search for the lowest point between the neighbouring samples
    let a = tOf(i - 1)
    let b = tOf(Math.min(samples, i + 1))
    let c = b - GOLDEN * (b - a)
    let d = a + GOLDEN * (b - a)
    let fc = at(c)
    let fd = at(d)
    for (let step = 2; step < LINE_OF_SIGHT_REFINE_STEPS; step++) {
      if (fc < fd) {
        b = d
        d = c
        fd = fc
        c = b - GOLDEN * (b - a)
        fc = at(c)
      } else {
        a = c
        c = d
        fc = fd
        d = a + GOLDEN * (b - a)
        fd = at(d)
      }
    }
    min = Math.min(min, fc, fd)
  }
  return min
}

/** Same clearance towards a distant summit (`SKYLINE_SAMPLES`). */
const skylineClearance = (from: Vec, to: Vec, clearanceAt: ClearanceAt) => lineOfSightClearance(from, to, clearanceAt, SKYLINE_SAMPLES, SKYLINE_SPREAD)

/**
 * Which of `summits` (scene points) the relief lets be seen from `eye`, the eyes of a 'sommet' stop: the rule the labels
 * follow during the look around, for the compass of the stop (ui/SummitDial.tsx).
 */
export function summitsInSight(eye: Vec, summits: readonly Vec[], clearanceAt: ClearanceAt): boolean[] {
  return summits.map((at) => sightClear(skylineClearance(eye, at, clearanceAt), Math.hypot(at.x - eye.x, at.y - eye.y, at.z - eye.z)))
}

/**
 * The lines of sight of the labels (or pins) kept from one frame to the next: `begin(stamp)` forgets them unless every
 * item of `stamp` (camera position, terrain, its version, exaggeration…) is the same as at the last frame, and
 * `clearance(i, …)` recomputes the one of anchor `i` only when the anchor moved. The same view gives the same answer
 * with or without it; it only spares the 24 or so relief samples per anchor when nothing moved (paused film, editing).
 */
export function createClearanceMemo() {
  let stamp: readonly unknown[] = []
  const anchors: number[] = []
  const values: number[] = []
  return {
    begin(next: readonly unknown[]): void {
      if (next.length === stamp.length && next.every((item, i) => item === stamp[i])) return
      stamp = next
      values.length = 0
    },
    clearance(i: number, from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }, clearanceAt: ClearanceAt, far = false): number {
      const known = values[i]
      if (known !== undefined && anchors[3 * i] === to.x && anchors[3 * i + 1] === to.y && anchors[3 * i + 2] === to.z) return known
      const value = far ? skylineClearance(from, to, clearanceAt) : lineOfSightClearance(from, to, clearanceAt)
      anchors[3 * i] = to.x
      anchors[3 * i + 1] = to.y
      anchors[3 * i + 2] = to.z
      values[i] = value
      return value
    },
  }
}

export interface ScreenRect {
  left: number
  top: number
  right: number
  bottom: number
}

/** A label up for a place on screen (`resolveOverlaps`). */
export interface OverlapCandidate {
  rect: ScreenRect
  priority: number
  /** already on screen: placed before every newcomer, whatever its priority, and needs no free gap around it */
  on?: boolean
  /** came in a moment ago (`isHeld`): placed before the other labels on screen, the time to read it */
  held?: boolean
  /** « Toujours » (`LandmarkLabel.always`): placed before every label that is not */
  always?: boolean
}

/**
 * Greedy de-cluttering: visit the candidates in order and keep each one whose rectangle does not intersect an already
 * kept one. The order: the « Toujours » ones, then the ones on screen (the held ones first), then the newcomers; inside
 * each group by decreasing priority, then the order given. A label on screen is thus never pushed out by one that asks
 * to come in: the priority decides who takes a free place, not who keeps it.
 * One that is not on screen yet needs `enterGapPx` of free space around it: two labels that touch do not take turns.
 * Returns one flag per candidate.
 */
export function resolveOverlaps(candidates: readonly OverlapCandidate[], enterGapPx = 0): boolean[] {
  const order = candidates
    .map((_, i) => i)
    .sort(
      (a, b) =>
        Number(candidates[b].always ?? false) - Number(candidates[a].always ?? false) ||
        Number(candidates[b].on ?? false) - Number(candidates[a].on ?? false) ||
        Number(candidates[b].held ?? false) - Number(candidates[a].held ?? false) ||
        candidates[b].priority - candidates[a].priority ||
        a - b,
    )
  const kept: ScreenRect[] = []
  const visible = new Array<boolean>(candidates.length).fill(false)
  for (const i of order) {
    const r = candidates[i].rect
    const gap = candidates[i].on ? 0 : enterGapPx
    if (kept.some((k) => r.left - gap < k.right && r.right + gap > k.left && r.top - gap < k.bottom && r.bottom + gap > k.top)) continue
    kept.push(r)
    visible[i] = true
  }
  return visible
}

// ---------------------------------------------------------------------------
// Stability in time
// ---------------------------------------------------------------------------
//
// While the film runs, a label comes in or goes out once, and slowly. Every duration is in film seconds, so a video
// export shows what the preview showed:
//  - a label fades in and out over LABEL_FADE_S instead of popping;
//  - one that has just come in keeps its place over its neighbours for LABEL_HOLD_S (the time to read it), and one that
//    has just gone out stays out for LABEL_REST_S (it never blinks);
//  - a label on screen keeps its place: a newcomer takes free space only, with a gap from its neighbours
//    (`resolveOverlaps`, LABEL_ENTER_GAP_PX), and comes in inside the frame, not as it leaves it (`entersFrame`);
//  - the relief needs a margin to hide a label on screen (`sightClear`).
// Without a step of the film (pause, seek, still image) nothing is remembered: the view alone decides (`labelStepS`).

/** Film seconds a label takes to fade in or out. */
export const LABEL_FADE_S = 0.35
/** Film seconds a label that has just come in keeps its place over its neighbours, whatever their priority. */
export const LABEL_HOLD_S = 2
/** Film seconds a label that has just gone out stays out. */
export const LABEL_REST_S = 1
/** A longer step of the film than this (a seek, a jump of the playhead) is not a step: the labels are set at once. */
export const LABEL_MAX_STEP_S = 0.5
/** Free space (CSS pixels, before the size of the labels) a label needs around it to come in. */
export const LABEL_ENTER_GAP_PX = 6
/** A newcomer comes in this far from the centre of the frame at most (1 = its edge); one on screen stays until `LABEL_LEAVE_FRAME`. */
export const LABEL_ENTER_FRAME = 0.9
/** Past this, the anchor of a label is too far outside the frame for any of its text to show. */
export const LABEL_LEAVE_FRAME = 1.2
/** Under this opacity (far away, or a record not reached yet) a label is not drawn: the `alphaTest` of its material. */
export const LABEL_DRAWN_OPACITY = 0.5
/** Margin of a line of sight: this share of the distance to the label, `SIGHT_MARGIN_MIN_M` at least. */
export const SIGHT_MARGIN_RATIO = 0.004
export const SIGHT_MARGIN_MIN_M = 5

/** What is remembered of a label from one frame of the film to the next. */
export interface LabelPresence {
  /** it has a place on screen (it may still be fading in) */
  on: boolean
  /** film seconds since `on` last changed, Infinity when nothing is remembered */
  sinceS: number
  /** 0 (gone) to 1 (whole): the fade */
  shown: number
}

export const newLabelPresence = (): LabelPresence => ({ on: false, sinceS: Infinity, shown: 0 })

/**
 * Film seconds from the last frame (`lastS`) to this one (`nowS`), null when the labels must be set at once with no
 * memory: no film time, a jump, or the same instant drawn again. The one exception is a video export, which draws a
 * frame several times while its tiles load: 0 then, and the labels stay as the first drawing set them.
 */
export function labelStepS(lastS: number | null, nowS: number | null, exportingVideo: boolean): number | null {
  if (lastS === null || nowS === null) return null
  const stepS = nowS - lastS
  if (stepS > 0 && stepS <= LABEL_MAX_STEP_S) return stepS
  return stepS === 0 && exportingVideo ? 0 : null
}

/** Moves `presence` by `stepS` film seconds towards `wanted`; null sets it at once and forgets its history. */
export function stepPresence(presence: LabelPresence, wanted: boolean, stepS: number | null): void {
  if (stepS === null) {
    presence.on = wanted
    presence.sinceS = Infinity
    presence.shown = wanted ? 1 : 0
    return
  }
  if (wanted !== presence.on) {
    presence.on = wanted
    presence.sinceS = 0
  } else presence.sinceS += stepS
  presence.shown = Math.min(1, Math.max(0, presence.shown + (presence.on ? stepS : -stepS) / LABEL_FADE_S))
}

/** Whether a label that is not on screen may come in at `x`, `y` (frame coordinates, -1 to 1): near an edge it would leave at once. */
export const entersFrame = (x: number, y: number): boolean => Math.abs(x) <= LABEL_ENTER_FRAME && Math.abs(y) <= LABEL_ENTER_FRAME

/** Just come in: it keeps its place over its neighbours. */
export const isHeld = (presence: LabelPresence): boolean => presence.on && presence.sinceS < LABEL_HOLD_S
/** Just gone out: it does not come back yet. */
export const isResting = (presence: LabelPresence): boolean => !presence.on && presence.sinceS < LABEL_REST_S

/**
 * Whether the relief lets a label `distanceM` away be seen, from the clearance of its line of sight (metres, unknown
 * terrain hides nothing). `wasOn` is what the last frame showed: a label on screen stays until its line of sight is a
 * margin under the relief. A hidden one comes in as soon as the relief lets it be seen: a margin there too kept the
 * labels of flat ground hidden for most of a film. Undefined (no memory): above the relief or not.
 */
export function sightClear(clearanceM: number, distanceM: number, wasOn?: boolean): boolean {
  const marginM = wasOn ? Math.max(SIGHT_MARGIN_MIN_M, distanceM * SIGHT_MARGIN_RATIO) : 0
  return !(clearanceM < -marginM)
}
