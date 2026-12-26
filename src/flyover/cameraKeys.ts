/**
 * Keyframes of the film (« Images clés », `FilmCameraKey`): camera poses pinned along the track, eased from one to the
 * next. Pure module without three.js, so the panels can use it without loading the 3D engine.
 */
import { smootherstep } from '../core/math'
import type { FilmCameraKey, KeyEase } from '../film/model'
import type { CameraSettings } from './cameraSettings'

/** The camera eases into the first camera key and back out of the last one over this (seconds at the base speed). */
export const CAMERA_KEY_EASE_S = 3

/**
 * How far the film is from a key to the next one (0..1) at the share `u` (0..1) of the way between them, for the `ease`
 * of the first of the two (`KeyEase`): camera keys and parameter keys (`film/paramKeys.ts`). Every curve is 0 at 0 and
 * 1 at 1, so the film shows each key's exact view or value.
 */
/**
 * A held key ('fixe') gives way this close to the next one (share of the way): the playhead put on a key is a rounding
 * error short of it, and must show that key, not the one held before.
 */
const HELD_END = 1e-9

export function keyEase(ease: KeyEase | undefined, u: number): number {
  const t = Math.min(1, Math.max(0, u))
  switch (ease) {
    case 'reguliere':
      return t
    case 'depart-doux':
      return t * t
    case 'arrivee-douce':
      return t * (2 - t)
    case 'fixe':
      return t < 1 - HELD_END ? 0 : 1
    default:
      return smootherstep(t)
  }
}

/**
 * Share of the ground clearance a pose between two keys gets, from `keyEase`'s `k` at `u`: 0 at a key (its view is
 * kept exact), 1 halfway to the next one; 0 too while the view holds on a key ('fixe').
 */
export const keyFreedom = (k: number, u: number) => (k > 0 && k < 1 ? 4 * u * (1 - u) : 0)

type Framing = Pick<CameraSettings, 'distance' | 'pitchDeg' | 'headingOffsetDeg'>

/** `a` → `b` at `k` (0..1): linear, the heading the shorter way round. */
function blendFraming(a: Framing, b: Framing, k: number): Framing {
  const turn = ((((b.headingOffsetDeg - a.headingOffsetDeg) % 360) + 540) % 360) - 180
  return {
    distance: a.distance + (b.distance - a.distance) * k,
    pitchDeg: a.pitchDeg + (b.pitchDeg - a.pitchDeg) * k,
    headingOffsetDeg: a.headingOffsetDeg + turn * k,
  }
}

/** Length of the ease into the first camera key and out of the last (metres): CAMERA_KEY_EASE_S at the base speed. */
export function cameraKeyEaseM(lengthM: number, durationS: number): number {
  return Math.max(1, (lengthM * CAMERA_KEY_EASE_S) / Math.max(1, durationS))
}

/**
 * Camera settings at `atM` metres along the track with the camera keys (`keys` sorted by position): between two
 * keys, from one to the next by the first one's `keyEase` (by default still at each key: no jerk); over `easeM` before the first key,
 * from the film's settings to it, and over `easeM` after the last one back to them; elsewhere the film's settings.
 */
export function keyedCamera(camera: CameraSettings, keys: readonly FilmCameraKey[], atM: number, easeM: number): CameraSettings {
  if (keys.length === 0) return camera
  const first = keys[0]
  const last = keys[keys.length - 1]
  const next = keys.findIndex((k) => k.atM > atM)
  let framing: Framing
  if (next === 0) framing = blendFraming(camera, first, smootherstep(1 - (first.atM - atM) / easeM))
  else if (next === -1) framing = blendFraming(last, camera, smootherstep((atM - last.atM) / easeM))
  else {
    const a = keys[next - 1]
    const b = keys[next]
    framing = blendFraming(a, b, keyEase(a.ease, (atM - a.atM) / (b.atM - a.atM)))
  }
  return { ...camera, ...framing }
}

/** Pose of a keyframe, without its place (`FilmCameraKey`). */
export type KeyFraming = Required<Pick<FilmCameraKey, 'distance' | 'pitchDeg' | 'headingOffsetDeg' | 'aimRightM' | 'aimAheadM'>>

/** The settings of the « Caméra » panel a key holds: changed on a key, they change the key (the others are the film's). */
export const KEY_SETTINGS = ['distance', 'pitchDeg', 'headingOffsetDeg'] as const satisfies readonly (keyof KeyFraming)[]

export const keyFraming = (k: FilmCameraKey): KeyFraming => ({
  distance: k.distance,
  pitchDeg: k.pitchDeg,
  headingOffsetDeg: k.headingOffsetDeg,
  aimRightM: k.aimRightM ?? 0,
  aimAheadM: k.aimAheadM ?? 0,
})

/** `a` → `b` at `k` (0..1), the angle (radians) the shorter way round. */
const blendTurn = (a: number, b: number, k: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k

/**
 * Keyframe pose at `atM` metres along the track (`keys` sorted by position), null without keys: between two keys,
 * from one to the next by `keyEase` (as `keyedCamera`), `weight` 1; before the first and after the last, that
 * key's pose with `weight` easing from 0 (the film's camera) over `easeM`. `free` = how far from a key the pose is
 * (0 at a key, 1 halfway between two): the share of the ground clearance it gets. `turn` (radians) = the key's
 * `turnOf`, blended like its heading: how far the reference direction its pose is placed around is turned there.
 */
export function keyPoseAt(
  keys: readonly FilmCameraKey[],
  atM: number,
  easeM: number,
  turnOf: (key: FilmCameraKey) => number = () => 0,
): { framing: KeyFraming; weight: number; free: number; turn: number } | null {
  if (keys.length === 0) return null
  const next = keys.findIndex((k) => k.atM > atM)
  if (next === 0) return { framing: keyFraming(keys[0]), weight: smootherstep(1 - (keys[0].atM - atM) / easeM), free: 0, turn: turnOf(keys[0]) }
  const last = keys[keys.length - 1]
  if (next === -1) return { framing: keyFraming(last), weight: 1 - smootherstep((atM - last.atM) / easeM), free: 0, turn: turnOf(last) }
  const a = keyFraming(keys[next - 1])
  const b = keyFraming(keys[next])
  const u = (atM - keys[next - 1].atM) / (keys[next].atM - keys[next - 1].atM)
  const k = keyEase(keys[next - 1].ease, u)
  const framing = {
    ...blendFraming(a, b, k),
    aimRightM: a.aimRightM + (b.aimRightM - a.aimRightM) * k,
    aimAheadM: a.aimAheadM + (b.aimAheadM - a.aimAheadM) * k,
  }
  return { framing, weight: 1, free: keyFreedom(k, u), turn: blendTurn(turnOf(keys[next - 1]), turnOf(keys[next]), k) }
}

/** The 3D view as a keyframe at the marker, and its bearing (degrees from north); null when there is no flight to frame. */
export type KeyCapture = () => { atM: number; framing: KeyFraming; bearingDeg: number } | null
let keyCapture: KeyCapture | null = null

/**
 * « Ajouter une image clé »: the scene (scene/FlyoverRig.tsx) registers how to read its camera, so the UI does not load
 * three.js.
 */
export function registerKeyCapture(capture: KeyCapture): () => void {
  keyCapture = capture
  return () => {
    if (keyCapture === capture) keyCapture = null
  }
}

export function captureKey(): ReturnType<KeyCapture> {
  return keyCapture?.() ?? null
}
