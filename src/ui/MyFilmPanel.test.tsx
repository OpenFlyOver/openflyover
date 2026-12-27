// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildTrack } from '../import/stats'
import { getSettingsHistory } from '../project/history'
import { resetAppStore, useAppStore } from '../state/store'
import { applyAutoFilm } from './autoFilm'
import { MyFilmPanel } from './MyFilmPanel'
import { PlaybackBar } from './PlaybackBar'
import { usePreferences } from './preferences'
import { useToastStore } from './toast'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

const rando = () =>
  buildTrack({
    name: 'Rando',
    source: 'gpx',
    activityType: 'cycling',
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

/** the film as the import leaves it: « Standard », then no message on the screen */
beforeEach(() => {
  resetAppStore()
  getSettingsHistory().clear()
  usePreferences.setState({ uiMode: 'debutant' })
  useAppStore.getState().addTracks([rando()])
  applyAutoFilm('resume')
  useToastStore.setState({ toasts: [] })
})
afterEach(() => {
  act(() => root.unmount())
  usePreferences.setState({ uiMode: 'expert' })
  document.body.innerHTML = ''
})

let root: Root
async function mount(ui: React.ReactNode) {
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(ui))
  return host
}
const radio = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((input) => input.closest('label')?.textContent === name)!
const settings = () => useAppStore.getState().settings

describe('MyFilmPanel', () => {
  it('shows the film as it is: its length, its format and its style', async () => {
    const host = await mount(<MyFilmPanel />)
    for (const name of ['Standard 1 min', 'Paysage 16:9', 'Cinéma']) expect(radio(host, name).checked, name).toBe(true)
  })

  it('a length keeps the format chosen beside it, and shows no message', async () => {
    const host = await mount(<MyFilmPanel />)
    await act(async () => radio(host, 'Vertical 9:16').click())
    expect(settings().video.aspect).toBe('9:16')
    await act(async () => radio(host, 'Long 1 min 30').click())
    expect(settings().film.opening.durationS + settings().flyoverDurationS + settings().film.closing.durationS).toBe(90)
    expect(settings().video.aspect).toBe('9:16')
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('a style changes the overlay only', async () => {
    const host = await mount(<MyFilmPanel />)
    const before = settings()
    await act(async () => radio(host, 'Éditorial').click())
    expect(settings().overlay.style).toBe('editorial')
    expect(settings().flyoverDurationS).toBe(before.flyoverDurationS)
    expect(settings().camera).toEqual(before.camera)
  })

  it('« Personnaliser » opens the editor: the « Confirmé » mode', async () => {
    const host = await mount(<MyFilmPanel />)
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Personnaliser')!.click())
    expect(usePreferences.getState().uiMode).toBe('confirme')
  })
})

describe('PlaybackBar', () => {
  it('plays and pauses the film, and tells its length', async () => {
    const host = await mount(<PlaybackBar />)
    expect(host.textContent).toContain('01:00')
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Lancer le film"]')!.click())
    expect(useAppStore.getState().playback.playing).toBe(true)
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Mettre en pause"]')!.click())
    expect(useAppStore.getState().playback.playing).toBe(false)
  })

  it('shows the film time of the playhead, and nothing without a track', async () => {
    const host = await mount(<PlaybackBar />)
    await act(async () => useAppStore.getState().setProgress(0.5, 12.34))
    expect(host.querySelector('strong')!.textContent).toBe('00:12')
    await act(async () => resetAppStore())
    expect(host.querySelector('[data-testid="playback-bar"]')).toBeNull()
  })
})
