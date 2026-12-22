/**
 * « Limites »: the boundaries drawn on the relief (`settings.boundaries`), as the project keeps them. Their geometry is
 * in the project, so that the film plays and exports the same without the network. Pure and light: the first screen loads
 * it. Where they come from (OpenStreetMap, a file) is in `boundarySearch.ts`, how they are drawn in scene/BoundaryLayer.tsx.
 */
import { isHexColor, isRecord } from '../core/guards'

export interface Boundary {
  /** "relation/9407" or "way/45" (OpenStreetMap), "file/…" for an imported file */
  id: string
  /** shown by a 3D label; empty: no label */
  name: string
  /** '#rrggbb' */
  color: string
  dash: 'tirets' | 'plein'
  /** the parts of the boundary around the track, [lon, lat] */
  lines: [number, number][][]
}

/** Most boundaries of a project, and most points of one: 8,000 points in all, about 150 kB of project before compression. */
export const MAX_BOUNDARIES = 8
export const MAX_BOUNDARY_POINTS = 1000
export const BOUNDARY_NAME_MAX = 60
export const BOUNDARY_COLOR = '#FFFFFF'
/** Prefix of the id of a boundary read from a file. */
export const FILE_ID = 'file/'

/** A position: [lon, lat], maybe followed by an elevation. */
export const isPosition = (p: unknown): p is [number, number] =>
  Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90

function isBoundary(b: unknown): b is Boundary {
  return (
    isRecord(b) &&
    typeof b.id === 'string' &&
    typeof b.name === 'string' &&
    isHexColor(b.color) &&
    (b.dash === 'tirets' || b.dash === 'plein') &&
    Array.isArray(b.lines) &&
    b.lines.every((line) => Array.isArray(line) && line.length >= 2 && line.every(isPosition)) &&
    b.lines.flat().length <= MAX_BOUNDARY_POINTS
  )
}

export function isValidBoundaries(list: readonly unknown[]): boolean {
  return list.length <= MAX_BOUNDARIES && list.every(isBoundary) && new Set(list.map((b) => (b as Boundary).id)).size === list.length
}

/** Whether OpenStreetMap is credited for some of `boundaries` (the others come from a file of the user). */
export const hasOsmBoundaries = (boundaries: readonly Boundary[]): boolean => boundaries.some((b) => !b.id.startsWith(FILE_ID))
