import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { buildTrackPath } from '../flyover/path'
import { createLocalFrame } from '../geo/ellipsoid'
import { buildTrack } from '../import/stats'
import { loopView } from './dayLoop'
import { framedLoop, loopOrbit, posterDayView, reachInFrame, shareInSight, sightPoints, type DayScene } from './dayView'

const frame = createLocalFrame(6.5, 45.5)

/** A track through `lonLat` over the relief `height` (metres at a point of the scene: x east, z south). */
function sceneOf(lonLat: [number, number][], height: (x: number, z: number) => number = () => 1000): DayScene {
  const at = (lon: number, lat: number) => {
    const p = frame.toLocal(lon, lat, 0)
    return height(p.x, p.z)
  }
  const track = buildTrack({ name: 'T', segments: [{ points: lonLat.map(([lon, lat]) => ({ lon, lat, ele: at(lon, lat) })) }], waypoints: [] } as never)
  return {
    path: buildTrackPath(track),
    frame,
    sample: at,
    exaggeration: 1,
    clearanceAt: (x, y, z) => {
      const p = frame.toLonLat(new Vector3(x, y, z))
      return p.height - at(p.lon, p.lat)
    },
  }
}

const pitchOf = ({ position, target }: { position: Vector3; target: Vector3 }) => {
  const d = position.clone().sub(target)
  return (Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI
}

describe('posterDayView', () => {
  it('looks south from low enough to show the sky, the whole track in the frame, whatever its shape', () => {
    for (const aspect of [0.8, 1.25]) {
      for (const line of [
        [
          [6.4, 45.5],
          [6.6, 45.5],
        ],
        [
          [6.5, 45.43],
          [6.5, 45.57],
        ],
        [
          [6.42, 45.57],
          [6.58, 45.43],
        ],
      ] as [number, number][][]) {
        const scene = sceneOf(line)
        const view = posterDayView(scene, aspect)
        expect(pitchOf(view)).toBeCloseTo(18, 0)
        expect(view.position.z).toBeLessThan(view.target.z)
        expect(reachInFrame(view, sightPoints(scene), aspect)).toBeLessThanOrEqual(0.85)
      }
    }
  })

  it('goes higher when a ridge between the camera and the track hides it', () => {
    // a wall 2 km north of the track
    const wall = (_x: number, z: number) => (Math.abs(z + 2000) < 400 ? 1680 : 1000)
    const line: [number, number][] = [
      [6.46, 45.5],
      [6.54, 45.5],
    ]
    const open = posterDayView(sceneOf(line), 1)
    const scene = sceneOf(line, wall)
    const over = posterDayView(scene, 1)
    expect(pitchOf(over)).toBeGreaterThan(pitchOf(open) + 2)
    const points = sightPoints(scene)
    expect(shareInSight(over.position, points, scene.clearanceAt)).toBeGreaterThan(shareInSight(open.position, points, scene.clearanceAt))
  })
})

describe('framedLoop', () => {
  // a summit 1500 m high, 3 km east of the track
  const summit = sceneOf(
    [
      [6.48, 45.5],
      [6.52, 45.5],
    ],
    (x, z) => 1000 + Math.max(0, 1500 - Math.hypot(x - 3000, z)),
  )
  const auto = loopOrbit(summit, 16 / 9)
  const set = (distance: number, pitchDeg: number) => framedLoop(auto, { distance, pitchDeg }, summit.clearanceAt)
  const tiltOf = ({ heightM, radiusM }: typeof auto) => (Math.atan2(heightM, radiusM) * 180) / Math.PI
  const farOf = ({ heightM, radiusM }: typeof auto) => Math.hypot(heightM, radiusM)

  it('is the automatic turn by default', () => {
    const { orbit, limits } = set(1, 0)
    expect(orbit).toBe(auto)
    expect(limits.pitchDeg).toBe(Math.round(tiltOf(auto)))
  })

  it('moves the camera along its line of sight, or up and down at the same distance', () => {
    const near = set(0.8, 0).orbit
    expect(farOf(near)).toBeCloseTo(0.8 * farOf(auto), 3)
    const high = set(1, 45).orbit
    expect(farOf(high)).toBeCloseTo(farOf(auto), 3)
    expect(tiltOf(high)).toBeCloseTo(45, 3)
    // the track stays in the frame
    expect(reachInFrame(loopView(high, 0.3), sightPoints(summit), 16 / 9)).toBeLessThan(1)
  })

  it('stays over the relief at every bearing, and says the lowest tilt that does', () => {
    for (const distance of [0.3, 0.5, 0.8, 1]) {
      const { orbit, limits } = set(distance, 5)
      expect(tiltOf(orbit)).toBeCloseTo(limits.minPitchDeg, 3)
      for (let i = 0; i < 72; i++) {
        const { x, y, z } = loopView(orbit, i / 72).position
        expect(summit.clearanceAt!(x, y, z)).toBeGreaterThanOrEqual(80)
      }
    }
    expect(set(1, 5).limits.minPitchDeg).toBeGreaterThan(5)
  })

  it('goes farther only while the edge of the loaded relief stays near the horizon', () => {
    const { orbit, limits } = set(4, 45)
    expect(limits.maxDistance).toBeGreaterThanOrEqual(1)
    expect(limits.maxDistance).toBeLessThan(2)
    expect(farOf(orbit)).toBeCloseTo(limits.maxDistance * farOf(auto), 3)
    expect(set(4, 5).limits.maxDistance).toBeGreaterThan(limits.maxDistance)
  })
})

describe('loopOrbit', () => {
  const line = (...lonLat: [number, number][]) => lonLat
  const bearings = Array.from({ length: 36 }, (_, i) => i / 36)
  const seen = (scene: DayScene, aspect: number) => {
    const orbit = loopOrbit(scene, aspect)
    const points = sightPoints(scene)
    const views = bearings.map((u) => loopView(orbit, u))
    return { orbit, points, views, inSight: views.map((v) => shareInSight(v.position, points, scene.clearanceAt)) }
  }

  it.each([
    ['a loop', line([6.48, 45.48], [6.52, 45.48], [6.52, 45.52], [6.48, 45.52], [6.48, 45.48])],
    ['an out-and-back', line([6.5, 45.46], [6.51, 45.54], [6.5, 45.46])],
    ['a traverse', line([6.44, 45.45], [6.5, 45.5], [6.56, 45.55])],
    ['a short walk', line([6.5, 45.5], [6.503, 45.501])],
  ])('keeps the whole track and the horizon in the frame for the whole turn: %s', (_, lonLat) => {
    for (const aspect of [16 / 9, 9 / 16]) {
      const { orbit, points, views, inSight } = seen(sceneOf(lonLat), aspect)
      // over flat country, as low as it goes
      expect((Math.atan2(orbit.heightM, orbit.radiusM) * 180) / Math.PI).toBeCloseTo(16, 3)
      for (const view of views) {
        expect(reachInFrame(view, points, aspect)).toBeLessThan(0.95)
        // the horizon is in the upper half of a frame 50° high
        expect(pitchOf(view)).toBeLessThan(20.1)
      }
      expect(Math.min(...inSight)).toBe(1)
    }
  })

  it('rises over the ridges around a valley, the horizon still in the frame', () => {
    const valley = sceneOf(line([6.47, 45.5], [6.53, 45.5]), (_x, z) => 1000 + Math.min(800, Math.max(0, Math.abs(z) - 500)))
    const { orbit, views, inSight } = seen(valley, 16 / 9)
    expect(orbit.heightM / orbit.radiusM).toBeGreaterThan(Math.tan((18 * Math.PI) / 180))
    expect(inSight.reduce((a, b) => a + b) / inSight.length).toBeGreaterThan(0.75)
    for (const view of views) expect(pitchOf(view)).toBeLessThan(20.1)
  })

  it('turns around the high point of a traverse too long for the frame', () => {
    const scene = sceneOf(line([6.0, 45.5], [6.4, 45.5], [7.0, 45.5]), (x) => 3000 - Math.min(2000, Math.abs(x + 7800) / 10))
    const { centre, radiusM } = loopOrbit(scene, 9 / 16)
    expect(centre.x).toBeGreaterThan(-9500)
    expect(centre.x).toBeLessThan(-6000)
    expect(radiusM).toBe(30_000)
  })

  it('flies over the walls of a gorge that always hides some of the track', () => {
    const gorge = sceneOf(line([6.47, 45.5], [6.53, 45.5]), (_x, z) => (Math.abs(z) < 60 ? 1000 : 2500))
    const { views } = seen(gorge, 16 / 9)
    for (const { position } of views) expect(position.y).toBeGreaterThan(2550)
  })
})
