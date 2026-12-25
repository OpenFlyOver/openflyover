// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Track } from '../core/types'
import { filmSequenceOf } from '../flyover/sequence'
import { buildTrack } from '../import/stats'
import { getSettingsHistory } from '../project/history'
import { markerLook } from '../scene/markerSprite'
import { editFilm } from '../scene/usePacing'
import { withJunctionCard } from '../film/junctions'
import { resetAppStore, useAppStore } from '../state/store'
import { computeTrackElevation } from '../terrain/elevation'
import { TrackList } from './TrackList'
import { removeTrackOrCloseProject } from './projectActions'

vi.mock('../terrain/elevation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../terrain/elevation')>()),
  computeTrackElevation: vi.fn(),
}))
vi.mock('./projectActions', () => ({ chainLoadedTracks: vi.fn(), chooseTracksToImport: vi.fn(), removeTrackOrCloseProject: vi.fn() }))
vi.mock('./StravaImport', () => ({ StravaDialog: () => null }))

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

function drawnTrack(): Track {
  const points = [
    { lon: 6.86, lat: 45.92 },
    { lon: 6.87, lat: 45.93 },
  ]
  return { ...buildTrack({ name: 'Tracé', source: 'gpx', segments: [{ points }] }), color: '#ff5a36' }
}

async function mount(track: Track) {
  useAppStore.getState().replaceTracks([track])
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () => root.render(<TrackList />))
  const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === label)
  return { host, root, button }
}

describe('TrackList, elevation computed from the terrain', () => {
  afterEach(() => {
    useAppStore.getState().replaceTracks([])
    document.body.innerHTML = ''
  })

  it('computes the elevation of a track without one, shows the chip and clears it', async () => {
    const track = drawnTrack()
    const computed: Track = {
      ...track,
      segments: [{ points: track.segments[0].points.map((p) => ({ ...p, ele: 1200 })) }],
      stats: { ...track.stats, minEle: 1200, maxEle: 1200 },
      elevationEstimated: 'all',
    }
    vi.mocked(computeTrackElevation).mockResolvedValueOnce(computed)
    const { host, root, button } = await mount(track)
    expect(host.querySelector('[data-testid="track-badge"]')).toBeNull()
    await act(async () => button('Calculer l’altitude')!.click())
    expect(vi.mocked(computeTrackElevation).mock.calls[0][1].id).toBe(useAppStore.getState().settings.terrainSourceId)
    expect(useAppStore.getState().tracks[0]).toBe(computed)
    expect(host.querySelector('[data-testid="track-badge"]')!.textContent).toBe('altitude calculée')
    expect(button('Calculer l’altitude')).toBeUndefined()

    await act(async () => button('Effacer l’altitude')!.click())
    const cleared = useAppStore.getState().tracks[0]
    expect(cleared.stats.maxEle).toBeUndefined()
    expect(cleared).not.toHaveProperty('elevationEstimated')
    expect(button('Calculer l’altitude')).toBeDefined()
    act(() => root.unmount())
  })

  it('says why when the terrain cannot be reached, and keeps the track', async () => {
    const track = drawnTrack()
    vi.mocked(computeTrackElevation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { host, root, button } = await mount(track)
    await act(async () => button('Calculer l’altitude')!.click())
    expect(useAppStore.getState().tracks[0]).toBe(track)
    expect(host.querySelector('[role="status"]')!.textContent).toContain('Relief injoignable')
    act(() => root.unmount())
  })

  it('offers nothing on a recorded track', async () => {
    const track = drawnTrack()
    const recorded = { ...track, segments: [{ points: track.segments[0].points.map((p) => ({ ...p, ele: 900 })) }] }
    const { button, root } = await mount(recorded)
    expect(button('Calculer l’altitude')).toBeUndefined()
    act(() => root.unmount())
  })
})

describe('TrackList, « Corriger les chiffres »', () => {
  afterEach(() => {
    useAppStore.getState().replaceTracks([])
    document.body.innerHTML = ''
  })

  /** types `text` in the field labelled `label`, as a keystroke would */
  function type(host: HTMLElement, label: string, text: string) {
    const field = [...host.querySelectorAll('label')].find((l) => l.textContent === label)!
    const input = host.querySelector<HTMLInputElement>(`#${CSS.escape(field.htmlFor)}`)!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  it('writes the figures typed, keeps the others empty, shows the chip and goes back to the GPX', async () => {
    const recorded = {
      ...buildTrack({ name: 'Sommet', source: 'gpx', segments: [{ points: drawnTrack().segments[0].points.map((p) => ({ ...p, ele: 1992 })) }] }),
      color: '#ff5a36',
    }
    const { host, root, button } = await mount(recorded)
    const maxEle = [...host.querySelectorAll('label')].find((l) => l.textContent === 'Altitude max (m)')!
    expect(host.querySelector<HTMLInputElement>(`#${CSS.escape(maxEle.htmlFor)}`)!.placeholder).toBe('1992')
    await act(async () => type(host, 'Altitude max (m)', 'abc'))
    expect(button('Appliquer')!.disabled).toBe(true)
    await act(async () => type(host, 'Altitude max (m)', '2001'))
    await act(async () => type(host, 'Durée (h:mm)', '5:30'))
    await act(async () => button('Appliquer')!.click())
    expect(useAppStore.getState().tracks[0].statsOverride).toEqual({ maxEle: 2001, durationS: 19_800 })
    expect(host.querySelector('[data-testid="track-badge"]')!.textContent).toBe('chiffres corrigés')
    await act(async () => button('Revenir aux chiffres du GPX')!.click())
    expect(useAppStore.getState().tracks[0]).not.toHaveProperty('statsOverride')
    expect(host.querySelector('[data-testid="track-badge"]')).toBeNull()
    act(() => root.unmount())
  })
})

describe('TrackList, « Chiffres et outils »', () => {
  afterEach(() => {
    resetAppStore()
    document.body.innerHTML = ''
  })

  it('folds the corrections and the tools of each card with several tracks, not with one', async () => {
    const { host, root } = await mount(drawnTrack())
    expect(host.querySelector('[data-testid="track-actions"]')).toBeNull()
    expect(host.querySelector('[data-testid="track-tools-open"]')).not.toBeNull()
    await act(async () => useAppStore.getState().replaceTracks([drawnTrack(), { ...drawnTrack(), id: 'other', name: 'Autre' }]))
    const heads = [...host.querySelectorAll<HTMLButtonElement>('button[data-testid="track-actions"]')]
    expect(heads.map((head) => head.textContent)).toEqual(['Chiffres et outils · Tracé', 'Chiffres et outils · Autre'])
    expect(heads.map((head) => head.getAttribute('aria-expanded'))).toEqual(['false', 'false'])
    const hidden = () => [...host.querySelectorAll('[data-testid="track-tools-open"]')].map((row) => row.closest('[hidden]') !== null)
    expect(hidden()).toEqual([true, true])
    await act(async () => heads[1].click())
    expect(heads[1].getAttribute('aria-expanded')).toBe('true')
    expect(hidden()).toEqual([true, false])
    act(() => root.unmount())
  })
})

describe('TrackList, ordering the stages « À la suite »', () => {
  /** a short northward track recorded on `day` of July 2026 */
  const day = (name: string, n: number, d: number): Track => ({
    ...buildTrack({
      name,
      source: 'gpx',
      segments: [
        { points: Array.from({ length: n }, (_, i) => ({ lon: 6.86, lat: 45.9 + i * 0.001, ele: 1000, time: Date.UTC(2026, 6, d, 8) + i * 60_000 })) },
      ],
    }),
    color: '#ff5a36',
  })
  const tracks = [day('Jour 2', 5, 2), day('Jour 3', 6, 3), day('Jour 1', 7, 1)]
  const stageNames = () => {
    const { tracks: list, settings } = useAppStore.getState()
    return filmSequenceOf(list, settings.race)!.stages.map((s) => s.track.name)
  }
  const shownNames = (host: HTMLElement) => [...host.querySelectorAll('[data-testid="track-name"]')].map((n) => n.textContent)
  const handle = (host: HTMLElement, name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="Déplacer la trace ${name}"]`)!
  const pointer = (type: string, init: { clientY?: number; pointerType?: string }) =>
    Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientY: init.clientY ?? 0 }), {
      pointerId: 1,
      isPrimary: true,
      pointerType: init.pointerType ?? 'mouse',
    })

  async function mountSequence() {
    resetAppStore()
    useAppStore.getState().replaceTracks(tracks)
    useAppStore.getState().setSetting('race', { ...useAppStore.getState().settings.race, sequence: true })
    getSettingsHistory().clear()
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<TrackList />))
    // one card is 100 px high, the first at the top of the page
    host.querySelectorAll<HTMLElement>('[data-testid="track-card"]').forEach((li, i) => {
      li.getBoundingClientRect = () => ({
        top: i * 100,
        height: 100,
        bottom: i * 100 + 100,
        left: 0,
        right: 300,
        width: 300,
        x: 0,
        y: i * 100,
        toJSON: () => ({}),
      })
    })
    return { host, root }
  }

  afterEach(() => {
    vi.useRealTimers()
    resetAppStore()
    document.body.innerHTML = ''
  })

  it('shows the cards in the order of the stages, with a handle each, only « À la suite »', async () => {
    const { host, root } = await mountSequence()
    expect(host.querySelectorAll('button[aria-label^="Déplacer la trace"]')).toHaveLength(3)
    await act(async () =>
      useAppStore.getState().setSetting('race', { ...useAppStore.getState().settings.race, order: [tracks[2].id, tracks[0].id, tracks[1].id] }),
    )
    expect(shownNames(host)).toEqual(['Jour 1', 'Jour 2', 'Jour 3'])
    await act(async () => useAppStore.getState().setSetting('race', { ...useAppStore.getState().settings.race, sequence: false }))
    expect(shownNames(host)).toEqual(['Jour 2', 'Jour 3', 'Jour 1'])
    expect(host.querySelector('button[aria-label^="Déplacer la trace"]')).toBeNull()
    act(() => root.unmount())
  })

  it('Alt + ↓ / ↑ moves a stage one place, says so, and keeps the focus on its handle', async () => {
    const { host, root } = await mountSequence()
    const first = handle(host, 'Jour 2')
    first.focus()
    await act(async () => void first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true })))
    expect(stageNames()).toEqual(['Jour 3', 'Jour 2', 'Jour 1'])
    expect(shownNames(host)).toEqual(['Jour 3', 'Jour 2', 'Jour 1'])
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Trace « Jour 2 » déplacée en position 2 sur 3')
    expect(document.activeElement).toBe(handle(host, 'Jour 2'))
    await act(
      async () => void handle(host, 'Jour 2').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true })),
    )
    expect(stageNames()).toEqual(['Jour 2', 'Jour 3', 'Jour 1'])
    // a plain arrow does nothing, and the first stage cannot go up
    await act(
      async () => void handle(host, 'Jour 2').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true })),
    )
    await act(async () => void handle(host, 'Jour 2').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })))
    expect(stageNames()).toEqual(['Jour 2', 'Jour 3', 'Jour 1'])
    act(() => root.unmount())
  })

  it('« Ordonner par date » sorts the stages by departure, once (then it is disabled), in one undo step', async () => {
    const { host, root } = await mountSequence()
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Ordonner par date')!
    expect(button.disabled).toBe(false)
    await act(async () => button.click())
    expect(shownNames(host)).toEqual(['Jour 1', 'Jour 2', 'Jour 3'])
    expect(stageNames()).toEqual(['Jour 1', 'Jour 2', 'Jour 3'])
    expect(button.disabled).toBe(true)
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Étapes ordonnées par date de départ')
    await act(async () => getSettingsHistory().undo())
    expect(shownNames(host)).toEqual(['Jour 2', 'Jour 3', 'Jour 1'])
    expect(getSettingsHistory().getState().canUndo).toBe(false)
    act(() => root.unmount())
  })

  it('the activity of a stage gives its figure, the figure shared until then staying on the others', async () => {
    const { host, root } = await mountSequence()
    useAppStore.getState().setSetting('marker', { ...useAppStore.getState().settings.marker, kind: 'figurine', figure: 'cycliste' })
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="track-activity"] button')!.click())
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === 'Nageur')!.click())
    const { tracks: list, settings } = useAppStore.getState()
    expect(settings.marker).toMatchObject({ kind: 'figurine', figure: 'auto' })
    expect(list.map((track) => markerLook(settings.marker, track, true).figure)).toEqual(['nageur', 'cycliste', 'cycliste'])
    act(() => root.unmount())
  })

  it('the ▲ button still moves a stage up', async () => {
    const { host, root } = await mountSequence()
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Monter la trace Jour 1 d’une étape"]')!.click())
    expect(stageNames()).toEqual(['Jour 2', 'Jour 1', 'Jour 3'])
    act(() => root.unmount())
  })

  it('a mouse drag by the handle shows where the card lands and drops it there', async () => {
    const { host, root } = await mountSequence()
    const grip = handle(host, 'Jour 2')
    await act(async () => void grip.dispatchEvent(pointer('pointerdown', { clientY: 50 })))
    // under the slop: nothing lifted yet
    await act(async () => void grip.dispatchEvent(pointer('pointermove', { clientY: 52 })))
    expect(host.querySelector('[data-testid="track-card"][data-lifted]')).toBeNull()
    // past the centre of the 2nd card (150) and the 3rd (250): last place
    await act(async () => void grip.dispatchEvent(pointer('pointermove', { clientY: 260 })))
    expect(host.querySelector('[data-testid="track-card"][data-lifted]')!.textContent).toContain('Jour 2')
    expect(host.querySelector('[data-testid="track-card"][data-drop="after"]')!.textContent).toContain('Jour 1')
    await act(async () => void grip.dispatchEvent(pointer('pointerup', { clientY: 260 })))
    expect(stageNames()).toEqual(['Jour 3', 'Jour 1', 'Jour 2'])
    expect(host.querySelector('[data-testid="track-card"][data-lifted]')).toBeNull()
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Trace « Jour 2 » déplacée en position 3 sur 3')
    act(() => root.unmount())
  })

  it('Escape drops a lifted card where it was', async () => {
    const { host, root } = await mountSequence()
    const grip = handle(host, 'Jour 2')
    await act(async () => void grip.dispatchEvent(pointer('pointerdown', { clientY: 50 })))
    await act(async () => void grip.dispatchEvent(pointer('pointermove', { clientY: 260 })))
    expect(host.querySelector('[data-testid="track-card"][data-lifted]')).not.toBeNull()
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(host.querySelector('[data-testid="track-card"][data-lifted]')).toBeNull()
    await act(async () => void grip.dispatchEvent(pointer('pointerup', { clientY: 260 })))
    expect(stageNames()).toEqual(['Jour 2', 'Jour 3', 'Jour 1'])
    act(() => root.unmount())
  })

  it('touch: the card lifts after a 350 ms press, a slide before that does not lift it', async () => {
    vi.useFakeTimers()
    const { host, root } = await mountSequence()
    const grip = handle(host, 'Jour 2')
    // a slide: the panel scrolls, nothing is lifted
    await act(async () => void grip.dispatchEvent(pointer('pointerdown', { clientY: 50, pointerType: 'touch' })))
    await act(async () => void grip.dispatchEvent(pointer('pointermove', { clientY: 80, pointerType: 'touch' })))
    await act(async () => void vi.advanceTimersByTime(400))
    expect(host.querySelector('[data-testid="track-card"][data-lifted]')).toBeNull()
    await act(async () => void grip.dispatchEvent(pointer('pointerup', { clientY: 80, pointerType: 'touch' })))
    expect(stageNames()).toEqual(['Jour 2', 'Jour 3', 'Jour 1'])
    // a press held: lifted, then moved
    await act(async () => void grip.dispatchEvent(pointer('pointerdown', { clientY: 50, pointerType: 'touch' })))
    await act(async () => void vi.advanceTimersByTime(349))
    expect(host.querySelector('[data-testid="track-card"][data-lifted]')).toBeNull()
    await act(async () => void vi.advanceTimersByTime(2))
    expect(host.querySelector('[data-testid="track-card"][data-lifted]')).not.toBeNull()
    await act(async () => void grip.dispatchEvent(pointer('pointermove', { clientY: 160, pointerType: 'touch' })))
    await act(async () => void grip.dispatchEvent(pointer('pointerup', { clientY: 160, pointerType: 'touch' })))
    expect(stageNames()).toEqual(['Jour 3', 'Jour 2', 'Jour 1'])
    act(() => root.unmount())
  })
})

describe('TrackList, « Plusieurs traces »', () => {
  afterEach(() => {
    resetAppStore()
    document.body.innerHTML = ''
  })

  it('is a radio group of four modes, and « À la suite » shows the stage card switch', async () => {
    resetAppStore()
    useAppStore.getState().replaceTracks([drawnTrack(), { ...drawnTrack(), id: 'other', name: 'Autre' }])
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<TrackList />))
    const group = host.querySelector('[role="radiogroup"][aria-labelledby]')!
    expect(group.getAttribute('aria-describedby')).toBeTruthy()
    const radios = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    expect(radios.map((r) => [r.labels?.[0]?.textContent, r.checked])).toEqual([
      ['La première', true],
      ['À la suite', false],
      ['En parallèle', false],
      ['Bilan', false],
    ])
    expect(host.querySelector('input[role="switch"]')).toBeNull()
    await act(async () => radios[1].click())
    expect(useAppStore.getState().settings.race.sequence).toBe(true)
    const card = host.querySelector<HTMLInputElement>('input[role="switch"]')!
    expect(card.labels?.[0]?.textContent).toBe('Une carte au début de chaque étape')
    const before = card.checked
    await act(async () => card.click())
    expect(host.querySelector<HTMLInputElement>('input[role="switch"]')!.checked).toBe(!before)
    // the hint under the modes explains the mode chosen, it does not repeat its name
    expect(host.querySelector(`#${CSS.escape(group.getAttribute('aria-describedby')!)}`)?.textContent).toContain('l’une après l’autre')
    act(() => root.unmount())
  })

  it('« Bilan » sets the sequence with its flag, says how many regions, and leaves the stages in the order of the dates', async () => {
    resetAppStore()
    const outing = (id: string, name: string, lon: number, startTime: number | undefined) => ({
      ...drawnTrack(),
      id,
      name,
      bounds: { west: lon, east: lon + 0.01, south: 45, north: 45.01 },
      stats: { ...drawnTrack().stats, startTime },
    })
    useAppStore
      .getState()
      .replaceTracks([outing('b', 'Juin', 6, Date.UTC(2026, 5, 1)), outing('a', 'Mars', 6.02, Date.UTC(2026, 2, 1)), outing('c', 'Sans date', 12, undefined)])
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<TrackList />))
    const radios = [...host.querySelectorAll<HTMLInputElement>('[role="radiogroup"][aria-labelledby] input[type="radio"]')]
    await act(async () => radios[3].click())
    expect(useAppStore.getState().settings.race).toMatchObject({ enabled: false, sequence: true, bilan: true })
    expect(host.textContent).toContain('2 régions')
    // the cards, the dates' order, no handle to move a track
    expect([...host.querySelectorAll('[data-testid="track-name"]')].map((n) => n.textContent)).toEqual(['Mars', 'Juin', 'Sans date'])
    expect(host.querySelector('[data-handle]')).toBeNull()
    expect(host.querySelector<HTMLInputElement>('input[role="switch"]')?.labels?.[0]?.textContent).toBe('Une carte au début de chaque région')
    // back to « À la suite »: the flag is gone, the handles are back
    await act(async () => radios[1].click())
    expect(useAppStore.getState().settings.race.bilan).toBeUndefined()
    expect(host.querySelector('[data-handle]')).not.toBeNull()
    act(() => root.unmount())
  })

  it('« À la suite »: the three choices of the transitions, passage, night and the high view of the stage', async () => {
    resetAppStore()
    useAppStore.getState().replaceTracks([drawnTrack(), { ...drawnTrack(), id: 'other', name: 'Autre' }])
    useAppStore.getState().setSetting('race', { ...useAppStore.getState().settings.race, sequence: true })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<TrackList />))
    const box = (label: string) =>
      [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((i) => i.closest('label')?.textContent === label)!
    expect(box('Passer la nuit').checked).toBe(true)
    expect(box('Revoir l’étape finie').checked).toBe(false)
    await act(async () => box('Revoir l’étape finie').click())
    await act(async () => box('Passer la nuit').click())
    expect(useAppStore.getState().settings.film.junctionDefault).toMatchObject({ kind: 'fondu-noir', night: false, recap: true })
    // the passage offers the cut and the fades, the night is a choice of its own
    expect(host.textContent).toContain('Passage')
    act(() => root.unmount())
  })

  it('« À la suite »: the common card is set here, and the cards set on their own are counted and brought back', async () => {
    resetAppStore()
    useAppStore.getState().replaceTracks([drawnTrack(), { ...drawnTrack(), id: 'other', name: 'Autre' }])
    useAppStore.getState().setSetting('race', { ...useAppStore.getState().settings.race, sequence: true })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<TrackList />))
    // the content of the common card: « Mon texte » writes the common card's text
    const custom = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.labels?.[0]?.textContent === 'Mon texte')!
    await act(async () => custom.click())
    expect(useAppStore.getState().settings.film.junctionDefault?.cardSettings).toMatchObject({ text: '{name}' })
    expect(host.textContent).not.toContain('ont leur propre réglage')
    const first = useAppStore.getState().settings.race.order?.[0] ?? useAppStore.getState().tracks[0].id
    await act(async () => editFilm((f) => ({ film: withJunctionCard(f, first, { size: 2 }) })))
    expect(host.textContent).toContain('1 carte a son propre réglage.')
    const reset = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Remettre toutes les cartes au réglage commun')!
    await act(async () => reset.click())
    expect(host.textContent).not.toContain('a son propre réglage')
    // the opening title shown: the first stage starts with it, and the panel says so
    expect(host.textContent).not.toContain('commence par le titre d’ouverture')
    const overlay = useAppStore.getState().settings.overlay
    await act(async () => useAppStore.getState().setSetting('overlay', { ...overlay, title: { ...overlay.title, enabled: true } }))
    expect(host.textContent).toContain('La 1re étape commence par le titre d’ouverture')
    act(() => root.unmount())
  })
})

describe('TrackList, the ✕ of a card', () => {
  afterEach(() => {
    useAppStore.getState().replaceTracks([])
    document.body.innerHTML = ''
  })

  it('removes through the project action, with the means to ask « Fermer sans enregistrer ? » in place', async () => {
    const track = drawnTrack()
    const { host, root } = await mount(track)
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label^="Supprimer"]')!.click())
    expect(removeTrackOrCloseProject).toHaveBeenCalledWith(track.id, expect.any(Function))

    const ask = vi.mocked(removeTrackOrCloseProject).mock.calls[0][1]
    let answer: Promise<string> | undefined
    await act(async () => void (answer = ask()))
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('Fermer sans enregistrer')
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Fermer sans enregistrer')!.click())
    await expect(answer).resolves.toBe('close')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    act(() => root.unmount())
  })
})
