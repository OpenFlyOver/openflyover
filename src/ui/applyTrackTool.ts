/**
 * « Outils de la trace »: what happens when a tool is applied or the track is exported. The tools themselves are pure
 * (`import/tools/*`); here the result replaces the track in the store (same path as « Calculer l'altitude »: the stats,
 * the weather and the layers follow the new points), what the film anchors in metres follows the places it was set on
 * (`remapFilm`), and the message carries « Annuler », which puts the track and the film back (tracks are not in the
 * settings history; same as « Enchaîner »). Both clear the settings history: its steps hold the film in metres of the
 * points they were recorded on, and Ctrl+Z would put the stops back at the old places on the new points.
 */
import { errorMessage } from '../core/errors'
import type { Track } from '../core/types'
import { filmClockFor } from '../film/clock'
import { remapFilm } from '../film/remap'
import { withStageDuration } from '../film/junctions'
import { followStops } from '../film/timeline'
import { playsInSequence } from '../flyover/sequence'
import { withSegments } from '../import/tools/common'
import type { Segments, ToolId } from '../import/tools/common'
import { distanceMap } from '../import/tools/distanceMap'
import type { Anchors, DistanceMap } from '../import/tools/distanceMap'
import { gpxFileName, trackToGpx } from '../import/tools/exportGpx'
import { getPlatform } from '../platform'
import { getSettingsHistory } from '../project/history'
import { filmSpans, getFilmSource } from '../scene/usePacing'
import { useAppStore } from '../state/store'
import type { Settings } from '../state/store'
import { t } from '../i18n'
import { showUntilTracksChange } from './projectActions'
import { showToast } from './toast'

/** What `applyTrackTool` did: the tool's name, the points now in the track, the film items lost, and how to undo it. */
export interface AppliedTool {
  tool: string
  segments: Track['segments']
  /** items of the film (stops, keys, speed portions) that stood on a removed stretch */
  dropped: number
  /** puts the track back (and the film, if it is still as the tool left it); nothing once the track has changed since */
  undo(): void
}

/** The message after a tool: what was done, and what the film lost (the toast and the window say the same). */
export function appliedText(applied: Pick<AppliedTool, 'tool' | 'dropped'>, name: string): string {
  const done = t('track.tools.applied', { tool: applied.tool, name })
  return applied.dropped > 0 ? `${done} ${t('track.tools.dropped', { count: applied.dropped })}` : done
}

/** Replace a setting without a settings step of its own: the tool's « Annuler » puts it back (Ctrl+Z would leave the track as it is). */
function setQuietly<K extends 'film' | 'race'>(key: K, value: Settings[K]): void {
  const resume = getSettingsHistory().suspend()
  try {
    useAppStore.getState().setSetting(key, value)
  } finally {
    resume()
  }
}

/**
 * `segments` (the result of `tool` on `track`) take the place of the points of `track` in one step with « Annuler » (in the
 * message, and returned for the tools window, which hides the page's messages). What the film anchors in metres moves
 * with the places it was set on, or goes with a removed stretch. Nothing is recorded, and null returned, when `segments`
 * are the points of `track` already.
 */
export function applyTrackTool(track: Track, segments: Segments, tool: ToolId, toolName: string, anchors?: Anchors): AppliedTool | null {
  if (segments === track.segments) return null
  const store = useAppStore.getState()
  if (!store.tracks.includes(track)) return null
  const distances = distanceMap(track.segments, segments, anchors)
  const next = withSegments(track, segments, tool, distances)
  if (next === track) return null

  const filmBefore = store.settings.film
  const sourceBefore = getFilmSource()
  const spansBefore = filmSpans(store.tracks, store.settings.race)
  store.replaceTracks(store.tracks.map((other) => (other === track ? next : other)))
  const now = useAppStore.getState()
  const remapped = remapFilm(filmBefore, spansBefore, filmSpans(now.tracks, now.settings.race), track.id, distances)
  let filmAfter = filmBefore
  if (remapped.film !== filmBefore) {
    const sourceAfter = getFilmSource()
    filmAfter = followStops(
      filmBefore,
      remapped.film,
      (f) => filmClockFor({ ...sourceAfter, film: f }),
      (f) => filmClockFor({ ...sourceBefore, film: f }),
    )
    setQuietly('film', filmAfter)
  }
  getSettingsHistory().clear()

  const undo = () => {
    const state = useAppStore.getState()
    const current = state.tracks.find((other) => other.id === track.id)
    // another change of this track since (or the track gone) is not ours to undo; a colour or a name changed since is kept
    if (!current || current.segments !== next.segments) return
    state.replaceTracks(state.tracks.map((other) => (other === current ? { ...track, color: current.color, name: current.name } : other)))
    if (filmAfter !== filmBefore && useAppStore.getState().settings.film === filmAfter) setQuietly('film', filmBefore)
    getSettingsHistory().clear()
  }
  const applied: AppliedTool = { tool: toolName, segments: next.segments, dropped: remapped.dropped, undo }
  showUntilTracksChange({ kind: 'success', text: appliedText(applied, next.name), action: { label: t('common.undo'), run: undo } })
  return applied
}

/**
 * « Découper en étapes »: `stages` (the tracks `splitStages` made of `track`, the last one with its id) take its place in
 * the list and are flown « À la suite », switched on when it was off. The film follows the places it was set on
 * (`distances`), the flight time set for `track` is shared between the stages. The message carries « Annuler », which puts
 * the track and the film back (Ctrl+Z too), until the tracks change.
 */
export function applyStageSplit(track: Track, stages: readonly Track[], distances: DistanceMap): void {
  const { tracks, settings, replaceTracks } = useAppStore.getState()
  if (!tracks.includes(track)) return
  const filmBefore = settings.film
  const raceBefore = settings.race
  const sourceBefore = getFilmSource()
  const spansBefore = filmSpans(tracks, raceBefore)
  const ids = stages.map((stage) => stage.id)
  const { order, ...race } = raceBefore
  const inSequence = playsInSequence(raceBefore, tracks.length)
  setQuietly(
    'race',
    inSequence
      ? { ...raceBefore, ...(order && { order: order.flatMap((id) => (id === track.id ? ids : [id])) }) }
      : { ...race, enabled: false, sequence: true },
  )
  replaceTracks(tracks.flatMap((other) => (other === track ? stages : [other])))

  const now = useAppStore.getState()
  const spans = filmSpans(now.tracks, now.settings.race)
  const ofTrack = spans.filter((span) => ids.includes(span.trackId))
  // the stages together stand where the track was
  const whole = { trackId: track.id, startM: ofTrack[0].startM, endM: ofTrack[ofTrack.length - 1].endM }
  let film = remapFilm(filmBefore, spansBefore, [...spans.filter((span) => !ofTrack.includes(span)), whole], track.id, distances).film
  const stageS = film.stageDurations?.[track.id]
  if (stageS !== undefined) {
    const lengthM = whole.endM - whole.startM
    film = ofTrack.reduce((f, span) => withStageDuration(f, span.trackId, (stageS * (span.endM - span.startM)) / lengthM), film)
  }
  // a place of the film track, as a progress: the steps between the stages are gone, and the other tracks may follow
  const old = spansBefore.find((span) => span.trackId === track.id)
  const progressOf = (progress: number) => {
    const atM = progress * spansBefore[spansBefore.length - 1].endM
    const nowM = !old || atM <= old.startM ? atM : atM >= old.endM ? atM - old.endM + whole.endM : old.startM + distances.map(atM - old.startM)
    return nowM / spans[spans.length - 1].endM
  }
  // the landmarks of the new tracks are not there yet: the generated stops are those of the landmarks of the track
  const sourceAfter = { ...getFilmSource(), landmarks: sourceBefore.landmarks }
  const filmAfter = followStops(
    filmBefore,
    film,
    (f) => filmClockFor({ ...sourceAfter, film: f }),
    (f) => filmClockFor({ ...sourceBefore, film: f }),
    progressOf,
  )
  setQuietly('film', filmAfter)
  getSettingsHistory().clear()

  const undo = () => {
    const state = useAppStore.getState()
    state.replaceTracks(tracks)
    setQuietly('race', raceBefore)
    if (state.settings.film === filmAfter) setQuietly('film', filmBefore)
    getSettingsHistory().clear()
  }
  const text = t('track.tools.split.done', { name: track.name, count: stages.length })
  showUntilTracksChange({ kind: 'success', text, action: { label: t('common.undo'), run: undo } }, true, true)
}

/** « Exporter la trace en GPX »: the track as it is now, through the platform's save dialog. */
export async function exportTrackGpx(track: Track): Promise<void> {
  const fileName = gpxFileName(track)
  try {
    const outcome = await getPlatform().saveDocument(async () => new Blob([trackToGpx(track)], { type: 'application/gpx+xml' }), { fileName })
    if (outcome.saved) showToast({ kind: 'success', text: t('project.actions.fileSaved', { fileName: outcome.fileName }) })
  } catch (err) {
    showToast({ kind: 'error', text: t('project.actions.fileSaveFailed', { fileName, reason: errorMessage(err) }) })
  }
}
