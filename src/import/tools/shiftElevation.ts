import type { TrackSegment } from '../../core/types'
import type { Segments } from './common'

/**
 * « Recaler l'altitude »: `offsetM` (signed, metres) added to every recorded elevation, for a device that read too high
 * or too low all along. Unchanged for an offset of zero or a track without elevation.
 */
export function shiftElevation(segments: Segments, offsetM: number): Segments {
  if (!Number.isFinite(offsetM) || offsetM === 0) return segments
  const recorded = (ele: number | undefined): ele is number => ele !== undefined && Number.isFinite(ele)
  if (!segments.some((s) => s.points.some((p) => recorded(p.ele)))) return segments
  return segments.map((segment): TrackSegment => ({
    points: segment.points.map((p) => (recorded(p.ele) ? { ...p, ele: Math.round((p.ele + offsetM) * 10) / 10 } : p)),
  }))
}
