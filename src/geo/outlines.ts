/** An outline: rings of [lon, lat] (the outlines themselves are in `countryOutlines.ts`, loaded on demand). */
import type { LonLat, LonLatBounds } from '../core/types'

export type Outline = readonly (readonly (readonly [number, number])[])[]

/** How far outside an outline a place still counts as inside (degrees, about the simplification: a coast, a border). */
const OUTLINE_MARGIN_DEG = 0.015

/** True when `at` lies inside one of the rings (even-odd rule), or within OUTLINE_MARGIN_DEG of one. */
export function insideOutline({ lon, lat }: LonLat, outline: Outline): boolean {
  const m = OUTLINE_MARGIN_DEG
  const around: [number, number][] = [
    [0, 0],
    [m, 0],
    [-m, 0],
    [0, m],
    [0, -m],
  ]
  return around.some(([dx, dy]) => insideRings(lon + dx, lat + dy, outline))
}

function insideRings(lon: number, lat: number, outline: Outline): boolean {
  return outline.some((ring) => {
    let inside = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[i]
      const [x2, y2] = ring[j]
      if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside
    }
    return inside
  })
}

/**
 * The French overseas islands where the Géoplateforme has both the photos and Plan IGN (checked 2026-12-27, docs/sources.md): the
 * extent of each in Natural Earth plus about 4 km. A box stands for the outline of an island (French Guiana has a real one).
 * Photos and map at z19, the map at z18 in Saint-Pierre-et-Miquelon: the level above answers 404 and the loader draws the coarser tile.
 */
export const FRANCE_ISLANDS: readonly LonLatBounds[] = [
  { west: -61.85, south: 15.8, east: -60.95, north: 16.55 }, // Guadeloupe
  { west: -61.28, south: 14.36, east: -60.76, north: 14.92 }, // Martinique
  { west: 55.18, south: -21.42, east: 55.9, north: -20.82 }, // Réunion
  { west: 45.0, south: -13.03, east: 45.33, north: -12.6 }, // Mayotte
  { west: -56.44, south: 46.72, east: -56.1, north: 47.18 }, // Saint-Pierre-et-Miquelon
  { west: -63.18, south: 18.05, east: -62.97, north: 18.14 }, // Saint-Martin, the French part (white tiles at Philipsburg)
  { west: -62.95, south: 17.85, east: -62.76, north: 17.98 }, // Saint-Barthélemy
]

/** Photos only, at z18 (Plan IGN answers 404 there at every zoom). French Polynesia has neither (404 at Papeete from z13). */
export const FRANCE_ISLANDS_PHOTOS: readonly LonLatBounds[] = [
  { west: -176.25, south: -13.4, east: -176.08, north: -13.17 }, // Wallis
  { west: -178.22, south: -14.38, east: -177.98, north: -14.2 }, // Futuna and Alofi
  { west: 163.55, south: -22.75, east: 168.2, north: -19.55 }, // New Caledonia: Grande Terre, the Loyalty Islands, Belep, Île des Pins
]
