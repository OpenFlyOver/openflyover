import { describe, expect, it } from 'vitest'
import { buildTrack } from '../import/stats'
import { trackPathOf } from './path'
import {
  PROFILE_BACKDROP,
  backdropLight,
  closingShotTime,
  lineMove,
  moveLinePoint,
  profileBoxIn,
  profileEndingOf,
  profileLinePoints,
  profileMix,
  profileSpan,
  steepnessColors,
} from './profileEnding'

const point = (i: number, ele?: number) => ({ lon: 6 + i * 0.001, lat: 45, ele })
const trackOf = (...segments: (number | undefined)[][]) => {
  let i = 0
  return buildTrack({ name: 'Trace', source: 'gpx', segments: segments.map((eles) => ({ points: eles.map((ele) => point(i++, ele)) })) })
}
const lineOf = (track: ReturnType<typeof trackOf>, max?: number) => {
  const path = trackPathOf(track)
  return profileLinePoints(
    path,
    path,
    track.segments.map((s) => s.points.length),
    max,
  )
}

describe('time of the ending', () => {
  it('ends with the film, the line at rest before the last frame; none in a closing shot too short', () => {
    const ending = profileEndingOf(60, 7)!
    expect(ending.startS).toBeCloseTo(60 - 0.7 * 7, 9)
    expect(profileMix(ending, ending.startS)).toBe(0)
    expect(profileMix(ending, ending.startS + ending.moveS)).toBeCloseTo(1, 9)
    expect(ending.startS + ending.moveS).toBeLessThan(59)
    // a long shot is not filled by it
    expect(profileEndingOf(60, 30)!.startS).toBe(55)
    expect(profileEndingOf(60, 2.9)).toBeNull()
  })

  it('the camera flies its whole shot before the line leaves, then stands still; the relief dims with the line', () => {
    const ending = profileEndingOf(60, 7)!
    const before = 7 - (60 - ending.startS)
    expect(closingShotTime(ending, 60, 1, 7)).toEqual({ localS: 1, lengthS: before })
    expect(closingShotTime(ending, 60, 6, 7)).toEqual({ localS: before, lengthS: before })
    expect(closingShotTime(null, 60, 6, 7)).toEqual({ localS: 6, lengthS: 7 })
    expect(backdropLight(ending, 0)).toBe(1)
    expect(backdropLight(ending, 60)).toBeCloseTo(PROFILE_BACKDROP, 9)
    expect(backdropLight(null, 60)).toBe(1)
  })
})

describe('shape of the profile', () => {
  it('has the same proportions in every format, flatter in a wide frame', () => {
    const ratio = (width: number, height: number) => {
      const box = profileBoxIn({ x: 0, y: 0, w: width, h: height }, { width, height }, 50)
      expect(box.x).toBeCloseTo(width - box.x - box.w, 6)
      expect(box.y + box.h).toBeCloseTo(height - 50, 6)
      return box.h / box.w
    }
    expect(ratio(1080, 1920)).toBeCloseTo(1 / 4.5, 6)
    expect(ratio(1080, 1350)).toBeCloseTo(1 / 4.5, 6)
    expect(ratio(1080, 1080)).toBeCloseTo(1 / 4.5, 6)
    expect(ratio(1920, 1080)).toBeLessThan(1 / 4.5)
  })

  it('keeps a flat outing flat', () => {
    expect(profileSpan(1400, 2400, 12_000)).toEqual({ from: 1400, to: 2400 })
    expect(profileSpan(10, 30, 5000)).toEqual({ from: 10, to: 110 })
    expect(profileSpan(10, 200, 100_000)).toEqual({ from: 10, to: 1010 })
  })
})

describe('points of the line', () => {
  it('thins out a long track, keeps the ends of each segment and does not join them', () => {
    const line = lineOf(
      trackOf(
        Array.from({ length: 5000 }, (_, i) => i),
        Array.from({ length: 3000 }, (_, i) => i),
      ),
      400,
    )
    expect(line.count).toBeLessThanOrEqual(400)
    expect(line.count).toBeGreaterThan(390)
    expect([...line.first].reduce((a, b) => a + b, 0)).toBe(2)
    expect(line.lon[0]).toBeCloseTo(6, 9)
    expect(line.lon[line.count - 1]).toBeCloseTo(6 + 7.999, 6)
    for (let i = 1; i < line.count; i++) expect(line.dist[i]).toBeGreaterThanOrEqual(line.dist[i - 1])
  })

  it('a very short track, a lone point and missing elevations give finite points', () => {
    expect(lineOf(trackOf([100, 110])).count).toBeGreaterThanOrEqual(2)
    const line = lineOf(trackOf([5], [undefined, 100, undefined, 130]))
    expect([...line.ele].every(Number.isFinite)).toBe(true)
    expect(line.ele[0]).toBe(100)
  })

  it('colours a descent as the climb of the same slope', () => {
    // steep, then gentle up to the top, and the same way down
    const up = Array.from({ length: 41 }, (_, i) => (i < 20 ? 30 * i : 600 + 10 * (i - 20)))
    const eles = [...up, ...up.slice(0, -1).reverse()]
    const track = trackOf(eles)
    const line = lineOf(track, 200)
    const colors = steepnessColors(line, track.segments, trackPathOf(track))
    const at = (share: number) => [...colors.slice(3 * Math.round(share * (line.count - 1)), 3 * Math.round(share * (line.count - 1)) + 3)]
    expect(at(0.15)).not.toEqual(at(0.4))
    at(0.15).forEach((c, i) => expect(c).toBeCloseTo(at(0.85)[i], 1))
  })
})

describe('move of the line', () => {
  const move = { fromX: 0, fromY: 0, toX: 0, toY: 0, turnRad: 0 }
  const out = { x: 0, y: 0 }

  it('starts on the track and ends on the profile, to the point', () => {
    const from = Float64Array.from([0, 0, 1, 2, 3, 1, 2, -1])
    const to = Float64Array.from([-2, -1, -1, 0, 1, 0.5, 2, -1])
    lineMove(from, to, 4, move)
    for (let i = 0; i < 4; i++) {
      moveLinePoint(move, from[2 * i], from[2 * i + 1], to[2 * i], to[2 * i + 1], 0, 1, out)
      expect(out.x).toBeCloseTo(from[2 * i], 9)
      expect(out.y).toBeCloseTo(from[2 * i + 1], 9)
      moveLinePoint(move, from[2 * i], from[2 * i + 1], to[2 * i], to[2 * i + 1], 1, 1, out)
      expect(out.x).toBeCloseTo(to[2 * i], 9)
      expect(out.y).toBeCloseTo(to[2 * i + 1], 9)
    }
  })

  it('turns a track that runs the other way instead of folding it: half-way, no point is on another', () => {
    const n = 11
    const from = new Float64Array(2 * n)
    const to = new Float64Array(2 * n)
    for (let i = 0; i < n; i++) {
      from[2 * i] = 1 - i / 5
      to[2 * i] = i / 5 - 1
    }
    lineMove(from, to, n, move)
    const half = Array.from({ length: n }, (_, i) => {
      moveLinePoint(move, from[2 * i], from[2 * i + 1], to[2 * i], to[2 * i + 1], 0.5, 1, out)
      return [out.x, out.y]
    })
    expect(Math.hypot(half[0][0] - half[n - 1][0], half[0][1] - half[n - 1][1])).toBeCloseTo(2, 6)
  })
})
