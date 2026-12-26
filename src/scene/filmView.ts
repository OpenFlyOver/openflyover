import { appliedSmoothingM } from '../flyover/smooth'
import type { Vector3 } from 'three'
import type { LocalFrame, TerrainEngine } from '../core/types'
import type { FilmClock } from '../film/clock'
import { showsWholeTrack, useExportStore } from '../export/store'
import { useMediaStore } from '../film/media'
import { photoPins, type PhotoPin } from '../film/photoPins'
import type { KeyFraming } from '../flyover/cameraKeys'
import { stampSampler } from '../flyover/camera'
import { computeFilmView, keyFramingAt, type FilmView, type FilmViewOptions } from '../flyover/filmCamera'
import { filmFollowOf, type FollowFlight } from '../flyover/follow'
import { besideOpening, horizonView, mapView, reliefShare, showsHorizon, showsMap, type OpeningClock } from '../flyover/openingStyle'
import type { TrackPath } from '../flyover/path'
import { useRegionStore } from '../osm/region'
import { useAppStore } from '../state/store'
import type { HeightSampler } from '../flyover/flights'
import { useOpeningStore } from './openingStore'
import { LINE_LIFT_M } from './trackLineSet'

/**
 * Per engine, one height sampler for every view and how many times its terrain changed (tiles loaded or dropped): the
 * film camera keeps what it computed with a sampler from frame to frame, up to date with the version (`computeFilmView`).
 */
const terrains = new WeakMap<TerrainEngine, { sampler: HeightSampler; version: number }>()

function terrainOf(engine: TerrainEngine) {
  let terrain = terrains.get(engine)
  if (!terrain) {
    const created = { sampler: (lon: number, lat: number) => engine.sampleHeight(lon, lat), version: 0 }
    engine.onChange(() => created.version++)
    stampSampler(created.sampler, () => created.version)
    terrains.set(engine, created)
    terrain = created
  }
  return terrain
}

/** How many times the terrain of `engine` changed (tiles loaded, dropped or swapped): a stamp for what is computed from `sampleHeight`. */
export function terrainVersion(engine: TerrainEngine): number {
  return terrainOf(engine).version
}

/**
 * What a 'sommet' stop changes besides the camera, this frame: the opacity of the markers, and the stop whose distant
 * summits are named with the opacity of their names; and what the start or the end of the film takes off the relief (`namesOpacity`).
 * Set by FlyoverRig for RaceMarkers, Labels and PhotoPins, mounted after it.
 */
export const summitShown = { markerOpacity: 1, namesOpacity: 1, skylineOf: '', skylineOpacity: 0 }

/** Light the relief keeps behind the profile ending in this frame (`backdropLight`), for what is drawn at its own light, whatever the exposure. Set by AtmosphereLayer, before the layers. */
export const backdrop = { light: 1 }

/**
 * The profile ending as the scene shows it: none on a poster or a « Boucle », which show the outing whatever the film time.
 * Without this, one made with the playhead at the end of the film would have a dimmed relief and no track.
 */
export const sceneEnding = (clock: Pick<FilmClock, 'profileEnding'>): FilmClock['profileEnding'] =>
  showsWholeTrack(useExportStore.getState()) ? null : clock.profileEnding

const NO_OPENING: OpeningClock = { openingStyle: 'carte', openingS: 0 }

/** « Début du film » as the scene shows it: none on a poster or a « Boucle », as above. Without this, the relief of one made with the playhead at the start would be flat, under the map. */
export const sceneOpening = (clock: OpeningClock): OpeningClock => (showsWholeTrack(useExportStore.getState()) ? NO_OPENING : clock)

/** The film shows `view` (null: no film). */
export function showSummit(view: Pick<FilmView, 'markerOpacity' | 'namesOpacity' | 'skylineOf' | 'skylineOpacity'> | null): void {
  summitShown.markerOpacity = view?.markerOpacity ?? 1
  summitShown.namesOpacity = showsWholeTrack(useExportStore.getState()) ? 1 : (view?.namesOpacity ?? 1)
  summitShown.skylineOf = view?.skylineOf ?? ''
  summitShown.skylineOpacity = view?.skylineOpacity ?? 0
}

/** What the flight camera follows, the same function while the tracks and the race settings stay the same (as above). */
let followed: { inputs: readonly unknown[]; follow: FollowFlight | null } | undefined

export function filmFollow(tracks: Parameters<typeof filmFollowOf>[0], race: Parameters<typeof filmFollowOf>[1], smoothingM: number) {
  const inputs = [tracks, race, smoothingM]
  if (!followed || followed.inputs.some((input, i) => input !== inputs[i])) followed = { inputs, follow: filmFollowOf(tracks, race, smoothingM) }
  return followed.follow
}

/** Terrain sampler and film view options from the settings and the terrain loaded now. */
function viewInputs(engine: TerrainEngine | null, aspect: number, follow?: FollowFlight | null) {
  const { settings, tracks } = useAppStore.getState()
  const terrain = engine ? terrainOf(engine) : null
  const options: FilmViewOptions = {
    exaggeration: settings.exaggeration,
    liftM: LINE_LIFT_M,
    camera: settings.camera,
    durationS: settings.flyoverDurationS,
    aspect,
    region: useRegionStore.getState().frame,
    follow: follow === undefined ? filmFollow(tracks, settings.race, appliedSmoothingM({ tracks, settings })) : follow,
    terrainVersion: terrain?.version,
  }
  return { sampler: terrain?.sampler ?? null, options }
}

/** The pins of the film's photos while « Photos sur le terrain » is on, the same array while nothing they come from changes. */
let pinned: { inputs: readonly unknown[]; pins: PhotoPin[] } | undefined

export function filmPins(path: TrackPath, clock: FilmClock): PhotoPin[] {
  const { settings } = useAppStore.getState()
  const table = useMediaStore.getState().table
  // `path.dist` is the recorded track's, shared by every smoothed path of it (`smoothedTrackPath` makes a new path each time)
  const inputs = [path.dist, settings.trackStyle.smoothingM, clock, settings.film.media, table]
  if (!pinned || pinned.inputs.some((input, i) => input !== inputs[i])) pinned = { inputs, pins: photoPins(settings.film.media, path, clock, table) }
  return pinned.pins
}

/** Camera placement of the film (preview and export) at `progress` and film time `timeS` with the terrain loaded now. */
export function filmViewAt(
  path: TrackPath,
  clock: FilmClock,
  progress: number,
  timeS: number | null,
  frame: LocalFrame,
  engine: TerrainEngine | null,
  aspect: number,
  follow?: FollowFlight | null,
): FilmView {
  const { sampler, options } = viewInputs(engine, aspect, follow)
  const pins = useAppStore.getState().settings.labels.photoPins ? filmPins(path, clock) : undefined
  const at = timeS ?? clock.timeAtProgress(progress)
  const view = (atS: number) => computeFilmView(path, clock, atS, progress, frame, sampler, { ...options, pins })
  // « Début du film »: from the title or the map to the view the flight starts from
  const { horizon, relief } = useOpeningStore.getState()
  const { openingS } = clock
  const opening = sceneOpening(clock)
  if (horizon.plan && showsHorizon(opening, at)) {
    const namesOpacity = besideOpening(opening, at)
    return { ...horizonView(horizon.plan, at, openingS, view(openingS), frame, sampler, options.exaggeration), namesOpacity }
  }
  if (relief.plan && showsMap(opening, at)) {
    const namesOpacity = besideOpening(opening, at)
    return { ...mapView(relief.plan, at, openingS, reliefShare(opening, at), view(openingS), frame, options.exaggeration), namesOpacity }
  }
  return view(at)
}

/** Keyframe pose of the camera at `position` looking toward `lookAt`, at `progress` and film time `timeS` (`keyFramingAt`). */
export function keyFramingOfView(
  path: TrackPath,
  clock: FilmClock,
  progress: number,
  timeS: number | null,
  frame: LocalFrame,
  engine: TerrainEngine | null,
  follow: FollowFlight | null,
  position: Vector3,
  lookAt: Vector3,
): KeyFraming {
  const { sampler, options } = viewInputs(engine, 1, follow)
  return keyFramingAt(path, clock, timeS ?? clock.timeAtProgress(progress), progress, frame, sampler, options, position, lookAt)
}
