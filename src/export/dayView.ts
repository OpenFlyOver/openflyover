/**
 * Where the camera of « Journée entière » stands: a view of the whole track over the relief, with the sky, that no ridge
 * hides. Pure functions of the track and the relief.
 */
import { PerspectiveCamera, Vector3 } from 'three'
import type { LocalFrame } from '../core/types'
import type { CameraView } from '../flyover/camera'
import { CAMERA_FOV_DEG } from '../flyover/cameraSettings'
import { lookAtView, overviewView } from '../flyover/filmCamera'
import type { HeightSampler } from '../flyover/flights'
import { samplePath, type TrackPath } from '../flyover/path'
import { lineOfSightClearance, type ClearanceAt } from '../scene/labelModel'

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
