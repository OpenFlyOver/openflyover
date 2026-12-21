import type { TrackPoint, TrackSegment } from '../../core/types'
import type { Segments } from './common'

/**
 * « Recaler l'altitude sur le relief »: every point takes the height of the ground under it (`ground`, metres, NaN where
 * unknown: that point keeps its own), for a device that read a wrong elevation. The same array when no point changes.
 */
export function groundElevation(segments: Segments, ground: (point: TrackPoint) => number): Segments {
  let changed = false
  const out = segments.map((segment): TrackSegment => {
    const points = segment.points.map((p) => {
      const ele = Math.round(ground(p) * 10) / 10
      if (!Number.isFinite(ele) || ele === p.ele) return p
      changed = true
      return { ...p, ele }
    })
    return { points }
  })
  return changed ? out : segments
}
