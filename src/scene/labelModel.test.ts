import { afterEach, describe, expect, it } from 'vitest'
import type { Track } from '../core/types'
import type { Climb } from '../flyover/climbs'
import { buildTrack } from '../import/stats'
import { MEDIA_DEFAULTS } from '../film/model'
import {
  LABEL_FADE_END_M,
  LABEL_FADE_START_M,
  WAYPOINT_PRIORITY,
  climbLabelText,
  distanceFade,
  KM_PRIORITY,
  kmLabels,
  endpointLabels,
  photoLabels,
  PHOTO_PRIORITY,
  ENDPOINT_PRIORITY,
  DEFAULT_LABELS,
  LABEL_SIZE_RANGE,
  PHONE_LABEL_SIZE,
  defaultLabelSize,
  upgradeLabelSettings,
  withLabelDefaults,
  isValidLabelSettings,
  portraitLabelBoost,
  createClearanceMemo,
  lineOfSightClearance,
  isHeld,
  isResting,
  labelStepS,
  LABEL_FADE_S,
  LABEL_HOLD_S,
  LABEL_MAX_STEP_S,
  LABEL_REST_S,
  newLabelPresence,
  entersFrame,
  LABEL_ENTER_FRAME,
  occlusionFade,
  SIGHT_MARGIN_MIN_M,
  SIGHT_MARGIN_RATIO,
  sightClear,
  stepPresence,
  POI_PRIORITY,
  boundaryLabels,
  poiLabels,
  resolveOverlaps,
  revealFade,
  REVEAL_LEAD_M,
  skylineLabels,
  skylineStops,
  spriteScaleForPixels,
  summitsInSight,
  waypointLabels,
  type LandmarkLabel,
} from './labelModel'
import { externalLabels, setLabelSource, useLabelSources } from './labelSources'

function climb(category: Climb['category'], topEleM: number): Climb {
  return {
    startDistM: 0,
    endDistM: 7000,
    lengthM: 7000,
    startEleM: 1010,
    endEleM: 1650,
    gainM: 640,
    avgGradient: 0.091,
    maxGradient: 0.2,
    score: 64_000,
    category,
    topEleM,
    top: { lon: 6.782, lat: 45.863 },
  }
}

function track(id: string, waypoints?: Track['waypoints']): Track {
  const t = buildTrack({ name: id, source: 'gpx', segments: [{ points: [{ lon: 6.8, lat: 45.9 }] }] })
  t.id = id
  if (waypoints) t.waypoints = waypoints
  return t
}

describe('label texts and sources', () => {
  it('puts a kilometre marker every step along the track, none at the start, below the named labels', () => {
    // about 7.7 km due east
    const east = buildTrack({ name: 'est', source: 'gpx', segments: [{ points: [6.8, 6.85, 6.9].map((lon) => ({ lon, lat: 45.9, ele: 1000 })) }] })
    const labels = kmLabels(east, 2)
    expect(labels.map((l) => l.text)).toEqual(['2 km', '4 km', '6 km'])
    expect(labels[0]).toMatchObject({ kind: 'km', priority: KM_PRIORITY, ele: 1000 })
    expect(labels[1].lon).toBeGreaterThan(labels[0].lon)
    expect(KM_PRIORITY).toBeLessThan(WAYPOINT_PRIORITY)
    expect(kmLabels(east, 0)).toEqual([])
  })

  it('pins the start and the finish of the track with a flag, or one pin for a loop, named or not', () => {
    const east = buildTrack({ name: 'est', source: 'gpx', segments: [{ points: [6.8, 6.85, 6.9].map((lon) => ({ lon, lat: 45.9 })) }] })
    const ends = endpointLabels(east)
    expect(ends.map((l) => [l.text, l.icon, l.lon])).toEqual([
      ['Départ', 'drapeau', 6.8],
      ['Arrivée', 'drapeau', 6.9],
    ])
    expect(ends[0]).toMatchObject({ kind: 'endpoint', priority: ENDPOINT_PRIORITY })
    expect(endpointLabels(east, false).map((l) => [l.text, l.icon, l.lon])).toEqual([
      ['', 'drapeau', 6.8],
      ['', 'drapeau', 6.9],
    ])
    const loop = buildTrack({ name: 'boucle', source: 'gpx', segments: [{ points: [6.8, 6.85, 6.8].map((lon) => ({ lon, lat: 45.9 })) }] })
    expect(endpointLabels(loop).map((l) => l.text)).toEqual(['Départ et arrivée'])
    expect(endpointLabels(loop, false).map((l) => l.text)).toEqual([''])
    expect(ENDPOINT_PRIORITY).toBeLessThan(POI_PRIORITY)
    // the flag alone never hides a named label (a landmark of the map, a kilometre marker)
    expect(endpointLabels(east, false).every((l) => l.priority < 0)).toBe(true)
  })

  it('pins the photos of the film whose file gives a position, with their caption', () => {
    const photo = (id: string, src: string, caption?: string) => ({ ...MEDIA_DEFAULTS, id, kind: 'image' as const, src, startS: 0, durationS: 4, caption })
    const table = {
      'photo-1': { data: 'data:image/jpeg;base64,', thumb: 'data:image/jpeg;base64,', width: 10, height: 10, lon: 6.86, lat: 45.83 },
      'photo-2': { data: 'data:image/jpeg;base64,', thumb: 'data:image/jpeg;base64,', width: 10, height: 10 },
    }
    const labels = photoLabels([photo('media-1', 'photo-1', ' Lac Blanc '), photo('media-2', 'photo-2'), photo('media-3', 'photo-1')], table)
    expect(labels.map((l) => [l.text, l.icon, l.lon])).toEqual([
      ['Lac Blanc', 'photo', 6.86],
      ['Photo', 'photo', 6.86],
    ])
    expect(labels[0].priority).toBe(PHOTO_PRIORITY)
    expect(PHOTO_PRIORITY).toBeLessThan(POI_PRIORITY)
  })

  it('older projects get no kilometre markers; size and range stay within their bounds', () => {
    expect(isValidLabelSettings({ kmStep: 5, size: 1.2, rangeKm: 30 })).toBe(true)
    expect(isValidLabelSettings({ kmStep: 50, size: 1, rangeKm: 70 })).toBe(true)
    expect(isValidLabelSettings({ kmStep: 3, size: 1, rangeKm: 70 })).toBe(false)
    expect(isValidLabelSettings({ kmStep: 0, size: 3.5, rangeKm: 70 })).toBe(false)
    expect(isValidLabelSettings({ kmStep: 0, size: 3, rangeKm: 70 })).toBe(true)
    expect(isValidLabelSettings({ kmStep: 0, size: 1, rangeKm: 500 })).toBe(false)
    // a tall frame (watched on a phone) grows its labels; square and landscape frames keep them
    expect(portraitLabelBoost(1080, 1920)).toBeCloseTo(1.5, 1)
    expect(portraitLabelBoost(1080, 1350)).toBeCloseTo(1.17, 2)
    expect(portraitLabelBoost(1080, 1080)).toBe(1)
    expect(portraitLabelBoost(1920, 1080)).toBe(1)
    expect(withLabelDefaults({ climbs: false, waypoints: true })).toEqual({
      climbs: false,
      waypoints: true,
      kmStep: 0,
      endpoints: false,
      photos: false,
      photoPins: true,
      size: 1,
      rangeKm: 70,
    })
    expect(withLabelDefaults({ climbs: true, waypoints: true, kmStep: 5 })).toMatchObject({ kmStep: 5 })
  })

  it('starts a new project with larger labels on a phone, on a step of the slider; an older project without a size keeps ×1', () => {
    expect(defaultLabelSize(true)).toBe(1.58)
    expect(defaultLabelSize(false)).toBe(1)
    expect(isValidLabelSettings({ ...DEFAULT_LABELS, size: PHONE_LABEL_SIZE })).toBe(true)
    const steps = (PHONE_LABEL_SIZE - LABEL_SIZE_RANGE.min) / LABEL_SIZE_RANGE.step
    expect(steps).toBeCloseTo(Math.round(steps), 6)
    expect(upgradeLabelSettings({ waypoints: true })).toMatchObject({ size: 1 })
  })

  it('a project saved before « Photos sur le relief » keeps its film as it was; the setting is kept when it is there', () => {
    expect(upgradeLabelSettings({ waypoints: true, kmStep: 0, endpoints: false, photos: true, size: 1, rangeKm: 70 })).toMatchObject({
      photos: true,
      photoPins: false,
    })
    expect(upgradeLabelSettings({ photoPins: true })).toMatchObject({ photoPins: true })
    expect(upgradeLabelSettings({ photoPins: false })).toMatchObject({ photoPins: false })
    expect(DEFAULT_LABELS.photoPins).toBe(true)
  })

  it('formats climb labels in French', () => {
    expect(climbLabelText(climb('3', 1653.4), 1)).toBe('Montée 2 · cat. 3 · 1\u202f653 m')
    expect(climbLabelText(climb('HC', 2642), 0)).toBe('Montée 1 · HC · 2\u202f642 m')
    expect(climbLabelText(climb(null, 980), 2)).toBe('Montée 3 · 980 m')
  })

  it('lists the waypoints of every track', () => {
    const labels = waypointLabels([
      track('a', [{ lon: 6.78, lat: 45.86, ele: 1653, name: 'Col de Voza' }]),
      track('b'),
      track('c', [{ lon: 6.7, lat: 45.8, name: 'Tresse' }]),
    ])
    expect(labels.map((l) => [l.id, l.text, l.ele])).toEqual([
      ['wpt:a:0', 'Col de Voza', 1653],
      ['wpt:c:0', 'Tresse', undefined],
    ])
    expect(labels[1]).not.toHaveProperty('ele')
  })

  it('shows the points of interest placed by hand above every other label, not the blank ones', () => {
    const labels = poiLabels([
      { id: 'poi-1', lon: 6.8, lat: 45.9, name: ' Pique-nique ', icon: 'repas' },
      { id: 'poi-2', lon: 6.9, lat: 45.9, name: '  ' },
    ])
    expect(labels).toEqual([{ id: 'poi:poi-1', lon: 6.8, lat: 45.9, text: 'Pique-nique', kind: 'poi', priority: POI_PRIORITY, icon: 'repas' }])
  })
})

describe('boundaryLabels', () => {
  const boundary = (id: string, name: string, lines: [number, number][][]) => ({ id, name, color: '#FFFFFF', dash: 'plein' as const, lines })

  it('names each boundary where it passes nearest to the tracks, away from the others, and none without a name', () => {
    const shared: [number, number][] = [
      [6.7, 45.9],
      [6.8, 45.9],
      [6.9, 45.9],
    ]
    const labels = boundaryLabels([boundary('way/1', 'Pays', [shared]), boundary('way/2', ' ', [shared]), boundary('way/3', 'Région', [shared])], {
      lon: 6.81,
      lat: 45.9,
    })
    expect(labels.map((l) => [l.id, l.text, l.lon])).toEqual([
      ['boundary:way/1', 'Pays', 6.8],
      ['boundary:way/3', 'Région', 6.9],
    ])
  })
})

describe('distant summits of a « Vue du sommet »', () => {
  const summit = (id: string, lon: number) => ({ id, name: id, lon, lat: 45, ele: 3000 })

  it('labels each summit for its stop, by importance, but those the flight names or the user hid', () => {
    const flight = [{ id: 'osm:node/1', lon: 6.001, lat: 45, text: 'A', kind: 'peak' as const, priority: 40 }]
    const labels = skylineLabels({ 'stop-1': [summit('node/1', 6), summit('node/2', 6.1), summit('node/3', 6.2), summit('ign/4', 6.3)] }, flight, ['node/3'])
    expect(labels.map((l) => l.id)).toEqual(['skyline:stop-1:node/2', 'skyline:stop-1:ign/4'])
    expect(labels.every((l) => l.skylineOf === 'stop-1' && l.kind === 'peak')).toBe(true)
    expect(labels[0].priority).toBeGreaterThan(labels[1].priority)
  })

  it('keeps for the compass of the stop the summits in sight, not one behind a ridge', () => {
    // flat ground at 1000 m, but a ridge 1500 m high 5 km to the east
    const clearanceAt = (x: number, y: number) => y - (Math.abs(x - 5000) < 300 ? 1500 : 1000)
    const eye = { x: 0, y: 1030, z: 0 }
    const [behind, above, west] = [1400, 3000, 1400].map((y, i) => ({ x: i === 2 ? -10_000 : 10_000, y, z: 0 }))
    expect(summitsInSight(eye, [behind, above, west], clearanceAt)).toEqual([false, true, true])
  })

  it('asks for the stops with this camera only, none without the landmarks or with the free camera', () => {
    const track = buildTrack({
      name: 't',
      source: 'gpx',
      segments: [
        {
          points: [
            { lon: 6, lat: 45, ele: 1000 },
            { lon: 6, lat: 45.1, ele: 1000 },
          ],
        },
      ],
    })
    const stops = [
      { id: 'a', atM: 0, durationS: 30, camera: 'sommet' as const },
      { id: 'b', atM: 10, durationS: 5, camera: 'panorama' as const },
    ]
    const settings = { landmarks: { enabled: true }, camera: { style: 'chase' } }
    expect(skylineStops({ stops, autoStops: false }, track, settings)).toMatchObject([{ id: 'a', lon: 6, lat: 45 }])
    expect(skylineStops({ stops: stops.slice(1), autoStops: false }, track, settings)).toEqual([])
    expect(skylineStops({ stops, autoStops: true }, track, settings)).toEqual([])
    expect(skylineStops({ stops, autoStops: false }, track, { ...settings, landmarks: { enabled: false } })).toEqual([])
    expect(skylineStops({ stops, autoStops: false }, track, { ...settings, camera: { style: 'free' } })).toEqual([])
  })
})

describe('labelSources', () => {
  afterEach(() => useLabelSources.setState({ sources: {} }))

  it('replaces or removes the labels of a source', () => {
    const peak: LandmarkLabel = { id: 'osm:1', lon: 6.86, lat: 45.83, ele: 4806, text: 'Mont Blanc', kind: 'peak', priority: 200 }
    setLabelSource('osm', [peak])
    setLabelSource('other', [{ ...peak, id: 'other:1' }])
    expect(externalLabels(useLabelSources.getState().sources).map((l) => l.id)).toEqual(['osm:1', 'other:1'])
    setLabelSource('osm', [])
    expect(useLabelSources.getState().sources).not.toHaveProperty('osm')
  })
})

describe('screen-space rules', () => {
  it('fades with distance and behind the relief', () => {
    expect(distanceFade(LABEL_FADE_START_M)).toBe(1)
    expect(distanceFade(LABEL_FADE_END_M)).toBe(0)
    expect(distanceFade((LABEL_FADE_START_M + LABEL_FADE_END_M) / 2)).toBeCloseTo(0.5, 6)
    // a shorter range: opaque up to its half
    expect(distanceFade(10_000, 20_000)).toBe(1)
    expect(distanceFade(20_000, 20_000)).toBe(0)
    // behind the relief: not drawn at all, never half-transparent
    expect(occlusionFade(Infinity)).toBe(1)
    expect(occlusionFade(0)).toBe(1)
    expect(occlusionFade(-0.1)).toBe(0)
    expect(occlusionFade(-100)).toBe(0)
  })

  it('sizes sprites in CSS pixels', () => {
    // fov 50°: projection[5] = 1 / tan(25°); a 24 px label in a 1000 px viewport
    const p11 = 1 / Math.tan((25 * Math.PI) / 180)
    expect(spriteScaleForPixels(24, 1000, p11) * p11 * 500).toBeCloseTo(24, 9)
  })

  it('measures the line-of-sight clearance above a ridge, ignoring the end near the label', () => {
    // flat ground at y = 0 with a 100 m ridge at x in [400, 600]
    const ground = (x: number) => (x >= 400 && x <= 600 ? 100 : 0)
    const clearance = (x: number, y: number) => y - ground(x)
    expect(lineOfSightClearance({ x: 0, y: 50, z: 0 }, { x: 1000, y: 50, z: 0 }, clearance)).toBeLessThan(-40)
    expect(lineOfSightClearance({ x: 0, y: 300, z: 0 }, { x: 1000, y: 300, z: 0 }, clearance)).toBeGreaterThan(190)
    // the slope right under the label (last 150 m) never hides it
    expect(lineOfSightClearance({ x: 0, y: 50, z: 0 }, { x: 500, y: 50, z: 0 }, clearance, 48)).toBeGreaterThan(0)
    expect(lineOfSightClearance({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, () => undefined)).toBe(Infinity)
    // a line keeps nothing of the one measured before it, longer or over another relief
    const from = { x: 0, y: 120, z: 0 }
    const to = { x: 1000, y: 120, z: 0 }
    const alone = lineOfSightClearance(from, to, clearance)
    lineOfSightClearance({ x: 0, y: 10, z: 0 }, { x: 1000, y: 10, z: 0 }, (_x, y) => y - 500, 96, 2)
    expect(lineOfSightClearance(from, to, clearance)).toBe(alone)
    expect(alone).toBeCloseTo(20, 9)
  })

  it('sees the slope next to the eyes hide a summit 40 km away', () => {
    // a 60 m knoll 60 to 140 m away: between the eyes and the first of 24 even samples
    const clearance = (x: number, y: number) => y - (x >= 60 && x <= 140 ? 60 : 0)
    const eyes = { x: 0, y: 30, z: 0 }
    const summit = { x: 40_000, y: 3000, z: 0 }
    expect(lineOfSightClearance(eyes, summit, clearance)).toBeGreaterThan(0)
    expect(createClearanceMemo().clearance(0, eyes, summit, clearance, true)).toBeLessThan(0)
  })

  it('keeps the lines of sight while the camera, the relief and the anchor stay the same, and gives the same answers', () => {
    let calls = 0
    const clearance = (x: number, y: number) => {
      calls++
      return y - (x >= 400 && x <= 600 ? 100 : 0)
    }
    const from = { x: 0, y: 150, z: 0 }
    const a = { x: 1000, y: 50, z: 0 }
    const b = { x: 800, y: 300, z: 0 }
    const memo = createClearanceMemo()
    memo.begin([0, 150, 0, 1])
    const first = [memo.clearance(0, from, a, clearance), memo.clearance(1, from, b, clearance)]
    expect(first).toEqual([lineOfSightClearance(from, a, clearance), lineOfSightClearance(from, b, clearance)])
    // the next frame is the same view: nothing is sampled again
    calls = 0
    memo.begin([0, 150, 0, 1])
    expect([memo.clearance(0, from, a, clearance), memo.clearance(1, from, b, clearance)]).toEqual(first)
    expect(calls).toBe(0)
    // an anchor that moved is measured again, the other one is not
    expect(memo.clearance(0, from, { x: 1000, y: 500, z: 0 }, clearance)).toBeGreaterThan(100)
    expect(calls).toBeGreaterThan(0)
    calls = 0
    memo.clearance(1, from, b, clearance)
    expect(calls).toBe(0)
    // a camera or a terrain that changed: everything is measured again
    memo.begin([0, 150, 0, 2])
    expect(memo.clearance(1, from, b, clearance)).toEqual(first[1])
    expect(calls).toBeGreaterThan(0)
  })

  it('finds the crest between the samples, so a moving camera does not flicker at the cut', () => {
    // a rounded ridge 100 m high at x = 1000 (σ 120 m), the label 3 km away; the camera slides toward the ridge
    const ground = (x: number) => 100 * Math.exp(-(((x - 1000) / 120) ** 2) / 2)
    const clearance = (x: number, y: number) => y - ground(x)
    const to = { x: 3000, y: 10, z: 0 }
    let toggles = 0
    let wasHidden: boolean | null = null
    for (let x = -500; x <= 500; x += 2) {
      const from = { x, y: 160, z: 0 }
      let exact = Infinity
      const tMax = 1 - 150 / Math.hypot(to.x - x, to.y - from.y)
      for (let i = 1; i <= 20_000; i++) {
        const t = (i / 20_000) * tMax
        exact = Math.min(exact, clearance(x + (to.x - x) * t, from.y + (to.y - from.y) * t))
      }
      const measured = lineOfSightClearance(from, to, clearance)
      expect(Math.abs(measured - exact), `x = ${x}`).toBeLessThan(1)
      const hidden = occlusionFade(measured) === 0
      if (wasHidden !== null && hidden !== wasHidden) toggles++
      wasHidden = hidden
    }
    // hidden at first, then shown for good
    expect(toggles).toBe(1)
  })

  it('keeps the highest priority among overlapping labels', () => {
    const rect = (left: number, top: number) => ({ left, top, right: left + 100, bottom: top + 30 })
    expect(
      resolveOverlaps([
        { rect: rect(0, 0), priority: 50 },
        { rect: rect(50, 10), priority: 120 },
        { rect: rect(300, 0), priority: 10 },
        { rect: rect(160, 0), priority: 50 },
      ]),
    ).toEqual([false, true, true, true])
  })

  it('a label on screen keeps its place, and a newcomer needs a free gap', () => {
    const rect = (left: number) => ({ left, top: 0, right: left + 100, bottom: 30 })
    // the second one is on screen: it stays, even under a newcomer of a higher priority
    expect(
      resolveOverlaps([
        { rect: rect(0), priority: 200 },
        { rect: rect(50), priority: 50, on: true },
      ]),
    ).toEqual([false, true])
    // two on screen that come to overlap: the priority decides
    expect(
      resolveOverlaps([
        { rect: rect(0), priority: 200, on: true },
        { rect: rect(50), priority: 50, on: true },
      ]),
    ).toEqual([true, false])
    // 4 px apart: the newcomer waits for 6 px of free space, the one on screen stays
    const close = [
      { rect: rect(0), priority: 80, on: true },
      { rect: rect(104), priority: 50 },
    ]
    expect(resolveOverlaps(close, 6)).toEqual([true, false])
    expect(resolveOverlaps([close[0], { ...close[1], on: true }], 6)).toEqual([true, true])
  })

  it('a label that has just come in is placed before one of a higher priority', () => {
    const rect = (left: number) => ({ left, top: 0, right: left + 100, bottom: 30 })
    expect(
      resolveOverlaps([
        { rect: rect(0), priority: 200, on: true },
        { rect: rect(50), priority: 10, on: true, held: true },
      ]),
    ).toEqual([false, true])
  })

  it('a label comes in inside the frame, not at its edge', () => {
    expect(entersFrame(0, 0)).toBe(true)
    expect(entersFrame(LABEL_ENTER_FRAME, -LABEL_ENTER_FRAME)).toBe(true)
    expect(entersFrame(0.95, 0)).toBe(false)
    expect(entersFrame(0, -1.1)).toBe(false)
  })

  it('a « Toujours » label is placed before every other, held or of a higher priority', () => {
    const rect = (left: number) => ({ left, top: 0, right: left + 100, bottom: 30 })
    expect(
      resolveOverlaps([
        { rect: rect(0), priority: 200, on: true, held: true },
        { rect: rect(50), priority: 10, always: true },
        // two « Toujours » that overlap: the priority decides between them
        { rect: rect(120), priority: 5, always: true },
      ]),
    ).toEqual([false, true, false])
  })
})

describe('stability in time', () => {
  it('a step of the film is a short move forward; anything else keeps no memory', () => {
    expect(labelStepS(10, 10.04, false)).toBeCloseTo(0.04)
    expect(labelStepS(null, 10, false)).toBeNull()
    expect(labelStepS(10, null, false)).toBeNull()
    // a seek, forward or back
    expect(labelStepS(10, 10 + LABEL_MAX_STEP_S + 0.1, false)).toBeNull()
    expect(labelStepS(10, 9.9, false)).toBeNull()
    // the same instant again: a pause sets the labels at once, a video export leaves them as they are
    expect(labelStepS(10, 10, false)).toBeNull()
    expect(labelStepS(10, 10, true)).toBe(0)
  })

  it('a label fades in, is held the time to read it, fades out, then rests', () => {
    const presence = newLabelPresence()
    stepPresence(presence, true, 0.1)
    expect(presence).toMatchObject({ on: true, sinceS: 0 })
    expect(presence.shown).toBeCloseTo(0.1 / LABEL_FADE_S)
    expect(isHeld(presence)).toBe(true)
    for (let i = 0; i < 30; i++) stepPresence(presence, true, 0.1)
    expect(presence.shown).toBe(1)
    expect(presence.sinceS).toBeGreaterThan(LABEL_HOLD_S)
    expect(isHeld(presence)).toBe(false)

    stepPresence(presence, false, 0.1)
    expect(presence.on).toBe(false)
    // still drawn while it fades
    expect(presence.shown).toBeGreaterThan(0)
    expect(isResting(presence)).toBe(true)
    for (let i = 0; i < 12; i++) stepPresence(presence, false, 0.1)
    expect(presence.shown).toBe(0)
    expect(presence.sinceS).toBeGreaterThan(LABEL_REST_S)
    expect(isResting(presence)).toBe(false)
  })

  it('without a step, a label is set at once and its history forgotten', () => {
    const presence = newLabelPresence()
    stepPresence(presence, true, null)
    expect(presence).toEqual({ on: true, sinceS: Infinity, shown: 1 })
    expect(isHeld(presence)).toBe(false)
    stepPresence(presence, false, null)
    expect(presence).toEqual({ on: false, sinceS: Infinity, shown: 0 })
    expect(isResting(presence)).toBe(false)
  })

  it('a line of sight that grazes the relief does not make the label blink', () => {
    // 5 km away: a margin of 20 m
    const marginM = 5000 * SIGHT_MARGIN_RATIO
    let on = true
    let toggles = 0
    // the clearance swings between -15 m and +15 m, as when the camera sways behind a ridge
    for (let i = 0; i < 200; i++) {
      const next = sightClear(15 * Math.sin(i / 3), 5000, on)
      if (next !== on) toggles++
      on = next
    }
    expect(toggles).toBe(0)
    // it leaves a margin under the relief, and comes back as soon as the relief lets it be seen
    expect(sightClear(-marginM - 1, 5000, true)).toBe(false)
    expect(sightClear(-0.1, 5000, false)).toBe(false)
    expect(sightClear(0, 5000, false)).toBe(true)
    // near the camera the margin has a floor
    expect(sightClear(-SIGHT_MARGIN_MIN_M + 1, 100, true)).toBe(true)
    // without memory: above the relief or not, and unknown terrain hides nothing
    expect(sightClear(0, 5000)).toBe(true)
    expect(sightClear(-0.1, 5000)).toBe(false)
    expect(sightClear(NaN, 5000, false)).toBe(true)
    expect(sightClear(Infinity, 5000, false)).toBe(true)
  })
})

describe('revealFade', () => {
  it('hides a record until the marker comes to it, then keeps it', () => {
    expect(revealFade(0, 5000)).toBe(0)
    expect(revealFade(5000 - REVEAL_LEAD_M, 5000)).toBe(0)
    expect(revealFade(5000 - REVEAL_LEAD_M / 2, 5000)).toBeCloseTo(0.5)
    expect(revealFade(5000, 5000)).toBe(1)
    expect(revealFade(40_000, 5000)).toBe(1)
  })
})
