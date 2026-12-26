/**
 * What « Début du film » needs before it can play (the skyline of 'horizon', the map of 'relief'), and why it cannot. The
 * search and the drawing are loaded with the first film that uses them (`OpeningScene`); this store stays small.
 */
import { create } from 'zustand'
import type { HorizonPlan, MapPlan } from '../flyover/openingStyle'
import type { FilmOpening } from '../overlay/settings'
import { playsBilan } from '../flyover/sequence'
import { useAppStore, type AppState } from '../state/store'

/** No crest high enough around the start; the track leaves France, where the map stops; the data could not be loaded. */
export type OpeningObstacle = 'flat' | 'abroad' | 'failed'

/** The flat map laid over the photo. */
export interface MapSheet {
  picture: OffscreenCanvas
  /** its north-west and south-east corners in the local frame (metres), and its height */
  west: number
  north: number
  east: number
  south: number
  y: number
  /** distance to the track over the sheet, 0 (on it) to 255 (the farthest), on a grid of SPREAD_GRID² */
  spread: Uint8Array
}
export const SPREAD_GRID = 160

interface Prepared<T> {
  /** what it was made from: another key asks for another plan */
  key: string
  plan: T | null
  obstacle: OpeningObstacle | null
}

export interface OpeningState {
  horizon: Prepared<HorizonPlan>
  relief: Prepared<MapPlan & { sheet: MapSheet }>
}

const NOTHING = { key: '', plan: null, obstacle: null }
export const useOpeningStore = create<OpeningState>()(() => ({ horizon: NOTHING, relief: NOTHING }))

/** « Début du film » as it is chosen; a film without an opening shot has nowhere to play another style, a « Bilan » keeps its high view. */
export function chosenOpening({ settings, tracks }: Pick<AppState, 'settings' | 'tracks'>): FilmOpening {
  return settings.film.opening.style === 'aucune' || playsBilan(settings.race, tracks.length) ? 'carte' : (settings.overlay.title.opening ?? 'carte')
}

/** The style the settings of the opening are shown for: the chosen one, unless something stands in its way. */
export const offeredOpening = (chosen: FilmOpening, state: OpeningState): FilmOpening => (chosen !== 'carte' && state[chosen].obstacle ? 'carte' : chosen)

/** The style the film starts with: the chosen one once it is ready, the title card until then or when it cannot be played. */
export const playedOpening = (chosen: FilmOpening, state: OpeningState): FilmOpening => (chosen !== 'carte' && state[chosen].plan ? chosen : 'carte')

/** Everything the chosen opening shows, loaded for a frame of `aspect` (width / height). */
export async function openingReady(aspect: number): Promise<void> {
  const chosen = chosenOpening(useAppStore.getState())
  if (chosen === 'carte') return
  const [{ prepareOpening }] = await Promise.all([import('./openingPlan'), import('./OpeningScene')])
  await prepareOpening(chosen, aspect)
}
