import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LonLatBounds, Track } from '../core/types'
import { DEFAULT_OVERLAY } from '../overlay/settings'
import { DEFAULT_IMAGERY_GRADING, IGN_IMAGERY_GRADING } from '../terrain/imageryGradingShader'
import { loadCountryOutlines } from '../terrain/sources'
import { computeFrameOrigin, resetAppStore, settingsSelector, unionBounds, useAppStore } from './store'

function makeTrack(id: string, bounds: LonLatBounds): Track {
  return {
    id,
    name: `Trace ${id}`,
    source: 'gpx',
    segments: [{ points: [] }],
    stats: { distanceM: 0, ascentM: 0, descentM: 0, pointCount: 0 },
    bounds,
    color: '#000000',
  }
}

// Chamonix valley (France)
const FR = makeTrack('fr', { west: 6.8, south: 45.9, east: 6.95, north: 45.98 })
// Engadin (Switzerland, east of the IGN box)
const CH = makeTrack('ch', { west: 10.2, south: 46.0, east: 10.3, north: 46.05 })
// Vancouver (no regional source)
const CA = makeTrack('ca', { west: -123.2, south: 49.2, east: -123.0, north: 49.3 })

beforeEach(() => resetAppStore())

describe('helpers', () => {
  it('unionBounds merges boxes and returns null for an empty list', () => {
    expect(unionBounds([])).toBeNull()
    expect(unionBounds([FR, CH])).toEqual({ west: 6.8, south: 45.9, east: 10.3, north: 46.05 })
  })

  it('computeFrameOrigin rounds the centroid to 0.01°', () => {
    expect(computeFrameOrigin(FR.bounds)).toEqual({ lon: 6.88, lat: 45.94 })
  })
})

describe('addTracks', () => {
  it('appends, computes bounds, fixes the frame origin and bumps fitRequest', () => {
    const s = useAppStore.getState()
    s.addTracks([FR])
    let st = useAppStore.getState()
    expect(st.tracks).toHaveLength(1)
    expect(st.bounds).toEqual(FR.bounds)
    expect(st.frameOrigin).toEqual({ lon: 6.88, lat: 45.94 })
    expect(st.fitRequest).toBe(1)

    s.addTracks([CH])
    st = useAppStore.getState()
    expect(st.tracks.map((t) => t.id)).toEqual(['fr', 'ch'])
    expect(st.bounds).toEqual({ west: 6.8, south: 45.9, east: 10.3, north: 46.05 })
    // the origin does not move once set
    expect(st.frameOrigin).toEqual({ lon: 6.88, lat: 45.94 })
    expect(st.fitRequest).toBe(2)
  })

  it('ignores an empty batch', () => {
    useAppStore.getState().addTracks([])
    expect(useAppStore.getState().fitRequest).toBe(0)
    expect(useAppStore.getState().frameOrigin).toBeNull()
  })

  it('the first track picks the photos of its country, Esri World Imagery where no national source covers it', async () => {
    // Chamonix (France), Zermatt (inside Switzerland's outline), Aneto (Spain: an outline that loads on demand), Vancouver
    const zermatt = makeTrack('zermatt', { west: 7.7, south: 46.0, east: 7.8, north: 46.05 })
    const aneto = makeTrack('aneto', { west: 0.6, south: 42.6, east: 0.7, north: 42.65 })
    for (const [track, id] of [
      [FR, 'ign-ortho'],
      [zermatt, 'swisstopo'],
      [aneto, 'pnoa-es'],
      [CA, 'arcgis-world-imagery'],
    ] as const) {
      resetAppStore()
      useAppStore.getState().addTracks([track])
      await vi.waitFor(() => expect(useAppStore.getState().settings.imagerySourceId).toBe(id))
      // the colours of the imagery: the IGN look with the IGN photos, neutral with another source
      expect(useAppStore.getState().settings.imageryGrading).toEqual(id === 'ign-ortho' ? IGN_IMAGERY_GRADING : DEFAULT_IMAGERY_GRADING)
    }
  })

  it('keeps the colours of the imagery the user already moved when the country picks another source', async () => {
    const moved = { ...IGN_IMAGERY_GRADING, warmth: -0.1 }
    useAppStore.getState().setSetting('imageryGrading', moved)
    useAppStore.getState().addTracks([CA])
    await vi.waitFor(() => expect(useAppStore.getState().settings.imagerySourceId).toBe('arcgis-world-imagery'))
    expect(useAppStore.getState().settings.imageryGrading).toEqual({ ...moved, ignColours: 0 })
  })

  it('does not take back a source chosen while the outlines were loading', async () => {
    useAppStore.getState().addTracks([makeTrack('aneto', { west: 0.6, south: 42.6, east: 0.7, north: 42.65 })])
    useAppStore.getState().setSetting('imagerySourceId', 'opentopomap')
    await loadCountryOutlines()
    await Promise.resolve()
    expect(useAppStore.getState().settings.imagerySourceId).toBe('opentopomap')
  })

  it('a later track does not change the photos', async () => {
    useAppStore.getState().addTracks([FR])
    useAppStore.getState().addTracks([CH])
    await loadCountryOutlines()
    await Promise.resolve()
    expect(useAppStore.getState().settings.imagerySourceId).toBe('ign-ortho')
  })

  it('keeps an imagery source chosen by the user', () => {
    useAppStore.getState().setSetting('imagerySourceId', 'opentopomap')
    useAppStore.getState().addTracks([FR])
    expect(useAppStore.getState().settings.imagerySourceId).toBe('opentopomap')
  })
})

describe('removeTrack / clearTracks', () => {
  it('recomputes bounds and keeps the origin while tracks remain', () => {
    const s = useAppStore.getState()
    s.addTracks([FR])
    s.addTracks([CH])
    s.removeTrack('ch')
    const st = useAppStore.getState()
    expect(st.tracks.map((t) => t.id)).toEqual(['fr'])
    expect(st.bounds).toEqual(FR.bounds)
    expect(st.frameOrigin).toEqual({ lon: 6.88, lat: 45.94 })
  })

  it('resets bounds and origin when the last track is removed', () => {
    const s = useAppStore.getState()
    s.addTracks([FR])
    s.removeTrack('fr')
    expect(useAppStore.getState().bounds).toBeNull()
    expect(useAppStore.getState().frameOrigin).toBeNull()
  })

  it('ignores unknown ids without touching the state', () => {
    useAppStore.getState().addTracks([FR])
    const before = useAppStore.getState()
    useAppStore.getState().removeTrack('nope')
    expect(useAppStore.getState()).toBe(before)
  })

  it('clearTracks empties everything derived from tracks', () => {
    useAppStore.getState().addTracks([FR, CH])
    useAppStore.getState().clearTracks()
    const st = useAppStore.getState()
    expect(st.tracks).toEqual([])
    expect(st.bounds).toBeNull()
    expect(st.frameOrigin).toBeNull()
  })

  it('setTrackColor recolours one track and keeps the playback', () => {
    useAppStore.getState().addTracks([FR, CH])
    useAppStore.getState().setProgress(0.5)
    useAppStore.getState().setTrackColor('ch', '#ff0000')
    const st = useAppStore.getState()
    expect(st.tracks.map((t) => t.color)).toEqual(['#000000', '#ff0000'])
    expect(st.playback.progress).toBe(0.5)
    const before = useAppStore.getState()
    useAppStore.getState().setTrackColor('ch', '#ff0000')
    expect(useAppStore.getState()).toBe(before)
  })

  it('flyTrack puts the track first; no-op on the first or an unknown one', () => {
    useAppStore.getState().addTracks([FR, CH, CA])
    useAppStore.getState().flyTrack('ca')
    expect(useAppStore.getState().tracks.map((t) => t.id)).toEqual(['ca', 'fr', 'ch'])
    const before = useAppStore.getState()
    useAppStore.getState().flyTrack('ca')
    useAppStore.getState().flyTrack('nope')
    expect(useAppStore.getState()).toBe(before)
  })

  it('moveTrack moves a track to a place of the list (clamped); no-op in place or for an unknown one', () => {
    useAppStore.getState().addTracks([FR, CH, CA])
    useAppStore.getState().moveTrack('ca', 1)
    expect(useAppStore.getState().tracks.map((t) => t.id)).toEqual(['fr', 'ca', 'ch'])
    useAppStore.getState().moveTrack('fr', 9)
    expect(useAppStore.getState().tracks.map((t) => t.id)).toEqual(['ca', 'ch', 'fr'])
    const before = useAppStore.getState()
    useAppStore.getState().moveTrack('ca', 0)
    useAppStore.getState().moveTrack('nope', 0)
    expect(useAppStore.getState()).toBe(before)
  })
})

describe('settings and misc', () => {
  it('setSetting updates one key and keeps the others', () => {
    useAppStore.getState().setSetting('exaggeration', 1.5)
    useAppStore.getState().setSetting('atmosphere', false)
    expect(useAppStore.getState().settings).toEqual({
      terrainSourceId: 'mapterhorn',
      imagerySourceId: 'ign-ortho',
      imageryDate: '',
      imageryZoomOffset: 1,
      imageryGrading: IGN_IMAGERY_GRADING,
      exaggeration: 1.5,
      atmosphere: false,
      shadows: true,
      cloudShadows: true,
      sunHour: 10,
      sunDate: '',
      sunFromTrack: true,
      exposureEv: 0,
      nightLightEv: 0,
      nightLights: true,
      grading: { preset: 'naturel', contrast: 0, saturation: 0, vibrance: 0, warmth: 0, tint: 0, shadows: 0, highlights: 0, vignette: 0 },
      lens: { shutter: 0, bloom: 0, bloomRadius: 0.6, flare: 0, depthOfField: 0 },
      trackColorBy: 'none',
      trackLegendAnchor: 'bottom-left',
      trackLegendShown: true,
      trackLegendFree: null,
      trackStyle: {
        width: 4,
        dash: 'plein',
        glow: true,
        glowIntensity: 0.75,
        glowWidth: 24,
        glowColor: '',
        drawOn: true,
        comet: false,
        cometLengthM: 300,
        cometIntensity: 0.8,
        smoothingM: 0,
        flightCurtain: true,
        flightCurtainM: 150,
        flightShadow: true,
      },
      trackTail: { enabled: false, lengthM: 1000 },
      marker: {
        kind: 'boule',
        figure: 'auto',
        image: '',
        size: 1,
        animated: false,
        color: '#FFFFFF',
        ballStyle: 'plat',
        figureColor: '#1C2A33',
        accentColor: '#DBE64C',
        shape: 'rond',
        label: 'aucune',
        labelText: '',
        stick: false,
        model3d: false,
        modelColors: 'natural',
      },
      camera: {
        style: 'chase',
        distance: 1,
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
      },
      flyoverDurationS: 60,
      pacing: { keepDuration: true, transitionS: 1.5 },
      film: {
        opening: { style: 'descente', durationS: 6 },
        closing: { style: 'descente', durationS: 5 },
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
        nights: { enabled: true, duskS: 3, nightS: 2, dawnS: 3 },
      },
      labels: { waypoints: true, kmStep: 0, endpoints: false, photos: false, photoPins: true, size: 1, rangeKm: 70 },
      weather: { enabled: true },
      weatherScene: { enabled: true, strength: 1 },
      clouds: {
        mode: 'meteo',
        coverage: 0.4,
        altitudeM: 1200,
        seaTopM: 2000,
        seaRender: 'volume',
        quality: 'auto',
        windKmh: 15,
        windDirection: 'meteo',
        windByHand: false,
      },
      demClean: { enabled: false, seaToZero: false },
      water: { enabled: true, strength: 1 },
      snow: { mode: 'meteo', lineM: 2000 },
      trackRibbon: { enabled: false, metric: 'speed', heightM: 250 },
      markerValue: 'aucune',
      forest: { enabled: false, density: 60 },
      overlay: DEFAULT_OVERLAY,
      video: {
        aspect: '16:9',
        resolution: '1080p',
        fps: 30,
        quality: 'high',
        manualBitrate: false,
        bitrateMbps: 14,
        codec: 'auto',
        keyframeIntervalS: 2,
        audioKbps: 192,
        nameTemplate: '',
        normalizeLoudness: false,
        loudnessLufs: -14,
        margins: false,
      },
      poster: {
        format: 'a4-portrait',
        style: 'editorial',
        title: '',
        subtitle: '',
        figures: { distance: true, ascent: true, time: true, maxAltitude: true, climbs: true },
        weather: true,
        flat: false,
        view: 'overview',
        fullDay: false,
        type: 'image/png',
      },
      loop: { distance: 1, pitchDeg: 0 },
      boundaries: [],
      landmarks: {
        enabled: true,
        records: true,
        kinds: { peak: true, pass: true, hut: true, lake: true, waterfall: false, place: true, viewpoint: false, glacier: false, waterPoint: false },
        places: { city: true, village: true, hamlet: true },
        maxDistanceM: 1500,
        hiddenIds: [],
        seenIds: [],
        rank: [],
        dismissedIds: [],
        pinnedIds: [],
        density: 'few',
      },
      race: { enabled: false, sync: 'elapsed' },
    })
  })

  it('requestFit increments the counter', () => {
    useAppStore.getState().requestFit()
    useAppStore.getState().requestFit()
    expect(useAppStore.getState().fitRequest).toBe(2)
  })

  it('stores terrain stats and loading', () => {
    const stats = { visibleTiles: 4, loadedTiles: 42, pendingTiles: 3, failedTiles: 0 }
    useAppStore.getState().setTerrainStats(stats)
    useAppStore.getState().setLoading(true)
    const st = useAppStore.getState()
    expect(st.terrainStats).toEqual(stats)
    expect(st.loading).toBe(true)
  })
})

describe('playback', () => {
  it('starts paused at 0 and clamps the progress', () => {
    const s = useAppStore.getState()
    expect(s.playback).toEqual({ playing: false, progress: 0, timeS: null, speed: 1 })
    s.setProgress(1.5)
    expect(useAppStore.getState().playback.progress).toBe(1)
    s.setProgress(-1)
    expect(useAppStore.getState().playback.progress).toBe(0)
  })

  it('stops at the end and rewinds to the first frame of the film when played again', () => {
    const s = useAppStore.getState()
    s.setPlaying(true)
    s.setProgress(1)
    expect(useAppStore.getState().playback).toMatchObject({ playing: false, progress: 1 })
    s.setPlaying(true)
    expect(useAppStore.getState().playback).toMatchObject({ playing: true, progress: 0, timeS: 0 })
  })

  it('plays from the first frame (opening) when started at the start, from the scrubbed progress elsewhere', () => {
    const s = useAppStore.getState()
    s.setPlaying(true)
    expect(useAppStore.getState().playback).toMatchObject({ playing: true, progress: 0, timeS: 0 })
    s.setPlaying(false)
    s.setProgress(0.3)
    s.setPlaying(true)
    expect(useAppStore.getState().playback).toMatchObject({ playing: true, progress: 0.3, timeS: null })
  })

  it('keeps playing at the end while a film time is given (final pause), forgets it when set from outside', () => {
    const s = useAppStore.getState()
    s.setPlaying(true)
    s.setProgress(1, 61)
    expect(useAppStore.getState().playback).toMatchObject({ playing: true, progress: 1, timeS: 61 })
    s.setProgress(1, 62)
    expect(useAppStore.getState().playback.timeS).toBe(62)
    // paused during the final pause: playing again resumes it instead of rewinding
    s.setPlaying(false)
    s.setPlaying(true)
    expect(useAppStore.getState().playback).toMatchObject({ playing: true, progress: 1, timeS: 62 })
    // the end of the film: no film time, stops
    s.setProgress(1)
    expect(useAppStore.getState().playback).toMatchObject({ playing: false, progress: 1, timeS: null })
  })

  it('pauses on a fit request and resets when a track is removed', () => {
    const s = useAppStore.getState()
    s.addTracks([FR])
    s.setSpeed(2)
    s.setProgress(0.4)
    s.setPlaying(true)
    s.requestFit()
    expect(useAppStore.getState().playback).toEqual({ playing: false, progress: 0.4, timeS: null, speed: 2 })
    s.removeTrack('fr')
    expect(useAppStore.getState().playback).toEqual({ playing: false, progress: 0, timeS: null, speed: 2 })
  })

  it('settingsSelector works its value out again only when the settings change, not when the playhead moves', () => {
    const compute = vi.fn((settings: { exaggeration: number }) => settings.exaggeration > 1)
    const selector = settingsSelector(compute)
    expect(selector(useAppStore.getState())).toBe(false)
    useAppStore.getState().setProgress(0.4)
    useAppStore.getState().setProgress(0.5)
    expect(selector(useAppStore.getState())).toBe(false)
    expect(compute).toHaveBeenCalledTimes(1)
    useAppStore.getState().setSetting('exaggeration', 2)
    expect(selector(useAppStore.getState())).toBe(true)
    expect(compute).toHaveBeenCalledTimes(2)
  })
})
