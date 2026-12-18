/**
 * Smoothing of the flight camera in film time (`settings.camera`): the aim point (« Lissage de la visée ») and the
 * camera (« Lissage de la caméra ») follow the marker's progress averaged over a window of film time, so speed changes,
 * pauses and stops ease the view instead of jerking it; « Fin en douceur » slows the camera to a stop at the end; the
 * camera takes ahead the height the relief will need (`anticipatedRaise`). See docs/architecture/flyover-camera.md "Flyover", Smoothing in
 * film time.
 *
 * The progress is averaged rather than the placements: at constant speed the average is the progress itself, the
 * averaged point stays on the track (no corner cut), and a sample costs a clock look-up instead of a camera placement.
 * Raised-cosine weights over TIME_SMOOTHING_SAMPLES fixed offsets keep it a pure function of the film time (the export
 * renders any frame alone). The clock holds the progress outside the flight, so the windows reach across its edges
 * without a jump.
 */
import type { FilmClock } from '../film/clock'
import { smoothMax, type CameraViewOptions } from './camera'
import type { CameraSettings } from './cameraSettings'

/** Samples of a smoothing window (fixed: the cost does not grow with the window). */
export const TIME_SMOOTHING_SAMPLES = 21

/** Offsets in the window (share of its length, centred: the middle sample at 0) and their raised-cosine weights (sum 1). */
const OFFSETS = Array.from({ length: TIME_SMOOTHING_SAMPLES }, (_, i) => (i + 0.5) / TIME_SMOOTHING_SAMPLES - 0.5)
const RAW_WEIGHTS = OFFSETS.map((u) => 1 + Math.cos(2 * Math.PI * u))
const WEIGHT_SUM = RAW_WEIGHTS.reduce((sum, w) => sum + w, 0)
const WEIGHTS = RAW_WEIGHTS.map((w) => w / WEIGHT_SUM)

type Smoothing = Pick<CameraSettings, 'aimSmoothingS' | 'cameraSmoothingS' | 'endingS'>

/** True when the camera moves with the film time while the marker holds still (a stop's hold). */
export function smoothsInTime(camera: Smoothing): boolean {
  return camera.aimSmoothingS > 0 || camera.cameraSmoothingS > 0 || camera.endingS > 0
}

/**
 * Raised-cosine average of `f` over the `windowS` seconds centred on `timeS` (`f(timeS)` without a window); exact where
 * `f` is constant (a stop's hold longer than the window holds the camera still).
 */
export function windowAverage(f: (timeS: number) => number, timeS: number, windowS: number): number {
  const centre = f(timeS)
  if (!(windowS > 0)) return centre
  let sum = 0
  for (let i = 0; i < TIME_SMOOTHING_SAMPLES; i++) {
    if (OFFSETS[i] !== 0) sum += WEIGHTS[i] * (f(timeS + OFFSETS[i] * windowS) - centre)
  }
  return centre + sum
}

/** The ground speed of the marker is read over ± this much film time. */
const GROUND_SPEED_WINDOW_S = 0.5

/** Ground speed of the marker at film time `timeS` (metres per second of film, the pacing and the speed portions included). */
export function groundSpeedMps(clock: Pick<FilmClock, 'progressAtTime'>, timeS: number, lengthM: number): number {
  return (
    (Math.max(0, clock.progressAtTime(timeS + GROUND_SPEED_WINDOW_S) - clock.progressAtTime(timeS - GROUND_SPEED_WINDOW_S)) * lengthM) /
    (2 * GROUND_SPEED_WINDOW_S)
  )
}

/**
 * Anticipated raise of the flight camera. The clearance rules of `computeCameraView` (ground clearance, sight
 * line to the marker) raise the camera by what the relief needs at that very instant: that raise changes fast as the
 * marker and the camera sweep the relief (0 → 590 m in half a second down a pass), so the camera jumped and shook.
 * Instead, the camera takes the raises of the fixed film instants k × ANTICIPATION_STEP_S around now: all of each within
 * ANTICIPATION_HOLD_S of now, less and less of it out to ANTICIPATION_REACH_S (raised cosine), the largest one counting.
 * So the camera starts climbing ANTICIPATION_REACH_S before the relief needs it, holds the height through, and comes
 * down as gently after; an instant's raise is the same from frame to frame (its marker and camera stay put), so nothing
 * shakes. Longer reach: earlier and gentler climbs, but a camera kept higher for longer. With no hold, the camera keeps
 * all of a raise only at its own instant: between two instants 0.5 s apart it sagged by up to 4 % and the marker hid
 * behind a crest a frame or two longer as the camera came down; 0.25 s apart, at most 1 %.
 */
export const ANTICIPATION_STEP_S = 0.25
export const ANTICIPATION_HOLD_S = 0
export const ANTICIPATION_REACH_S = 2

/**
 * The raises are eased into one over this band (`smoothMax`), so the camera has no kink when another instant's raise
 * becomes the largest (a plain maximum jolted the camera 4 times as hard); the eased raise is at most this much above
 * the largest.
 */
const ANTICIPATION_EASE_M = 80

/** Share of the raise of an instant `offsetS` away that is kept: 1, then a raised cosine down to 0. */
export function anticipationWeight(offsetS: number): number {
  const s = Math.abs(offsetS)
  if (s <= ANTICIPATION_HOLD_S) return 1
  if (s >= ANTICIPATION_REACH_S) return 0
  return 0.5 + 0.5 * Math.cos((Math.PI * (s - ANTICIPATION_HOLD_S)) / (ANTICIPATION_REACH_S - ANTICIPATION_HOLD_S))
}

/** Raise of the camera at film time `timeS` from the raises `raiseAt` of the instants around (see ANTICIPATION_STEP_S). */
export function anticipatedRaise(raiseAt: (instantS: number) => number, timeS: number): number {
  let raise = 0
  for (let k = Math.ceil((timeS - ANTICIPATION_REACH_S) / ANTICIPATION_STEP_S); k * ANTICIPATION_STEP_S < timeS + ANTICIPATION_REACH_S; k++) {
    const instantS = k * ANTICIPATION_STEP_S
    const weight = anticipationWeight(instantS - timeS)
    if (weight <= 0) continue
    const share = weight * raiseAt(instantS)
    // eased over a band no wider than the share itself, so an instant that needs no raise adds nothing
    if (share > 0) raise = raise > 0 ? smoothMax(raise, share, Math.min(ANTICIPATION_EASE_M, share)) : share
  }
  return raise
}

/**
 * Time eased to a stop at `endS`: unchanged until `easeS` before it, then slowing down at a constant rate (speed 1 → 0,
 * no kink where it starts), held after `endS` at `endS - easeS / 2`.
 */
export function easedEndTimeS(timeS: number, endS: number, easeS: number): number {
  if (!(easeS > 0) || timeS <= endS - easeS) return timeS
  const u = Math.min(1, (timeS - (endS - easeS)) / easeS)
  return endS - easeS + easeS * (u - (u * u) / 2)
}

/**
 * Time-smoothing options of the flight camera at film time `timeS`: progress of the aim point and of the camera
 * (absent: the marker's), time of the time-based motions (`motionS`, flight time; orbit and cinema styles) with the
 * ending ease. The aim keeps following the marker to the end of the flight: the camera stops and turns to watch it.
 */
export function timeSmoothing(
  clock: Pick<FilmClock, 'progressAtTime' | 'openingS' | 'flightS'>,
  timeS: number,
  motionS: number,
  camera: Smoothing,
): Pick<CameraViewOptions, 'aimProgress' | 'cameraProgress' | 'timeS'> {
  const progressAt = (t: number) => clock.progressAtTime(t)
  const easeS = Math.min(camera.endingS, clock.flightS)
  const cameraTimeS = easedEndTimeS(timeS, clock.openingS + clock.flightS, easeS)
  return {
    aimProgress: camera.aimSmoothingS > 0 ? windowAverage(progressAt, timeS, camera.aimSmoothingS) : undefined,
    cameraProgress: camera.cameraSmoothingS > 0 || cameraTimeS !== timeS ? windowAverage(progressAt, cameraTimeS, camera.cameraSmoothingS) : undefined,
    timeS: easedEndTimeS(motionS, clock.flightS, easeS),
  }
}

/** Film time over which `motionShares` reads the speed (seconds): the lead room and the bank ease in and out over about this. */
export const MOTION_WINDOW_S = 2

/**
 * How fast the marker and the camera's point of the track move around `timeS`, each as a share of the speed of a flight
 * at constant pace (1 at speed x1 without pause; `durationS` = flyover duration at x1): the progress gained over the
 * MOTION_WINDOW_S centred on `timeS`, so it eases to 0 into a stop, a pause or a shot (the clock holds the progress)
 * instead of jumping, and the camera's one follows the smoothing in film time and « Fin en douceur ». « Espace devant »
 * and « Inclinaison dans les virages » (camera.ts) scale with them, whatever the film does around.
 */
export function motionShares(
  clock: Pick<FilmClock, 'progressAtTime' | 'openingS' | 'flightS'>,
  timeS: number,
  camera: Smoothing,
  durationS: number,
): { marker: number; camera: number } {
  const marker = (t: number) => clock.progressAtTime(t)
  const cameraAt = (t: number) => timeSmoothing(clock, t, t, camera).cameraProgress ?? marker(t)
  const share = (progressAt: (t: number) => number) =>
    Math.max(0, ((progressAt(timeS + MOTION_WINDOW_S / 2) - progressAt(timeS - MOTION_WINDOW_S / 2)) * durationS) / MOTION_WINDOW_S)
  return { marker: share(marker), camera: share(cameraAt) }
}
