import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrackPoint } from '../core/types'
import { buildTrack } from '../import/stats'
import { resetExportStore, useExportStore } from '../export/store'
import { resetAppStore, useAppStore } from '../state/store'

vi.mock('./compose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./compose')>()
  return { ...actual, drawOverlay: vi.fn() }
})
const decodedLogos = [{ image: {} as CanvasImageSource, width: 1, height: 1 }, null]
const syncLogos = vi.fn()
// the pictures of the cards asked for, and the end of their decoding (held by a test)
const cardPictures = vi.fn((_dataUrl: string) => undefined)
let picturesDecoded = Promise.resolve()
vi.mock('./assets', () => ({
  createCardImages: () => Object.assign(cardPictures, { ready: () => picturesDecoded }),
  createLogos: () => ({ sync: syncLogos, logos: () => decodedLogos, ready: () => Promise.resolve(), dispose: vi.fn() }),
}))

const { drawOverlay } = await import('./compose')
const { createOverlayDrawer } = await import('./exportOverlay')

const points: TrackPoint[] = [
  { lon: 6.8, lat: 45.9, ele: 1000, time: 0 },
  { lon: 6.81, lat: 45.9, ele: 1100, time: 600_000 },
]
const track = buildTrack({ name: 't', source: 'gpx', segments: [{ points }] })
const ctx = {} as OffscreenCanvasRenderingContext2D
const at = (progress: number) => ({ progress, time: { timeS: progress * 10, openingS: 0, flightS: 10, totalS: 10 } })

describe('createOverlayDrawer', () => {
  beforeEach(() => {
    resetAppStore()
    vi.mocked(drawOverlay).mockClear()
  })

  it('draws nothing without a track', () => {
    const drawer = createOverlayDrawer()
    drawer.draw(ctx, at(0.5), 1920, 1080)
    expect(drawOverlay).not.toHaveBeenCalled()
    drawer.dispose()
  })

  it('draws the first track with the overlay settings at the export size', () => {
    useAppStore.getState().addTracks([track])
    const drawer = createOverlayDrawer()
    drawer.draw(ctx, at(0.5), 1920, 1080)
    drawer.draw(ctx, at(0.75), 1920, 1080)
    expect(drawOverlay).toHaveBeenCalledTimes(2)
    const [calledCtx, frame, settings, size, , extras] = vi.mocked(drawOverlay).mock.calls[1]
    expect(calledCtx).toBe(ctx)
    expect(frame.progress).toBe(0.75)
    expect(settings).toBe(useAppStore.getState().settings.overlay)
    expect(size).toEqual({ width: 1920, height: 1080 })
    // the images of the logos, followed in the settings
    expect(vi.mocked(drawOverlay).mock.calls[1][4]?.logos).toBe(decodedLogos)
    expect(syncLogos).toHaveBeenLastCalledWith([''])
    // film time of the frame, timeline texts, credits of the sources in use
    expect(extras?.time).toEqual(at(0.75).time)
    expect(extras?.texts).toBe(useAppStore.getState().settings.film.texts)
    expect(extras?.credits?.[0]).toMatch(/^Relief : /)
    expect(extras?.credits?.[1]).toMatch(/^Imagerie : /)
    drawer.dispose()
  })

  it('draws the sources alone over a « Boucle », even when the film keeps them for its end', () => {
    useAppStore.getState().addTracks([track])
    const { settings, setSetting } = useAppStore.getState()
    setSetting('overlay', { ...settings.overlay, enabled: true, credits: { ...settings.overlay.credits, mode: 'end' } })
    useExportStore.getState().start({ loop: () => ({ hour: 12, over: null }) } as never)
    const drawer = createOverlayDrawer()
    drawer.draw(ctx, at(1), 1920, 1080)
    resetExportStore()
    const [, frame, overlay, , , extras] = vi.mocked(drawOverlay).mock.lastCall!
    expect(frame.progress).toBe(0)
    expect([overlay.enabled, overlay.title.enabled, overlay.end.enabled, overlay.credits.mode]).toEqual([false, false, false, 'short'])
    expect(extras?.shortCredits?.length).toBeGreaterThan(0)
    expect(extras?.texts).toBeUndefined()
    drawer.dispose()
  })

  it('hands the ghost-race leaderboard to the drawing while the race and the widget are on', () => {
    const other = buildTrack({ name: 'u', source: 'gpx', segments: [{ points: points.map((p) => ({ ...p, time: (p.time ?? 0) * 2 })) }] })
    useAppStore.getState().addTracks([track, other])
    const drawer = createOverlayDrawer()
    const leaderboard = () => vi.mocked(drawOverlay).mock.lastCall?.[5]?.leaderboard
    drawer.draw(ctx, at(0.5), 1920, 1080)
    expect(leaderboard()).toBeUndefined()
    const { settings, setSetting } = useAppStore.getState()
    setSetting('race', { ...settings.race, enabled: true })
    setSetting('overlay', { ...settings.overlay, leaderboard: { ...settings.overlay.leaderboard, enabled: true } })
    drawer.draw(ctx, at(0.5), 1920, 1080)
    expect(leaderboard()?.map((row) => [row.rank, row.name, row.gap])).toEqual([
      [1, 't', 'Tête'],
      [2, 'u', '+2 min 30'],
    ])
    drawer.dispose()
  })

  it('the legend follows the data ribbon while the line is not coloured', () => {
    useAppStore.getState().addTracks([track])
    const drawer = createOverlayDrawer()
    const legend = () => vi.mocked(drawOverlay).mock.lastCall?.[5]?.trackLegend
    drawer.draw(ctx, at(0.5), 1920, 1080)
    expect(legend()).toBeNull()
    const { settings, setSetting } = useAppStore.getState()
    setSetting('trackRibbon', { ...settings.trackRibbon, enabled: true, metric: 'elevation' })
    drawer.draw(ctx, at(0.5), 1920, 1080)
    expect(legend()?.range).toEqual({ min: 1000, max: 1100 })
    drawer.dispose()
  })

  it('adds the ribbon legend as a second one when the line shows another quantity', () => {
    useAppStore.getState().addTracks([track])
    const drawer = createOverlayDrawer()
    const last = () => vi.mocked(drawOverlay).mock.lastCall?.[5]
    const { settings, setSetting } = useAppStore.getState()
    setSetting('trackColorBy', 'elevation')
    setSetting('trackRibbon', { ...settings.trackRibbon, enabled: true, metric: 'elevation' })
    drawer.draw(ctx, at(0.5), 1920, 1080)
    expect(last()?.trackLegend).not.toBeNull()
    expect(last()?.ribbonLegend).toBeNull()
    setSetting('trackRibbon', { ...useAppStore.getState().settings.trackRibbon, metric: 'speed' })
    drawer.draw(ctx, at(0.5), 1920, 1080)
    expect(last()?.ribbonLegend?.label).toBeDefined()
    expect(last()?.ribbonLegend?.label).not.toBe(last()?.trackLegend?.label)
    drawer.dispose()
  })

  it('« Afficher la légende » off hides both legends; the free position goes with them', () => {
    useAppStore.getState().addTracks([track])
    const drawer = createOverlayDrawer()
    const last = () => vi.mocked(drawOverlay).mock.lastCall?.[5]
    const { settings, setSetting } = useAppStore.getState()
    setSetting('trackColorBy', 'elevation')
    setSetting('trackRibbon', { ...settings.trackRibbon, enabled: true, metric: 'speed' })
    setSetting('trackLegendFree', { x: 0.1, y: 0.2 })
    drawer.draw(ctx, at(0.5), 1920, 1080)
    expect(last()?.trackLegend?.free).toEqual({ x: 0.1, y: 0.2 })
    expect(last()?.ribbonLegend?.free).toEqual({ x: 0.1, y: 0.2 })
    setSetting('trackLegendShown', false)
    drawer.draw(ctx, at(0.5), 1920, 1080)
    expect(last()?.trackLegend).toBeNull()
    expect(last()?.ribbonLegend).toBeNull()
    drawer.dispose()
  })

  it('« À la suite »: each stage’s own figures, its card and the dip of its cut', () => {
    const other = buildTrack({ name: 'u', source: 'gpx', segments: [{ points: points.map((p) => ({ ...p, lat: p.lat + 0.01 })) }] })
    useAppStore.getState().addTracks([track, other])
    const { settings, setSetting } = useAppStore.getState()
    setSetting('race', { ...settings.race, sequence: true })
    const drawer = createOverlayDrawer()
    // the cut about halfway (two stages of nearly the same length), at film time 5, held from 4 to 7 (the junction after t)
    const junction = { kind: 'fondu-noir' as const, startS: 4, holdStartS: 5, holdEndS: 6.5, endS: 7 }
    const time = (timeS: number) => ({ timeS, openingS: 0, flightS: 10, totalS: 10, cutsS: [5], junctions: [junction] })
    drawer.draw(ctx, { progress: 0.75, time: time(7.5) }, 1920, 1080)
    const [, frame, , , , extras] = vi.mocked(drawOverlay).mock.lastCall!
    expect(frame.progress).toBeCloseTo(0.5, 3)
    expect(frame.track.name).toBe('t → u')
    expect(extras?.stage).toMatchObject({ name: 'u', index: 1, count: 2, startS: 5 })
    expect(extras?.dip).toBeNull()
    // the dip comes from the clock's junction: covered from the cut to the end of the hold, clear before and after
    drawer.draw(ctx, { progress: 0.5, time: time(5) }, 1920, 1080)
    expect(vi.mocked(drawOverlay).mock.lastCall?.[5]?.dip).toEqual({ color: 'black', alpha: 1 })
    drawer.draw(ctx, { progress: 0.5, time: time(6) }, 1920, 1080)
    expect(vi.mocked(drawOverlay).mock.lastCall?.[5]?.dip).toEqual({ color: 'black', alpha: 1 })
    drawer.draw(ctx, { progress: 0.5, time: time(8) }, 1920, 1080)
    expect(vi.mocked(drawOverlay).mock.lastCall?.[5]?.dip).toBeNull()
    // the film's default junction decides the cards, a cut has no dip
    setSetting('film', { ...useAppStore.getState().settings.film, junctionDefault: { kind: 'coupe', holdS: 0, card: false } })
    drawer.draw(ctx, { progress: 0.5, time: { ...time(5), junctions: [{ ...junction, kind: 'coupe' as const }] } }, 1920, 1080)
    expect(vi.mocked(drawOverlay).mock.lastCall?.[5]).toMatchObject({ dip: null, stage: null })
    drawer.dispose()
  })

  it('is ready once a card picture chosen after it was made is decoded', async () => {
    const drawer = createOverlayDrawer()
    cardPictures.mockClear()
    const { settings, setSetting } = useAppStore.getState()
    setSetting('overlay', { ...settings.overlay, title: { ...settings.overlay.title, image: 'data:image/png;base64,AAAA' } })
    let decoded = () => {}
    picturesDecoded = new Promise((resolve) => (decoded = resolve))
    let ready = false
    const waiting = drawer.ready().then(() => (ready = true))
    expect(cardPictures).toHaveBeenCalledWith('data:image/png;base64,AAAA')
    await Promise.resolve()
    await Promise.resolve()
    expect(ready).toBe(false)
    decoded()
    await waiting
    expect(ready).toBe(true)
    picturesDecoded = Promise.resolve()
    drawer.dispose()
  })

  it('stops following the store once disposed', () => {
    const drawer = createOverlayDrawer()
    drawer.dispose()
    expect(() => useAppStore.getState().addTracks([track])).not.toThrow()
  })
})
