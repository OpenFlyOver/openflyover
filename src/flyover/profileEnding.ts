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
const ENDING_MAX_S = 6
/** Share of the ending the line moves for: the rest is there to read the profile. */
const MOVE_SHARE = 0.55
/** The title and the figures come in after this share of the move: the line has then passed under them and settles. */
const TEXT_SHARE = 0.9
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

/** Share of the move done, at an even pace. */
export const moveShare = (ending: ProfileEnding, timeS: number): number => clamp((timeS - ending.startS) / ending.moveS, 0, 1)

/** The same, starting and stopping gently: what fades along with the move. */
export const profileMix = (ending: ProfileEnding, timeS: number): number => smootherstep(moveShare(ending, timeS))

/** When the title and the figures come in. */
export const profileTextS = (ending: ProfileEnding): number => ending.startS + TEXT_SHARE * ending.moveS

/** Opacity of the area under the profile and its labels: drawn at their final place, they must not show before the line has reached it. */
export const profileSettled = (ending: ProfileEnding, timeS: number): number => smootherstep((moveShare(ending, timeS) - TEXT_SHARE) / (1 - TEXT_SHARE))

/** Opacity of what gives way to the ending: 1 until it starts, 0 soon after; 1 in a film without it. */
export const besideEnding = (ending: ProfileEnding | null | undefined, timeS: number): number =>
  ending ? 1 - smootherstep((timeS - ending.startS) / (LEAVE_SHARE * ending.moveS)) : 1

/** Opacity of the line that becomes the profile: it comes in right over the one on the relief, which is hidden at 1. A cross-fade would make the track blink. */
export const coverOpacity = (ending: ProfileEnding | null | undefined, timeS: number): number =>
  ending ? smootherstep((timeS - ending.startS) / (COVER_SHARE * ending.moveS)) : 0

/** Share of its light the relief keeps behind the profile: dark enough to read white texts over snow, light enough to know the place. */
export const PROFILE_BACKDROP = 0.35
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
 * (viridis, readable without telling red from green) starts at its greens: the blues before them would not show on the dimmed relief, a flat ride least of all.
 * Stages keep the colour each has on the relief, and a line already coloured by its data keeps those colours.
 */
export function steepnessColors(line: ProfileLinePoints, segments: readonly { points: readonly TrackPoint[] }[], recorded: TrackPath): Float32Array {
  const steepness = new Float64Array(recorded.count)
  let at = 0
  for (const { points } of segments) {
    metricValues(points, 'slope').forEach((slope, i) => (steepness[at + i] = Math.abs(slope)))
    at += points.length
  }
  return colorizeValues(valuesAlong(line, recorded, steepness), robustRange([steepness]) ?? { min: 0, max: 0 }, TRACK_METRICS.slope.colormap.slice(6))
}

/** `values` (one per point of `path`) at each point of the line: those of the recorded point at its distance or just before it. */
export function valuesAlong(line: ProfileLinePoints, path: TrackPath, values: ArrayLike<number>): Float64Array {
  let a = 0
  return Float64Array.from(line.dist, (d) => {
    while (a < path.count - 1 && path.dist[a + 1] <= d) a++
    return values[a]
  })
}

/** How the line goes from its place on the relief to the profile: what `openLine` works in, reused at each frame. */
export interface LineMove {
  /** the two shapes without their small bends (xy per point), and the one in between */
  from: Float64Array
  to: Float64Array
  now: Float64Array
  /** direction (radians, without jumps) and length of each piece of the two smooth shapes */
  fromTurn: Float64Array
  toTurn: Float64Array
  fromLength: Float64Array
  toLength: Float64Array
  sums: Float64Array
}

export const createLineMove = (count: number): LineMove => ({
  from: new Float64Array(2 * count),
  to: new Float64Array(2 * count),
  now: new Float64Array(2 * count),
  fromTurn: new Float64Array(count),
  toTurn: new Float64Array(count),
  fromLength: new Float64Array(count),
  toLength: new Float64Array(count),
  sums: new Float64Array(2 * count + 2),
})

/** What is under this share of the line counts as a small bend: the first share that leaves a line without knots, or with the fewest. */
const BEND_SHARES = [1 / 40, 1 / 20, 1 / 10, 1 / 6, 1 / 4] as const
/** Points the knots are looked for on: enough for a smooth line. */
const KNOT_POINTS = 120
/** The small bends are gone after this share of the move: the line is pulled tight while it opens. */
const TIGHT_SHARE = 0.3
/** Share of the move over which the line covers the one on the relief. */
const COVER_SHARE = 0.08
/** The line rises, its shape kept, over this share of the move, then opens. */
const RISE_SHARE = 0.12
/** How high it rises, as a share of half the height of the frame. */
const RISE = 0.08
/** Share of the move after which the line stays above the bottom of the profile, where the sources are written. */
const CLEAR_SHARE = 0.4
/** The opening line takes this share of the frame at most, unless the track already took more. */
const FRAME_SHARE = 0.9

/** `points` (xy, `count` of them) averaged with their neighbours, twice; the two ends stay in place. */
function withoutBends(points: Float64Array, count: number, bends: number, out: Float64Array, sums: Float64Array): void {
  const reach = Math.max(1, Math.round(bends * count))
  let source = points
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < 2 * count; i++) sums[i + 2] = sums[i] + source[i]
    for (let i = 0; i < count; i++) {
      const r = Math.min(reach, i, count - 1 - i)
      for (let c = 0; c < 2; c++) out[2 * i + c] = (sums[2 * (i + r + 1) + c] - sums[2 * (i - r) + c]) / (2 * r + 1)
    }
    source = out
  }
}

/** Which side of the line from point `a` to point `b` the point `c` is on (its sign). */
const side = (p: Float64Array, a: number, b: number, c: number): number =>
  (p[2 * b] - p[2 * a]) * (p[2 * c + 1] - p[2 * a + 1]) - (p[2 * b + 1] - p[2 * a + 1]) * (p[2 * c] - p[2 * a])

/** How many times a line of `count` points crosses itself, looked for on one point in `step`. */
export function knots(points: Float64Array, count: number, step = 1): number {
  let found = 0
  for (let i = 0; i + step < count; i += step)
    for (let j = i + 2 * step; j + step < count; j += step)
      if (side(points, i, i + step, j) * side(points, i, i + step, j + step) < 0 && side(points, j, j + step, i) * side(points, j, j + step, i + step) < 0)
        found++
  return found
}

/** Direction and length of each piece; the direction goes on from the one before, never by more than half a turn. */
function pieces(points: Float64Array, count: number, turn: Float64Array, length: Float64Array): void {
  let last = 0
  for (let i = 0; i < count - 1; i++) {
    const dx = points[2 * i + 2] - points[2 * i]
    const dy = points[2 * i + 3] - points[2 * i + 1]
    length[i] = Math.hypot(dx, dy)
    if (length[i] > 1e-9) {
      const by = Math.atan2(dy, dx) - last
      last += by - 2 * Math.PI * Math.round(by / (2 * Math.PI))
    }
    turn[i] = last
  }
}

/**
 * Places on the screen (xy per point, written in `out`) of the line at `share` (0 to 1) of its move from `start` to `end`.
 * `halfW`, `halfH`: half the frame, the middle being (0, 0); `floor`: bottom of the profile.
 *
 * Points sent straight to their place cross each other: an out-and-back lies folded on itself, and each half would pass
 * through the other. The line is opened like a folding ruler instead: each piece turns little by little to its direction in
 * the profile, the pieces stay joined, so the fold simply opens. The small bends would turn wildly for nothing (a zigzag of
 * the recording is half a turn): they are set apart, carried by the smooth line and faded out. A tangle of ski runs is all bends.
 */
export function openLine(
  move: LineMove,
  start: Float64Array,
  end: Float64Array,
  count: number,
  share: number,
  halfW: number,
  halfH: number,
  floor: number,
  out: Float64Array,
): void {
  const { from, to, now, fromTurn, toTurn, fromLength, toLength, sums } = move
  const step = Math.max(1, Math.floor(count / KNOT_POINTS))
  let bends: number = BEND_SHARES[0]
  let fewest = Infinity
  for (const share of BEND_SHARES) {
    withoutBends(start, count, share, from, sums)
    const found = knots(from, count, step)
    if (found < fewest) [fewest, bends] = [found, share]
    if (found === 0) break
  }
  withoutBends(start, count, bends, from, sums)
  withoutBends(end, count, BEND_SHARES[0], to, sums)
  pieces(from, count, fromTurn, fromLength)
  pieces(to, count, toTurn, toLength)
  // whole turns that all the pieces have in common are not worth making
  let total = 0
  let extra = 0
  for (let i = 0; i < count - 1; i++) {
    total += fromLength[i]
    extra += fromLength[i] * (fromTurn[i] - toTurn[i])
  }
  const whole = total > 0 ? 2 * Math.PI * Math.round(extra / total / (2 * Math.PI)) : 0

  const mix = smootherstep((share - RISE_SHARE) / (1 - RISE_SHARE))
  const bent = 1 - smootherstep(share / TIGHT_SHARE)
  now[0] = 0
  now[1] = 0
  for (let i = 0; i < count - 1; i++) {
    const turn = toTurn[i] + (1 - mix) * (fromTurn[i] - whole - toTurn[i])
    const length = fromLength[i] + (toLength[i] - fromLength[i]) * mix
    now[2 * i + 2] = now[2 * i] + length * Math.cos(turn)
    now[2 * i + 3] = now[2 * i + 1] + length * Math.sin(turn)
  }
  let left = Infinity
  let right = -Infinity
  let bottom = Infinity
  let top = -Infinity
  let lowest = Infinity
  let highest = -Infinity
  let leftmost = Infinity
  let rightmost = -Infinity
  let fromX = 0
  let fromY = 0
  let toX = 0
  let toY = 0
  let midX = 0
  let midY = 0
  for (let i = 0; i < count; i++) {
    const k = Math.min(i, count - 2)
    // the small bends of both shapes, turned with the piece that carries them
    const turned = (1 - mix) * (fromTurn[k] - whole - toTurn[k])
    const a = turned - (fromTurn[k] - whole - toTurn[k])
    const ax = (start[2 * i] - from[2 * i]) * bent
    const ay = (start[2 * i + 1] - from[2 * i + 1]) * bent
    const bx = (end[2 * i] - to[2 * i]) * mix
    const by = (end[2 * i + 1] - to[2 * i + 1]) * mix
    const x = now[2 * i] + ax * Math.cos(a) - ay * Math.sin(a) + bx * Math.cos(turned) - by * Math.sin(turned)
    const y = now[2 * i + 1] + ax * Math.sin(a) + ay * Math.cos(a) + bx * Math.sin(turned) + by * Math.cos(turned)
    out[2 * i] = x
    out[2 * i + 1] = y
    left = Math.min(left, x)
    right = Math.max(right, x)
    bottom = Math.min(bottom, y)
    top = Math.max(top, y)
    lowest = Math.min(lowest, start[2 * i + 1])
    highest = Math.max(highest, start[2 * i + 1])
    leftmost = Math.min(leftmost, start[2 * i])
    rightmost = Math.max(rightmost, start[2 * i])
    midX += x / count
    midY += y / count
    fromX += start[2 * i] / count
    fromY += start[2 * i + 1] / count
    toX += end[2 * i] / count
    toY += end[2 * i + 1] / count
  }
  // opened wide, a long line would leave the frame
  const roomW = Math.max(2 * FRAME_SHARE * halfW, rightmost - leftmost)
  const roomH = Math.max(FRAME_SHARE * halfH, highest - lowest)
  const scale = Math.min(1, roomW / Math.max(right - left, 1e-9), roomH / Math.max(top - bottom, 1e-9))
  const x = fromX + (toX - fromX) * mix
  const rise = RISE * halfH * smootherstep(share / (2 * RISE_SHARE)) * (1 - mix)
  const y = fromY + (toY - fromY) * mix + rise
  const ground = lowest + (floor - lowest) * smootherstep(share / CLEAR_SHARE)
  const ceiling = Math.max(FRAME_SHARE * halfH, highest + RISE * halfH)
  const lift = Math.max(Math.min(0, ceiling - (y + (top - midY) * scale)), ground - (y + (bottom - midY) * scale))
  for (let i = 0; i < count; i++) {
    out[2 * i] = x + (out[2 * i] - midX) * scale
    out[2 * i + 1] = y + lift + (out[2 * i + 1] - midY) * scale
  }
}
