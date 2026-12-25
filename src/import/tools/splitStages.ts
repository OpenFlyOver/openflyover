/**
 * « Découper en étapes »: one track becomes several, one per stage, cut at chosen points (a day, a long pause, a place
 * picked by hand). Pure functions; the points are addressed by one running index over every segment, as in the other tools.
 */
import { linesOf } from '../../core/harmonies'
import type { Flight, Track } from '../../core/types'
import { assignColors } from '../index'
import { computeBounds, computeStats } from '../stats'
import { cumulativeOf } from './distanceMap'
import type { DistanceMap } from './distanceMap'
import type { Segments } from './common'
import type { Pause } from './removePauses'
import { trim } from './trim'

/**
 * A cut between two stages: the last point of the stage before and the first point of the stage after. The same point
 * for a cut on the route; two points around a night or a pause, whose time then counts in no stage.
 */
export interface StageCut {
  endsAt: number
  startsAt: number
}

/** The points of a stage, first and last included. */
export interface StageRange {
  from: number
  to: number
}

/** A long pause: staying this close (metres), wider than a coffee stop since the GPS wanders for hours, for at least the time chosen (seconds). */
export const STAGE_PAUSE_RADIUS_M = 50
export const STAGE_PAUSE_RANGE = { min: 120, max: 7200, step: 60 }
export const DEFAULT_STAGE_PAUSE_S = 1800

/** Two long pauses closer than this along the track are one: the GPS jumped during a night at the same place. */
const SAME_PLACE_M = 100

/** The cuts at the pauses of `minDurationS` or more: the stage before ends as the pause starts, the next starts as it ends. */
export function pauseCuts(segments: Segments, pauses: readonly Pause[], minDurationS: number): StageCut[] {
  const dist = cumulativeOf(segments)
  const cuts: StageCut[] = []
  for (const { fromIndex, toIndex, durationS } of pauses) {
    if (durationS < minDurationS) continue
    const last = cuts.at(-1)
    if (last && dist[fromIndex] - dist[last.startsAt] < SAME_PLACE_M) last.startsAt = toIndex
    else cuts.push({ endsAt: fromIndex, startsAt: toIndex })
  }
  return cuts
}

/** The stages `cuts` make of the track, in order: a cut that would leave a stage without any length is ignored. */
export function stageRanges(segments: Segments, cuts: readonly StageCut[]): StageRange[] {
  const dist = cumulativeOf(segments)
  const last = dist.length - 1
  const ranges: StageRange[] = []
  let from = 0
  for (const { endsAt, startsAt } of [...cuts].sort((a, b) => a.endsAt - b.endsAt)) {
    if (!(dist[endsAt] > dist[from]) || !(dist[last] > dist[startsAt])) continue
    ranges.push({ from, to: endsAt })
    from = startsAt
  }
  return [...ranges, { from, to: last }]
}

/** The part of `flights` between `startM` and `endM`, in metres from `startM`. */
function flightsWithin(flights: readonly Flight[], startM: number, endM: number): Flight[] {
  return flights.flatMap(({ maxHeightM, maxHeightAtM, ...flight }) => {
    if (flight.startM >= endM || flight.endM <= startM) return []
    const top = maxHeightAtM !== undefined && maxHeightAtM >= startM && maxHeightAtM <= endM ? { maxHeightM, maxHeightAtM: maxHeightAtM - startM } : {}
    return [{ ...flight, startM: Math.max(flight.startM, startM) - startM, endM: Math.min(flight.endM, endM) - startM, ...top }]
  })
}

/**
 * `track` as one track per stage, called `names`, coloured one after the other in the palette of its harmony from its own colour. The
 * activity and the clock stay, the waypoints go with the first stage (as those of a file with several tracks), and the
 * figures corrected by hand go: they were those of the whole track. The last stage keeps the id of the track, so that
 * what the film ties to the end of it (the transition to the next track) still follows it.
 */
export function splitStages(track: Track, ranges: readonly StageRange[], names: readonly string[]): Track[] {
  const dist = cumulativeOf(track.segments)
  const { statsOverride: _override, elevationFilled: _filled, flights, waypoints, ...kept } = track
  const stages = ranges.map(({ from, to }, k): Track => {
    const segments = trim(track.segments, from, to)
    const stage: Track = { ...kept, name: names[k], segments, stats: computeStats(segments), bounds: computeBounds(segments) }
    if (k < ranges.length - 1) stage.id = crypto.randomUUID()
    if (k === 0 && waypoints) stage.waypoints = waypoints
    const flown = flightsWithin(flights ?? [], dist[from], dist[to])
    if (flown.length > 0) stage.flights = flown
    return stage
  })
  const palette = linesOf(track.color)
  assignColors(stages, Math.max(0, palette.indexOf(track.color.toUpperCase())), palette)
  stages[0].color = track.color
  return stages
}

/** Where the places of the track are along its stages flown one after the other: only the steps between two stages (a night, a pause) are gone. */
export function stageDistances(segments: Segments, ranges: readonly StageRange[]): DistanceMap {
  const dist = cumulativeOf(segments)
  const gaps = ranges.slice(1).map((range, k) => ({ startM: dist[ranges[k].to], lengthM: dist[range.from] - dist[ranges[k].to] }))
  return {
    map: (d) => d - gaps.reduce((sum, { startM, lengthM }) => sum + Math.min(lengthM, Math.max(0, d - startM)), 0),
    removed: () => false,
  }
}
