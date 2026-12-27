/**
 * Application state (zustand). Single store shared by the UI and the 3D scene.
 *
 * Derived values (bounds, frameOrigin) are recomputed eagerly inside the actions so that
 * consumers can subscribe to them with plain selectors and no memoisation.
 */
import { create } from 'zustand'
import { deviceBudget } from '../core/deviceBudget'
import type { DemCleanOptions, LonLat, LonLatBounds, StatsOverride, TerrainStats, Track } from '../core/types'
import { DEFAULT_LOOP, DEFAULT_VIDEO_SETTINGS } from '../export/schedule'
import type { LoopSettings, VideoSettings } from '../export/schedule'
import { DEFAULT_CAMERA, DEFAULT_FLYOVER_DURATION_S } from '../flyover/cameraSettings'
import type { CameraSettings } from '../flyover/cameraSettings'
import { DEFAULT_FILM } from '../film/model'
import type { Film } from '../film/model'
import type { WorkArea } from '../film/workArea'
import { DEFAULT_PACING } from '../flyover/pacing'
import type { PacingSettings } from '../flyover/pacing'
import { DEFAULT_RACE } from '../flyover/race'
import type { RaceSettings } from '../flyover/race'
import { DEFAULT_MARKER, DEFAULT_TRACK_RIBBON, DEFAULT_TRACK_STYLE, DEFAULT_TRACK_TAIL } from '../scene/markerSettings'
import type { MarkerSettings, TrackRibbonSettings, TrackStyle, TrackTailSettings } from '../scene/markerSettings'
import type { TrackColorBy } from '../flyover/trackColor'
import { centroid } from '../geo/lonLat'
import { defaultImageryFor, loadCountryOutlines } from '../terrain/sources'
import type { FileTarget } from '../platform/platform'
import { DEFAULT_LANDMARK_SETTINGS } from '../osm/landmarks'
import { DEFAULT_LABELS, defaultLabelSize } from '../scene/labelModel'
import type { Boundary } from '../osm/boundaries'
import { DEFAULT_FOREST } from '../osm/forest'
import type { ForestSettings } from '../osm/forest'
import { DEFAULT_WATER } from '../osm/water'
import type { WaterSettings } from '../osm/water'
import { DEFAULT_MARKER_VALUE, type MarkerValue } from '../scene/markerValue'
import { DEFAULT_SNOW, type SnowSettings } from '../weather/snowLine'
import type { LandmarkSettings } from '../osm/landmarks'
import { DEFAULT_OVERLAY } from '../overlay/settings'
import type { OverlayAnchor, OverlaySettings, WidgetOffset } from '../overlay/settings'
import { DEFAULT_POSTER } from '../poster/settings'
import type { PosterSettings } from '../poster/settings'
import { DEFAULT_GRADING } from '../scene/grading'
import type { GradingSettings } from '../scene/grading'
import { DEFAULT_LENS } from '../scene/lens'
import type { LensSettings } from '../scene/lens'
import { DEFAULT_CLOUDS } from '../weather/sceneClouds'
import type { CloudSettings } from '../weather/sceneClouds'
import { DEFAULT_WEATHER_SCENE } from '../weather/sceneWeather'
import { DEFAULT_DEM_CLEAN } from '../terrain/demClean'
import { IGN_IMAGERY_GRADING, imageryGradingForSource, type ImageryGrading } from '../terrain/imageryGrading'
import type { WeatherSceneSettings } from '../weather/sceneWeather'

export interface Settings {
  terrainSourceId: string
  /** « Nettoyer le relief en mer » (terrain/demClean.ts) */
  demClean: DemCleanOptions
  imagerySourceId: string
  /** « Date des photos » of IGN BD ORTHO and Esri: '' = the latest, 'ign:<year>', 'esri:<release>' (terrain/imageryDates.ts) */
  imageryDate: string
  imageryZoomOffset: 0 | 1 | 2
  /** « Couleurs de l’imagerie »: brightness, contrast, saturation, temperature, tint and greenery of the map images only, 0 = unchanged (terrain/imageryGradingShader.ts) */
  imageryGrading: ImageryGrading
  exaggeration: number
  /** physically based sky, sun light and aerial perspective */
  atmosphere: boolean
  /** cast shadows of the relief (atmosphere only) */
  shadows: boolean
  /** cast shadows of the clouds on the terrain (atmosphere and weather or manual clouds only) */
  cloudShadows: boolean
  /** local mean solar time (hours, 12 = solar noon) on the day of the first track */
  sunHour: number
  /** day of the fixed solar hour, `YYYY-MM-DD` ('' = the day of the first track, today without time) */
  sunDate: string
  /** the sun follows the recorded time under the flyover marker when the first track has one (else sunHour) */
  sunFromTrack: boolean
  /** exposure compensation in stops, on top of the automatic exposure (atmosphere only) */
  exposureEv: number
  /** « Clarté des nuits »: stops added to the faint night light of the relief, 0–4 (atmosphere only) */
  nightLightEv: number
  /** « Lumières la nuit »: the lights of the villages at dusk and at night (atmosphere only) */
  nightLights: boolean
  /** colour grading of the final image (« Couleurs »): preset, contrast, saturation, vibrance, warmth, tint, shadows, highlights, vignette (scene/grading.ts) */
  grading: GradingSettings
  /** « Objectif »: motion blur, bloom, lens flare and depth of field, all off by default (scene/lens.ts) */
  lens: LensSettings
  /** colour the tracks by a recorded quantity ('none' = each track's own colour) */
  trackColorBy: TrackColorBy
  /** where the legend of that colouring sits in the film, as an overlay widget (drawn while the colouring is on) */
  trackLegendAnchor: OverlayAnchor
  /** « Afficher la légende »: false hides the legend of the colouring and of the data ribbon */
  trackLegendShown: boolean
  /** « Position libre » of that legend, a share of the safe area from its anchor; null: at the anchor */
  trackLegendFree: WidgetOffset | null
  /** width, dashes, glow and « trace qui se dessine » of every track (see scene/markerSettings.ts) */
  trackStyle: TrackStyle
  /** progress marker of the flyover (and of the ghost racers): ball, figurine or picture, size */
  marker: MarkerSettings
  /** the counter shown on a panel above the lead marker (see scene/markerValue.ts), 'aucune' = none */
  markerValue: MarkerValue
  /** add tail to the tracks: with « trace qui se dessine », only the last metres behind each marker are drawn */
  trackTail: TrackTailSettings
  /** the wall along the track whose height follows a recorded quantity (see scene/trackRibbon.ts) */
  trackRibbon: TrackRibbonSettings
  /** flyover camera style and parameters (replaced as a whole, e.g. by a camera preset) */
  camera: CameraSettings
  /** flyover duration at speed x1 (seconds), whatever the track length */
  flyoverDurationS: number
  /** variable pacing of the flyover: the transitions into stops and speed portions, and whether the duration is kept */
  pacing: PacingSettings
  /** the film arranged on the timeline: opening and closing shots, stops, texts, media (see film/model.ts) */
  film: Film
  /**
   * 3D labels on the relief: GPX waypoints, a marker every `kmStep` km
   * (0: none), « Départ » / « Arrivée » at the ends of the first track, the photos with a GPS position; common size (multiplier) and range (km from the camera) of every label
   */
  labels: { waypoints: boolean; kmStep: number; endpoints: boolean; photos: boolean; photoPins: boolean; size: number; rangeKm: number }
  /** historical weather of the first timed track (Open-Meteo archive, network) */
  weather: { enabled: boolean }
  /** the weather of the outing drives the scene (clouds dim the sun, haze, veiled sky), strength 0..1 (atmosphere only) */
  weatherScene: WeatherSceneSettings
  /** volumetric clouds: from the weather of the outing, manual or none; export quality (atmosphere only) */
  clouds: CloudSettings
  /** lakes and rivers of OpenStreetMap drawn as reflective water (Overpass API, network) */
  water: WaterSettings
  /** snow on the terrain above a snow line: from the weather of the day, set by hand or none (see weather/snowLine.ts) */
  snow: SnowSettings
  /** trees drawn where OpenStreetMap has forests (Overpass API, network), density in trees per hectare */
  forest: ForestSettings
  /** film overlay (« habillage »): style and widgets, drawn by src/overlay/compose.ts */
  overlay: OverlaySettings
  /** exported film: size, frame rate, encoding quality */
  video: VideoSettings
  /** printable poster of the outing (« Affiche »): format, style, title, figures (see poster/settings.ts) */
  poster: PosterSettings
  /** « Boucle »: distance and tilt of the camera (see export/dayLoop.ts) */
  loop: LoopSettings
  /** OpenStreetMap landmarks along the tracks (Overpass API, network): kinds shown and corridor width */
  landmarks: LandmarkSettings
  /** « Limites »: the boundaries drawn on the relief, their geometry included (see osm/boundaries.ts) */
  boundaries: Boundary[]
  /** ghost race: markers on the other tracks, synchronised with the first one (see flyover/race.ts) */
  race: RaceSettings
}

/** Flyover playback along the first track (progress at constant ground speed). */
export interface Playback {
  playing: boolean
  /** 0 = start of the track, 1 = end */
  progress: number
  /**
   * film time of the progress (seconds at x1 from the first frame: opening, pacing and stops included) when the
   * playback clock or the export set it; null when the progress was set from outside (scrub): the film clock
   * then gives it
   */
  timeS: number | null
  /** playback speed multiplier, on top of settings.flyoverDurationS */
  speed: number
}

/** Playback speeds offered (timeline) and accepted in a project. */
export const PLAYBACK_SPEEDS: readonly number[] = [0.5, 1, 2, 4]

export interface AppState {
  tracks: Track[]
  addTracks(tracks: Track[]): void
  removeTrack(id: string): void
  /** the whole list at once (chaining tracks and its « Annuler »): same frame origin, playback back to the start */
  replaceTracks(tracks: Track[]): void
  clearTracks(): void
  /** the colour of a track (`#rrggbb`), nothing else changes */
  setTrackColor(id: string, color: string): void
  /** the colours of several tracks at once, by id; a track without one keeps its own */
  setTrackColors(colors: Readonly<Record<string, string>>): void
  /** the figures corrected by hand of a track (`Track.statsOverride`), undefined back to those of the points */
  setTrackStatsOverride(id: string, override: StatsOverride | undefined): void
  /** the track flown over (the first one): `id` moved first, playback back to the start */
  flyTrack(id: string): void
  /** `id` moved to `index` in the list (« À la suite »: the order of the stages), playback back to the start */
  moveTrack(id: string, index: number): void
  /** union of track bounds, null when no track */
  bounds: LonLatBounds | null
  /** fixed when the first track is added (its centroid rounded to 0.01°), null when cleared; the 3D local frame origin */
  frameOrigin: LonLat | null
  settings: Settings
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void
  terrainStats: TerrainStats
  setTerrainStats(stats: TerrainStats): void
  /** incremented to ask the camera to fit the current tracks */
  fitRequest: number
  /** the stretch the preview loops over (`film/workArea.ts`): not saved, not an undo step */
  workArea: WorkArea | null
  /** « Étendue » of the export drawer is the work area, not the whole film; never true without a work area */
  exportWorkArea: boolean
  /** times « Exporter l'extrait » of the timeline was used: the export drawer comes back to « Vidéo » at each */
  exportZoneAsked: number
  setWorkArea(area: WorkArea | null): void
  setExportWorkArea(on: boolean): void
  /** « Exporter l'extrait »: « Étendue » on the work area, and the drawer asked to show it */
  askExportZone(): void
  requestFit(): void
  loading: boolean
  setLoading(v: boolean): void
  playback: Playback
  /** starting from the start or the end without film time plays the film from its first frame (opening included) */
  setPlaying(v: boolean): void
  /**
   * clamped to [0, 1]; reaching 1 stops the playback unless a film time is given (the playback clock plays the
   * final pause of the pacing, then sets 1 without film time)
   */
  setProgress(progress: number, timeS?: number | null): void
  setSpeed(speed: number): void
  /** name typed by the user ('' = the first track's name, see effectiveProjectName) */
  projectName: string
  setProjectName(name: string): void
  /** preview only (neither saved nor undoable): the 3D view fills the stage instead of the export format */
  freeFraming: boolean
  setFreeFraming(v: boolean): void
  /** settings, tracks and name at the last save or open (compared by reference: « Modifié » / « Enregistré ») */
  savedProject: { settings: Settings; tracks: Track[]; name: string }
  markProjectSaved(): void
  /** where the project was last saved or opened from on disk, so that « Enregistrer » writes there again (this session only, not in the project file) */
  projectFile: FileTarget | null
  setProjectFile(target: FileTarget | null): void
  /** block selected on the timeline ('opening', 'closing' or a stop, text or medium id), shown by the inspector of the right dock */
  filmSelection: string | null
  /** a block selected on its own replaces the group of keys (`setFilmKeys`) */
  setFilmSelection(id: string | null): void
  /** several keys selected together on the timeline (ids of camera, parameter and marker keys; empty unless two or more: one key is `filmSelection`) */
  filmKeys: readonly string[]
  /** the group of keys: two or more make it, one is the block selected (inspector), none clears both */
  setFilmKeys(ids: readonly string[]): void
}

export const DEFAULT_SETTINGS: Settings = {
  terrainSourceId: 'mapterhorn',
  demClean: DEFAULT_DEM_CLEAN,
  imagerySourceId: 'ign-ortho',
  imageryDate: '',
  imageryZoomOffset: 1,
  // the default imagery is the IGN one: its colours are corrected (addTracks stops it when the country picks another source)
  imageryGrading: IGN_IMAGERY_GRADING,
  exaggeration: 1,
  atmosphere: true,
  shadows: true,
  cloudShadows: true,
  sunHour: 10,
  sunDate: '',
  sunFromTrack: true,
  exposureEv: 0,
  nightLightEv: 0,
  nightLights: true,
  grading: DEFAULT_GRADING,
  lens: DEFAULT_LENS,
  trackColorBy: 'none',
  trackLegendAnchor: 'bottom-left',
  trackLegendShown: true,
  trackLegendFree: null,
  trackStyle: DEFAULT_TRACK_STYLE,
  trackTail: DEFAULT_TRACK_TAIL,
  trackRibbon: DEFAULT_TRACK_RIBBON,
  marker: DEFAULT_MARKER,
  markerValue: DEFAULT_MARKER_VALUE,
  camera: DEFAULT_CAMERA,
  flyoverDurationS: DEFAULT_FLYOVER_DURATION_S,
  pacing: DEFAULT_PACING,
  film: DEFAULT_FILM,
  labels: { ...DEFAULT_LABELS, size: defaultLabelSize(deviceBudget().kind === 'phone') },
  weather: { enabled: true },
  weatherScene: DEFAULT_WEATHER_SCENE,
  clouds: DEFAULT_CLOUDS,
  water: DEFAULT_WATER,
  snow: DEFAULT_SNOW,
  forest: DEFAULT_FOREST,
  overlay: DEFAULT_OVERLAY,
  video: DEFAULT_VIDEO_SETTINGS,
  poster: DEFAULT_POSTER,
  loop: DEFAULT_LOOP,
  landmarks: DEFAULT_LANDMARK_SETTINGS,
  boundaries: [],
  race: DEFAULT_RACE,
}

export const DEFAULT_PLAYBACK: Playback = { playing: false, progress: 0, timeS: null, speed: 1 }

const EMPTY_STATS: TerrainStats = { visibleTiles: 0, loadedTiles: 0, pendingTiles: 0, failedTiles: 0 }

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** Union of the bounds of all tracks; null for an empty list. */
export function unionBounds(tracks: readonly Track[]): LonLatBounds | null {
  if (tracks.length === 0) return null
  const out: LonLatBounds = { ...tracks[0].bounds }
  for (let i = 1; i < tracks.length; i++) {
    const b = tracks[i].bounds
    if (b.west < out.west) out.west = b.west
    if (b.south < out.south) out.south = b.south
    if (b.east > out.east) out.east = b.east
    if (b.north > out.north) out.north = b.north
  }
  return out
}

/** Centroid of a box rounded to 0.01° (stable origin that does not drift with later imports). */
export function computeFrameOrigin(bounds: LonLatBounds): LonLat {
  const c = centroid(bounds)
  return { lon: Math.round(c.lon * 100) / 100, lat: Math.round(c.lat * 100) / 100 }
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export const useAppStore = create<AppState>()((set, get) => ({
  tracks: [],
  bounds: null,
  frameOrigin: null,
  settings: { ...DEFAULT_SETTINGS },
  terrainStats: { ...EMPTY_STATS },
  fitRequest: 0,
  workArea: null,
  exportWorkArea: false,
  exportZoneAsked: 0,
  loading: false,
  playback: { ...DEFAULT_PLAYBACK },

  addTracks(incoming) {
    if (incoming.length === 0) return
    const state = get()
    const tracks = [...state.tracks, ...incoming]
    const bounds = unionBounds(tracks)!
    const frameOrigin = state.frameOrigin ?? computeFrameOrigin(bounds)

    set({ tracks, bounds, frameOrigin, fitRequest: state.fitRequest + 1 })

    // the first track sets the photos of its country, unless a source was already chosen; the outlines of the countries load on
    // demand (`loadCountryOutlines`), the default source (IGN) shows meanwhile
    if (state.tracks.length === 0 && state.settings.imagerySourceId === DEFAULT_SETTINGS.imagerySourceId) {
      const at = centroid(bounds)
      void loadCountryOutlines()
        .then(() => {
          const now = get().settings
          const picked = defaultImageryFor(at)
          if (now.imagerySourceId === DEFAULT_SETTINGS.imagerySourceId && picked !== now.imagerySourceId) {
            const imageryGrading = imageryGradingForSource(now.imageryGrading, now.imagerySourceId, picked)
            set({ settings: { ...now, imagerySourceId: picked, imageryGrading } })
          }
        })
        .catch(() => undefined) // the chunk did not load (offline): the default stays
    }
  },

  removeTrack(id) {
    const state = get()
    const tracks = state.tracks.filter((t) => t.id !== id)
    if (tracks.length !== state.tracks.length) state.replaceTracks(tracks)
  },

  replaceTracks(tracks) {
    const state = get()
    set({
      tracks,
      bounds: unionBounds(tracks),
      frameOrigin: tracks.length === 0 ? null : state.frameOrigin,
      playback: { ...state.playback, playing: false, progress: 0, timeS: null },
      workArea: null,
      exportWorkArea: false,
    })
  },

  setTrackColor(id, color) {
    get().setTrackColors({ [id]: color })
  },

  setTrackColors(colors) {
    const tracks = get().tracks
    const changed = (t: Track) => (colors[t.id] ?? t.color) !== t.color
    if (!tracks.some(changed)) return
    set({ tracks: tracks.map((t) => (changed(t) ? { ...t, color: colors[t.id] } : t)) })
  },

  setTrackStatsOverride(id, override) {
    const tracks = get().tracks
    if (!tracks.some((t) => t.id === id)) return
    set({
      tracks: tracks.map((t) => {
        if (t.id !== id) return t
        const { statsOverride: _override, ...rest } = t
        return override ? { ...rest, statsOverride: override } : rest
      }),
    })
  },

  flyTrack(id) {
    const state = get()
    const track = state.tracks.find((t) => t.id === id)
    if (!track || state.tracks[0] === track) return
    state.replaceTracks([track, ...state.tracks.filter((t) => t !== track)])
  },

  moveTrack(id, index) {
    const state = get()
    const from = state.tracks.findIndex((t) => t.id === id)
    const to = Math.min(state.tracks.length - 1, Math.max(0, index))
    if (from < 0 || from === to) return
    const tracks = [...state.tracks]
    tracks.splice(to, 0, ...tracks.splice(from, 1))
    state.replaceTracks(tracks)
  },

  clearTracks() {
    const playback = { ...get().playback, playing: false, progress: 0, timeS: null }
    set({ tracks: [], bounds: null, frameOrigin: null, playback, workArea: null, exportWorkArea: false })
  },

  setSetting(key, value) {
    set({ settings: { ...get().settings, [key]: value } })
  },

  setTerrainStats(stats) {
    set({ terrainStats: stats })
  },

  requestFit() {
    const state = get()
    set({ fitRequest: state.fitRequest + 1, playback: { ...state.playback, playing: false } })
  },

  setLoading(v) {
    set({ loading: v })
  },

  setPlaying(v) {
    const playback = get().playback
    if (playback.playing === v) return
    const atAnEnd = playback.progress <= 0 || playback.progress >= 1
    if (v && atAnEnd && playback.timeS === null) set({ playback: { ...playback, playing: v, progress: 0, timeS: 0 } })
    else set({ playback: { ...playback, playing: v } })
  },

  setProgress(progress, timeS = null) {
    const playback = get().playback
    const clamped = Math.min(1, Math.max(0, progress))
    const playing = playback.playing && (clamped < 1 || timeS !== null)
    if (clamped === playback.progress && timeS === playback.timeS && playing === playback.playing) return
    set({ playback: { ...playback, progress: clamped, timeS, playing } })
  },

  setSpeed(speed) {
    set({ playback: { ...get().playback, speed } })
  },

  setWorkArea(workArea) {
    // the export goes back to the whole film with the area it was cut to
    set(workArea ? { workArea } : { workArea: null, exportWorkArea: false })
  },

  setExportWorkArea(on) {
    set({ exportWorkArea: on && get().workArea !== null })
  },

  askExportZone() {
    if (get().workArea) set({ exportWorkArea: true, exportZoneAsked: get().exportZoneAsked + 1 })
  },

  projectName: '',
  setProjectName(name) {
    set({ projectName: name })
  },
  freeFraming: false,
  setFreeFraming(v) {
    set({ freeFraming: v })
  },
  savedProject: { settings: DEFAULT_SETTINGS, tracks: [], name: '' },
  markProjectSaved() {
    const { settings, tracks, projectName } = get()
    set({ savedProject: { settings, tracks, name: projectName } })
  },
  projectFile: null,
  setProjectFile(target) {
    set({ projectFile: target })
  },
  filmSelection: null,
  setFilmSelection(id) {
    if (get().filmSelection !== id || get().filmKeys.length > 0) set({ filmSelection: id, filmKeys: [] })
  },
  filmKeys: [],
  setFilmKeys(ids) {
    const keys = ids.length > 1 ? ids : []
    const selection = ids.length === 1 ? ids[0] : null
    if (get().filmSelection !== selection || get().filmKeys.join() !== keys.join()) set({ filmSelection: selection, filmKeys: keys })
  },
}))

/** Restore the initial state (tests). */
export function resetAppStore(): void {
  useAppStore.setState({
    tracks: [],
    bounds: null,
    frameOrigin: null,
    settings: { ...DEFAULT_SETTINGS },
    terrainStats: { ...EMPTY_STATS },
    fitRequest: 0,
    workArea: null,
    exportWorkArea: false,
    loading: false,
    playback: { ...DEFAULT_PLAYBACK },
    projectName: '',
    freeFraming: false,
    savedProject: { settings: DEFAULT_SETTINGS, tracks: [], name: '' },
    projectFile: null,
    filmSelection: null,
    filmKeys: [],
  })
}

/**
 * A selector of something worked out from the settings, worked out again only when they change: the store changes at
 * each frame of the film (the playhead), and each change runs every selector of the panels.
 */
export function settingsSelector<T>(compute: (settings: Settings) => T): (state: Pick<AppState, 'settings'>) => T {
  let settings: Settings | undefined
  let value!: T
  return (state) => {
    if (state.settings !== settings) {
      settings = state.settings
      value = compute(settings)
    }
    return value
  }
}
