/**
 * Where the lights of the villages stand at night (pure, deterministic): the same places always give the same lights, so the
 * export draws what the preview shows. The places are those already loaded for the labels (osm/store.ts `features`), at most
 * MAX_LANDMARK_DISTANCE_M from a track, whatever the labels show: nothing is asked for the lights.
 * Drawn by VillageLights.tsx; see docs/architecture/atmosphere.md "Lights at night".
 */
import type { LonLat } from '../core/types'
import { parsePopulation } from '../osm/landmarks'
import { M_PER_DEG, type OsmFeature } from '../osm/overpass'
import { hash01 } from './forestPoints'

export interface VillageLight extends LonLat {
  /** distance to the middle of its place (metres) */
  offsetM: number
  /** size of the light, 0.7 to 1.3 */
  size: number
  /** [0, 1): from orange to pale yellow; also the order the lights come on at dusk */
  tone: number
}

/** The lights of one place; `lon`, `lat`: its middle. */
export interface VillageLights extends LonLat {
  lights: VillageLight[]
}

/** Inhabitants of a place OpenStreetMap gives no population for, by its `place` value. */
const USUAL_POPULATION: Readonly<Record<string, number>> = { city: 80_000, town: 8_000, village: 500, hamlet: 40 }
export const MAX_LIGHTS_PER_PLACE = 120

/** How many lights a place has, and how far from its middle they reach (metres): 11 within 110 m for a hamlet, 70 within 900 m for a town. */
export function lightsOf(population: number): { count: number; radiusM: number } {
  return { count: Math.min(MAX_LIGHTS_PER_PLACE, Math.round(3 * population ** 0.35)), radiusM: Math.min(2500, 25 * population ** 0.4) }
}

/** An integer from the OSM id of a place (FNV-1a): the seed of its lights. */
function seedOf(id: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193)
  return h
}

/** The lights of every place of `features` (one list per track; a place near two tracks counts once), denser in the middle of each. */
export function scatterVillageLights(features: Iterable<readonly OsmFeature[]>): VillageLights[] {
  const places = new Map<string, VillageLights>()
  for (const list of features) {
    for (const f of list) {
      if (f.kind !== 'place' || places.has(f.id)) continue
      const { count, radiusM } = lightsOf(parsePopulation(f.population) ?? USUAL_POPULATION[f.detail ?? ''] ?? USUAL_POPULATION.hamlet)
      const seed = seedOf(f.id)
      const lonPerM = 1 / (M_PER_DEG * Math.cos((f.lat * Math.PI) / 180))
      const lights = Array.from({ length: count }, (_, i): VillageLight => {
        const offsetM = radiusM * hash01(seed, i, 1) ** 0.75
        const angle = 2 * Math.PI * hash01(seed, i, 2)
        return {
          lon: f.lon + offsetM * Math.cos(angle) * lonPerM,
          lat: f.lat + (offsetM * Math.sin(angle)) / M_PER_DEG,
          offsetM,
          size: 0.7 + 0.6 * hash01(seed, i, 3),
          tone: hash01(seed, i, 4),
        }
      })
      places.set(f.id, { lon: f.lon, lat: f.lat, lights })
    }
  }
  return [...places.values()]
}

/** Whether a light `riseM` above or below the middle of its place stays: a village keeps to its valley, it does not climb the cliff above. */
export function onVillageGround(offsetM: number, riseM: number): boolean {
  return Math.abs(riseM) <= 10 + 0.25 * offsetM
}
