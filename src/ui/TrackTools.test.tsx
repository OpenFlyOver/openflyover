// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Track, TrackPoint } from '../core/types'
import { DEFAULT_FILM } from '../film/model'
import { buildTrack } from '../import/stats'
import { filmClockFor } from '../film/clock'
import { getFilmSource } from '../scene/usePacing'
import { getSettingsHistory } from '../project/history'
import { resetAppStore, useAppStore } from '../state/store'
import { TrackToolsButton } from './TrackTools'
import { useToastStore } from './toast'

const saved = vi.hoisted(() => ({ blobs: [] as Blob[], names: [] as string[] }))
vi.mock('../platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../platform')>()),
  getPlatform: () => ({
    saveDocument: async (produce: () => Promise<Blob>, options: { fileName: string }) => {
      saved.blobs.push(await produce())
      saved.names.push(options.fileName)
      return { saved: true, fileName: options.fileName }
    },
  }),
}))

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  HTMLCanvasElement.prototype.getContext = () => null
})

const T0 = Date.UTC(2026, 6, 12, 8, 0, 0)

function walk(timed: boolean): Track {
  const points: TrackPoint[] = Array.from({ length: 40 }, (_, i) => ({
    lon: 6,
    lat: 45 + i * 0.0001,
    ele: 1000 + i,
    ...(timed ? { time: T0 + i * 10_000 } : {}),
  }))
  return { ...buildTrack({ name: 'Sortie', source: 'gpx', segments: [{ points }] }), color: '#ff5a36' }
}

/** The card's button, the window it opens (a portal: searched in the whole page) and what is in it. */
async function mount(track: Track) {
  useAppStore.getState().replaceTracks([track])
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  // like the track list: the card shows the track now in the store
  const render = () => root.render(<TrackToolsButton track={useAppStore.getState().tracks[0]} busy={false} />)
  await act(async () => render())
  const unsubscribe = useAppStore.subscribe(() => act(() => render()))
  const page = document.body
  const open = () => act(async () => host.querySelector<HTMLButtonElement>('[data-testid="track-tools-open"]')!.click())
  const tool = (id: string) => page.querySelector<HTMLButtonElement>(`[data-testid="track-tool-${id}"]`)!
  const pick = (id: string) => act(async () => tool(id).click())
  const button = (label: string) => [...page.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!
  return { host, root, page, open, tool, pick, button, stop: () => (unsubscribe(), act(() => root.unmount())) }
}

describe('TrackTools', () => {
  afterEach(() => {
    resetAppStore()
    useToastStore.setState({ toasts: [] })
    document.body.innerHTML = ''
    saved.blobs.length = 0
    saved.names.length = 0
  })

  it('is one line in the track card; the tools are in the window it opens', async () => {
    const { host, page, open, tool, stop } = await mount(walk(true))
    expect(host.textContent).toBe('Outils de la trace…')
    expect(page.querySelector('[data-testid="track-tools-window"]')).toBeNull()
    await open()
    expect(page.querySelector('[data-testid="track-tools-window"]')).not.toBeNull()
    expect(page.querySelector('[data-testid="track-tools-preview"] [data-testid="track-preview"]')).not.toBeNull()
    for (const id of ['trim', 'cut', 'spikes', 'pauses', 'simplify', 'reverse', 'shift', 'altitude', 'split']) expect(tool(id), id).not.toBeNull()
    stop()
  })

  it('greys the tools that need times on a track without any, and says why', async () => {
    const { page, open, tool, stop } = await mount(walk(false))
    await open()
    expect(tool('pauses').disabled).toBe(true)
    expect(tool('shift').disabled).toBe(true)
    expect(tool('trim').disabled).toBe(false)
    expect(page.textContent).toContain('Cette trace n’a pas d’heure')
    stop()
  })

  it('shows each tool in turn with its preview and the figures before and after', async () => {
    const { page, open, pick, stop } = await mount(walk(true))
    await open()
    for (const id of ['trim', 'cut', 'spikes', 'pauses', 'simplify', 'reverse', 'shift', 'altitude', 'split']) {
      await pick(id)
      expect(page.querySelector(`[data-testid="track-tool-dialog"][data-tool="${id}"]`), id).not.toBeNull()
      expect(page.querySelectorAll('[data-testid="track-preview"]'), id).toHaveLength(1)
      expect(page.querySelector('[data-testid="track-tool-figures"]')!.textContent, id).toContain('Distance')
    }
    stop()
  })

  it('applies a reverse in one step with « Annuler » in the message and in the window, and undoes it', async () => {
    const track = walk(true)
    const { page, open, pick, button, stop } = await mount(track)
    await open()
    await pick('reverse')
    expect([...page.querySelectorAll('[data-testid="track-preview-result"]')].map((line) => line.getAttribute('stroke'))).toEqual([track.color])
    await act(async () => button('Appliquer').click())
    const reversed = useAppStore.getState().tracks[0]
    expect(reversed.id).toBe(track.id)
    expect(reversed.segments[0].points[0].lat).toBe(track.segments[0].points[39].lat)
    expect(reversed.segments[0].points[0].time).toBe(T0)
    const [toast] = useToastStore.getState().toasts
    expect(toast.text).toContain('Inverser le sens')
    expect(toast.action?.label).toBe('Annuler')
    // the page's messages are under the window: the window offers « Annuler » itself
    const inWindow = page.querySelector('[data-testid="track-tools-applied"]')!
    expect(inWindow.textContent).toContain('Inverser le sens')
    await act(async () => [...inWindow.querySelectorAll('button')].find((b) => b.textContent === 'Annuler')!.click())
    expect(useAppStore.getState().tracks[0].segments).toBe(track.segments)
    expect(page.querySelector('[data-testid="track-tools-applied"]')).toBeNull()
    stop()
  })

  it('moves what the film anchors along the track with the reversal, undoes it with the track, and survives a recolouring', async () => {
    const track = walk(true)
    const length = track.stats.distanceM
    const film = { ...DEFAULT_FILM, autoStops: false, cameraKeys: [{ id: 'key-1', atM: 100, distance: 1, pitchDeg: 30, headingOffsetDeg: 0 }] }
    const { open, pick, button, page, stop } = await mount(track)
    useAppStore.getState().setSetting('film', film)
    await open()
    await pick('reverse')
    await act(async () => button('Appliquer').click())
    expect(useAppStore.getState().settings.film.cameraKeys[0].atM).toBeCloseTo(length - 100, 3)
    useAppStore.getState().setTrackColor(track.id, '#123456')
    const inWindow = page.querySelector('[data-testid="track-tools-applied"]')!
    await act(async () => [...inWindow.querySelectorAll('button')].find((b) => b.textContent === 'Annuler')!.click())
    const restored = useAppStore.getState().tracks[0]
    expect(restored.segments).toBe(track.segments)
    expect(restored.color).toBe('#123456')
    expect(useAppStore.getState().settings.film).toBe(film)
    stop()
  })

  it('says how many figures typed by hand will go, and clears them', async () => {
    const track = { ...walk(true), statsOverride: { distanceM: 1234, maxEle: 2001 } }
    const { open, pick, button, page, stop } = await mount(track)
    await open()
    await pick('simplify')
    expect(page.textContent).toContain('1 chiffre corrigé à la main ne correspondra plus')
    await act(async () => button('Appliquer').click())
    expect(useAppStore.getState().tracks[0].statsOverride).toEqual({ maxEle: 2001 })
    stop()
  })

  it('a tool that changes nothing says so and cannot be applied', async () => {
    const track = walk(true)
    const { page, open, pick, button, stop } = await mount(track)
    await open()
    await pick('spikes')
    expect(page.textContent).toContain('Rien à modifier avec ces réglages.')
    expect(button('Appliquer').hasAttribute('disabled')).toBe(true)
    expect(useAppStore.getState().tracks[0]).toBe(track)
    expect(useToastStore.getState().toasts).toEqual([])
    await act(async () => button('Fermer').click())
    expect(page.querySelector('[data-testid="track-tools-window"]')).toBeNull()
    stop()
  })

  it('simplifies a straight track and shows the points before → after, then keeps working on the new track', async () => {
    const { page, open, pick, button, stop } = await mount(walk(true))
    await open()
    await pick('simplify')
    expect(page.querySelector('[data-testid="track-tool-figures"]')!.textContent).toContain('40 → 2')
    await act(async () => button('Appliquer').click())
    expect(useAppStore.getState().tracks[0].segments[0].points).toHaveLength(2)
    // the tool starts again from the new track: nothing more to simplify
    expect(page.textContent).toContain('Rien à modifier avec ces réglages.')
    stop()
  })

  it('splits a track of two days into two stages, « Annuler » or Ctrl+Z puts it back', async () => {
    // two days of walking, the watch off for the night, 100 m further in the morning
    const points = [0, 1].flatMap((day) =>
      Array.from({ length: 40 }, (_, i) => ({ lon: 6, lat: 45 + day * 0.0048 + i * 0.0001, ele: 1000 + i, time: T0 + day * 86_400_000 + i * 60_000 })),
    )
    const track: Track = { ...buildTrack({ name: 'Raid', source: 'gpx', segments: [{ points }], activityType: 'hiking' }), color: '#FF5A36' }
    const lengthM = track.stats.distanceM
    const { open, pick, button, page, stop } = await mount(track)
    const text = { id: 'text-1', text: 'Col', startS: 30, durationS: 3, anchor: 'center' as const, size: 1 }
    const film = {
      ...DEFAULT_FILM,
      stops: [{ id: 'stop-1', atM: 700, durationS: 4, camera: 'orbite' as const }],
      texts: [text],
      stageDurations: { [track.id]: 60 },
    }
    useAppStore.getState().setSetting('film', film)
    const before = filmClockFor(getFilmSource()).progressAtTime(30) * lengthM

    await open()
    await pick('split')
    expect(page.querySelector('[data-testid="stage-list"]')!.textContent).toContain('Raid · 13 juillet')
    const drawn = [...page.querySelectorAll('[data-testid="track-preview-result"]')].map((line) => line.getAttribute('stroke'))
    await act(async () => button('Appliquer').click())
    const { tracks, settings } = useAppStore.getState()
    expect(page.querySelector('[data-testid="track-tools-window"]')).toBeNull()
    expect(tracks.map((other) => other.name)).toEqual(['Raid · 12 juillet', 'Raid · 13 juillet'])
    expect(settings.race.sequence).toBe(true)
    // the preview had each stage in the colour it gets
    expect(drawn).toEqual(tracks.map((other) => other.color))
    expect(new Set(drawn).size).toBe(2)
    // the step of the night is the only distance gone
    const nightM = lengthM - tracks[0].stats.distanceM - tracks[1].stats.distanceM
    expect(nightM).toBeCloseTo(100, 0)
    expect(settings.film.stops[0].atM).toBeCloseTo(700 - nightM, 3)
    expect(Object.values(settings.film.stageDurations!)).toEqual([30, 30])
    // the text shows at the same place of the route, later by the transition
    expect(filmClockFor(getFilmSource()).progressAtTime(settings.film.texts[0].startS) * (lengthM - nightM)).toBeCloseTo(
      before > tracks[0].stats.distanceM ? before - nightM : before,
      -1,
    )

    const undoKey = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true }))
    // a setting changed since comes first
    useAppStore.getState().setSetting('exaggeration', 2)
    undoKey()
    expect(useAppStore.getState().tracks).toHaveLength(2)
    getSettingsHistory().undo()
    undoKey()
    expect(useAppStore.getState().tracks).toEqual([track])
    expect(useAppStore.getState().settings.film).toBe(film)
    expect(useAppStore.getState().settings.race.sequence).toBeUndefined()
    stop()
  })

  it('splits by hand where the slider or the profile says, a cut taken back with its button', async () => {
    const { open, pick, button, page, stop } = await mount(walk(false))
    await open()
    await pick('split')
    expect(button('Appliquer').hasAttribute('disabled')).toBe(true)
    await act(async () => button('Couper ici').click())
    expect(page.querySelectorAll('[data-testid="stage-list"] li')).toHaveLength(2)
    expect(button('Couper ici').hasAttribute('disabled')).toBe(true)
    await act(async () => page.querySelector<HTMLButtonElement>('[aria-label="Retirer la coupe avant l’étape 2"]')!.click())
    expect(page.querySelector('[data-testid="stage-list"]')).toBeNull()
    stop()
  })

  it('exports the track as a GPX file named after it', async () => {
    const { open, tool, stop } = await mount(walk(true))
    await open()
    await act(async () => tool('gpx').click())
    expect(saved.names).toEqual(['Sortie.gpx'])
    expect(await saved.blobs[0].text()).toContain('<gpx version="1.1"')
    expect(useToastStore.getState().toasts[0].text).toContain('Sortie.gpx')
    stop()
  })
})
