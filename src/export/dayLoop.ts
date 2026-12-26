/**
 * « Boucle »: a short film that repeats without a cut. The camera turns once around the outing while the sun goes from
 * dawn to evening; the evening then dissolves into the dawn, the camera still turning: a night would only be a dark hole
 * in the middle. Pure functions of the share `u` (0..1) of the loop, the same at 0 and 1.
 */
import { Vector3 } from 'three'
import { smootherstep } from '../core/math'
import type { CameraView } from '../flyover/camera'
import type { SolarDay } from '../flyover/sun'
import { daylightSpan } from './dayMix'

export const LOOP_S = 12
/** Fewer frames per second make an even turn judder. */
export const LOOP_MIN_FPS = 30
/**
 * Seconds before the end at which the labels go back to those of the first frame: which of two neighbours has its name
 * depends on which came first, so the names of the last frame would not be those of the first by themselves.
 */
export const LOOP_CLOSING_S = 1

/** Hours left out at both ends of the day. */
const EDGE_H = 0.2
/** Share of the loop over which the evening dissolves into the dawn. */
const FADE = 0.1
/** Share of the loop already gone on the first frame, the picture a feed shows: the morning, not the dissolve. */
const LEAD = 0.14
/** Around dawn and dusk (hours) the sun goes up to `1 + GOLDEN` times slower: the light changes most there. */
const GOLDEN = 1
const GOLDEN_WIDTH_H = 1.2
const HOUR_STEPS = 1200

export interface LoopLight {
  /** solar hour the scene is lit at */
  hour: number
  /** a second light to draw over the first, with its weight; null outside the dissolve */
  over: { hour: number; weight: number } | null
}

/** The light at each share of the loop, null for a day without daylight (polar night). */
export function loopLight(day: SolarDay): ((u: number) => LoopLight) | null {
  const span = daylightSpan(day)
  if (!span) return null
  const [from, to] = [span[0] + EDGE_H, span[1] - EDGE_H]
  const near = (h: number, at: number) => Math.exp(-(((h - at) / GOLDEN_WIDTH_H) ** 2))
  /** time spent up to each step of the day */
  const spent = [0]
  for (let i = 0; i < HOUR_STEPS; i++) {
    const h = from + ((to - from) * (i + 0.5)) / HOUR_STEPS
    spent.push(spent[i] + 1 + GOLDEN * (near(h, from) + near(h, to)))
  }
  /** `s`: 0 at dawn, 1 + FADE at dusk */
  const hourAt = (s: number) => {
    const at = (Math.min(1 + FADE, s) / (1 + FADE)) * spent[HOUR_STEPS]
    const next = Math.max(
      1,
      spent.findIndex((t) => t >= at),
    )
    return from + ((to - from) * (next - (spent[next] - at) / (spent[next] - spent[next - 1]))) / HOUR_STEPS
  }
  return (u) => {
    const s = (u + LEAD) % 1
    return { hour: hourAt(s), over: s < FADE ? { hour: hourAt(1 + s), weight: 1 - smootherstep(s / FADE) } : null }
  }
}

/** An even turn of the camera around the vertical of `centre` (local frame, metres). */
export interface LoopOrbit {
  centre: Vector3
  radiusM: number
  heightM: number
  /** height of the point looked at over `centre`: above it the frame keeps its sky */
  aimM: number
}

/** Bearing of the camera at the start (degrees from the north): the morning light comes from the side. */
const START_DEG = -50

/** The camera at share `u`, turning against the sun so that the light keeps changing side. */
export function loopView({ centre, radiusM, heightM, aimM }: LoopOrbit, u: number): CameraView {
  const angle = (START_DEG * Math.PI) / 180 - 2 * Math.PI * u
  return {
    position: new Vector3(centre.x + radiusM * Math.sin(angle), centre.y + heightM, centre.z - radiusM * Math.cos(angle)),
    target: new Vector3(centre.x, centre.y + aimM, centre.z),
  }
}
