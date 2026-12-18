import { describe, expect, it } from 'vitest'
import { filmClockFor } from '../film/clock'
import { DEFAULT_GRADING } from '../scene/grading'
import { DEFAULT_TRACK_STYLE } from '../scene/markerSettings'
import { DEFAULT_SETTINGS } from '../state/store'
import type { Settings } from '../state/store'
import { parseProject } from './document'
import V1 from './__fixtures__/legacy-v1.json?raw'
import V2 from './__fixtures__/legacy-v2.json?raw'

// Files as the app wrote them at the time (format history in git), frozen: never regenerate them from today's code.
// v1 (last format before the timeline: pacing on, no film) and v2 (first format with the timeline: a stop and a text)
// are in __fixtures__/legacy-v1.json and legacy-v2.json (written afterwards, see the README there); frozen.test.ts opens
// one file per version.

const REMOVED_FOCAL_MESSAGE = '« Focale » n’existe plus : le film est filmé avec l’objectif habituel.'
const REMOVED_PACING_MESSAGE = '« Ralentir aux temps forts » n’existe plus : ajoutez des arrêts ou des vitesses sur la timeline.'

/** Settings the file does not hold: today's defaults. */
function expectDefaultsBut(settings: Settings, saved: readonly (keyof Settings)[]) {
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (!saved.includes(key)) expect(settings[key], key).toEqual(DEFAULT_SETTINGS[key])
  }
}

/** settings checked one by one below (the film of v1 comes from the migration) */
const CHECKED = [
  'terrainSourceId',
  'imagerySourceId',
  'imageryZoomOffset',
  'imageryGrading',
  'exaggeration',
  'atmosphere',
  'shadows',
  'sunHour',
  'sunFromTrack',
  'exposureEv',
  'trackColorBy',
  'camera',
  'flyoverDurationS',
  'pacing',
  'film',
  'labels',
  'weather',
  'weatherScene',
  'overlay',
  'video',
  'landmarks',
  'race',
  'grading',
  'trackStyle',
] as const

/** The look of every film saved before a new project got a halo on its line. */
const OLD_GRADING = { preset: 'naturel', contrast: 0, saturation: 0, warmth: 0, vignette: 0 }
/** What a grading saved with those five fields opens with: the values added since (vibrance, tint, shadows, highlights) at 0. */
const OLD_GRADING_OPENED = { ...OLD_GRADING, vibrance: 0, tint: 0, shadows: 0, highlights: 0 }
const OLD_GLOW = { glow: false, glowIntensity: 0.75, glowWidth: 24, glowColor: '' }

describe('frozen old projects', () => {
  it('v1: every saved setting kept, « Ralentir aux temps forts » and its stops dropped with a message, the fields added since filled in', () => {
    const p = parseProject(V1)
    expect(p.warnings).toEqual([REMOVED_PACING_MESSAGE])
    expect(p.name).toBe('Tour du Mont Blanc')
    expect(p.speed).toBe(2)
    expect(p.media).toEqual({})
    const s = p.settings
    expect(s).toMatchObject({
      terrainSourceId: 'mapterhorn',
      imagerySourceId: 'swisstopo',
      imageryZoomOffset: 2,
      // « Couleurs vives » had no effect with another imagery than the IGN photos: the sliders open neutral
      imageryGrading: { brightness: 0, contrast: 0, saturation: 0, warmth: 0, tint: 0, greenery: 0 },
      exaggeration: 1.5,
      atmosphere: true,
      shadows: false,
      sunHour: 8.5,
      sunFromTrack: false,
      exposureEv: 0.5,
      trackColorBy: 'elevation',
      flyoverDurationS: 90,
      weather: { enabled: false },
      weatherScene: { enabled: true, strength: 0.5 },
      video: { aspect: '9:16', resolution: '1080p', fps: 60, quality: 'max' },
      race: { enabled: false, sync: 'elapsed' },
    })
    expect(s.camera).toEqual({
      style: 'orbit',
      distance: 1.2,
      pitchDeg: 30,
      headingOffsetDeg: 0,
      smoothing: 1,
      northUp: false,
      turnSmoothingM: 0,
      aimSmoothingS: 0,
      cameraSmoothingS: 3,
      endingS: 0,
      orbitTurns: 1,
      leadRoomPct: 15,
      bankDeg: 0,
    })
    expect(s.pacing).toEqual({ keepDuration: false, transitionS: 1.5 })
    expect(s.film).toEqual({
      opening: { style: 'descente', durationS: 6 },
      closing: { style: 'descente', durationS: 5 },
      // v7: the pauses of the pacing were its automatic stops
      autoStops: false,
      stops: [],
      speeds: [],
      cameraKeys: [],
      paramKeys: [],
      markerKeys: [],
      texts: [],
      media: [],
      audio: [],
      duckMusic: false,
      pois: [],
      nights: { enabled: false, duskS: 3, nightS: 2, dawnS: 3 },
      // v3: the nights were off, the stages « À la suite » kept their fades
      junctionDefault: { kind: 'fondu-noir', holdS: 1.5, card: true, night: false },
    })
    expect(s.labels).toEqual({ climbs: true, waypoints: false, kmStep: 0, endpoints: false, photos: false, photoPins: false, size: 1, rangeKm: 70 })
    expect(s.overlay).toMatchObject({
      enabled: true,
      style: 'broadcast',
      title: { title: 'TMB', subtitle: 'Étape 1' },
      counters: { fields: { heartRate: true } },
      weather: { enabled: true, anchor: 'top-left', size: 1 },
      minimap: { enabled: true, anchor: 'bottom-right', size: 1.5, northArrow: false },
      credits: { mode: 'short', position: 'bottom-right' },
      leaderboard: { enabled: false, anchor: 'middle-right', size: 1 },
    })
    expect(s.landmarks).toEqual({
      enabled: true,
      records: true,
      kinds: { peak: true, pass: true, hut: false, lake: true, waterfall: false, place: false, viewpoint: false, glacier: false, waterPoint: false },
      places: { city: true, village: true, hamlet: true },
      maxDistanceM: 800,
      hiddenIds: [],
      seenIds: [],
      rank: [],
      dismissedIds: [],
      pinnedIds: [],
      density: 'normal',
    })
    expectDefaultsBut(s, [...CHECKED, 'sunDate'])
    // no grading and no track style in the file (they did not exist): the film keeps its ungraded look and its line without a halo
    expect(s.grading).toEqual(OLD_GRADING_OPENED)
    expect(s.trackStyle).toEqual({ ...DEFAULT_TRACK_STYLE, ...OLD_GLOW })
    // « Filaire », removed since: dropped on loading
    expect(s).not.toHaveProperty('wireframe')
    expect(s.sunDate).toBe('')

    const [track] = p.tracks
    expect(track).toMatchObject({ id: 'track-1', name: 'Chamonix – Les Houches', source: 'gpx', color: '#3f6b4a' })
    expect(track.segments[0].points).toEqual([
      { lon: 6.8694, lat: 45.9237, ele: 1035, time: 1720760400000 },
      { lon: 6.8701, lat: 45.9229, ele: 1041.5, time: 1720760460000 },
      { lon: 6.8712, lat: 45.9218, time: 1720760520000 },
    ])
    expect(track.waypoints).toEqual([{ lon: 6.8701, lat: 45.9229, name: 'Pont', ele: 1041.5 }])
    expect(track.stats).toMatchObject({ ascentM: 6.5, durationS: 120, minEle: 1035, maxEle: 1041.5, pointCount: 3 })
    expect(track.utcOffsetMin).toBeUndefined()
  })

  it('v2: the film kept as edited (stops on the highlights), the lanes added since empty', () => {
    const p = parseProject(V2)
    expect(p.warnings).toEqual([])
    expect(p.name).toBe('Lac Blanc')
    expect(p.speed).toBe(1)
    const s = p.settings
    expect(s.terrainSourceId).toBe('aws-terrarium')
    expect(s.imagerySourceId).toBe('ign-ortho')
    expect(s.camera).toMatchObject({ style: 'chase', distance: 1.5, pitchDeg: 40, headingOffsetDeg: 10, smoothing: 2, cameraSmoothingS: 3 })
    expect(s.film).toEqual({
      opening: { style: 'saut', durationS: 4 },
      closing: { style: 'aucune', durationS: 5 },
      autoStops: false,
      stops: [{ id: 'stop-1', atM: 120, durationS: 6, camera: 'orbite', label: 'Lac' }],
      speeds: [],
      cameraKeys: [],
      paramKeys: [],
      markerKeys: [],
      texts: [{ id: 'text-1', startS: 3, durationS: 4, text: 'Départ', anchor: 'bottom-left', size: 1 }],
      media: [],
      audio: [],
      duckMusic: false,
      pois: [],
      nights: { enabled: false, duskS: 3, nightS: 2, dawnS: 3 },
      // v3: the nights were off, the stages « À la suite » kept their fades
      junctionDefault: { kind: 'fondu-noir', holdS: 1.5, card: true, night: false },
    })
    expect(s.labels).toEqual({ climbs: false, waypoints: true, kmStep: 0, endpoints: false, photos: false, photoPins: false, size: 1, rangeKm: 70 })
    expect(s.overlay.enabled).toBe(false)
    expect(s.landmarks.maxDistanceM).toBe(1500)
    expectDefaultsBut(s, [...CHECKED, 'sunDate'])
    expect(s.grading).toEqual(OLD_GRADING_OPENED)
    expect(s.trackStyle).toEqual({ ...DEFAULT_TRACK_STYLE, ...OLD_GLOW })

    const [track] = p.tracks
    expect(track).toMatchObject({ id: 'a', name: 'Montée', source: 'fit', activityType: 'hiking', color: '#a9ccd9' })
    expect(track.segments[0].points).toEqual([
      { lon: 6.8879, lat: 45.9794, ele: 2000, hr: 120 },
      { lon: 6.8885, lat: 45.9801, ele: 2080 },
      { lon: 6.8891, lat: 45.9812, ele: 2350, hr: 150 },
    ])
    expect(track.stats).toMatchObject({ ascentM: 350, minEle: 2000, maxEle: 2350, pointCount: 3 })
  })

  describe('the new default look (« Naturel », halo of the track on)', () => {
    const settingsOf = (settings: Record<string, unknown>) => parseProject(JSON.stringify({ ...JSON.parse(V2), settings })).settings

    it('a new project starts on « Naturel » with the halo on', () => {
      expect(DEFAULT_SETTINGS.grading).toEqual(DEFAULT_GRADING)
      expect(DEFAULT_SETTINGS.grading.preset).toBe('naturel')
      expect(DEFAULT_SETTINGS.trackStyle.glow).toBe(true)
    })

    it('a file without grading or track style keeps « Naturel » and a line without halo', () => {
      const s = settingsOf({})
      expect(s.grading).toEqual(OLD_GRADING_OPENED)
      expect(s.trackStyle).toEqual({ ...DEFAULT_TRACK_STYLE, ...OLD_GLOW })
    })

    it('a track style saved without the halo fields keeps the halo off, one saved with them keeps them', () => {
      const { glow, glowIntensity, glowWidth, glowColor, ...older } = DEFAULT_TRACK_STYLE
      expect([glow, glowIntensity, glowWidth, glowColor]).toBeDefined()
      expect(settingsOf({ trackStyle: older }).trackStyle).toEqual({ ...older, ...OLD_GLOW })
      const saved = { ...DEFAULT_TRACK_STYLE, glow: true, glowIntensity: 0.4, glowWidth: 16, glowColor: '#ff0000' }
      expect(settingsOf({ trackStyle: saved }).trackStyle).toEqual(saved)
      expect(settingsOf({ trackStyle: { ...DEFAULT_TRACK_STYLE, glow: false } }).trackStyle.glow).toBe(false)
    })

    it('a saved grading is kept as it is, « Naturel » included, with the values added since at 0', () => {
      const added = { vibrance: 0, tint: 0, shadows: 0, highlights: 0 }
      expect(settingsOf({ grading: { ...OLD_GRADING } }).grading).toEqual(OLD_GRADING_OPENED)
      const warm = { preset: 'chaud-du-soir', contrast: 0.1, saturation: 0.1, warmth: 0.55, vignette: 0.3 }
      expect(settingsOf({ grading: warm }).grading).toEqual({ ...warm, ...added })
    })
  })

  describe('« Ralentir et titrer aux repères » (option removed)', () => {
    /** a film as written while the option existed: the flag, and when it was on, the items it had made */
    const savedWith = (landmarkTitles: boolean, generated: boolean) => {
      const doc = JSON.parse(V2)
      Object.assign(doc.settings.film, {
        landmarkTitles,
        speeds: [{ id: 'speed-1', fromM: 0, toM: 80, factor: 2 }, ...(generated ? [{ id: 'auto-speed-node-123', fromM: 250, toM: 650, factor: 0.5 }] : [])],
        texts: [
          ...doc.settings.film.texts,
          ...(generated
            ? [{ id: 'auto-text-node-123', startS: 9, durationS: 4, text: 'Col de Voza', subtitle: '1 653 m', anchor: 'top-center', size: 1 }]
            : []),
        ],
      })
      return JSON.stringify(doc)
    }

    it('on: loads without warning, the generated slow-downs and titles stay as ordinary items, the flag goes', () => {
      const { settings, warnings } = parseProject(savedWith(true, true))
      expect(warnings).toEqual([])
      expect(settings.film).not.toHaveProperty('landmarkTitles')
      expect(settings.film.speeds.map((x) => x.id)).toEqual(['speed-1', 'auto-speed-node-123'])
      expect(settings.film.texts.map((x) => x.id)).toEqual(['text-1', 'auto-text-node-123'])
      expect(settings.film.texts[1]).toMatchObject({ text: 'Col de Voza', subtitle: '1 653 m', startS: 9, durationS: 4 })
    })

    it('off: loads without warning, nothing else changes', () => {
      const { settings, warnings } = parseProject(savedWith(false, false))
      expect(warnings).toEqual([])
      expect(settings.film).not.toHaveProperty('landmarkTitles')
      expect(settings.film.speeds.map((x) => x.id)).toEqual(['speed-1'])
      expect(settings.film.texts.map((x) => x.id)).toEqual(['text-1'])
    })
  })

  describe('« Ralentir aux temps forts » (option removed)', () => {
    it('on: the film plays at constant speed without the pauses it made, and a message says it is gone', () => {
      const { settings, tracks, warnings } = parseProject(V1)
      expect(warnings).toEqual([REMOVED_PACING_MESSAGE])
      expect(settings.pacing).toEqual({ keepDuration: false, transitionS: 1.5 })
      const clock = filmClockFor({ track: tracks[0], film: settings.film, durationS: settings.flyoverDurationS, pacing: settings.pacing, landmarks: [] })
      expect(clock.stops).toEqual([])
      expect(clock.flightS).toBe(settings.flyoverDurationS)
      expect(clock.progressAtTime(clock.openingS + settings.flyoverDurationS / 2)).toBeCloseTo(0.5, 12)
    })

    it('on, in a film made with the timeline: its stops stay, the message still comes; off: no message', () => {
      const doc = JSON.parse(V2)
      doc.settings.pacing = { enabled: true, climbs: true, landmarks: true, slowFactor: 0.35, windowM: 1000, pauseS: 2, keepDuration: true, transitionS: 1.5 }
      const on = parseProject(JSON.stringify(doc))
      expect(on.warnings).toEqual([REMOVED_PACING_MESSAGE])
      expect(on.settings.pacing).toEqual({ keepDuration: true, transitionS: 1.5 })
      expect(on.settings.film.stops.map((x) => x.id)).toEqual(['stop-1'])
      doc.settings.pacing.enabled = false
      expect(parseProject(JSON.stringify(doc)).warnings).toEqual([])
    })
  })

  describe('« Focale » (option removed)', () => {
    it('another focal length than 26 mm opens without it and a message says it is gone; 26 mm: no message', () => {
      const doc = JSON.parse(V2)
      doc.settings.camera.focalMm = 85
      const other = parseProject(JSON.stringify(doc))
      expect(other.warnings).toEqual([REMOVED_FOCAL_MESSAGE])
      expect(other.settings.camera).not.toHaveProperty('focalMm')
      expect(other.settings.camera.pitchDeg).toBe(doc.settings.camera.pitchDeg)
      doc.settings.camera.focalMm = 26
      const usual = parseProject(JSON.stringify(doc))
      expect(usual.warnings).toEqual([])
      expect(usual.settings.camera).not.toHaveProperty('focalMm')
    })
  })
})
