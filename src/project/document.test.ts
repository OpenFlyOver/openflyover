import { describe, expect, it, vi } from 'vitest'
import type { Track } from '../core/types'
import { MEDIA_DEFAULTS } from '../film/model'
import { buildTrack } from '../import/stats'
import { MAX_BOUNDARIES, MAX_BOUNDARY_POINTS } from '../osm/boundaries'
import { DEFAULT_PLAYBACK, DEFAULT_SETTINGS } from '../state/store'
import type { Settings } from '../state/store'
import { DEFAULT_IMAGERY_GRADING, FORMER_IGN_SLIDERS, IGN_IMAGERY_GRADING } from '../terrain/imageryGradingShader'
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  MIGRATIONS,
  migrateProject,
  parseProject,
  projectFileName,
  sanitizeSettings,
  serializeProject,
  serializeProjectBlob,
  toProjectDocument,
} from './document'

function makeTrack(id: string, color: string): Track {
  const track = buildTrack({
    name: `Trace ${id}`,
    source: 'gpx',
    activityType: 'hiking',
    segments: [
      {
        points: [
          { lon: 6.8691234567, lat: 45.9234567891, ele: 1035.123, time: 1_720_000_000_000, hr: 120 },
          { lon: 6.8701, lat: 45.9241, ele: 1042.5, time: 1_720_000_010_000 },
          { lon: 6.8712, lat: 45.9255, time: 1_720_000_020_000, hr: 131 },
        ],
      },
      { points: [{ lon: 6.88, lat: 45.93, ele: 1100 }] },
    ],
  })
  track.id = id
  track.color = color
  return track
}

const SETTINGS: Settings = { ...DEFAULT_SETTINGS, exaggeration: 1.7, imagerySourceId: 'ign-ortho', atmosphere: false }
const STATE = { tracks: [makeTrack('a', '#FF5A36'), makeTrack('b', '#5BC0EB')], settings: SETTINGS, playback: { ...DEFAULT_PLAYBACK, speed: 2 } }

/** Valid serialised document as a mutable object. */
function doc(): Record<string, unknown> {
  return JSON.parse(serializeProject(STATE, 'Mont Blanc')) as Record<string, unknown>
}

describe('serializeProject / parseProject', () => {
  it('round-trips name, settings, speed and tracks (same ids, colours, stats)', () => {
    const text = serializeProject(STATE, '  Mont Blanc  ')
    const loaded = parseProject(text)
    expect(loaded.name).toBe('Mont Blanc')
    expect(loaded.settings).toEqual(SETTINGS)
    expect(loaded.speed).toBe(2)
    expect(loaded.warnings).toEqual([])
    expect(loaded.tracks).toHaveLength(2)
    loaded.tracks.forEach((track, i) => {
      const original = STATE.tracks[i]
      expect(track.id).toBe(original.id)
      expect(track.color).toBe(original.color)
      expect(track.name).toBe(original.name)
      expect(track.activityType).toBe('hiking')
      expect(track.segments.map((s) => s.points.length)).toEqual([3, 1])
      expect(track.stats.pointCount).toBe(original.stats.pointCount)
      expect(track.stats.distanceM).toBeCloseTo(original.stats.distanceM, 2)
      expect(track.stats.ascentM).toBeCloseTo(original.stats.ascentM, 1)
      expect(track.stats.startTime).toBe(original.stats.startTime)
      expect(track.bounds.west).toBeCloseTo(original.bounds.west, 6)
    })
    // missing values stay missing
    const [p0, p1, p2] = loaded.tracks[0].segments[0].points
    expect(p0).toEqual({ lon: 6.8691235, lat: 45.9234568, ele: 1035.12, time: 1_720_000_000_000, hr: 120 })
    expect(p1.hr).toBeUndefined()
    expect(p2.ele).toBeUndefined()
  })

  it('writes a compact column layout, one line per track, without absent columns', () => {
    const text = serializeProject(STATE, 'x')
    const parsed = JSON.parse(text) as ReturnType<typeof toProjectDocument>
    expect(parsed.format).toBe(PROJECT_FORMAT)
    expect(parsed.version).toBe(PROJECT_VERSION)
    expect(parsed.tracks[0].segments[0]).toEqual({
      lon: [6.8691235, 6.8701, 6.8712],
      lat: [45.9234568, 45.9241, 45.9255],
      ele: [1035.12, 1042.5, null],
      time: [1_720_000_000_000, 1_720_000_010_000, 1_720_000_020_000],
      hr: [120, null, 131],
    })
    expect(Object.keys(parsed.tracks[0].segments[1])).toEqual(['lon', 'lat', 'ele'])
    expect(text.split('\n').filter((l) => l.startsWith('    {"id"'))).toHaveLength(2)
    expect(serializeProject({ ...STATE, tracks: [] }, 'x')).toContain('"tracks": []')
    expect(toProjectDocument(STATE, '   ').name).toBe('Sans titre')
  })

  it('encodes the points of a track once: the next writes reuse its line, a new track object is encoded again', () => {
    let reads = 0
    const counted = (track: Track) =>
      new Proxy(track, {
        get(target, key) {
          if (key === 'segments') reads++
          return Reflect.get(target, key)
        },
      })
    const a = counted(makeTrack('a', '#FF5A36'))
    const first = serializeProject({ ...STATE, tracks: [a] }, 'x')
    expect(reads).toBeGreaterThan(0)
    reads = 0
    const later = serializeProject({ ...STATE, tracks: [a], settings: { ...SETTINGS, exaggeration: 2 } }, 'x')
    expect(reads).toBe(0)
    expect(later.split('\n').find((l) => l.startsWith('    {"id"'))).toBe(first.split('\n').find((l) => l.startsWith('    {"id"')))
    expect(serializeProject({ ...STATE, tracks: [counted({ ...makeTrack('a', '#000000') })] }, 'x')).toContain('"color":"#000000"')
    expect(reads).toBeGreaterThan(0)
  })

  it('carries the pictures of the film, one line each; leaves out the photos without a readable picture', () => {
    const data = 'data:image/jpeg;base64,/9j/AAEC'
    const picture = { data, thumb: data, width: 4, height: 3, name: 'lac.jpg' }
    const photo = { id: 'media-1', startS: 8, durationS: 5, kind: 'image' as const, src: 'photo-1', ...MEDIA_DEFAULTS, caption: 'Lac Blanc' }
    const state = { ...STATE, settings: { ...SETTINGS, film: { ...SETTINGS.film, media: [photo] } } }
    const text = serializeProject(state, 'x', { 'photo-1': picture, 'photo-2': { ...picture, name: 'inutile.jpg' } })
    expect(text.split('\n').filter((l) => l.startsWith('    "photo-'))).toHaveLength(1)
    const loaded = parseProject(text)
    expect(loaded.media).toEqual({ 'photo-1': picture })
    expect(loaded.settings.film.media).toEqual([photo])
    expect(loaded.warnings).toEqual([])

    const raw = JSON.parse(text) as Record<string, unknown>
    delete raw.media
    const without = parseProject(JSON.stringify(raw))
    expect(without.settings.film.media).toEqual([])
    expect(without.warnings).toEqual(['1 média sans fichier lisible dans le projet, retiré du film.'])
    // a film without photos writes no table
    expect(serializeProject(STATE, 'x', { 'photo-1': picture })).not.toContain('"media": {')
    // the sound files of the music too; a music without its file is left out
    const sound = { data: 'data:audio/mpeg;base64,AAAA', name: 'air.mp3', durationS: 90, peaks: [0.5, 1] }
    const music = { id: 'music-1', src: 'audio-1', startS: 0, durationS: 90, inS: 0, volume: 0.8, fadeInS: 0.5, fadeOutS: 2 }
    const scored = { ...STATE, settings: { ...SETTINGS, film: { ...SETTINGS.film, audio: [music] } } }
    const withMusic = parseProject(serializeProject(scored, 'x', { 'audio-1': sound, 'photo-1': picture }))
    expect(withMusic.media).toEqual({ 'audio-1': sound })
    expect(withMusic.settings.film.audio).toEqual([music])
    const silent = parseProject(serializeProject(scored, 'x'))
    expect(silent.settings.film.audio).toEqual([])
    expect(silent.warnings).toEqual(['1 musique sans fichier lisible dans le projet, retirée du film.'])
    expect(parseProject(serializeProject(STATE, 'x')).media).toEqual({})
  })

  it('serializeProjectBlob writes the same document, reusing the stored bytes of each medium', async () => {
    const data = 'data:video/mp4;base64,AAAAGGZ0eXBtcDQy'
    const clip = { data, thumb: 'data:image/jpeg;base64,/9j/AAEC', name: 'col.mp4', durationS: 12, width: 4, height: 3 }
    const photo = { data: 'data:image/jpeg;base64,/9j/AAEC', thumb: 'data:image/jpeg;base64,/9j/AAEC', width: 4, height: 3, name: 'lac é.jpg' }
    const media = [
      { id: 'media-1', startS: 8, durationS: 5, kind: 'video' as const, src: 'video-1', ...MEDIA_DEFAULTS },
      { id: 'media-2', startS: 20, durationS: 5, kind: 'image' as const, src: 'photo-1', ...MEDIA_DEFAULTS },
    ]
    const state = { ...STATE, settings: { ...SETTINGS, film: { ...SETTINGS.film, media } } }
    const table = { 'video-1': clip, 'photo-1': photo }
    const stringify = vi.spyOn(JSON, 'stringify')
    const first = serializeProjectBlob(state, 'Tour', table)
    expect(await first.text()).toBe(serializeProject(state, 'Tour', table))
    // a setting changed: the media are not serialised again
    stringify.mockClear()
    const next = serializeProjectBlob({ ...state, settings: { ...state.settings, exaggeration: 2 } }, 'Tour', table)
    expect(stringify.mock.calls.some(([value]) => value === clip || value === photo)).toBe(false)
    expect(parseProject(await next.text()).media).toEqual(table)
    // a medium replaced (new object) is serialised: nothing stale is written
    const edited = { ...clip, durationS: 13 }
    expect(JSON.parse(await serializeProjectBlob(state, 'Tour', { ...table, 'video-1': edited }).text()).media['video-1'].durationS).toBe(13)
    stringify.mockRestore()
    // no media, no table: same text
    expect(await serializeProjectBlob(STATE, 'x').text()).toBe(serializeProject(STATE, 'x'))
    expect(await serializeProjectBlob({ ...STATE, tracks: [] }, 'x').text()).toBe(serializeProject({ ...STATE, tracks: [] }, 'x'))
  })

  it('falls back to the default per invalid or missing setting and ignores unknown keys', () => {
    const d = doc()
    d.settings = { exaggeration: 'beaucoup', atmosphere: false, imageryZoomOffset: 5, terrainSourceId: 'inconnu', sunHour: 14, extra: 1 }
    d.playback = { speed: 3 }
    d.unknownTopLevel = { anything: true }
    const loaded = parseProject(JSON.stringify(d))
    // no grading, no track style: the look of the files saved before (« Naturel », no halo), not the one of a new project
    expect(loaded.settings).toEqual({
      ...DEFAULT_SETTINGS,
      atmosphere: false,
      sunHour: 14,
      grading: { preset: 'naturel', contrast: 0, saturation: 0, warmth: 0, vignette: 0, vibrance: 0, tint: 0, shadows: 0, highlights: 0 },
      trackStyle: { ...DEFAULT_SETTINGS.trackStyle, glow: false },
    })
    expect(loaded.settings).not.toHaveProperty('extra')
    expect(loaded.speed).toBe(1)
    expect(loaded.warnings).toEqual(['Réglages invalides remplacés par leur valeur par défaut : Carte.', 'Vitesse de lecture invalide : vitesse ×1 utilisée.'])
  })

  it('reads « Couleurs de l’imagerie » between −1 and +1 (« Verdure » 0 to 1)', () => {
    const read = (settings: object) => parseProject(JSON.stringify({ ...doc(), settings })).settings.imageryGrading
    const grading = { brightness: 0.2, contrast: -1, saturation: 0, warmth: -0.5, tint: 1, greenery: 0.7, ignColours: 1 }
    expect(read({ imageryGrading: grading })).toEqual(grading)
    expect(read({ imageryGrading: { ...grading, ignColours: 2 } })).toEqual(DEFAULT_SETTINGS.imageryGrading)
    expect(read({ imageryGrading: { ...grading, warmth: -1.5 } })).toEqual(DEFAULT_SETTINGS.imageryGrading)
    expect(read({ imageryGrading: { ...grading, greenery: -0.1 } })).toEqual(DEFAULT_SETTINGS.imageryGrading)
  })

  it('opens « Couleurs vives » of a project saved before as the sliders of its look times its strength, the new IGN colours at 100 %', () => {
    const read = (settings: object) => {
      const loaded = parseProject(JSON.stringify({ ...doc(), settings }))
      expect(loaded.settings).not.toHaveProperty('imageryVivid')
      return loaded.settings.imageryGrading
    }
    const ign = { imagerySourceId: 'ign-ortho' }
    expect(read({ ...ign, imageryVivid: 1 })).toEqual(IGN_IMAGERY_GRADING)
    expect(read({ ...ign, imageryVivid: 0.5 })).toEqual({
      brightness: -0.4,
      contrast: 0.3,
      saturation: -0.025,
      warmth: -0.15,
      tint: 0.025,
      greenery: 0.25,
      ignColours: 0,
    })
    expect(read({ ...ign, imageryVivid: 0 })).toEqual(DEFAULT_IMAGERY_GRADING)
    // a project without the key had it at 100 %, with the IGN photos by default
    expect(read({})).toEqual(IGN_IMAGERY_GRADING)
    expect(read({ imageryVivid: 2 })).toEqual(IGN_IMAGERY_GRADING)
    // the vivid colours had no effect with another imagery
    expect(read({ imagerySourceId: 'arcgis-world-imagery', imageryVivid: 1 })).toEqual(DEFAULT_IMAGERY_GRADING)
    expect(read({ imagerySourceId: 'arcgis-world-imagery' })).toEqual(DEFAULT_IMAGERY_GRADING)
    // the sliders the file already holds are kept, and added to
    expect(read({ ...ign, imageryVivid: 1, imageryGrading: { ...DEFAULT_IMAGERY_GRADING, warmth: -0.4, saturation: 0.9 } })).toEqual({
      ...FORMER_IGN_SLIDERS,
      ignColours: 0,
      warmth: -0.7,
      saturation: 0.85,
    })
    // a project that already has its sliders and no longer the old key is left alone
    expect(read({ ...ign, imageryGrading: DEFAULT_IMAGERY_GRADING })).toEqual(DEFAULT_IMAGERY_GRADING)
  })

  it('gives the new IGN colours to a project saved before them whose sliders were never moved, and only to it', () => {
    const read = (imageryGrading: object) => parseProject(JSON.stringify({ ...doc(), settings: { imageryGrading } })).settings.imageryGrading
    expect(read(FORMER_IGN_SLIDERS)).toEqual(IGN_IMAGERY_GRADING)
    const tuned = { ...FORMER_IGN_SLIDERS, warmth: -0.2 }
    expect(read(tuned)).toEqual({ ...tuned, ignColours: 0 })
    // saved since: the same six values are then the user's own
    expect(read({ ...FORMER_IGN_SLIDERS, ignColours: 1 })).toEqual({ ...FORMER_IGN_SLIDERS, ignColours: 1 })
  })

  it('opens a project saved with the removed « Courbes de niveau » without a warning, the setting dropped', () => {
    const contours = { enabled: true, intervalM: 50, opacity: 0.6, color: '#ffffff' }
    expect(sanitizeSettings({ contours })).toMatchObject({ invalid: [] })
    const loaded = parseProject(JSON.stringify({ ...doc(), settings: { contours } }))
    expect(loaded.warnings).toEqual([])
    expect(loaded.settings).not.toHaveProperty('contours')
  })

  it('opens a grading saved before the tint, shadows, highlights and vibrance with them at 0, and refuses one out of range', () => {
    const read = (grading: object) => sanitizeSettings({ grading })
    const old = { preset: 'personnalise', contrast: 0.2, saturation: 0.1, warmth: 0.3, vignette: 0.2 }
    expect(read(old)).toMatchObject({ settings: { grading: { ...old, vibrance: 0, tint: 0, shadows: 0, highlights: 0 } }, invalid: [] })
    expect(read({ ...old, shadows: 0.5 }).settings.grading.shadows).toBe(0.5)
    expect(read({ ...old, shadows: 2 }).invalid).toEqual(['grading'])
  })

  it('handles any key of DEFAULT_SETTINGS, including keys added later', () => {
    const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>
    defaults.futureColour = 'speed'
    defaults.futureNested = { size: 2, visible: true }
    try {
      const state = { ...STATE, settings: { ...SETTINGS, futureColour: 'slope', futureNested: { size: 3, visible: false } } as Settings }
      expect(parseProject(serializeProject(state, 'x')).settings).toMatchObject({ futureColour: 'slope', futureNested: { size: 3, visible: false } })
      const { settings, invalid } = sanitizeSettings({ futureColour: 4, futureNested: { size: 'big', visible: true } })
      expect(settings).toMatchObject({ futureColour: 'speed', futureNested: { size: 2, visible: true } })
      expect(invalid).toEqual(['futureColour', 'futureNested'])
    } finally {
      delete defaults.futureColour
      delete defaults.futureNested
    }
  })

  it('completes a partial demClean and rejects one of the wrong type', () => {
    expect(sanitizeSettings({ demClean: { enabled: true } }).settings.demClean).toEqual({ enabled: true, seaToZero: false })
    expect(sanitizeSettings({ demClean: { enabled: 'yes', seaToZero: false } }).invalid).toEqual(['demClean'])
    expect(sanitizeSettings({ demClean: 'abc' }).invalid).toEqual(['demClean'])
  })

  it('keeps the base value for missing keys in sanitizeSettings', () => {
    const base = { ...DEFAULT_SETTINGS, exaggeration: 2.5 }
    expect(sanitizeSettings({ atmosphere: false }, base).settings).toEqual({ ...base, atmosphere: false })
    expect(sanitizeSettings(null, base)).toEqual({ settings: base, invalid: [] })
  })

  it('validates the ghost race and loads projects saved before it', () => {
    const d = doc()
    const settings = d.settings as Record<string, unknown>
    delete settings.race
    expect(parseProject(JSON.stringify(d)).settings.race).toEqual({ enabled: false, sync: 'elapsed' })
    settings.race = { enabled: true, sync: 'clock' }
    expect(parseProject(JSON.stringify(d)).settings.race).toEqual({ enabled: true, sync: 'clock' })
    const { settings: sanitized, invalid } = sanitizeSettings({ race: { enabled: true, sync: 'warp' } })
    expect(sanitized.race).toEqual(DEFAULT_SETTINGS.race)
    expect(invalid).toEqual(['race'])
  })

  it('loads the keyframes (« Images clés ») of older projects as they were, and saves a pose taken in 3D exactly', () => {
    const d = doc()
    const settings = d.settings as Record<string, unknown>
    // saved by « Garder ce cadrage ici »: no aim shift, rounded figures within the camera ranges
    const old = { id: 'camera-1', atM: 2500, distance: 2.35, pitchDeg: 61.3, headingOffsetDeg: -170 }
    settings.film = { ...(settings.film as object), cameraKeys: [old] }
    expect(parseProject(JSON.stringify(d)).settings.film.cameraKeys).toEqual([old])
    const taken = {
      id: 'camera-1',
      atM: 2500.123456,
      distance: 0.071234567,
      pitchDeg: 87.654321,
      headingOffsetDeg: 12.3456789,
      aimRightM: -31.25,
      aimAheadM: 4.5,
    }
    const film = { ...SETTINGS.film, cameraKeys: [taken] }
    expect(parseProject(serializeProject({ ...STATE, settings: { ...SETTINGS, film } }, 'x')).settings.film.cameraKeys).toEqual([taken])
  })

  it('loads « Plusieurs traces » (à la suite, camera of the race) and rejects unknown values', () => {
    const d = doc()
    const settings = d.settings as Record<string, unknown>
    const race = { enabled: false, sync: 'elapsed', sequence: true, stageCards: false, stageTransition: 'fondu-blanc', camera: 'ensemble' }
    settings.race = race
    // saved before the junctions: the transition and the cards of its stages become the film's default junction
    const loaded = parseProject(JSON.stringify(d)).settings
    expect(loaded.race).toEqual({ enabled: false, sync: 'elapsed', sequence: true, camera: 'ensemble' })
    expect(loaded.film.junctionDefault).toEqual({ kind: 'fondu-blanc', holdS: 1.5, card: false })
    expect(sanitizeSettings({ race: { ...race, stageTransition: 'enchaine' } }).invalid).toEqual(['race'])
    expect(sanitizeSettings({ race: { ...race, camera: 'drone' } }).invalid).toEqual(['race'])
    // the order of the stages is saved with the project; a project without it keeps the list order
    const ordered = { ...SETTINGS, race: { ...SETTINGS.race, sequence: true, order: ['b', 'a'] } }
    expect(parseProject(serializeProject({ ...STATE, settings: ordered }, 'x')).settings.race.order).toEqual(['b', 'a'])
    expect(sanitizeSettings({ race: { ...race, order: [1] } }).invalid).toEqual(['race'])
    expect(sanitizeSettings({ race: { enabled: false, sync: 'elapsed', sequence: true } }).settings.race).not.toHaveProperty('order')
    // the flight time of a stage is saved with the film; a project without any, or with one out of range, is the film as ever
    const timed = { ...SETTINGS, film: { ...SETTINGS.film, stageDurations: { a: 42.5 } } }
    expect(parseProject(serializeProject({ ...STATE, settings: timed }, 'x')).settings.film.stageDurations).toEqual({ a: 42.5 })
    expect(parseProject(serializeProject(STATE, 'x')).settings.film).not.toHaveProperty('stageDurations')
    expect(sanitizeSettings({ film: { ...SETTINGS.film, stageDurations: { a: 2 } } }).invalid).toEqual(['film'])
  })

  it('migrates the transition of « À la suite » into the film’s default junction, once', () => {
    const migrated = (race: object, film?: object) =>
      sanitizeSettings({ race: { enabled: false, sync: 'elapsed', sequence: true, ...race }, ...(film && { film }) }).settings
    // a cut holds nothing, a fade the default hold; absent = the default (no junction default to store)
    expect(migrated({ stageTransition: 'coupe' }).film.junctionDefault).toEqual({ kind: 'coupe', holdS: 0, card: true })
    expect(migrated({ stageTransition: 'fondu-noir' }).film.junctionDefault).toEqual({ kind: 'fondu-noir', holdS: 1.5, card: true })
    expect(migrated({ stageCards: false }).film.junctionDefault).toEqual({ kind: 'fondu-noir', holdS: 1.5, card: false })
    expect(migrated({}).film.junctionDefault).toBeUndefined()
    // a film that already chose keeps its choice; the old fields are dropped either way
    const chosen = { ...DEFAULT_SETTINGS.film, junctionDefault: { kind: 'nuit', holdS: 2, card: true } }
    const both = migrated({ stageTransition: 'coupe' }, chosen)
    expect(both.film.junctionDefault).toEqual({ kind: 'nuit', holdS: 2, card: true })
    expect(both.race).not.toHaveProperty('stageTransition')
    // junctions of a film are loaded as saved, invalid ones refuse the film
    const own = { ...DEFAULT_SETTINGS.film, junctions: [{ id: 'junction-a', afterTrackId: 'a', kind: 'fondu-blanc', holdS: 3 }] }
    expect(sanitizeSettings({ film: own }).settings.film.junctions).toEqual(own.junctions)
    expect(sanitizeSettings({ film: { ...own, junctions: [{ ...own.junctions[0], holdS: 99 }] } }).invalid).toEqual(['film'])
  })

  it('opens a removed imagery source in its successor, without a warning', () => {
    const opened = (imagerySourceId: string) => sanitizeSettings({ imagerySourceId })
    for (const id of ['ign-ortho-1950-1965', 'ign-ortho-1965-1980', 'ign-ortho-2000-2005']) {
      expect(opened(id)).toMatchObject({ invalid: [], settings: { imagerySourceId: 'ign-ortho' } })
    }
    expect(opened('swisstopo').settings.imagerySourceId).toBe('swisstopo')
    // Sentinel-2 by EOX, removed in October and back as its 2016 layer under the same id: a project that used it opens with it again
    expect(opened('eox-s2cloudless')).toMatchObject({ invalid: [], settings: { imagerySourceId: 'eox-s2cloudless' } })
    // an id that never existed is still refused
    expect(opened('nowhere').invalid).toEqual(['imagerySourceId'])
  })

  it('loads the fixed video formats of older projects as aspect × resolution', () => {
    const { settings, invalid } = sanitizeSettings({ video: { format: '1080x1920', fps: 60, quality: 'max' } })
    expect(invalid).toEqual([])
    expect(settings.video).toEqual({ ...DEFAULT_SETTINGS.video, aspect: '9:16', resolution: '1080p', fps: 60, quality: 'max' })
    expect(sanitizeSettings({ video: { aspect: '1:1', resolution: '8k', fps: 30, quality: 'high' } }).invalid).toEqual(['video'])
  })

  it('loads the landmarks of older projects without hidden ids and rejects ids that are not strings', () => {
    const { hiddenIds: _ignored, ...older } = DEFAULT_SETTINGS.landmarks
    const { settings, invalid } = sanitizeSettings({ landmarks: older })
    expect(invalid).toEqual([])
    expect(settings.landmarks).toEqual({ ...older, hiddenIds: [] })
    const kept = sanitizeSettings({ landmarks: { ...DEFAULT_SETTINGS.landmarks, hiddenIds: ['node/1'] } })
    expect(kept.settings.landmarks.hiddenIds).toEqual(['node/1'])
    expect(sanitizeSettings({ landmarks: { ...DEFAULT_SETTINGS.landmarks, hiddenIds: [1] } }).invalid).toEqual(['landmarks'])
  })

  it('loads the landmarks of older projects without density or pinned ids, and rejects invalid ones', () => {
    const { density: _density, pinnedIds: _pinned, ...older } = DEFAULT_SETTINGS.landmarks
    const { settings, invalid } = sanitizeSettings({ landmarks: older })
    expect(invalid).toEqual([])
    expect(settings.landmarks).toEqual({ ...older, density: 'normal', pinnedIds: [] })
    // the cap of the projects saved before the density becomes the nearest one; a pinned and hidden landmark is Jamais
    const capped = sanitizeSettings({ landmarks: { ...older, maxCount: 20, hiddenIds: ['node/1'], pinnedIds: ['node/1', 'node/2'] } })
    expect(capped.invalid).toEqual([])
    expect(capped.settings.landmarks).toMatchObject({ density: 'few', hiddenIds: ['node/1'], pinnedIds: ['node/2'] })
    expect(capped.settings.landmarks).not.toHaveProperty('maxCount')
    const kept = sanitizeSettings({ landmarks: { ...DEFAULT_SETTINGS.landmarks, density: 'many', pinnedIds: ['node/1'] } })
    expect(kept.settings.landmarks).toMatchObject({ density: 'many', pinnedIds: ['node/1'] })
    for (const bad of [{ density: 'lots' }, { density: 40 }, { pinnedIds: [1] }, { pinnedIds: 'x' }]) {
      expect(sanitizeSettings({ landmarks: { ...DEFAULT_SETTINGS.landmarks, ...bad } }).invalid).toEqual(['landmarks'])
    }
  })

  it('loads older projects without boundaries, and refuses a list with an invalid one or too many points', () => {
    const line: [number, number][] = [
      [1, 42],
      [1.1, 42.1],
    ]
    const boundary = { id: 'relation/1', name: 'Andorre', color: '#FFFFFF', dash: 'tirets' as const, lines: [line] }
    expect(sanitizeSettings({}).settings.boundaries).toEqual([])
    expect(sanitizeSettings({ boundaries: [boundary] })).toMatchObject({ settings: { boundaries: [boundary] }, invalid: [] })
    const wrong = [
      [boundary, boundary],
      [{ ...boundary, color: 'red' }],
      [{ ...boundary, dash: 'points' }],
      [{ ...boundary, lines: [[['1', '42'], [1, 42]]] }], // prettier-ignore
      [{ ...boundary, lines: [Array.from({ length: MAX_BOUNDARY_POINTS + 1 }, () => [1, 42])] }],
      Array.from({ length: MAX_BOUNDARIES + 1 }, (_, i) => ({ ...boundary, id: `way/${i}` })),
    ]
    for (const boundaries of wrong) expect(sanitizeSettings({ boundaries })).toMatchObject({ settings: { boundaries: [] }, invalid: ['boundaries'] })
  })

  it('loads older projects with the manual haze setting, since removed, without a warning', () => {
    const d = doc()
    d.settings = { ...(d.settings as object), haze: 0.6 }
    const loaded = parseProject(JSON.stringify(d))
    expect(loaded.settings).not.toHaveProperty('haze')
    expect(loaded.warnings).toEqual([])
  })

  it('loads the clouds of older projects without the sea of clouds and validates its top', () => {
    const { seaTopM: _ignored, ...older } = DEFAULT_SETTINGS.clouds
    const { settings, invalid } = sanitizeSettings({ clouds: { ...older, mode: 'manuel' } })
    expect(invalid).toEqual([])
    expect(settings.clouds).toEqual({ ...DEFAULT_SETTINGS.clouds, mode: 'manuel' })
    expect(sanitizeSettings({ clouds: { ...DEFAULT_SETTINGS.clouds, mode: 'mer', seaTopM: 2400 } }).settings.clouds.seaTopM).toBe(2400)
    expect(sanitizeSettings({ clouds: { ...DEFAULT_SETTINGS.clouds, mode: 'mer', seaTopM: 9000 } }).invalid).toEqual(['clouds'])
  })

  it('loads the sea of clouds of older projects as volumetric and validates its rendering', () => {
    const { seaRender: _ignored, ...older } = DEFAULT_SETTINGS.clouds
    const { settings, invalid } = sanitizeSettings({ clouds: { ...older, mode: 'mer', seaTopM: 2400 } })
    expect(invalid).toEqual([])
    expect(settings.clouds).toEqual({ ...DEFAULT_SETTINGS.clouds, mode: 'mer', seaTopM: 2400, seaRender: 'volume' })
    expect(sanitizeSettings({ clouds: { ...DEFAULT_SETTINGS.clouds, seaRender: 'surface' } }).settings.clouds.seaRender).toBe('surface')
    expect(sanitizeSettings({ clouds: { ...DEFAULT_SETTINGS.clouds, seaRender: 'plat' } }).invalid).toEqual(['clouds'])
  })

  it('loads projects saved before « Objectif » with every lens effect off, partial ones filled, and checks the ranges', () => {
    expect(sanitizeSettings({ exaggeration: 1.2 }).settings.lens).toEqual(DEFAULT_SETTINGS.lens)
    const partial = sanitizeSettings({ lens: { shutter: 0.5 } })
    expect(partial.invalid).toEqual([])
    expect(partial.settings.lens).toEqual({ ...DEFAULT_SETTINGS.lens, shutter: 0.5 })
    expect(sanitizeSettings({ lens: { ...DEFAULT_SETTINGS.lens, bloom: 2 } }).invalid).toEqual(['lens'])
  })

  it('rejects an unknown track colour mode and an out-of-range exposure', () => {
    const { settings, invalid } = sanitizeSettings({ trackColorBy: 'rainbow', exposureEv: 12 })
    expect(settings.trackColorBy).toBe(DEFAULT_SETTINGS.trackColorBy)
    expect(settings.exposureEv).toBe(DEFAULT_SETTINGS.exposureEv)
    expect(invalid).toEqual(expect.arrayContaining(['trackColorBy', 'exposureEv']))
  })

  it('keeps the position of the track legend, rejects an unknown one, and puts it bottom left in older projects', () => {
    expect(sanitizeSettings({ trackLegendAnchor: 'center' }).settings.trackLegendAnchor).toBe('center')
    const { settings, invalid } = sanitizeSettings({ trackLegendAnchor: 'nowhere' })
    expect(settings.trackLegendAnchor).toBe('bottom-left')
    expect(invalid).toEqual(['trackLegendAnchor'])
    expect(sanitizeSettings({ trackColorBy: 'elevation' }).settings.trackLegendAnchor).toBe('bottom-left')
  })

  it('keeps a free position of the track legend within the safe area, and none in older projects', () => {
    expect(sanitizeSettings({ trackLegendFree: { x: 0.2, y: -0.1 } }).settings.trackLegendFree).toEqual({ x: 0.2, y: -0.1 })
    const { settings, invalid } = sanitizeSettings({ trackLegendFree: { x: 3, y: 0 } })
    expect(settings.trackLegendFree).toBeNull()
    expect(invalid).toEqual(['trackLegendFree'])
    expect(sanitizeSettings({ trackColorBy: 'elevation' }).settings).toMatchObject({ trackLegendShown: true, trackLegendFree: null })
  })

  it('keeps the framing of « Boucle », automatic in a project saved before it or with values out of range', () => {
    const loop = { distance: 0.6, pitchDeg: 18 }
    expect(sanitizeSettings(JSON.parse(JSON.stringify({ loop })))).toMatchObject({ settings: { loop }, invalid: [] })
    expect(sanitizeSettings({})).toMatchObject({ settings: { loop: { distance: 1, pitchDeg: 0 } }, invalid: [] })
    for (const wrong of [{ distance: 0.1, pitchDeg: 0 }, { distance: 1, pitchDeg: 3 }, { distance: 1 }])
      expect(sanitizeSettings({ loop: wrong })).toMatchObject({ settings: { loop: { distance: 1, pitchDeg: 0 } }, invalid: ['loop'] })
  })

  it('replaces an invalid colour by the palette and a missing name by a label', () => {
    const d = doc()
    const tracks = d.tracks as Record<string, unknown>[]
    tracks[0].color = 'red; background: url(x)'
    delete tracks[1].name
    const loaded = parseProject(JSON.stringify(d))
    expect(loaded.tracks[0].color).toBe('#FF5A36')
    expect(loaded.tracks[1].name).toBe('Trace n°2')
  })

  it('round-trips GPX waypoints (rounded) and omits them when a track has none', () => {
    const track = makeTrack('w', '#FF5A36')
    track.waypoints = [
      { lon: 6.78201234567, lat: 45.86312345678, ele: 1653.456, name: 'Col de Voza' },
      { lon: 6.77, lat: 45.85, name: 'Point 2' },
    ]
    const text = serializeProject({ ...STATE, tracks: [track, makeTrack('b', '#5BC0EB')] }, 'x')
    const parsed = JSON.parse(text) as ReturnType<typeof toProjectDocument>
    expect(parsed.tracks[1]).not.toHaveProperty('waypoints')
    const loaded = parseProject(text)
    expect(loaded.tracks[0].waypoints).toEqual([
      { lon: 6.7820123, lat: 45.8631235, ele: 1653.46, name: 'Col de Voza' },
      { lon: 6.77, lat: 45.85, name: 'Point 2' },
    ])
    expect(loaded.tracks[1].waypoints).toBeUndefined()
  })

  it('round-trips the UTC offset of a track and drops an invalid one', () => {
    const track = { ...makeTrack('o', '#FF5A36'), utcOffsetMin: 120 }
    const text = serializeProject({ ...STATE, tracks: [track, makeTrack('b', '#5BC0EB')] }, 'x')
    const loaded = parseProject(text)
    expect(loaded.tracks[0].utcOffsetMin).toBe(120)
    expect(loaded.tracks[1]).not.toHaveProperty('utcOffsetMin')
    const d = JSON.parse(text) as { tracks: Record<string, unknown>[] }
    d.tracks[0].utcOffsetMin = 'UTC+2'
    expect(parseProject(JSON.stringify(d)).tracks[0]).not.toHaveProperty('utcOffsetMin')
  })

  it('round-trips estimated times, and drops the flag on an untimed track or a wrong value', () => {
    const track = { ...makeTrack('e', '#FF5A36'), timesEstimated: true }
    const text = serializeProject({ ...STATE, tracks: [track, makeTrack('b', '#5BC0EB')] }, 'x')
    const loaded = parseProject(text)
    expect(loaded.tracks[0].timesEstimated).toBe(true)
    expect(loaded.tracks[1]).not.toHaveProperty('timesEstimated')
    const d = JSON.parse(text) as { tracks: { timesEstimated?: unknown; segments: Record<string, unknown>[] }[] }
    d.tracks[0].timesEstimated = 'oui'
    d.tracks[1].timesEstimated = true
    for (const segment of d.tracks[1].segments) delete segment.time
    const reloaded = parseProject(JSON.stringify(d))
    expect(reloaded.tracks[0]).not.toHaveProperty('timesEstimated')
    expect(reloaded.tracks[1]).not.toHaveProperty('timesEstimated')
  })

  it('round-trips computed elevations, and drops the flag on a track without elevation or a wrong value', () => {
    const track: Track = { ...makeTrack('a', '#FF5A36'), elevationEstimated: 'all' }
    const text = serializeProject({ ...STATE, tracks: [track, makeTrack('b', '#5BC0EB')] }, 'x')
    const loaded = parseProject(text)
    expect(loaded.tracks[0].elevationEstimated).toBe('all')
    expect(loaded.tracks[1]).not.toHaveProperty('elevationEstimated')
    const d = JSON.parse(text) as { tracks: { elevationEstimated?: unknown; segments: Record<string, unknown>[] }[] }
    d.tracks[0].elevationEstimated = true
    d.tracks[1].elevationEstimated = 'gaps'
    for (const segment of d.tracks[1].segments) delete segment.ele
    const reloaded = parseProject(JSON.stringify(d))
    expect(reloaded.tracks[0]).not.toHaveProperty('elevationEstimated')
    expect(reloaded.tracks[1]).not.toHaveProperty('elevationEstimated')
  })

  it('round-trips the flights; an old project or a wrong list leaves the track on the ground', () => {
    // the second flight is one saved before the greatest height above the ground was kept
    const flights = [
      { startM: 100, endM: 900, offsetM: 12.5, maxHeightM: 340, maxHeightAtM: 500 },
      { startM: 950, endM: 990, offsetM: 1 },
    ]
    const text = serializeProject({ ...STATE, tracks: [{ ...makeTrack('a', '#FF5A36'), flights }, makeTrack('b', '#5BC0EB')] }, 'x')
    const loaded = parseProject(text)
    expect(loaded.tracks[0].flights).toEqual(flights)
    expect(loaded.tracks[1]).not.toHaveProperty('flights')
    const d = JSON.parse(text) as { tracks: { flights?: unknown }[] }
    d.tracks[0].flights = [{ startM: 900, endM: 100, offsetM: 0 }]
    expect(parseProject(JSON.stringify(d)).tracks[0]).not.toHaveProperty('flights')
    d.tracks[0].flights = [{ startM: 100, endM: 900, offsetM: 0, maxHeightM: 340 }]
    expect(parseProject(JSON.stringify(d)).tracks[0]).not.toHaveProperty('flights')
  })

  it('round-trips the figures corrected by hand, and drops the implausible ones', () => {
    const text = serializeProject({ ...STATE, tracks: [{ ...makeTrack('a', '#FF5A36'), statsOverride: { maxEle: 2001 } }, makeTrack('b', '#5BC0EB')] }, 'x')
    const loaded = parseProject(text)
    expect(loaded.tracks[0].statsOverride).toEqual({ maxEle: 2001 })
    expect(loaded.tracks[1]).not.toHaveProperty('statsOverride')
    const d = JSON.parse(text) as { tracks: { statsOverride?: unknown }[] }
    d.tracks[0].statsOverride = { ascentM: -3 }
    expect(parseProject(JSON.stringify(d)).tracks[0]).not.toHaveProperty('statsOverride')
  })
})

describe('parseProject and identifiers named like a member of Object', () => {
  it('gives a new identifier to a track named like one', () => {
    const d = doc()
    const [first, second] = d.tracks as Record<string, unknown>[]
    const loaded = parseProject(
      JSON.stringify({
        ...d,
        tracks: [
          { ...first, id: 'constructor' },
          { ...second, id: '__proto__' },
        ],
      }),
    )
    expect(loaded.tracks.map((track) => track.name)).toEqual(['Trace a', 'Trace b'])
    for (const track of loaded.tracks) expect(track.id in {}).toBe(false)
  })

  it('leaves such a medium out of the table, and drops the photos that point to one', () => {
    const data = 'data:image/jpeg;base64,/9j/AAEC'
    const picture = { data, thumb: data, width: 4, height: 3, name: 'lac.jpg' }
    const photo = { id: 'media-1', startS: 8, durationS: 5, kind: 'image' as const, src: 'photo-1', ...MEDIA_DEFAULTS }
    const media = [
      photo,
      { ...photo, id: 'media-2', src: 'constructor' },
      { ...photo, id: 'media-3', src: 'data' },
      { ...photo, id: 'media-4', src: '__proto__' },
    ]
    const d = JSON.parse(serializeProject({ ...STATE, settings: { ...SETTINGS, film: { ...SETTINGS.film, media } } }, 'x', { 'photo-1': picture })) as Record<
      string,
      unknown
    >
    const text = JSON.stringify(d).replace('"media":{', `"media":{"__proto__":${JSON.stringify(picture)},`)
    expect(text).toContain('"__proto__"')
    const loaded = parseProject(text)
    expect(Object.keys(loaded.media)).toEqual(['photo-1'])
    expect('data' in loaded.media).toBe(false)
    expect(loaded.settings.film.media.map((m) => m.src)).toEqual(['photo-1'])
    expect(loaded.warnings).toEqual(['3 médias sans fichier lisible dans le projet, retirés du film.'])
  })
})

describe('parseProject errors', () => {
  const cases: [string, (d: Record<string, unknown>) => unknown, RegExp][] = [
    ['not JSON', () => '{', /pas un fichier de projet valide/],
    ['another JSON', () => ({ type: 'FeatureCollection' }), /pas un projet OpenFlyover/],
    ['an array', () => [], /pas un projet OpenFlyover/],
    ['a future version', (d) => ({ ...d, version: 9 }), /format v9, plus récent .*\(v8\)/],
    ['a bad version', (d) => ({ ...d, version: '1' }), /version/],
    ['no tracks', (d) => ({ ...d, tracks: undefined }), /liste des traces/],
    ['a track without id', (d) => ({ ...d, tracks: [{ ...(d.tracks as object[])[0], id: '' }] }), /Trace n°1 : identifiant/],
    ['an unknown source', (d) => ({ ...d, tracks: [{ ...(d.tracks as object[])[0], source: 'kml' }] }), /origine/],
    [
      'out-of-range coordinates',
      (d) => ({ ...d, tracks: [{ ...(d.tracks as object[])[0], segments: [{ lon: [6, 200], lat: [45, 45] }] }] }),
      /Trace n°1, segment 1 : coordonnées invalides au point 2/,
    ],
    [
      'columns of different lengths',
      (d) => ({ ...d, tracks: [{ ...(d.tracks as object[])[0], segments: [{ lon: [6, 7], lat: [45, 45], ele: [1] }] }] }),
      /colonne « ele » invalide \(2 valeurs attendues\)/,
    ],
    [
      'a non-numeric value',
      (d) => ({ ...d, tracks: [{ ...(d.tracks as object[])[0], segments: [{ lon: [6], lat: [45], time: ['hier'] }] }] }),
      /valeur « time » invalide au point 1/,
    ],
    ['a track without points', (d) => ({ ...d, tracks: [{ ...(d.tracks as object[])[0], segments: [{ lon: [], lat: [] }] }] }), /aucun point/],
    [
      'a waypoint with bad coordinates',
      (d) => ({ ...d, tracks: [{ ...(d.tracks as object[])[0], waypoints: [{ lon: 6, lat: 95, name: 'x' }] }] }),
      /Trace n°1, point 1 : coordonnées invalides/,
    ],
    ['waypoints that are not a list', (d) => ({ ...d, tracks: [{ ...(d.tracks as object[])[0], waypoints: {} }] }), /« waypoints »/],
    ['duplicate ids', (d) => ({ ...d, tracks: [(d.tracks as object[])[0], (d.tracks as object[])[0]] }), /deux traces .*« a »/],
  ]
  it.each(cases)('rejects %s with a French message', (_, mutate, message) => {
    const value = mutate(doc())
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    expect(() => parseProject(text)).toThrow(message)
  })
})

describe('migrateProject', () => {
  const migrations = {
    1: (d: Record<string, unknown>) => ({ ...d, renamed: d.old, old: undefined }),
    2: (d: Record<string, unknown>) => ({ ...d, extra: 'v3' }),
  }

  it('chains the migrations from the document version up to the target', () => {
    expect(migrateProject({ version: 1, old: 'x' }, migrations, 3)).toEqual({ version: 3, renamed: 'x', old: undefined, extra: 'v3' })
    expect(migrateProject({ version: 2 }, migrations, 3)).toEqual({ version: 3, extra: 'v3' })
    expect(migrateProject({ version: 3, a: 1 }, migrations, 3)).toEqual({ version: 3, a: 1 })
  })

  it('fails on a missing step or a newer version', () => {
    expect(() => migrateProject({ version: 1 }, { 2: migrations[2] }, 3)).toThrow(/du format v1 vers v2/)
    expect(() => migrateProject({ version: 4 }, migrations, 3)).toThrow(/v4, plus récent/)
    expect(() => migrateProject({ version: 0 }, migrations, 3)).toThrow(/version/)
  })

  it('leaves current documents untouched with the built-in table', () => {
    const d = doc()
    expect(migrateProject(d)).toEqual(d)
  })

  it('v3: the default transition « À la suite » says what the film did (a junction no longer turns into a night by itself)', () => {
    const film = (f: Record<string, unknown>, race: Record<string, unknown> = {}) => {
      const out = migrateProject({ version: 2, settings: { film: f, race } }, MIGRATIONS, 3) as { settings: { film: Record<string, unknown> } }
      return out.settings.film.junctionDefault
    }
    const fade = { kind: 'fondu-noir', holdS: 1.5, card: true }
    // the nights on: a default fade to black passed the nights, it becomes « Nuit » (a fade where there is no night)
    expect(film({ nights: { enabled: true }, junctionDefault: fade })).toEqual({ ...fade, kind: 'nuit' })
    expect(film({ nights: { enabled: true } })).toBeUndefined()
    // the nights off: the fades stay, written since the default is now « Nuit »
    expect(film({ nights: { enabled: false } })).toEqual(fade)
    expect(film({})).toEqual(fade)
    // another default is kept as chosen; the transition a project kept in `race` is read as before
    expect(film({ nights: { enabled: true }, junctionDefault: { kind: 'fondu-blanc', holdS: 2, card: false } })).toEqual({
      kind: 'fondu-blanc',
      holdS: 2,
      card: false,
    })
    expect(film({ nights: { enabled: true } }, { stageTransition: 'fondu-noir', stageCards: false })).toEqual({ ...fade, kind: 'nuit', card: false })
    expect(film({ nights: { enabled: true } }, { stageTransition: 'coupe' })).toEqual({ kind: 'coupe', holdS: 0, card: true })
  })

  it('v5: the titles of an overlay that was off are switched off; the automatic stops keep what the pacing made', () => {
    const v4 = (settings: Record<string, unknown>) =>
      (migrateProject({ version: 4, settings }, MIGRATIONS, 5) as { settings: Record<string, Record<string, unknown>> }).settings
    const titles = { title: { enabled: true, title: 'T' }, end: { enabled: true, title: 'F' } }
    expect(v4({ overlay: { enabled: false, ...titles } }).overlay).toMatchObject({ title: { enabled: false, title: 'T' }, end: { enabled: false } })
    expect(v4({ overlay: { enabled: true, ...titles } }).overlay).toMatchObject({ title: { enabled: true }, end: { enabled: true } })
    // « Repères » unticked under the pacing: there were no automatic stops
    expect(v4({ film: { autoStops: true, autoMode: 'temps-forts', stops: [] }, pacing: { landmarks: false } }).film).toMatchObject({
      autoStops: false,
      stops: [],
    })
    // a « Longueur du ralenti » of its own: its grouping is kept
    expect(v4({ film: { autoStops: true, autoMode: 'temps-forts' }, pacing: { landmarks: true, windowM: 3000 } }).film).toMatchObject({
      autoStops: true,
      autoStopGroupM: 3000,
    })
    expect(v4({ film: { autoStops: true, autoMode: 'temps-forts' }, pacing: { landmarks: true, windowM: 1000 } }).film).not.toHaveProperty('autoStopGroupM')
    // the films of before the timeline keep reading their pacing
    expect(v4({ film: { autoStops: true, autoMode: 'rythme' }, pacing: { landmarks: false } }).film).toMatchObject({ autoStops: true })
  })

  it('v6: the night and the high view of a junction are choices of their own; the film stays the same', () => {
    const v5 = (film: Record<string, unknown>, race: Record<string, unknown> = {}) =>
      (migrateProject({ version: 5, settings: { film, race } }) as { settings: { film: Record<string, unknown> } }).settings.film
    // 'nuit' was the default and a kind: a fade to black that passes the night; another kind did not pass it
    expect(v5({ junctionDefault: { kind: 'nuit', holdS: 2, card: true } }).junctionDefault).toEqual({ kind: 'fondu-noir', holdS: 2, card: true, night: true })
    expect(v5({ junctionDefault: { kind: 'coupe', holdS: 0, card: true } }).junctionDefault).toEqual({ kind: 'coupe', holdS: 0, card: true, night: false })
    expect(
      v5({
        junctions: [
          { id: 'junction-a', afterTrackId: 'a', kind: 'nuit' },
          { id: 'junction-b', afterTrackId: 'b', kind: 'fondu-blanc', holdS: 2 },
          { id: 'junction-c', afterTrackId: 'c', card: { size: 2 } },
        ],
      }).junctions,
    ).toEqual([
      { id: 'junction-a', afterTrackId: 'a', kind: 'fondu-noir', night: true },
      { id: 'junction-b', afterTrackId: 'b', kind: 'fondu-blanc', holdS: 2, night: false },
      { id: 'junction-c', afterTrackId: 'c', card: { size: 2 } },
    ])
    expect(v5({})).not.toHaveProperty('junctionDefault')
    // the high view of the nights « À la suite » becomes « Revoir l'étape finie »
    expect(v5({ dayCards: { view: true } }, { sequence: true }).junctionDefault).toEqual({
      kind: 'fondu-noir',
      holdS: 1.5,
      card: true,
      night: true,
      recap: true,
    })
    expect(v5({ dayCards: { view: true } })).not.toHaveProperty('junctionDefault')
  })

  it('v7: the films saved before the timeline lose the stops that were the pauses of « Ralentir aux temps forts »', () => {
    const v6 = (film: Record<string, unknown>) =>
      (migrateProject({ version: 6, settings: { film } }) as { settings: { film: Record<string, unknown> } }).settings.film
    expect(v6({ autoMode: 'rythme', autoStops: true, stops: [{ id: 'x' }] })).toMatchObject({ autoStops: false, stops: [] })
    expect(v6({ autoStops: true })).toMatchObject({ autoStops: false, stops: [] })
    // the stops of the film's own stay, and a film of the timeline generates its stops as before
    const own = { autoMode: 'rythme', autoStops: false, stops: [{ id: 'stop-1' }] }
    expect(v6(own)).toEqual(own)
    expect(v6({ autoMode: 'temps-forts', autoStops: true, stops: [] })).toMatchObject({ autoStops: true })
  })

  it("v8: a free position in pixels becomes a share of the safe area of the project's film, in every widget and logo", () => {
    const at = { x: 172.8, y: -97.2 }
    const placed = (anchor: string) => ({ enabled: true, anchor, size: 1, offset: at })
    const overlay = {
      title: placed('center'),
      end: placed('center'),
      counters: placed('top-left'),
      profile: placed('top-right'),
      text: placed('bottom-left'),
      weather: placed('top-left'),
      minimap: placed('bottom-right'),
      leaderboard: placed('middle-right'),
      logos: [placed('bottom-right'), { enabled: true, anchor: 'top-left', size: 1 }],
    }
    const v7 = (video: object, o: object = overlay) =>
      (
        migrateProject({ version: 7, settings: { video, overlay: o } }) as {
          settings: { overlay: Record<string, { free?: unknown; offset?: unknown }> & { logos: { free?: unknown; offset?: unknown }[] } }
        }
      ).settings.overlay
    // 1920 x 1080: the safe area is 1728 x 972
    const wide = v7({ aspect: '16:9', resolution: '1080p' })
    for (const key of ['title', 'end', 'counters', 'profile', 'text', 'weather', 'minimap', 'leaderboard'] as const) {
      expect(wide[key].free, key).toEqual({ x: expect.closeTo(0.1, 12), y: expect.closeTo(-0.1, 12) })
      expect(wide[key]).not.toHaveProperty('offset')
    }
    expect(wide.logos[0].free).toEqual({ x: expect.closeTo(0.1, 12), y: expect.closeTo(-0.1, 12) })
    // a logo without a free position has none
    expect(wide.logos[1]).toEqual({ enabled: true, anchor: 'top-left', size: 1 })
    // the format and the resolution of the project give the pixels the offset was in
    expect((v7({ aspect: '9:16', resolution: '1080p' }).counters.free as { x: number }).x).toBeCloseTo(172.8 / (1080 * 0.9), 12)
    expect((v7({ aspect: '16:9', resolution: '4k' }).counters.free as { x: number }).x).toBeCloseTo(172.8 / (3840 * 0.9), 12)
    // no usable format: the default one; an offset beyond the film is kept at the frame's edge; what is not a number is left to the shape check
    expect((v7({}).counters.free as { x: number }).x).toBeCloseTo(0.1, 12)
    expect(v7({ aspect: '16:9', resolution: '1080p' }, { counters: { offset: { x: 1e6, y: -1e6 } } }).counters.free).toEqual({ x: 1, y: -1 })
    expect(v7({}, { counters: { offset: { x: '1', y: 2 } } }).counters.free).toEqual({ x: '1', y: 2 / 972 })
    // a project without overlay, or already with shares, is left as it is
    expect(migrateProject({ version: 7, settings: {} }).settings).toEqual({})
    expect(v7({}, { counters: { free: { x: 0.3, y: 0.2 } } }).counters).toEqual({ free: { x: 0.3, y: 0.2 } })
  })

  it('v4: a stage card keeps only what it changed, so it follows the common card', () => {
    const full = { enabled: true, durationS: 5, anchor: 'center', size: 1 }
    const out = migrateProject(
      {
        version: 3,
        settings: {
          film: {
            firstCard: { ...full, enabled: false },
            junctions: [
              { id: 'junction-a', afterTrackId: 'a', card: full },
              { id: 'junction-b', afterTrackId: 'b', kind: 'coupe', holdS: 0, card: { ...full, size: 1.5, text: '{name}' } },
            ],
          },
        },
      },
      MIGRATIONS,
      4,
    ) as { settings: { film: Record<string, unknown> } }
    expect(out.settings.film.firstCard).toEqual({ enabled: false })
    // a card that changed nothing is gone, and its junction with it; the other keeps its own fields
    expect(out.settings.film.junctions).toEqual([{ id: 'junction-b', afterTrackId: 'b', kind: 'coupe', holdS: 0, card: { size: 1.5, text: '{name}' } }])
    // cards hidden by default: a hidden card changed nothing
    const hidden = migrateProject(
      { version: 3, settings: { film: { junctionDefault: { kind: 'nuit', holdS: 1.5, card: false }, firstCard: { ...full, enabled: false } } } },
      MIGRATIONS,
      4,
    ) as { settings: { film: Record<string, unknown> } }
    expect(hidden.settings.film).not.toHaveProperty('firstCard')
  })
})

describe('projectFileName', () => {
  it('builds a safe <name>.opnflvr', () => {
    expect(projectFileName('Tour du Mont-Blanc J1')).toBe('Tour du Mont-Blanc J1.opnflvr')
    expect(projectFileName('a/b:c*?')).toBe('a-b-c-.opnflvr')
    expect(projectFileName('  ..  ')).toBe('projet.opnflvr')
  })
})
