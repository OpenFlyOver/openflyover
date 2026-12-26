import { describe, expect, it } from 'vitest'
import { isValidSetting, parseProject, sanitizeSettings } from '../project/document'
import { DEFAULT_SETTINGS } from '../state/store'
import {
  AUDIO_DEFAULTS,
  DEFAULT_DAY_CARDS,
  DEFAULT_FILM,
  DIP_DEFAULT_S,
  MEDIA_DEFAULTS,
  SHOT_DURATION_RANGE,
  VIDEO_SOUND_DEFAULTS,
  clipHasSound,
  clipTimeS,
  dipAlpha,
  filmRegionId,
  highlightsRegion,
  isValidFilm,
  nextFilmId,
  shotCuts,
  shotDurationS,
  situationTiming,
  transitionDipAt,
  isValidJunctionCard,
  STAGE_CARD_FIELDS,
} from './model'
import type { Film, FilmAudio, FilmCameraKey, FilmDayCards, FilmMedia, FilmShot, FilmSpeed, FilmStop, FilmText } from './model'
import { DISTANCE_SLIDER_STEPS, distanceAtPosition, positionOfDistance } from './model'

const stop = (id: string, patch: Partial<FilmStop> = {}): FilmStop => ({ id, atM: 1000, durationS: 3, camera: 'orbite', ...patch })
const text = (id: string, patch: Partial<FilmText> = {}): FilmText => ({
  id,
  startS: 2,
  durationS: 4,
  text: 'Col de Voza',
  anchor: 'bottom-left',
  size: 1,
  ...patch,
})
const media = (id: string, patch: Partial<FilmMedia> = {}): FilmMedia => ({
  id,
  startS: 10,
  durationS: 5,
  kind: 'image',
  src: 'photo-1',
  ...MEDIA_DEFAULTS,
  ...patch,
})
const speed = (id: string, fromM: number, toM: number, factor = 2): FilmSpeed => ({ id, fromM, toM, factor })
const film = (patch: Partial<Film>): Film => ({ ...DEFAULT_FILM, ...patch })

const music = (id: string, patch: Partial<FilmAudio> = {}): FilmAudio => ({ id, src: 'audio-1', startS: 0, durationS: 30, inS: 0, ...AUDIO_DEFAULTS, ...patch })

describe('distance slider', () => {
  it('goes from « Auto » to 12 000 km on a logarithmic scale, in round figures, and back', () => {
    expect(distanceAtPosition(0)).toBeUndefined()
    expect(distanceAtPosition(1)).toBe(5)
    expect(distanceAtPosition(DISTANCE_SLIDER_STEPS)).toBe(12_000)
    for (const km of [5, 40, 150, 400, 1_200, 12_000]) expect(Math.abs(distanceAtPosition(positionOfDistance(km))! - km) / km).toBeLessThan(0.05)
    expect(positionOfDistance(undefined)).toBe(0)
  })
})

describe('film model', () => {
  it('defaults: overview opening and closing, no generated stops, empty lanes, valid project setting', () => {
    expect(DEFAULT_SETTINGS.film).toBe(DEFAULT_FILM)
    expect(DEFAULT_FILM.opening.style).toBe('descente')
    expect(DEFAULT_FILM.autoStops).toBe(false)
    expect(isValidFilm(DEFAULT_FILM)).toBe(true)
    // a keyframe: its way to the next one is optional, and one of KEY_EASES
    const key = { id: 'camera-1', atM: 100, distance: 1, pitchDeg: 30, headingOffsetDeg: 0 }
    expect(isValidFilm({ ...DEFAULT_FILM, cameraKeys: [key, { ...key, id: 'camera-2', ease: 'reguliere' }] })).toBe(true)
    expect(isValidFilm({ ...DEFAULT_FILM, cameraKeys: [{ ...key, ease: 'rapide' }] } as unknown as typeof DEFAULT_FILM)).toBe(false)
    const paramKey = { id: 'param-1', atM: 100, param: 'exposure' as const, value: 1 }
    expect(isValidFilm({ ...DEFAULT_FILM, paramKeys: [paramKey, { ...paramKey, id: 'param-2', ease: 'fixe' }] })).toBe(true)
    expect(isValidFilm({ ...DEFAULT_FILM, paramKeys: [{ ...paramKey, ease: 'rapide' }] } as unknown as typeof DEFAULT_FILM)).toBe(false)
    const markerKey = { id: 'marker-1', atM: 100, kind: 'boule' as const, figure: 'auto' as const }
    expect(isValidFilm({ ...DEFAULT_FILM, markerKeys: [markerKey, { ...markerKey, id: 'marker-2', cut: true }] })).toBe(true)
    expect(isValidFilm({ ...DEFAULT_FILM, markerKeys: [{ ...markerKey, cut: 'oui' }] } as unknown as typeof DEFAULT_FILM)).toBe(false)
    expect(isValidSetting('film', DEFAULT_FILM)).toBe(true)
  })

  it('the nights chosen by hand (pause taken away, pause added) are optional lists of keys', () => {
    expect(isValidFilm({ ...DEFAULT_FILM, nights: { ...DEFAULT_FILM.nights, skipped: ['2026-06-01'], added: ['2026-06-02'] } })).toBe(true)
    for (const list of ['2026-06-01', [1]]) {
      for (const key of ['skipped', 'added'])
        expect(isValidFilm({ ...DEFAULT_FILM, nights: { ...DEFAULT_FILM.nights, [key]: list } as unknown as typeof DEFAULT_FILM.nights })).toBe(false)
    }
  })

  it('the day cards may leave their anchor for a free position', () => {
    expect(isValidFilm({ ...DEFAULT_FILM, dayCards: { ...DEFAULT_DAY_CARDS, free: { x: 0.1, y: -0.2 } } })).toBe(true)
    expect(isValidFilm({ ...DEFAULT_FILM, dayCards: { ...DEFAULT_DAY_CARDS, free: { x: 5, y: 0 } } })).toBe(false)
  })

  it('shot duration: none for « aucune »', () => {
    expect(shotDurationS({ style: 'saut', durationS: 4 })).toBe(4)
    expect(shotDurationS({ style: 'aucune', durationS: 4 })).toBe(0)
  })

  it('shot transitions: continuous by default (old films unchanged), checked on load', () => {
    expect(DEFAULT_FILM.opening.transition).toBeUndefined()
    expect(shotCuts(DEFAULT_FILM.opening)).toBe(false)
    expect(shotCuts({ style: 'descente', durationS: 6, transition: 'coupe' })).toBe(true)
    const dipped = film({
      opening: { style: 'descente', durationS: 6, transition: 'fondu-noir', dipS: 0.3 },
      closing: { style: 'saut', durationS: 5, transition: 'fondu-blanc', dipS: 2 },
    })
    expect(isValidFilm(dipped)).toBe(true)
    expect(isValidSetting('film', dipped)).toBe(true)
    // a film saved before the transitions loads as it was
    expect(sanitizeSettings({ film: DEFAULT_FILM }).settings.film).toEqual(DEFAULT_FILM)
    const bad: Film[] = [
      film({ opening: { style: 'descente', durationS: 6, transition: 'fondu' as never } }),
      film({ opening: { style: 'descente', durationS: 6, transition: 'fondu-noir', dipS: 0.2 } }),
      film({ closing: { style: 'descente', durationS: 6, transition: 'fondu-noir', dipS: 2.5 } }),
    ]
    for (const f of bad) expect(isValidFilm(f)).toBe(false)
  })

  it('region shot: start height and highlight optional (off by default, old films unchanged), checked on load', () => {
    expect(highlightsRegion(DEFAULT_FILM)).toBe(false)
    const region = film({ opening: { style: 'situation', durationS: 9, startHeight: 'pays', highlight: true } })
    expect(isValidFilm(region)).toBe(true)
    expect(isValidSetting('film', region)).toBe(true)
    expect(highlightsRegion(region)).toBe(true)
    expect(highlightsRegion(film({ closing: { style: 'situation', durationS: 9, highlight: true } }))).toBe(true)
    // only a 'situation' shot highlights it, and only when asked
    expect(highlightsRegion(film({ opening: { style: 'situation', durationS: 9 } }))).toBe(false)
    expect(highlightsRegion(film({ opening: { style: 'descente', durationS: 9, highlight: true } }))).toBe(false)
    const bad: Film[] = [
      film({ opening: { style: 'situation', durationS: 9, startHeight: 'monde' as never } }),
      film({ opening: { style: 'situation', durationS: 9, highlight: 'oui' as never } }),
    ]
    for (const f of bad) expect(isValidFilm(f)).toBe(false)
  })

  it('region shot: place optional (automatic by default), an OSM relation or way, the first highlighting shot’s', () => {
    expect(filmRegionId(DEFAULT_FILM)).toBeNull()
    const park = film({
      opening: { style: 'situation', durationS: 9, highlight: true, regionId: 'relation/3' },
      closing: { style: 'situation', durationS: 9, highlight: true, regionId: 'way/5' },
    })
    expect(isValidFilm(park)).toBe(true)
    expect(filmRegionId(park)).toBe('relation/3')
    expect(filmRegionId({ ...park, opening: { ...park.opening, highlight: false } })).toBe('way/5')
    for (const regionId of ['node/1', 'relation/', 'relation/1a', 3 as never]) {
      expect(isValidFilm(film({ opening: { style: 'situation', durationS: 9, regionId } }))).toBe(false)
    }
  })

  it('region shot: hold optional (none by default), within its range; hold + move = the shot duration', () => {
    expect(isValidFilm(film({ opening: { style: 'situation', durationS: 9, holdS: 3 } }))).toBe(true)
    for (const holdS of [-1, 10.5, '2' as never]) {
      expect(isValidFilm(film({ opening: { style: 'situation', durationS: 9, holdS } }))).toBe(false)
    }
    expect(situationTiming({ durationS: 9 })).toEqual({ holdS: 0, moveS: 9 })
    expect(situationTiming({ durationS: 4, holdS: 6 })).toEqual({ holdS: 4, moveS: 0 })
  })

  it('region shot: framing and moving sun optional (automatic, still by default), each field within its range', () => {
    const framed = {
      style: 'situation',
      durationS: 9,
      tiltDeg: 10,
      distanceKm: 35,
      heading: 'boussole',
      bearingDeg: 0,
      headroomPct: 10,
      moveSun: true,
    } as const
    expect(isValidFilm(film({ opening: framed }))).toBe(true)
    const bad: Partial<FilmShot>[] = [
      { tiltDeg: 0 },
      { tiltDeg: 75 },
      { distanceKm: 2 },
      { distanceKm: 12_005 },
      { heading: 'nord' as never },
      { bearingDeg: 360 },
      { headroomPct: -5 },
      { headroomPct: 50 },
      { moveSun: 'oui' as never },
      { sun: 'nuit' as never },
      { sunHours: 0 },
      { sunHours: 13 },
      { sunHours: 'six' as never },
    ]
    for (const patch of bad) expect(isValidFilm(film({ opening: { ...framed, ...patch } }))).toBe(false)
    expect(isValidFilm(film({ opening: { ...framed, sun: 'accelere', sunHours: 6 } }))).toBe(true)
  })

  it('day cards: optional, each field within its range', () => {
    expect(isValidFilm(film({ dayCards: DEFAULT_DAY_CARDS }))).toBe(true)
    expect(
      isValidFilm(
        film({
          dayCards: { ...DEFAULT_DAY_CARDS, enabled: true, view: true, title: 'Jour {n}', durationS: 8, overrides: { text: '#ffffff', textBacking: 'shadow' } },
        }),
      ),
    ).toBe(true)
    const bad: Partial<FilmDayCards>[] = [
      { enabled: 'oui' as never },
      { durationS: 1 },
      { durationS: 20 },
      { anchor: 'milieu' as never },
      { size: 0 },
      { size: 9 },
      { fields: { ...DEFAULT_DAY_CARDS.fields, weather: 'oui' as never } },
      { fields: { date: true } as never },
      { title: 3 as never },
      { view: 1 as never },
      { overrides: { accent: 'rouge' } },
      { overrides: { textBacking: 'neon' as never } },
    ]
    for (const patch of bad) expect(isValidFilm(film({ dayCards: { ...DEFAULT_DAY_CARDS, ...patch } })), JSON.stringify(patch)).toBe(false)
  })

  it('dip curve: 0 outside its window, symmetric, 1 at the cut', () => {
    expect(dipAlpha(10, 10, 1)).toBe(1)
    expect(dipAlpha(9.5, 10, 1)).toBe(0)
    expect(dipAlpha(10.5, 10, 1)).toBe(0)
    expect(dipAlpha(8, 10, 1)).toBe(0)
    expect(dipAlpha(9.75, 10, 1)).toBeCloseTo(0.5, 12)
    for (const d of [0.05, 0.2, 0.4]) expect(dipAlpha(10 - d, 10, 1)).toBeCloseTo(dipAlpha(10 + d, 10, 1), 12)
    // rising towards the cut, flat at its top
    expect(dipAlpha(9.8, 10, 1)).toBeLessThan(dipAlpha(9.9, 10, 1))
    expect(dipAlpha(9.99, 10, 1)).toBeGreaterThan(0.999)
    expect(dipAlpha(10, 10, 0)).toBe(0)
  })

  it('dip of the film: at the start of the flight for the opening, at its end for the closing, none for a cut or no shot', () => {
    const time = (timeS: number) => ({ timeS, openingS: 6, flightS: 60 })
    const shots = film({
      opening: { style: 'descente', durationS: 6, transition: 'fondu-noir' },
      closing: { style: 'descente', durationS: 5, transition: 'fondu-blanc', dipS: 2 },
    })
    expect(transitionDipAt(shots, time(6))).toEqual({ color: 'black', alpha: 1 })
    expect(transitionDipAt(shots, time(6 - DIP_DEFAULT_S / 2))).toBeNull()
    expect(transitionDipAt(shots, time(6.2))?.color).toBe('black')
    expect(transitionDipAt(shots, time(30))).toBeNull()
    expect(transitionDipAt(shots, time(66))).toEqual({ color: 'white', alpha: 1 })
    // a shortest shot with a dip: the dip is still centred on the cut and stays within [0, 1]
    const brief = film({ opening: { style: 'saut', durationS: SHOT_DURATION_RANGE.min, transition: 'fondu-noir', dipS: 2 } })
    expect(isValidFilm(brief)).toBe(true)
    const briefAt = (timeS: number) => transitionDipAt(brief, { timeS, openingS: SHOT_DURATION_RANGE.min, flightS: 60 })
    expect(briefAt(SHOT_DURATION_RANGE.min)).toEqual({ color: 'black', alpha: 1 })
    expect(briefAt(0)?.alpha).toBeGreaterThan(0)
    expect(transitionDipAt(shots, time(65.5))?.alpha).toBeCloseTo(0.5, 12)
    expect(transitionDipAt(film({ opening: { style: 'descente', durationS: 6, transition: 'coupe' } }), time(6))).toBeNull()
    expect(transitionDipAt(film({ opening: { style: 'aucune', durationS: 6, transition: 'fondu-noir' } }), time(0))).toBeNull()
    expect(transitionDipAt(DEFAULT_FILM, time(6))).toBeNull()
  })

  it('accepts complete lanes', () => {
    const full = film({
      autoStops: false,
      stops: [stop('stop-1', { label: 'Sommet', source: { kind: 'landmark', ref: 'node/1' } }), stop('auto-4520', { camera: 'fixe' })],
      texts: [text('text-1', { subtitle: '1 653 m', color: '#f0c35e', font: 'mono' }), text('text-2', { stopId: 'stop-1' })],
      media: [
        media('media-1'),
        media('media-2', { layout: 'carte', anchor: 'top-right', size: 1.5, kenBurns: false, caption: 'Lac Blanc', stopId: 'auto-4520' }),
        media('media-3', { kind: 'video', src: 'video-1', inS: 2.5, outS: 9, muted: true }),
      ],
    })
    expect(isValidFilm(full)).toBe(true)
    expect(isValidSetting('film', full)).toBe(true)
  })

  it('speed portions: factor ×0,25 to ×4, not overlapping (they may touch), unique ids', () => {
    expect(DEFAULT_FILM.speeds).toEqual([])
    const good = film({ speeds: [speed('speed-2', 3000, 4000, 0.25), speed('speed-1', 1000, 3000, 4)] })
    expect(isValidFilm(good)).toBe(true)
    expect(isValidSetting('film', good)).toBe(true)
    const bad: Film[] = [
      film({ speeds: [speed('speed-1', 1000, 3000), speed('speed-2', 2999, 4000)] }),
      film({ speeds: [speed('speed-1', 1000, 1000)] }),
      film({ speeds: [speed('speed-1', -5, 1000)] }),
      film({ speeds: [speed('speed-1', 0, 1000, 5)] }),
      film({ speeds: [speed('speed-1', 0, 1000, 0.2)] }),
      film({ speeds: [speed('', 0, 1000)] }),
      film({ speeds: [speed('a', 0, 1000)], texts: [text('a')] }),
    ]
    for (const f of bad) expect(isValidFilm(f)).toBe(false)
    // a film saved before the speed portions: none
    const { speeds: _, ...saved } = film({ texts: [text('text-1')] })
    expect(sanitizeSettings({ film: saved }).settings.film).toEqual(film({ texts: [text('text-1')] }))
    expect(nextFilmId(good, 'speed')).toBe('speed-3')
  })

  it('music clips: volume 0–1, fades 0–30 s, start in the file, unique ids; none in a film saved before', () => {
    expect(DEFAULT_FILM.audio).toEqual([])
    const good = film({ audio: [music('music-1'), music('music-2', { startS: 20, inS: 12.5, volume: 0, fadeInS: 0, fadeOutS: 30 })] })
    expect(isValidFilm(good)).toBe(true)
    expect(isValidSetting('film', good)).toBe(true)
    const bad: Film[] = [
      film({ audio: [music('music-1', { volume: 1.2 })] }),
      film({ audio: [music('music-1', { fadeInS: -1 })] }),
      film({ audio: [music('music-1', { fadeOutS: 31 })] }),
      film({ audio: [music('music-1', { durationS: 0.2 })] }),
      film({ audio: [music('music-1', { inS: -1 })] }),
      film({ audio: [music('music-1', { src: '' })] }),
      film({ audio: [music('a')], texts: [text('a')] }),
    ]
    for (const f of bad) expect(isValidFilm(f)).toBe(false)
    const { audio: _, ...saved } = film({ texts: [text('text-1')] })
    expect(sanitizeSettings({ film: saved }).settings.film).toEqual(film({ texts: [text('text-1')] }))
    expect(nextFilmId(good, 'music')).toBe('music-3')
  })

  it('camera of a stop: as in the film, slow turn, wide view or held', () => {
    for (const camera of ['film', 'orbite', 'large', 'fixe'] as const) expect(isValidFilm(film({ stops: [stop('stop-1', { camera })] }))).toBe(true)
  })

  it('view from the summit: a full turn when nothing is said, or a half one', () => {
    const valid = (turnDeg: unknown) => isValidFilm(film({ stops: [stop('stop-1', { camera: 'sommet', turnDeg: turnDeg as FilmStop['turnDeg'] })] }))
    for (const turnDeg of [undefined, 360, 180]) expect(valid(turnDeg)).toBe(true)
    for (const turnDeg of [90, '180', null]) expect(valid(turnDeg)).toBe(false)
    const sweep = (fromDeg: unknown, turnDeg: unknown) =>
      isValidFilm(film({ stops: [stop('stop-1', { camera: 'sommet', fromDeg, turnDeg } as Partial<FilmStop>)] }))
    for (const [fromDeg, turnDeg] of [
      [0, 30],
      [45, 140],
      [359, 360],
    ])
      expect(sweep(fromDeg, turnDeg)).toBe(true)
    for (const [fromDeg, turnDeg] of [
      [45, undefined],
      [45, 20],
      [45, 400],
      [-10, 140],
      ['45', 140],
    ])
      expect(sweep(fromDeg, turnDeg)).toBe(false)
  })

  it('tilt of a stop: optional, within its range', () => {
    const valid = (tiltDeg: number | undefined) => isValidFilm(film({ stops: [stop('stop-1', { camera: 'panorama', tiltDeg })] }))
    for (const tiltDeg of [undefined, 0, -40, 40, -12]) expect(valid(tiltDeg)).toBe(true)
    for (const tiltDeg of [-41, 41, Number.NaN]) expect(valid(tiltDeg)).toBe(false)
  })

  it('keyframes: pose within the keyframe ranges (aim shift optional), unique ids; none in a film saved before', () => {
    expect(DEFAULT_FILM.cameraKeys).toEqual([])
    const key = (id: string, patch: Partial<FilmCameraKey> = {}): FilmCameraKey => ({
      id,
      atM: 2000,
      distance: 2,
      pitchDeg: 60,
      headingOffsetDeg: -90,
      ...patch,
    })
    // a key saved before the aim shift and the exact pose, and one taken from a 3D view
    const good = film({ cameraKeys: [key('camera-2', { atM: 500 }), key('camera-1', { distance: 0.05, pitchDeg: 89.9, aimRightM: -40.2, aimAheadM: 3 })] })
    expect(isValidFilm(good)).toBe(true)
    expect(isValidSetting('film', good)).toBe(true)
    const bad: Film[] = [
      film({ cameraKeys: [key('camera-1', { atM: -1 })] }),
      film({ cameraKeys: [key('camera-1', { distance: 1001 })] }),
      film({ cameraKeys: [key('camera-1', { pitchDeg: 91 })] }),
      film({ cameraKeys: [key('camera-1', { aimRightM: Number.NaN })] }),
      film({ cameraKeys: [key('camera-1', { headingOffsetDeg: 200 })] }),
      film({ cameraKeys: [key('')] }),
      film({ cameraKeys: [key('a')], stops: [stop('a')] }),
    ]
    for (const f of bad) expect(isValidFilm(f)).toBe(false)
    const { cameraKeys: _, ...saved } = film({ texts: [text('text-1')] })
    expect(sanitizeSettings({ film: saved }).settings.film).toEqual(film({ texts: [text('text-1')] }))
    expect(nextFilmId(good, 'camera')).toBe('camera-3')
  })

  it('sound of the clips: heard when not muted, silent when saved before it was handled or following the flight', () => {
    const clip = media('media-1', { kind: 'video', src: 'video-1', ...VIDEO_SOUND_DEFAULTS })
    expect(clipHasSound(clip)).toBe(true)
    expect(clipHasSound({ ...clip, muted: true })).toBe(false)
    expect(clipHasSound({ ...clip, muted: undefined })).toBe(false)
    expect(clipHasSound({ ...clip, volume: 0 })).toBe(false)
    expect(clipHasSound({ ...clip, volume: undefined })).toBe(true)
    expect(clipHasSound({ ...clip, sync: { startMs: 0, offsetS: 0, follow: true } })).toBe(false)
    expect(clipHasSound({ ...clip, sync: { startMs: 0, offsetS: 0, follow: false } })).toBe(true)
    expect(clipHasSound({ ...clip, kind: 'image' })).toBe(false)
    expect(isValidFilm(film({ media: [clip], duckMusic: true }))).toBe(true)
    expect(isValidFilm(film({ media: [{ ...clip, volume: 1.5 }] }))).toBe(false)
    expect(isValidFilm(film({ duckMusic: 'oui' as unknown as boolean }))).toBe(false)
    // a film saved before: its clips stay silent, its music is not lowered; the clips saved since keep their sound
    const { duckMusic: _, ...saved } = film({
      media: [
        { ...clip, muted: undefined, volume: undefined },
        { ...clip, id: 'media-2' },
      ],
    })
    const loaded = sanitizeSettings({ film: saved }).settings.film
    expect(loaded.duckMusic).toBe(false)
    expect(loaded.media.map((m) => m.muted)).toEqual([true, false])
  })

  it('rejects bad shots, items and duplicate ids', () => {
    expect(isValidFilm(film({ opening: { style: 'saut', durationS: SHOT_DURATION_RANGE.min } }))).toBe(true)
    expect(isValidFilm(film({ closing: { style: 'saut', durationS: SHOT_DURATION_RANGE.max + 1 } }))).toBe(false)
    expect(isValidFilm(film({ opening: { style: 'situation', durationS: 8 }, closing: { style: 'situation', durationS: 6 } }))).toBe(true)
    const bad: Film[] = [
      film({ opening: { style: 'tourbillon' as 'saut', durationS: 5 } }),
      film({ closing: { style: 'saut', durationS: 0 } }),
      film({ opening: { style: 'saut', durationS: 0.4 } }),
      film({ stops: [stop('stop-1', { camera: 'drone' as 'fixe' })] }),
      film({ stops: [stop('stop-1', { atM: -1 })] }),
      film({ stops: [stop('stop-1', { durationS: 120 })] }),
      film({ stops: [stop('')] }),
      film({ stops: [stop('stop-1', { source: { kind: 'photo' as 'manual' } })] }),
      film({ texts: [text('text-1', { anchor: 'nowhere' as 'center' })] }),
      film({ texts: [text('text-1', { size: 5 })] }),
      film({ texts: [text('text-1', { durationS: 0 })] }),
      film({ texts: [text('text-1', { color: 'red' })] }),
      film({ texts: [text('text-1', { font: 'comic' as 'mono' })] }),
      film({ media: [media('media-1', { kind: 'sound' as 'image' })] }),
      film({ media: [media('media-1', { src: '' })] }),
      film({ media: [media('media-1', { layout: 'mosaique' as 'carte' })] }),
      film({ media: [media('media-1', { size: 3 })] }),
      film({ media: [media('media-1', { anchor: 'nowhere' as 'center' })] }),
      film({ media: [media('media-1', { kind: 'video', inS: -1 })] }),
      film({ media: [media('media-1', { kind: 'video', inS: 4, outS: 4 })] }),
      film({ media: [media('media-1', { kind: 'video', muted: 'oui' as unknown as boolean })] }),
      film({ stops: [stop('a')], texts: [text('a')] }),
      film({ texts: [text('text-1', { stopId: '' })] }),
      film({ media: [media('media-1', { stopId: 3 as unknown as string })] }),
    ]
    for (const f of bad) expect(isValidFilm(f)).toBe(false)
    expect(isValidSetting('film', { ...DEFAULT_FILM, stops: 'none' })).toBe(false)
  })

  it('loads texts and media attached to a missing stop free, without rejecting the film', () => {
    const own = film({ autoStops: false, stops: [stop('stop-1')] })
    const saved = {
      ...own,
      texts: [text('text-1', { stopId: 'stop-1' }), text('text-2', { stopId: 'stop-9' })],
      media: [{ id: 'media-1', startS: 10, durationS: 5, kind: 'image', src: 'photo-1', stopId: 42 }],
    }
    const { settings, invalid } = sanitizeSettings({ film: saved })
    expect(invalid).toEqual([])
    expect(settings.film.texts).toEqual([text('text-1', { stopId: 'stop-1' }), text('text-2')])
    expect(settings.film.media).toEqual([media('media-1')])
    // generated stops are not the film's own: no attachment to them
    const auto = sanitizeSettings({ film: { ...DEFAULT_FILM, texts: [text('text-1', { stopId: 'auto-4520' })] } })
    expect(auto.settings.film.texts).toEqual([text('text-1')])
  })

  it('new films stop at every highlight; the `autoMode` of older ones is dropped', () => {
    expect(sanitizeSettings({ flyoverDurationS: 90 }).settings.film).toEqual(DEFAULT_FILM)
    expect(sanitizeSettings({ film: { ...film({ texts: [text('text-1')] }), autoMode: 'rythme' } }).settings.film).toEqual(film({ texts: [text('text-1')] }))
    const { settings, invalid } = sanitizeSettings({ film: { ...DEFAULT_FILM, stops: [stop('x', { durationS: -1 })] } })
    expect(invalid).toEqual(['film'])
    expect(settings.film).toEqual(DEFAULT_FILM)
    // « Ralentir et titrer aux repères » is gone: a new film has no slow-down or title of that kind
    expect(DEFAULT_FILM).not.toHaveProperty('landmarkTitles')
    expect(DEFAULT_FILM.speeds).toEqual([])
    expect(DEFAULT_FILM.texts).toEqual([])
    // a film saved with the flag still opens, with or without it: the items it had made stay (ordinary ones), the flag goes
    const generated = {
      speeds: [{ id: 'auto-speed-node-1', fromM: 100, toM: 500, factor: 0.5 }],
      texts: [text('auto-text-node-1')],
    }
    for (const landmarkTitles of [true, false]) {
      const saved = { ...film(generated), landmarkTitles }
      const loaded = sanitizeSettings({ film: saved })
      expect(loaded.invalid).toEqual([])
      expect(loaded.settings.film).toEqual(film(generated))
      expect(loaded.settings.film).not.toHaveProperty('landmarkTitles')
    }
    expect(isValidFilm({ ...film(generated), landmarkTitles: true } as unknown as Film)).toBe(true)
    expect(isValidFilm(film(generated))).toBe(true)
    // media saved before their placement get the defaults
    const bare = { id: 'media-1', startS: 10, durationS: 5, kind: 'image', src: 'photo-1' }
    expect(sanitizeSettings({ film: { ...DEFAULT_FILM, media: [bare] } }).settings.film.media).toEqual([media('media-1')])
    // the `epochs` key of earlier versions is dropped, the film still opens
    const old = {
      ...film({ texts: [text('text-1')] }),
      epochs: [{ id: 'epoch-1', startS: 4, durationS: 6, imagerySourceId: 'ign-ortho-1950-1965', badge: true }],
    }
    expect(sanitizeSettings({ film: old })).toEqual({ settings: { ...DEFAULT_SETTINGS, film: film({ texts: [text('text-1')] }) }, invalid: [] })
  })

  it('round-trips through the project document', () => {
    const custom = film({ autoStops: false, stops: [stop('stop-2')], texts: [text('text-1', { stopId: 'stop-2' })] })
    const doc = {
      format: 'openflyover-project',
      version: 1,
      name: 'n',
      settings: { ...DEFAULT_SETTINGS, film: custom },
      playback: { speed: 1 },
      tracks: [{ id: 't', name: 't', source: 'gpx', color: '#123456', segments: [{ lon: [6.8, 6.81], lat: [45.8, 45.81] }] }],
    }
    expect(parseProject(JSON.stringify(doc)).settings.film).toEqual(custom)
    // a v1 project saved before the film existed: default shots, no generated stops
    const { film: _, ...before } = doc.settings
    expect(parseProject(JSON.stringify({ ...doc, settings: before })).settings.film).toEqual(
      // its stages « À la suite » kept their fades: the nights were off (v3)
      film({
        autoStops: false,
        nights: { ...DEFAULT_FILM.nights, enabled: false },
        junctionDefault: { kind: 'fondu-noir', holdS: 1.5, card: true, night: false },
      }),
    )
  })

  it('a film saved before the junctions loads without any: the defaults apply, nothing is added to the film', () => {
    const loaded = sanitizeSettings({ film: { ...DEFAULT_FILM } })
    expect(loaded.invalid).toEqual([])
    expect(loaded.settings.film).toEqual(DEFAULT_FILM)
    expect(loaded.settings.film).not.toHaveProperty('junctions')
    // the project's « Plusieurs traces » transition moved to the film's default junction, the film otherwise unchanged
    const old = sanitizeSettings({ race: { ...DEFAULT_SETTINGS.race, sequence: true, stageTransition: 'fondu-blanc' }, film: DEFAULT_FILM })
    expect(old.invalid).toEqual([])
    expect(old.settings.film).toEqual({ ...DEFAULT_FILM, junctionDefault: { kind: 'fondu-blanc', holdS: 1.5, card: true } })
    expect(isValidFilm(old.settings.film)).toBe(true)
  })

  it('time in the file of a video: from its start in the file, held at its end', () => {
    const clip = media('media-1', { kind: 'video', startS: 10, inS: 2 })
    expect(clipTimeS(clip, 10)).toBe(2)
    expect(clipTimeS(clip, 13.5)).toBe(5.5)
    expect(clipTimeS(clip, 8)).toBe(2)
    expect(clipTimeS({ ...clip, outS: 4 }, 13.5)).toBe(4)
    expect(clipTimeS(media('media-2', { startS: 10 }), 11)).toBe(1)
  })

  it('time in the file of a synced clip following the flight: what it recorded at the instant under the marker', () => {
    const T = Date.UTC(2024, 5, 12, 8, 0, 0)
    const sync = { startMs: T, offsetS: 0, follow: true }
    const clip = media('media-1', { kind: 'video', startS: 10, sync })
    // whatever the film time: the recorded instant decides
    expect(clipTimeS(clip, 10, T + 7_000)).toBe(7)
    expect(clipTimeS(clip, 99, T + 7_000)).toBe(7)
    // held at its start before the recording, at its end in the file after
    expect(clipTimeS(clip, 10, T - 5_000)).toBe(0)
    expect(clipTimeS({ ...clip, inS: 3 }, 10, T + 1_000)).toBe(3)
    expect(clipTimeS({ ...clip, outS: 4 }, 10, T + 7_000)).toBe(4)
    // camera clock correction: recorded 2 s later than its file says
    expect(clipTimeS({ ...clip, sync: { ...sync, offsetS: 2 } }, 10, T + 7_000)).toBe(5)
    // not following, or no recorded time (untimed track): played at ×1 from its start
    expect(clipTimeS({ ...clip, sync: { ...sync, follow: false } }, 13, T + 7_000)).toBe(3)
    expect(clipTimeS(clip, 13)).toBe(3)
  })

  it('checks the sync of a clip', () => {
    const clip = (sync: unknown) => film({ media: [media('media-1', { kind: 'video', sync: sync as FilmMedia['sync'] })] })
    expect(isValidFilm(clip({ startMs: 1_718_179_200_000, offsetS: -3600, follow: true }))).toBe(true)
    for (const bad of [null, {}, { startMs: Number.NaN, offsetS: 0, follow: false }, { startMs: 0, offsetS: 1e6, follow: false }, { startMs: 0, offsetS: 0 }]) {
      expect(isValidFilm(clip(bad))).toBe(false)
    }
  })

  it('next id: one more than the highest number of the kind', () => {
    const f = film({ stops: [stop('stop-2'), stop('auto-4520'), stop('stop-9')], texts: [text('text-1')] })
    expect(nextFilmId(f, 'stop')).toBe('stop-10')
    expect(nextFilmId(f, 'text')).toBe('text-2')
    expect(nextFilmId(f, 'media')).toBe('media-1')
  })
})

describe('the figures of a stage card', () => {
  it('are optional, and checked like those of the day cards', () => {
    const card = { enabled: true, durationS: 5, anchor: 'center', size: 1 }
    expect(isValidJunctionCard(card)).toBe(true)
    expect(isValidJunctionCard({ ...card, fields: STAGE_CARD_FIELDS })).toBe(true)
    expect(isValidJunctionCard({ ...card, fields: { date: true } })).toBe(false)
  })
})
