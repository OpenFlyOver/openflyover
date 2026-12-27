// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTrack } from '../import/stats'
import { MAX_BOUNDARIES } from '../osm/boundaries'
import type { BoundaryShape } from '../osm/boundarySearch'
import { DEFAULT_SETTINGS, useAppStore } from '../state/store'
import { BoundaryTab } from './BoundaryTab'
import { lineAt } from './LandmarkMap'

/** what the servers answer: null is a refusal */
const server = vi.hoisted(() => ({ around: null as object | null, named: null as object[] | null }))
vi.mock('../osm/boundarySearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../osm/boundarySearch')>()),
  fetchBoundaries: async () => server.around ?? Promise.reject(new Error('429')),
  searchBoundary: async () => server.named ?? Promise.reject(new Error('429')),
}))

// the file picker of the device refuses
vi.mock('./projectActions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./projectActions')>()),
  pickFiles: async () => Promise.reject(new Error('Sélecteur indisponible')),
}))

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  HTMLCanvasElement.prototype.getContext = () => null
})

const track = buildTrack({ name: 'Sortie', source: 'gpx', segments: [{ points: [{ lon: 1, lat: 41, ele: 0 }, { lon: 1.1, lat: 41.1, ele: 0 }] }] }) // prettier-ignore
const shape = (id: string, name: string, kind: BoundaryShape['kind']): BoundaryShape => ({
  id,
  name,
  kind,
  lines: [
    [
      [1, 41],
      [1.1, 41],
    ],
  ],
})
const ANDORRA = shape('relation/1', 'Andorre', 'country')
const PARK = shape('relation/2', 'Parc', 'parc')
const chosen = () => useAppStore.getState().settings.boundaries

async function mount() {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () => root.render(<BoundaryTab track={track} progress={0} />))
  const offered = () => [...host.querySelectorAll<HTMLButtonElement>('[data-testid="boundary-offered"]')]
  const button = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label)!
  const type = (input: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  return { host, root, offered, button, type }
}

describe('« Limites »', () => {
  beforeEach(() => {
    useAppStore.setState({ tracks: [track], settings: DEFAULT_SETTINGS })
    server.around = { shapes: [ANDORRA, PARK], partial: false }
    server.named = []
  })
  afterEach(() => (document.body.innerHTML = ''))

  it('lists the boundaries around the track; a click puts one in the film, where its name and style are edited, the cross takes it out', async () => {
    const { host, root, offered, button, type } = await mount()
    expect(offered().map((b) => b.textContent)).toEqual(['AndorrePays', 'Parcparc national'])
    await act(async () => offered()[0].click())
    expect(chosen()).toEqual([{ id: 'relation/1', name: 'Andorre', color: '#FFFFFF', dash: 'tirets', lines: ANDORRA.lines }])
    expect(offered()).toHaveLength(1)

    await type(host.querySelector<HTMLInputElement>('[data-testid="boundary-chosen"] input[maxlength]')!, '')
    expect(chosen()[0].name).toBe('')
    await act(async () => host.querySelector<HTMLInputElement>('[data-testid="boundary-chosen"] input[type="checkbox"]')!.click())
    expect(chosen()[0].dash).toBe('plein')
    await act(async () => button('Retirer « limite sans nom »').click())
    expect(chosen()).toEqual([])
    act(() => root.unmount())
  })

  it('refuses one more than the project can hold, and says why', async () => {
    const full = Array.from({ length: MAX_BOUNDARIES }, (_, i) => ({ id: `way/${i}`, name: '', color: '#FFFFFF', dash: 'plein' as const, lines: PARK.lines }))
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, boundaries: full } })
    const { host, root, offered } = await mount()
    await act(async () => offered()[0].click())
    expect(chosen()).toHaveLength(MAX_BOUNDARIES)
    expect(host.textContent).toContain('retirez-en une')
    act(() => root.unmount())
  })

  it('says when OpenStreetMap does not answer, and asks again on « Réessayer »', async () => {
    server.around = null
    const { host, root, offered, button } = await mount()
    expect(host.textContent).toContain('Impossible de charger les limites')
    server.around = { shapes: [PARK], partial: true }
    await act(async () => button('Réessayer').click())
    expect(host.textContent).toContain('n’a répondu qu’en partie')
    expect(offered()).toHaveLength(1)
    act(() => root.unmount())
  })

  it('searches a boundary by its name: found, unknown, or refused', async () => {
    server.around = { shapes: [], partial: false }
    const { host, root, offered, button, type } = await mount()
    await type(host.querySelector<HTMLInputElement>('input[type="search"]')!, 'Andorre')
    await act(async () => button('Chercher').click())
    expect(host.textContent).toContain('Aucune limite de ce nom')
    server.named = [ANDORRA]
    await act(async () => button('Chercher').click())
    expect(offered()).toHaveLength(1)
    server.named = null
    await act(async () => button('Chercher').click())
    expect(host.textContent).toContain('La recherche n’a pas répondu')
    act(() => root.unmount())
  })

  it('« Importer un fichier » says why when the file picker fails', async () => {
    const { host, root, button } = await mount()
    await act(async () => button('Importer un fichier').click())
    expect(host.textContent).toContain('Sélecteur indisponible')
    act(() => root.unmount())
  })
})

describe('lineAt', () => {
  const line = (id: string, y: number) => ({ id, color: '', dashed: false, strong: false, lines: [[[0, y], [100, y]] as [number, number][]] }) // prettier-ignore
  const project = (x: number, y: number) => ({ x, y })
  it('takes the nearest line under the pointer, the first of the list where they run together', () => {
    const lines = [line('country', 0), line('region', 2), line('park', 14)]
    expect(lineAt(lines, project, 50, 2)).toBe('country')
    expect(lineAt(lines, project, 50, 13)).toBe('park')
    expect(lineAt(lines, project, 50, 40)).toBeNull()
  })
})
