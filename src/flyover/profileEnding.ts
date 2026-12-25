/**
 * « Profil », the ending where the line of the track leaves the relief and becomes the elevation profile: when it plays,
 * how far it is, and where each point of the line goes. The scene draws the line (`scene/ProfileLine.tsx`), the overlay
 * draws the title, the figures and the area under the profile (`overlay/compose.ts`); both read the same functions, and
 * everything depends on the film time alone, so pausing, scrubbing and exporting give the same picture. Pure module.
 */
import { clamp, smootherstep } from '../core/math'
import type { TrackPoint } from '../core/types'
import { elevationProfile, type ElevationProfile, type TrackPath } from './path'
import { TRACK_METRICS, colorizeValues, metricValues, robustRange } from './trackColor'

/** Film times (seconds) of the ending, inside the closing shot. */
export interface ProfileEnding {
  /** the camera has finished its closing shot and stands still, the line starts to leave the relief */
  startS: number
  /** how long the line moves; it then stays in place to the last frame */
  moveS: number
}

/** Shortest closing shot with a profile ending: under it, neither the camera nor the line has time to move. */
export const PROFILE_CLOSING_MIN_S = 3
/** Share of the closing shot the ending takes, and the longest it lasts: the camera has the rest of the shot. */
const ENDING_SHARE = 0.7
const ENDING_MAX_S = 5
/** Share of the ending the line moves for: the rest is there to read the profile. */
const MOVE_SHARE = 0.55
/** The title and the figures come in when the line has done this share of its move (it is then nearly flat). */
const TEXT_SHARE = 0.65
/** What stands on the relief (names, markers, photos) and the live widgets leave over this share of the move. */
const LEAVE_SHARE = 0.25

/**
 * The ending of a film of `totalS` seconds whose closing shot lasts `closingS`; null when the shot is too short. The ending
 * takes the last part of the shot: the film is no longer for it.
 */
export function profileEndingOf(totalS: number, closingS: number): ProfileEnding | null {
  if (closingS < PROFILE_CLOSING_MIN_S) return null
  const lengthS = Math.min(ENDING_MAX_S, ENDING_SHARE * closingS)
  return { startS: totalS - lengthS, moveS: MOVE_SHARE * lengthS }
}

/** How far the line is from the relief (0) to the profile (1). */
export const profileMix = (ending: ProfileEnding, timeS: number): number => smootherstep((timeS - ending.startS) / ending.moveS)

/** When the title and the figures come in. */
export const profileTextS = (ending: ProfileEnding): number => ending.startS + TEXT_SHARE * ending.moveS

/** When what gives way to the ending has left. */
export const besideEndingS = (ending: ProfileEnding): number => ending.startS + LEAVE_SHARE * ending.moveS

/** Opacity of what gives way to the ending: 1 until it starts, 0 soon after; 1 in a film without it. */
export const besideEnding = (ending: ProfileEnding | null | undefined, timeS: number): number =>
  ending ? 1 - smootherstep((timeS - ending.startS) / (LEAVE_SHARE * ending.moveS)) : 1

/** Share of its light the relief keeps behind the profile: dark enough to read the line, light enough to know the place. */
export const PROFILE_BACKDROP = 0.65
/** Light of the relief at film time `timeS`, 1 without the ending. */
export const backdropLight = (ending: ProfileEnding | null | undefined, timeS: number): number =>
  ending ? 1 - (1 - PROFILE_BACKDROP) * profileMix(ending, timeS) : 1

/**
 * Time and length of the closing shot for the camera: with the ending, the whole shot is flown before the ending starts,
 * then the camera holds its last view. The line would be hard to follow over a moving relief.
 */
export function closingShotTime(
  ending: ProfileEnding | null | undefined,
  totalS: number,
  localS: number,
  lengthS: number,
): { localS: number; lengthS: number } {
  if (!ending) return { localS, lengthS }
  const flownS = lengthS - (totalS - ending.startS)
  return { localS: Math.min(localS, flownS), lengthS: flownS }
}

// ---------------------------------------------------------------------------
// Shape of the profile
// ---------------------------------------------------------------------------

/** Height of the profile for its width, the same in every format, so that a slope looks as steep in 9:16 as in 16:9. */
const PROFILE_RATIO = 1 / 4.5
/** ... but never more than this share of the height of the frame (a wide frame: the profile is then flatter, not steeper). */
const PROFILE_HEIGHT_MAX = 0.22
/** Widest profile, as a share of the width of the frame. */
const PROFILE_WIDTH_MAX = 0.8

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** Box of the profile along the bottom of `area`, centred in it, `below` left under it for its labels and the sources. */
export function profileBoxIn(area: Box, frame: { width: number; height: number }, below: number): Box {
  const w = Math.min(area.w, PROFILE_WIDTH_MAX * frame.width)
  const h = Math.min(PROFILE_RATIO * w, PROFILE_HEIGHT_MAX * frame.height)
  return { x: area.x + (area.w - w) / 2, y: area.y + area.h - below - h, w, h }
}

/** Least altitude the height of the profile stands for: metres, and share of the length of the track. */
const SPAN_MIN_M = 100
const SPAN_MIN_SHARE = 0.01

/**
 * Altitudes at the bottom and the top of the profile. Its height stands for the climb of the outing, but for no less than
 * 100 m nor 1 % of the distance: a flat ride must not look like a mountain.
 */
export function profileSpan(minEle: number, maxEle: number, lengthM: number): { from: number; to: number } {
  const span = Math.max(maxEle - minEle, SPAN_MIN_M, SPAN_MIN_SHARE * lengthM)
  return { from: minEle, to: minEle + span }
}

/** Samples of the profile the area is drawn from. */
const PROFILE_SAMPLES = 480

const profiles = new WeakMap<TrackPath, ElevationProfile | null>()

/** Profile of the whole film, kept per path (`trackPathOf` of the film track); undefined without elevations. */
export function filmProfileOf(path: TrackPath): ElevationProfile | undefined {
  let profile = profiles.get(path)
  if (profile === undefined) {
    profile = elevationProfile(path, PROFILE_SAMPLES) ?? null
    profiles.set(path, profile)
  }
  return profile ?? undefined
}

// ---------------------------------------------------------------------------
// The line
// ---------------------------------------------------------------------------

/** Points of the moving line, at most: a longer track is thinned out (more than one point per pixel would not show). */
export const PROFILE_LINE_POINTS = 1500

export interface ProfileLinePoints {
  count: number
  lon: Float64Array
  lat: Float64Array
  /** recorded elevation; where the track has none, the nearest one known before it (or after, at the start) */
  ele: Float64Array
  dist: Float64Array
  /** 1 on the first point of each segment: the line is not drawn across a gap of the recording or between two stages */
  first: Uint8Array
}

/**
 * The film track as at most `max` points (two per segment at least), evenly spaced along each segment. `shown` gives the
 * places the line is drawn at (smoothed), `recorded` the elevations; `counts`: how many points each segment has.
 */
export function profileLinePoints(shown: TrackPath, recorded: TrackPath, counts: readonly number[], max = PROFILE_LINE_POINTS): ProfileLinePoints {
  const drawn = counts.filter((n) => n >= 2).length
  const spare = Math.max(0, max - 2 * drawn)
  const lengthM = Math.max(shown.lengthM, 1e-6)
  const sizes: number[] = []
  let at = 0
  for (const n of counts) {
    const spanM = n >= 2 ? shown.dist[at + n - 1] - shown.dist[at] : 0
    sizes.push(n >= 2 ? 2 + Math.floor((spare * spanM) / lengthM) : 0)
    at += n
  }
  const count = sizes.reduce((sum, n) => sum + n, 0)
  const out: ProfileLinePoints = {
    count,
    lon: new Float64Array(count),
    lat: new Float64Array(count),
    ele: new Float64Array(count),
    dist: new Float64Array(count),
    first: new Uint8Array(count),
  }
  let known = Number.NaN
  let o = 0
  at = 0
  counts.forEach((n, s) => {
    const last = at + n - 1
    let a = at
    for (let k = 0; k < sizes[s]; k++, o++) {
      const d = shown.dist[at] + ((shown.dist[last] - shown.dist[at]) * k) / (sizes[s] - 1)
      while (a < last - 1 && shown.dist[a + 1] < d) a++
      const span = shown.dist[a + 1] - shown.dist[a]
      const t = span > 0 ? clamp((d - shown.dist[a]) / span, 0, 1) : 0
      const mix = (values: Float64Array) => values[a] + (values[a + 1] - values[a]) * t
      out.lon[o] = mix(shown.lon)
      out.lat[o] = mix(shown.lat)
      out.dist[o] = d
      out.first[o] = k === 0 ? 1 : 0
      // next to a point without elevation, that of its neighbour
      const [before, after] = [recorded.ele[a], recorded.ele[a + 1]]
      const ele = Number.isNaN(before) ? after : Number.isNaN(after) ? before : mix(recorded.ele)
      if (!Number.isNaN(ele)) known = ele
      out.ele[o] = known
    }
    at += n
  })
  // the points before the first known elevation
  const first = out.ele.findIndex((e) => !Number.isNaN(e))
  if (first > 0) out.ele.fill(out.ele[first], 0, first)
  return out
}

/**
 * Colour of each point of the line (rgb, 0 to 1) on the relief and in the profile. A film of one track in a plain colour
 * becomes the profile of its steepness, up or down alike: a climb and its descent are read the same, and the scale
 * (viridis, readable without telling red from green) starts above its dark end, which would not show on the dimmed relief.
 * Stages keep the colour each has on the relief, and a line already coloured by its data keeps those colours.
 */
export function steepnessColors(line: ProfileLinePoints, segments: readonly { points: readonly TrackPoint[] }[], recorded: TrackPath): Float32Array {
  const steepness = new Float64Array(recorded.count)
  let at = 0
  for (const { points } of segments) {
    metricValues(points, 'slope').forEach((slope, i) => (steepness[at + i] = Math.abs(slope)))
    at += points.length
  }
  return colorizeValues(valuesAlong(line, recorded, steepness), robustRange([steepness]) ?? { min: 0, max: 0 }, TRACK_METRICS.slope.colormap.slice(3))
}

/** `values` (one per point of `path`) at each point of the line: those of the recorded point at its distance or just before it. */
export function valuesAlong(line: ProfileLinePoints, path: TrackPath, values: ArrayLike<number>): Float64Array {
  let a = 0
  return Float64Array.from(line.dist, (d) => {
    while (a < path.count - 1 && path.dist[a + 1] <= d) a++
    return values[a]
  })
}

/** Where the line starts and ends on the screen, from what the points of `from` and `to` (xy per point) have in common. */
export interface LineMove {
  /** centres of the two shapes */
  fromX: number
  fromY: number
  toX: number
  toY: number
  /** turn (radians) that brings the track, as seen on the screen, closest to the profile */
  turnRad: number
}

/**
 * How the line goes from `from` to `to` without tangling. Points moved straight to their place would cross each other all
 * along the way: the two shapes seldom run in the same direction. So the whole track first has a direction of its own,
 * the turn (least squares over all the points) that brings it closest to the profile; the line turns by it as one piece
 * while it opens (`moveLinePoint`).
 */
export function lineMove(from: Float64Array, to: Float64Array, count: number, out: LineMove): LineMove {
  let fx = 0
  let fy = 0
  let tx = 0
  let ty = 0
  for (let i = 0; i < count; i++) {
    fx += from[2 * i]
    fy += from[2 * i + 1]
    tx += to[2 * i]
    ty += to[2 * i + 1]
  }
  const n = Math.max(1, count)
  out.fromX = fx / n
  out.fromY = fy / n
  out.toX = tx / n
  out.toY = ty / n
  let dot = 0
  let cross = 0
  for (let i = 0; i < count; i++) {
    const ax = from[2 * i] - out.fromX
    const ay = from[2 * i + 1] - out.fromY
    const bx = to[2 * i] - out.toX
    const by = to[2 * i + 1] - out.toY
    dot += ax * bx + ay * by
    cross += ax * by - ay * bx
  }
  out.turnRad = dot === 0 && cross === 0 ? 0 : Math.atan2(cross, dot)
  return out
}

/** How high the line rises on its way, as a share of half the height of the frame: it lifts off before it lies down. */
const LIFT = 0.1

/**
 * Place on the screen of a point going from (`ax`, `ay`) to (`bx`, `by`), `mix` 0 to 1, written in `out`. The track, already
 * turned to the direction of the profile, takes its shape little by little; what is left of the turn is applied on top.
 */
export function moveLinePoint(
  move: LineMove,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  mix: number,
  halfHeight: number,
  out: { x: number; y: number },
): void {
  const cosAll = Math.cos(move.turnRad)
  const sinAll = Math.sin(move.turnRad)
  const x = ax - move.fromX
  const y = ay - move.fromY
  const turnedX = x * cosAll - y * sinAll
  const turnedY = x * sinAll + y * cosAll
  const shapeX = turnedX + (bx - move.toX - turnedX) * mix
  const shapeY = turnedY + (by - move.toY - turnedY) * mix
  const left = -(1 - mix) * move.turnRad
  const cos = Math.cos(left)
  const sin = Math.sin(left)
  out.x = move.fromX + (move.toX - move.fromX) * mix + shapeX * cos - shapeY * sin
  out.y = move.fromY + (move.toY - move.fromY) * mix + shapeX * sin + shapeY * cos + LIFT * halfHeight * Math.sin(Math.PI * mix)
}
