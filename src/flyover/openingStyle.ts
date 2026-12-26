/**
 * « Début du film » other than the title card: 'horizon' (the title rises behind the mountains, then the camera leaves for
 * the flight) and 'relief' (a flat map of the place becomes the relief). Everything here is a pure function of the film
 * time and of a plan made once (scene/openingPlan.ts): the preview and the export draw the same frames.
 */
import { Vector3 } from 'three'
import { smootherstep } from '../core/math'
import type { LocalFrame } from '../core/types'
import type { FilmClock } from '../film/clock'
import type { FilmOpening } from '../overlay/settings'
import type { CameraView } from './camera'
import { CAMERA_FOV_DEG } from './cameraSettings'
import { blendViews, liftedBlend, type FilmView } from './filmCamera'
import type { HeightSampler } from './flights'

/** Half the height of the frame, one metre away. */
export const TAN_HALF_FOV = Math.tan((CAMERA_FOV_DEG * Math.PI) / 360)

/** Length the timings below are written for (seconds), given to an opening when one of these styles is chosen: another length stretches them. */
export const OPENING_STYLE_S = 7
/** 'horizon': the title comes up, the camera leaves, the title goes down. */
const RISE_S = [0.4, 2.3] as const
const LEAVE_S = 3.7
const SET_S = [4.05, 5.85] as const
/** 'relief': the track draws itself, the photo replaces the map, the camera leaves the map, the relief comes up, the drawn track goes back to its start. */
const DRAW_S = [0.3, 1.6] as const
const PHOTO_S = [1.5, 2.7] as const
const MAP_LEAVE_S = 1.6
const RELIEF_S = [3.5, 5.7] as const
const UNDRAW_S = [0.62 * OPENING_STYLE_S, OPENING_STYLE_S] as const
/** The names, the clouds and the blur of the lens come back once the title is down or the relief up. */
const BACK_S = [5.7, OPENING_STYLE_S] as const

/** The relief is never quite flat: a height of zero has no normals. */
const FLATTEST = 0.002
/** While the relief is flat, what lies on it is told apart by height alone (metres over the ground): the water and the glaciers, the map over them, the track over the map. */
export const FLAT_LIFT_M = { draped: 4, map: 8, track: 12 } as const

export type OpeningClock = Pick<FilmClock, 'openingStyle' | 'openingS'>

const during = (clock: OpeningClock, style: FilmOpening, timeS: number) => clock.openingStyle === style && timeS < clock.openingS
/** Progress (0 to 1, eased) of a move of the opening at film time `timeS`. */
const move = ([from, to]: readonly [number, number], timeS: number, openingS: number) =>
  smootherstep(((timeS / openingS) * OPENING_STYLE_S - from) / (to - from))

/** Share (0 to 1) of what would hide the title or the map at `timeS`: names, clouds, haze, blur of the lens. 1 out of these openings. */
export const besideOpening = (clock: OpeningClock, timeS: number): number =>
  clock.openingStyle === 'carte' || timeS >= clock.openingS ? 1 : move(BACK_S, timeS, clock.openingS)

// ---------------------------------------------------------------------------
// 'horizon'
// ---------------------------------------------------------------------------

/** Where the title stands and the view it is seen from. */
export interface HorizonPlan {
  view: CameraView
  /** aspect of the frame it was made for (width / height) */
  aspect: number
  /** the skyline under the middle of the title, just behind the farthest crest, and its distance (metres) */
  crest: Vector3
  distanceM: number
  headingRad: number
  /** how far the skyline goes down under the title (metres at that distance): the title starts below it */
  dipM: number
}

export const showsHorizon = (clock: OpeningClock, timeS: number): boolean => during(clock, 'horizon', timeS)

/** How much of the title is up at `timeS`: 0 below the skyline, 1 above it. */
export const titleUp = (timeS: number, openingS: number): number => move(RISE_S, timeS, openingS) * (1 - move(SET_S, timeS, openingS))

/** From the view of the title, a slow push, then one move to the `flight`. */
export function horizonView(
  plan: HorizonPlan,
  timeS: number,
  openingS: number,
  flight: FilmView,
  frame: LocalFrame,
  sample: HeightSampler | null,
  exaggeration: number,
): FilmView {
  const k = 0.05 * smootherstep(timeS / openingS) + 0.95 * move([LEAVE_S, OPENING_STYLE_S], timeS, openingS)
  return { ...flight, ...liftedBlend(plan.view, flight, k, flight, frame, sample, exaggeration) }
}

// ---------------------------------------------------------------------------
// 'relief'
// ---------------------------------------------------------------------------

/** The map seen from above, and the way down to the flight. */
export interface MapPlan {
  /** the map, north up; its target is the middle of the track, at the height the relief is flattened to */
  view: CameraView
  /** over the middle of the track, on the side the flight looks from: bends the way down */
  via: CameraView
  /** how much farther the camera stands on the way so the track stays in a narrow frame while the view turns (0: no more) */
  stepBack: number
}

export const showsMap = (clock: OpeningClock, timeS: number): boolean => during(clock, 'relief', timeS)

/** Height of the relief at `timeS`, as a share of its own: flat on the map, 1 out of this opening. */
export const reliefShare = (clock: OpeningClock, timeS: number): number =>
  showsMap(clock, timeS) ? Math.max(FLATTEST, move(RELIEF_S, timeS, clock.openingS)) : 1

/** How far the photo has replaced the map, from the track outwards. */
export const photoShare = (timeS: number, openingS: number): number => move(PHOTO_S, timeS, openingS)

/** Share of the track drawn on the map at `timeS`; null out of this opening (the track is then drawn as in the flight). */
export const mapDrawnShare = (clock: OpeningClock, timeS: number): number | null =>
  showsMap(clock, timeS) ? move(DRAW_S, timeS, clock.openingS) * (1 - move(UNDRAW_S, timeS, clock.openingS)) : null

/** From the map to the `flight` in one curved move, while the relief comes up under the camera. */
export function mapView(plan: MapPlan, timeS: number, openingS: number, relief: number, flight: FilmView, frame: LocalFrame, exaggeration: number): FilmView {
  const k = 0.04 * smootherstep(timeS / openingS) + 0.96 * move([MAP_LEAVE_S, OPENING_STYLE_S], timeS, openingS)
  const flatY = plan.view.target.y
  // the ground at the start is not at its height yet: the flight's view goes up with it
  const up = new Vector3(0, (flatY - flight.target.y) * (1 - relief), 0)
  const landing: CameraView = { target: flight.target.clone().add(up), position: flight.position.clone().add(up) }
  // no height sampler: the relief it knows is not the one shown
  const blend = (a: CameraView, b: CameraView) => blendViews(a, b, k, frame, null, exaggeration)
  const { target, position } = blend(blend(plan.view, plan.via), blend(plan.via, landing))
  const back = 1 + plan.stepBack * 6.75 * k * (1 - k) ** 2 // 6.75 k (1 - k)²: up to 1, a third of the way
  const marker = flight.marker.clone()
  marker.y = flatY + (marker.y - flatY) * relief + FLAT_LIFT_M.track * (1 - relief)
  return { ...flight, target, position: position.clone().sub(target).multiplyScalar(back).add(target), marker }
}
