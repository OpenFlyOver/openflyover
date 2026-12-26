/**
 * Where the camera of « Journée entière » and of « Boucle » stands: views of the whole track over the relief, with the
 * sky, that no ridge hides. Pure functions of the track and the relief.
 */
import { Box3, PerspectiveCamera, Vector3 } from 'three'
import type { LocalFrame } from '../core/types'
import type { CameraView } from '../flyover/camera'
import { CAMERA_FOV_DEG, CAMERA_RANGES } from '../flyover/cameraSettings'
import { lookAtView, overviewView } from '../flyover/filmCamera'
import type { HeightSampler } from '../flyover/flights'
import { samplePath, type TrackPath } from '../flyover/path'
import { lineOfSightClearance, type ClearanceAt } from '../scene/labelModel'
import { AREA_MARGIN_M } from '../terrain/engine'
import { loopView, type LoopOrbit } from './dayLoop'
import type { LoopSettings } from './schedule'

/** Points of the track looked for from a view, and their height over the ground (metres). */
const SIGHT_POINTS = 48
const SIGHT_LIFT_M = 10

/** The track, its relief and how it is drawn. */
export interface DayScene {
  path: TrackPath
  frame: LocalFrame
  sample: HeightSampler | null
  exaggeration: number
  /** height of a point over the relief (`reliefClearance`), null while it is not there */
  clearanceAt: ClearanceAt | null
}

/** Points along the track, on the relief. */
export function sightPoints({ path, frame, sample, exaggeration }: DayScene): Vector3[] {
  return Array.from({ length: SIGHT_POINTS }, (_, i) => {
    const { lon, lat, ele } = samplePath(path, (i / (SIGHT_POINTS - 1)) * path.lengthM)
    return frame.toLocal(lon, lat, (sample?.(lon, lat) ?? ele ?? 0) * exaggeration + SIGHT_LIFT_M)
  })
}

/** Share (0..1) of the points that no relief hides from `eye`. */
export function shareInSight(eye: Vector3, points: readonly Vector3[], clearanceAt: ClearanceAt | null): number {
  if (!clearanceAt || points.length === 0) return 1
  return points.filter((point) => lineOfSightClearance(eye, point, clearanceAt) >= 0).length / points.length
}

const probe = new PerspectiveCamera(CAMERA_FOV_DEG)
const projected = new Vector3()

/** How far from the centre of a frame of `aspect` the points reach, seen from `view`: 1 is the edge of the frame. */
export function reachInFrame(view: CameraView, points: readonly Vector3[], aspect: number): number {
  probe.aspect = aspect
  probe.updateProjectionMatrix()
  probe.position.copy(view.position)
  lookAtView(probe, view)
  probe.updateMatrixWorld()
  return points.reduce((reach, point) => {
    projected.copy(point).applyMatrix4(probe.matrixWorldInverse)
    if (projected.z >= 0) return Infinity
    projected.applyMatrix4(probe.projectionMatrix)
    return Math.max(reach, Math.abs(projected.x), Math.abs(projected.y))
  }, 0)
}

/** Looking south: the dawn (east) is on the left. */
const FROM_NORTH: CameraView = { target: new Vector3(0, 0, 0), position: new Vector3(0, 0, -1) }
/** Pitches tried, from the one that shows the most sky to the last one that shows some. */
const POSTER_PITCHES_DEG = [18, 21, 24]
/** Distances tried, shares of that of the usual overview: seen this low the track is foreshortened, the camera may come nearer. */
const POSTER_DISTANCES = [0.78, 0.9, 1.05, 1.2, 1.4]
/** The track stays this far within the frame (1 is its edge). */
const MAX_REACH = 0.85
/** Share of the track to see for a pitch to do. */
const ENOUGH_IN_SIGHT = 0.8

/** The overview of a full-day poster: the nearest that frames the track, at the lowest pitch that shows enough of it, else at the one that shows the most. */
export function posterDayView(scene: DayScene, aspect: number): CameraView {
  const { path, frame, sample, exaggeration, clearanceAt } = scene
  const points = sightPoints(scene)
  const views = POSTER_PITCHES_DEG.map((pitchDeg) => {
    const at = (distance: number) => overviewView(path, frame, sample, exaggeration, aspect, FROM_NORTH, undefined, pitchDeg, distance)
    const distance = POSTER_DISTANCES.find((d) => reachInFrame(at(d), points, aspect) <= MAX_REACH) ?? POSTER_DISTANCES.at(-1)
    const view = at(distance!)
    return { view, inSight: shareInSight(view.position, points, clearanceAt) }
  })
  return (views.find((v) => v.inSight >= ENOUGH_IN_SIGHT) ?? views.reduce((best, v) => (v.inSight > best.inSight ? v : best))).view
}

/** Elevations of the turn tried (degrees over its centre), the lowest first: it shows the most sky and relief. */
const LOOP_ELEVATIONS_DEG = [16, 20, 24, 28, 32]
/** The automatic turn looks down by this much at most: the horizon stays in the frame. */
const LOOP_LOOK_DOWN_DEG = 20
/** Bearings looked from around the turn. */
const LOOP_BEARINGS = 16
/** Radii tried (metres): each is a tenth more than the one before. Past the last one the haze would hide the track. */
const LOOP_RADIUS_M = { min: 800, max: 30_000, step: 1.1 }
/** The camera stays this far over the relief (metres), looked at this many times around the turn. */
const LOOP_CLEARANCE_M = 80
const LOOP_CLEARANCE_STEPS = 72
/** Share of the track to see on average, and at the worst bearing, for an elevation to do. */
const LOOP_IN_SIGHT = { mean: 0.8, worst: 0.5 }

/** Above the elevations tried, the centre of the turn stays this far under the middle of the frame at most (as at the highest one). */
const LOOP_CENTRE_DOWN_DEG = 12
/**
 * Seen from far above, the relief stops short of the horizon: farther than automatic, the camera stays where the edge of the
 * loaded area (`AREA_MARGIN_M` around the track) is no more than this under it.
 */
const LOOP_EDGE_DEG = 8
/** Largest « Distance »: the track is small already. */
const LOOP_FARTHEST = 2

const radians = (deg: number) => (deg * Math.PI) / 180
const degrees = (rad: number) => (rad * 180) / Math.PI

/** The turn around `centre` at this elevation; the higher the camera, the more it looks down, so the track stays in the frame. */
function orbitAround(centre: Vector3, elevationDeg: number, radiusM: number, liftM = 0): LoopOrbit {
  const heightM = radiusM * Math.tan(radians(elevationDeg)) + liftM
  const lookDownDeg = Math.max(LOOP_LOOK_DOWN_DEG, degrees(Math.atan2(heightM, radiusM)) - LOOP_CENTRE_DOWN_DEG)
  return { centre, radiusM, heightM, aimM: Math.max(0, heightM - radiusM * Math.tan(radians(lookDownDeg))) }
}

/** The least height of the camera over the relief during the turn. */
function clearanceOf(orbit: LoopOrbit, clearanceAt: ClearanceAt | null): number {
  return Array.from({ length: LOOP_CLEARANCE_STEPS }, (_, i) => loopView(orbit, i / LOOP_CLEARANCE_STEPS).position).reduce(
    (least, { x, y, z }) => Math.min(least, clearanceAt?.(x, y, z) ?? Infinity),
    Infinity,
  )
}

/**
 * The turn of « Boucle »: as near as the whole track fits at every bearing, around its high point, its middle or
 * half-way between them (the one that lets the camera come nearest), and just high enough for the ridges not to hide the
 * track; when they always do, the turn that shows the most of it.
 */
export function loopOrbit(scene: DayScene, aspect: number): LoopOrbit {
  const points = sightPoints(scene)
  const { clearanceAt } = scene
  const top = points.reduce((a, b) => (b.y > a.y ? b : a))
  const middle = new Box3().setFromPoints(points).getCenter(new Vector3())
  const bearings = Array.from({ length: LOOP_BEARINGS }, (_, i) => i / LOOP_BEARINGS)
  const nearest = (centre: Vector3, elevationDeg: number) => {
    let radiusM = LOOP_RADIUS_M.min
    const fits = () => bearings.every((u) => reachInFrame(loopView(orbitAround(centre, elevationDeg, radiusM), u), points, aspect) <= MAX_REACH)
    while (radiusM < LOOP_RADIUS_M.max && !fits()) radiusM *= LOOP_RADIUS_M.step
    radiusM = Math.min(radiusM, LOOP_RADIUS_M.max)
    // over a summit in the way, never through it
    return orbitAround(centre, elevationDeg, radiusM, Math.max(0, LOOP_CLEARANCE_M - clearanceOf(orbitAround(centre, elevationDeg, radiusM), clearanceAt)))
  }
  let best: { orbit: LoopOrbit; mean: number } | null = null
  for (const elevationDeg of LOOP_ELEVATIONS_DEG) {
    const orbit = [0, 0.5, 1].map((t) => nearest(top.clone().lerp(middle, t), elevationDeg)).reduce((a, b) => (b.radiusM < a.radiusM ? b : a))
    const inSight = bearings.map((u) => shareInSight(loopView(orbit, u).position, points, clearanceAt))
    const mean = inSight.reduce((sum, share) => sum + share, 0) / inSight.length
    if (mean >= LOOP_IN_SIGHT.mean && Math.min(...inSight) >= LOOP_IN_SIGHT.worst) return orbit
    if (!best || mean > best.mean) best = { orbit, mean }
  }
  return best!.orbit
}

/** What « Distance » and « Inclinaison » can be for a turn. */
export interface LoopLimits {
  /** the automatic tilt, raised over the relief at the distance chosen */
  pitchDeg: number
  /** lowest tilt that clears the relief at every bearing, at the distance chosen */
  minPitchDeg: number
  /** largest multiple of the automatic distance, at the tilt chosen */
  maxDistance: number
}

/** The automatic turn moved by « Distance » and « Inclinaison », over the relief at every bearing; as it is by default. */
export function framedLoop(auto: LoopOrbit, { distance, pitchDeg }: LoopSettings, clearanceAt: ClearanceAt | null): { orbit: LoopOrbit; limits: LoopLimits } {
  const { distance: distances, pitchDeg: pitches } = CAMERA_RANGES
  const autoDeg = degrees(Math.atan2(auto.heightM, auto.radiusM))
  const autoM = Math.hypot(auto.radiusM, auto.heightM)
  const wantedDeg = pitchDeg || autoDeg
  const edge = Math.tan(radians(LOOP_EDGE_DEG))
  const rise = Math.sin(radians(wantedDeg)) - edge * Math.cos(radians(wantedDeg))
  const farthestM = rise > 0 ? Math.min(LOOP_RADIUS_M.max, (edge * AREA_MARGIN_M) / rise) : LOOP_RADIUS_M.max
  const maxDistance = Math.min(LOOP_FARTHEST, Math.max(1, Math.floor(farthestM / autoM / distances.step) * distances.step))
  const distanceM = autoM * Math.min(distance, maxDistance)
  const at = (deg: number) => orbitAround(auto.centre, deg, distanceM * Math.cos(radians(deg)))
  let minPitchDeg: number = pitches.max
  while (minPitchDeg > pitches.min && clearanceOf(at(minPitchDeg - 1), clearanceAt) >= LOOP_CLEARANCE_M) minPitchDeg--
  const untouched = pitchDeg === 0 && distance === 1
  return {
    orbit: untouched ? auto : at(Math.max(wantedDeg, minPitchDeg)),
    limits: untouched
      ? { pitchDeg: Math.round(autoDeg), minPitchDeg: Math.min(minPitchDeg, Math.round(autoDeg)), maxDistance }
      : { pitchDeg: Math.max(Math.round(autoDeg), minPitchDeg), minPitchDeg, maxDistance },
  }
}
