import { describe, expect, it } from 'vitest'
import { buildTrack } from '../import/stats'
import { trackPathOf } from './path'
import {
  PROFILE_BACKDROP,
  backdropLight,
  closingShotTime,
  createLineMove,
  knots,
  openLine,
  profileBoxIn,
  profileEndingOf,
  profileLinePoints,
  profileMix,
  profileSpan,
  profileSettled,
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
    expect(profileEndingOf(60, 30)!.startS).toBe(54)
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

it('shows the area under the profile only once the line is in place', () => {
  const ending = profileEndingOf(60, 8)!
  expect(profileSettled(ending, ending.startS + 0.9 * ending.moveS)).toBe(0)
  expect(profileSettled(ending, ending.startS + ending.moveS)).toBeCloseTo(1, 9)
})

describe('move of the line', () => {
  const [halfW, halfH, floor] = [0.9, 0.5, -0.35]
  /** an out-and-back seen from the side, its two halves apart by `gap`, and its profile */
  const outAndBack = (n: number, gap: number) => {
    const from = new Float64Array(2 * n)
    const to = new Float64Array(2 * n)
    for (let i = 0; i < n; i++) {
      const out = 1 - Math.abs((2 * i) / (n - 1) - 1)
      from.set([-0.3 + 0.6 * out, 0.1 * Math.sin(5 * out) + (i > n / 2 ? gap : 0)], 2 * i)
      to.set([-0.7 + (1.4 * i) / (n - 1), floor + 0.2 * out], 2 * i)
    }
    return { from, to }
  }
  const n = 201
  const at = (from: Float64Array, to: Float64Array, share: number) => {
    const out = new Float64Array(2 * n)
    openLine(createLineMove(n), from, to, n, share, halfW, halfH, floor, out)
    return out
  }

  it('starts on the track and ends on the profile, to the point', () => {
    const { from, to } = outAndBack(n, 0.02)
    at(from, to, 0).forEach((v, i) => expect(v).toBeCloseTo(from[i], 9))
    at(from, to, 1).forEach((v, i) => expect(v).toBeCloseTo(to[i], 9))
  })

  it('opens an out-and-back without ever crossing itself, inside the frame', () => {
    for (const gap of [0.02, -0.02]) {
      const { from, to } = outAndBack(n, gap)
      for (let share = 0; share <= 1; share += 0.02) {
        const line = at(from, to, share)
        expect(knots(line, n)).toBe(0)
        for (let i = 0; i < n; i++) {
          expect(Math.abs(line[2 * i])).toBeLessThan(halfW)
          expect(Math.abs(line[2 * i + 1])).toBeLessThan(halfH)
        }
      }
    }
  })
})
