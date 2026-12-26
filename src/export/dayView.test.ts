import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { buildTrackPath } from '../flyover/path'
import { createLocalFrame } from '../geo/ellipsoid'
import { buildTrack } from '../import/stats'
import { posterDayView, reachInFrame, shareInSight, sightPoints, type DayScene } from './dayView'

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
