import { Vector3 } from 'three'
import { beforeEach, describe, expect, it } from 'vitest'
import { buildFilmClock } from '../film/clock'
import { useExportStore } from '../export/store'
import { useMediaStore } from '../film/media'
import { trackPathOf } from '../flyover/path'
import { reliefShare } from '../flyover/openingStyle'
import { smoothedTrackPath } from '../flyover/smooth'
import { DEFAULT_PACING } from '../flyover/pacing'
import { createLocalFrame } from '../geo/ellipsoid'
import { buildTrack } from '../import/stats'
import { resetAppStore, useAppStore } from '../state/store'
import { filmPins, sceneEnding, sceneOpening, showSummit, summitShown } from './filmView'
import { findCrest, mapCovers, titleLines } from './openingPlan'

const track = buildTrack({
  name: 't',
  source: 'gpx',
  segments: [{ points: [6.8, 6.81, 6.82, 6.83].map((lon) => ({ lon, lat: 45.9 })) }],
})

describe('filmPins', () => {
  beforeEach(() => resetAppStore())

  it('keeps its pins from one frame to the next, even when the smoothed path is made again each time', () => {
    const clock = buildFilmClock({
      opening: { style: 'aucune', durationS: 0 },
      closing: { style: 'aucune', durationS: 0 },
      stops: [],
      lengthM: smoothedTrackPath(track, 0).lengthM,
      durationS: 60,
      pacing: { ...DEFAULT_PACING, keepDuration: false },
    })
    const src = useMediaStore.getState().add([{ data: 'data:image/jpeg;base64,AA', thumb: 'data:image/jpeg;base64,AA', width: 4, height: 3 }])[0]
    const media = [{ id: 'media-1', startS: 10, durationS: 5, kind: 'image', src, layout: 'carte', anchor: 'bottom-right', size: 1, kenBurns: false }]
    useAppStore.getState().setSetting('trackStyle', { ...useAppStore.getState().settings.trackStyle, smoothingM: 30 })
    useAppStore.getState().setSetting('film', { ...useAppStore.getState().settings.film, media } as never)
    const first = filmPins(smoothedTrackPath(track, 30), clock)
    expect(first).toHaveLength(1)
    expect(filmPins(smoothedTrackPath(track, 30), clock)).toBe(first)
    // another smoothing is another line: the pins are made again
    useAppStore.getState().setSetting('trackStyle', { ...useAppStore.getState().settings.trackStyle, smoothingM: 60 })
    expect(filmPins(smoothedTrackPath(track, 60), clock)).not.toBe(first)
  })
})

describe('« Début du film »', () => {
  it('« Horizon »: the title stands just behind a ridge ahead; flat country has none', () => {
    const frame = createLocalFrame(6.8, 45.9)
    const start = new Vector3(0, 500, 0)
    const flight = { position: new Vector3(0, 900, 800), target: start }
    // a ridge 1500 m above the plain, 5.6 km north of the start
    const ridge = (lat: number) => 500 + 1500 * Math.exp(-(((lat - 45.95) / 0.008) ** 2))
    const plan = findCrest(flight, start, frame, (_, lat) => ridge(lat), 1, 16 / 9)!
    expect(-plan.crest.z).toBeGreaterThan(5500)
    expect(-plan.crest.z).toBeLessThan(9000)
    expect(plan.view.position.y).toBeGreaterThan(start.y)
    expect(plan.crest.y).toBeGreaterThan(plan.view.position.y)
    expect(findCrest(flight, start, frame, () => 500, 1, 16 / 9)).toBeNull()
    // no elevation at all: nothing to stand behind
    expect(findCrest(flight, start, frame, () => undefined, 1, 16 / 9)).toBeNull()
  })

  it('« Horizon »: a long title is cut into balanced lines that do not end on a small word', () => {
    const chars = (line: string) => line.length
    expect(titleLines('Tour du lac', 20, chars)).toEqual(['Tour du lac'])
    expect(titleLines('Étang d’Ayguelongue et pic de l’homme', 20, chars)).toEqual(['Étang d’Ayguelongue', 'et pic de l’homme'])
    expect(titleLines('Traversée intégrale des Pyrénées ariégeoises par la haute route', 20, chars).length).toBeLessThanOrEqual(3)
  })

  it('« Relief »: only for a track that lies in France from end to end', () => {
    const path = (...lons: number[]) => trackPathOf(buildTrack({ name: 'x', source: 'gpx', segments: [{ points: lons.map((lon) => ({ lon, lat: 46.0 })) }] }))
    expect(mapCovers(path(6.6, 6.62, 6.64))).toBe(true)
    expect(mapCovers(path(6.9, 7.2, 7.5))).toBe(false)
    // overseas, where Plan IGN is served (Réunion), not where only the photos are (New Caledonia)
    const at = (lon: number, lat: number) =>
      trackPathOf(buildTrack({ name: 'x', source: 'gpx', segments: [{ points: [0, 0.01, 0.02].map((d) => ({ lon: lon + d, lat })) }] }))
    expect(mapCovers(at(55.48, -21.1))).toBe(true)
    expect(mapCovers(at(166.45, -22.27))).toBe(false)
  })
})

describe('the start and the ending of the film', () => {
  it('leaves the scene of a poster or a « Boucle » alone, wherever the playhead stands', () => {
    const clock = { profileEnding: { startS: 50, moveS: 4 } }
    const opening = { openingStyle: 'relief', openingS: 7 } as const
    const names = () => {
      showSummit({ namesOpacity: 0 } as never)
      return summitShown.namesOpacity
    }
    const relief = () => reliefShare(sceneOpening(opening), 1)
    expect([sceneEnding(clock), names()]).toEqual([clock.profileEnding, 0])
    expect(relief()).toBeLessThan(0.01)
    useExportStore.setState({ previewsLoop: true })
    expect([sceneEnding(clock), names(), relief()]).toEqual([null, 1, 1])
    useExportStore.setState({ previewsLoop: false })
  })
})
