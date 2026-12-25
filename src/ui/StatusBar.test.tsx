// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../i18n'
import { setForestStatus } from '../scene/forestStatus'
import { setPerfProbe } from '../scene/perfProbe'
import { setWaterStatus } from '../scene/waterStatus'
import { useRetryStore } from '../state/retry'
import { useAppStore } from '../state/store'
import { AboutDialog } from './AboutDialog'
import { StatusBar } from './StatusBar'

let host: HTMLElement
let root: Root

const bar = () => host.querySelector('footer')!.textContent ?? ''
const stats = (visibleTiles: number, pendingVisibleTiles: number, failedTiles = 0) =>
  useAppStore.getState().setTerrainStats({ visibleTiles, loadedTiles: visibleTiles, pendingTiles: pendingVisibleTiles, failedTiles, pendingVisibleTiles })
/** Changes the stores the bar listens to, then lets the display delay of a load and the performance tick go by. */
async function change(update: () => void, ms = 600) {
  await act(async () => {
    update()
    vi.advanceTimersByTime(ms)
  })
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  setLanguage('fr')
  setPerfProbe({ onFrame: () => () => {}, memory: () => ({ textures: 4, geometries: 3 }) })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(<StatusBar />))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  setPerfProbe(undefined)
  setWaterStatus('idle')
  setForestStatus('idle')
  stats(0, 0)
  vi.useRealTimers()
})

describe('StatusBar', () => {
  it('says what loads in one indicator for the map and one for the other layers', async () => {
    await change(() => {
      stats(10, 10)
      setWaterStatus('loading')
      setForestStatus('queued')
    })
    expect(bar()).toContain('Chargement de la carte… 50')
    expect(bar().match(/Chargement\u202f:/g)).toHaveLength(1)
    expect(bar()).toContain('Chargement\u202f: Eau, Forêts')
  })

  it('says nothing once all is loaded, and keeps the technical figures out of the bar', async () => {
    await change(() => {
      stats(40, 0)
      setWaterStatus('ready')
      setForestStatus('ready')
    }, 1500)
    expect(bar()).not.toMatch(/Chargement|Carte|Eau|Forêts|images de carte|JS|i\/s|textures/)
  })

  it('keeps a failure in words on the bar, loaded or not', async () => {
    await change(() => {
      stats(40, 0, 2)
      setForestStatus('error')
    })
    expect(bar()).toContain('2 images de carte en erreur')
    expect(bar()).toContain('Échec du chargement\u202f: Forêts')
  })

  it('« Réessayer » asks the failed layers again at once', async () => {
    await change(() => setForestStatus('error'), 0)
    const before = useRetryStore.getState().tries
    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Réessayer'))!
    await change(() => retry.click(), 0)
    expect(useRetryStore.getState().tries).toBe(before + 1)
    await change(() => setForestStatus('ready'), 0)
    expect(host.querySelector('button')).toBeNull()
  })

  it('asks again for a failed layer after a growing wait, not while a try is on its way', async () => {
    const tries = () => useRetryStore.getState().tries
    const before = tries()
    // the effects run once the change is drawn: the waits are counted from there
    await change(() => setWaterStatus('error'), 0)
    await change(() => {}, 9_000)
    expect(tries()).toBe(before)
    await change(() => {}, 1_000)
    expect(tries()).toBe(before + 1)
    // the try is on its way: nothing more is asked until it has answered
    await change(() => setWaterStatus('loading'), 0)
    await change(() => {}, 60_000)
    expect(tries()).toBe(before + 1)
    // failed again: the second wait is longer
    await change(() => setWaterStatus('error'), 0)
    await change(() => {}, 29_000)
    expect(tries()).toBe(before + 1)
    await change(() => {}, 1_000)
    expect(tries()).toBe(before + 2)
    await change(() => setWaterStatus('idle'))
  })

  it('never shows the technical figures: they are in « À propos et mises à jour »', async () => {
    await change(() => stats(40, 0), 1500)
    expect(bar()).not.toContain('images de carte')
    expect(host.querySelector('button[aria-label^="Sources et licences"]')).toBeNull()
    await act(async () => root.render(<AboutDialog open onClose={() => {}} />))
    await change(() => {}, 1500)
    expect(document.body.textContent).toContain('Performances')
    expect(document.body.textContent).toContain('40 images de carte')
  })
})
