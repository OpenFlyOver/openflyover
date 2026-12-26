import { beforeEach, describe, expect, it } from 'vitest'
import { buildTrack } from '../import/stats'
import { getSettingsHistory } from '../project/history'
import { DEFAULT_SETTINGS, resetAppStore, useAppStore } from '../state/store'
import { figureOfActivity } from '../scene/markerSettings'
import { applyAutoFilm } from './autoFilm'
import { usePreferences } from './preferences'
import { runImport } from './projectActions'
import { useToastStore } from './toast'

const rando = () =>
  buildTrack({
    name: 'Rando',
    source: 'gpx',
    segments: [
      {
        points: [
          { lon: 6.86, lat: 45.92, ele: 1000 },
          { lon: 6.87, lat: 45.93, ele: 1100 },
          { lon: 6.88, lat: 45.93, ele: 1150 },
        ],
      },
    ],
  })

beforeEach(() => {
  resetAppStore()
  getSettingsHistory().clear()
  useToastStore.setState({ toasts: [] })
})

describe('applyAutoFilm', () => {
  it('does nothing without a track', () => {
    expect(applyAutoFilm('reel')).toBe(false)
    expect(useAppStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('sets the film in one undo step, and « Annuler » in the message puts everything back', () => {
    useAppStore.getState().addTracks([rando()])
    getSettingsHistory().clear()
    const before = useAppStore.getState().settings
    expect(applyAutoFilm('reel')).toBe(true)
    const { settings } = useAppStore.getState()
    expect(settings.flyoverDurationS).toBe(21)
    expect(settings.video.aspect).toBe('9:16')
    expect(settings.overlay.title.enabled).toBe(true)

    const [toast] = useToastStore.getState().toasts
    expect(toast).toMatchObject({ kind: 'success' })
    expect(toast.text).toContain('Court 30 s')
    toast.action?.run()
    expect(useAppStore.getState().settings).toEqual(before)
  })

  it('keeps the format of the project when asked (a phone held upright starts in 9:16)', () => {
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('video', { ...DEFAULT_SETTINGS.video, aspect: '9:16' })
    applyAutoFilm('resume', { keepFormat: true })
    expect(useAppStore.getState().settings.video.aspect).toBe('9:16')
    applyAutoFilm('resume')
    expect(useAppStore.getState().settings.video.aspect).toBe('16:9')
  })

  it('the message does not undo a later change', () => {
    useAppStore.getState().addTracks([rando()])
    applyAutoFilm('resume')
    const [toast] = useToastStore.getState().toasts
    useAppStore.getState().setSetting('exaggeration', 2)
    toast.action?.run()
    expect(useAppStore.getState().settings.exaggeration).toBe(2)
  })
})

describe('the first track of a project', () => {
  const importRando = (activityType?: string) => runImport([{ label: 'rando.gpx', run: async () => [{ ...rando(), activityType }] }])
  const applied = () => useToastStore.getState().toasts.find((toast) => toast.text.includes('Standard 1 min'))

  it('gets the « Standard » film and the marker of its activity, and the preview stays paused', async () => {
    await importRando('cycling')
    const { settings, playback } = useAppStore.getState()
    expect(settings.flyoverDurationS + settings.film.opening.durationS + settings.film.closing.durationS).toBe(60)
    expect(settings.marker).toMatchObject({ kind: 'figurine', figure: figureOfActivity('cycling') })
    expect(playback.playing).toBe(false)
  })

  it('in « Débutant », the clouds of the weather are exported at their fastest quality', async () => {
    await importRando()
    expect(useAppStore.getState().settings.clouds.quality).toBe('auto')
    resetAppStore()
    usePreferences.setState({ uiMode: 'debutant' })
    await importRando()
    usePreferences.setState({ uiMode: 'expert' })
    expect(useAppStore.getState().settings.clouds).toEqual({ ...DEFAULT_SETTINGS.clouds, quality: 'low' })
  })

  it('« Annuler » in the message gives the raw track back', async () => {
    await importRando('cycling')
    applied()!.action!.run()
    expect(useAppStore.getState().settings).toEqual(DEFAULT_SETTINGS)
  })

  it('leaves the film alone when a track is added to it', async () => {
    useAppStore.getState().addTracks([rando()])
    await importRando('cycling')
    expect(useAppStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(useAppStore.getState().playback.playing).toBe(false)
    expect(applied()).toBeUndefined()
  })
})
