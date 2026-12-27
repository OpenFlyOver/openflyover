// @vitest-environment jsdom
import { Profiler, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { useExportStore } from '../export/store'
import { buildTrack } from '../import/stats'
import { END_CARD_ID, TITLE_CARD_ID } from '../film/cards'
import { filmClockFor } from '../film/clock'
import { DEFAULT_DAY_CARDS, DEFAULT_FILM } from '../film/model'
import { addCameraKey, addMarkerKey, addParamKey, addText, removeFilmItem, updateMarkerKey } from '../film/timeline'
import { filmSequenceOf } from '../flyover/sequence'
import { useLandmarkStore } from '../osm/store'
import { getSettingsHistory } from '../project/history'
import { DEFAULT_OVERLAY } from '../overlay/settings'
import { useOpeningStore } from '../scene/openingStore'
import { addMarkerKeyHere, addParamKeyHere, getFilmSource } from '../scene/usePacing'
import { DEFAULT_SETTINGS, useAppStore } from '../state/store'
import { FilmInspector } from './FilmInspector'
import { OverlayPanel } from './OverlayPanel'
import { setPreferences } from './preferences'
import { Timeline } from './Timeline'
import { useToastStore } from './toast'

// Timeline calls `useFilmSource` once per render of its own: counting the calls counts its renders
const renders = vi.hoisted(() => ({ timeline: 0 }))
vi.mock('../scene/usePacing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scene/usePacing')>()
  return {
    ...actual,
    useFilmSource: () => {
      renders.timeline++
      return actual.useFilmSource()
    },
  }
})

// a photo is not decoded here (no canvas): each test says what reading one gives
const photo = vi.hoisted(() => ({ exif: {} as { lon?: number; lat?: number } }))
vi.mock('../film/video', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../film/video')>()),
  readMedia: async (_file: Blob, name?: string) => ({
    asset: { data: 'data:image/jpeg;base64,AA==', thumb: 'data:image/jpeg;base64,AA==', name },
    exif: photo.exif,
  }),
}))

/** The opening title and the closing card switched on (they are off by default). */
const TITLES = { title: { ...DEFAULT_OVERLAY.title, enabled: true }, end: { ...DEFAULT_OVERLAY.end, enabled: true, ending: 'carte' as const } }

describe('Timeline', () => {
  it('does not render again when the export moves the playhead, and follows it again afterwards', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    let commits = 0
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () =>
      root.render(
        <Profiler id="timeline" onRender={() => commits++}>
          <Timeline />
        </Profiler>,
      ),
    )
    const time = () => host.querySelector('[data-testid="timeline-time"]')?.textContent
    const start = time()
    expect(start).toMatch(/^\d\d:\d\d,\d$/)

    await act(async () => useExportStore.setState({ phase: 'rendering' }))
    const before = commits
    for (const p of [0.2, 0.4, 0.6]) await act(async () => useAppStore.getState().setProgress(p))
    expect(commits).toBe(before)
    expect(time()).toBe(start)

    await act(async () => useExportStore.setState({ phase: 'done' }))
    expect(time()).not.toBe(start)
    act(() => root.unmount())
  })

  it('does not render again at each frame of the playback: only the playhead and the readouts follow it', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline />))
    await act(async () => useAppStore.getState().setPlaying(true))
    const playhead = () => host.querySelector<HTMLElement>('[data-testid="timeline-playhead"]')?.style.left
    const time = () => host.querySelector('[data-testid="timeline-time"]')?.textContent
    const [left, shown] = [playhead(), time()]
    const before = renders.timeline
    for (let i = 1; i <= 20; i++) await act(async () => useAppStore.getState().setProgress(i / 40))
    expect(renders.timeline).toBe(before)
    expect(playhead()).not.toBe(left)
    expect(time()).not.toBe(shown)
    act(() => root.unmount())
  })

  it('on a phone upright: the lanes with something on them, marked by an icon over their left end; three named buttons', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline centred />))
    // the empty lanes are not drawn: only « Plans » here, an icon over it, its name kept on the lane for a screen reader
    expect(host.querySelectorAll('[data-testid="timeline-lane-names"] svg')).toHaveLength(1)
    expect(host.querySelector('[data-lane-id="shots"]')!.getAttribute('aria-label')).toBe('Plans')
    const hidden = (lane: string) => host.querySelector(`[data-lane-id="${lane}"]`)!.classList.contains('hidden')
    expect(['param:speed', 'texts', 'media', 'music'].map(hidden)).toEqual([true, true, true, true])
    // the row of the bar: three named buttons, nothing to scroll
    const tools = Array.from(host.querySelectorAll('[data-testid="timeline-tools"] button')).map((b) => b.textContent || b.getAttribute('aria-label'))
    expect(tools).toEqual(['Images clés', 'Ajouter', 'Options du film'])
    // the column of the headers stays hidden, the lanes keep the width
    expect(host.querySelector('[data-testid="timeline-heads"]')!.className).toContain('hidden')
    // and a timeline that is not centred has the column and every lane, not the floating icons
    await act(async () => root.render(<Timeline />))
    expect(host.querySelector('[data-testid="timeline-lane-names"]')).toBeNull()
    // the empty lanes are thin strips with their name and their « + », not hidden
    expect(hidden('texts')).toBe(false)
    expect(host.querySelector('[data-lane-id="texts"]')!.className).toContain('h-4')
    act(() => root.unmount())
  })

  it('has a « + » on the header of each lane that adds at the playhead, and a lane with nothing on it is a strip until it holds something', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })], settings: DEFAULT_SETTINGS })
    useExportStore.setState({ phase: 'idle' })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline />))
    // the bar keeps the playback and the view tools: nothing that adds
    const bar = Array.from(host.querySelectorAll('[data-testid="timeline-bar"] button')).map((b) => b.getAttribute('aria-label'))
    expect(bar.filter((name) => /^Ajouter|^Accélérer/.test(name ?? ''))).toEqual([])
    // each lane that takes an item has its « + » (the others, none); the stops one is on « Plans »
    // (the first head is the ruler's)
    const heads = Array.from(host.querySelectorAll('[data-testid="timeline-heads"] [data-testid="timeline-head"]')).slice(1)
    const plus = (head: Element) =>
      Array.from(head.querySelectorAll('button'))
        .map((b) => b.getAttribute('aria-label'))
        .find((name) => /^Ajouter|^Accélérer/.test(name ?? '') && !/image clé|clé/.test(name ?? ''))
    expect(heads.map((h) => [h.textContent, plus(h)])).toEqual([
      ['Plans', 'Ajouter un arrêt à la position du marqueur'],
      ['Vitesse', 'Accélérer ou ralentir une portion à partir du marqueur'],
      ['Textes', 'Ajouter un texte à la tête de lecture'],
      ['Médias', 'Ajouter des photos ou des vidéos à la tête de lecture'],
      ['Musique', 'Ajouter une musique…'],
    ])
    // empty: a strip with its name and its « + », no fold nor lock button; it takes its height with its first item
    const lane = () => host.querySelector<HTMLElement>('[data-lane-id="texts"]')!
    const textsHead = () => heads[2]
    expect(lane().className).toContain('h-4')
    expect(textsHead().querySelectorAll('button')).toHaveLength(1)
    await act(async () => textsHead().querySelector<HTMLElement>('button')!.click())
    expect(useAppStore.getState().settings.film.texts).toHaveLength(1)
    expect(lane().className).toContain('h-7')
    expect(textsHead().querySelectorAll('button').length).toBeGreaterThan(1)
    act(() => root.unmount())
  })

  it('lists every highlight in the stops menu: the ones with a stop are ticked and select it, the others add one', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    const track = buildTrack({ name: 'Sortie', source: 'gpx', segments })
    const place = (id: string, name: string, share: number) => ({
      id,
      kind: 'pass' as const,
      name,
      lon: 6.81,
      lat: 45.9,
      distanceM: 0,
      alongM: track.stats.distanceM * share,
      priority: 1,
      text: name,
    })
    useAppStore.setState({ tracks: [track], filmSelection: null })
    await act(async () => useAppStore.getState().setSetting('film', { ...DEFAULT_FILM, autoStops: false }))
    await act(async () => useLandmarkStore.setState({ landmarks: { [track.id]: [place('node/1', 'Col A', 0.3), place('node/2', 'Col B', 0.7)] } }))
    useExportStore.setState({ phase: 'idle' })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline />))
    const items = () => Array.from(document.querySelectorAll<HTMLElement>('[role^="menuitem"]'))
    const open = () => act(async () => host.querySelector<HTMLElement>('button[aria-label="Ajouter un arrêt à la position du marqueur"]')!.click())
    const film = () => useAppStore.getState().settings.film
    await open()
    expect(items().map((i) => i.textContent)).toEqual([
      'Ajouter un arrêt à la position du marqueur',
      expect.stringMatching(/^Arrêt : Col A · /),
      expect.stringMatching(/^Arrêt : Col B · /),
    ])
    expect(items().map((i) => i.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false'])
    // a highlight without a stop gets one, named after it
    await act(async () => items()[1].click())
    expect(film().stops.map((s) => s.label)).toEqual(['Col A'])
    // it stays in the menu, ticked: picking it selects its stop and puts the playhead there, no second stop
    await open()
    expect(items()).toHaveLength(3)
    expect(items().map((i) => i.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
    await act(async () => useAppStore.getState().setFilmSelection(null))
    await act(async () => items()[1].click())
    expect(film().stops).toHaveLength(1)
    expect(useAppStore.getState().filmSelection).toBe(film().stops[0].id)
    const stop = filmClockFor(getFilmSource()).stops[0]
    const { playback } = useAppStore.getState()
    expect(playback.timeS ?? 0).toBeCloseTo(stop.startS, 5)
    // the stop is a block of « Plans », once
    expect(host.querySelectorAll(`[data-item="${film().stops[0].id}"]`)).toHaveLength(1)
    expect(host.querySelector(`[role="group"][aria-label="Plans"] [data-item="${film().stops[0].id}"]`)).not.toBeNull()
    await act(async () => useLandmarkStore.setState({ landmarks: {} }))
    act(() => root.unmount())
  })

  it('has a lane only for what has a key: none for the settings by default, one per keyed parameter, « Marqueur » with marker keys', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    useExportStore.setState({ phase: 'idle' })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline />))
    const lanes = () => Array.from(host.querySelectorAll('[data-testid="timeline-lane"]')).map((l) => l.getAttribute('aria-label'))
    const groups = () => Array.from(host.querySelectorAll('[data-testid="timeline-heads"] [role="group"]')).map((g) => g.getAttribute('aria-label'))
    expect(lanes()).toEqual(['Plans', 'Vitesse', 'Textes', 'Médias', 'Musique'])
    // the camera keys have their ◀ ◇ ▶ in their lane header, with the name they had in the bar; the empty « Vitesse » has its ◇ alone
    expect(groups()).toEqual(['Images clés', 'Images clés : Vitesse'])
    const names = (label: string) => Array.from(host.querySelectorAll(`[role="group"][aria-label="${label}"] button`)).map((b) => b.getAttribute('aria-label'))
    expect(names('Images clés')).toEqual(['Image clé précédente', 'Ajouter une image clé', 'Image clé suivante'])
    expect(names('Images clés : Vitesse')).toEqual(['Vitesse : ajouter une image clé'])
    expect(host.querySelector('[data-testid="timeline-bar"] [aria-label="Ajouter un réglage"]')).toBeNull()
    expect(host.querySelector('[data-testid="timeline-bar"] [aria-label="Ajouter un changement de marqueur"]')).toBeNull()

    // a speed key stays on the « Vitesse » lane, which then has its whole keys group
    await act(async () => addParamKeyHere('speed'))
    expect(groups()).toEqual(['Images clés', 'Images clés : Vitesse'])
    // ◀ and ▶ of a lane with keys stay in sight with a mouse (`lane-keys`); a lane without any shows them on hover
    const marked = (label: string) => host.querySelector(`[data-testid="timeline-heads"] [role="group"][aria-label="${label}"]`)!.hasAttribute('data-has-keys')
    expect([marked('Images clés'), marked('Images clés : Vitesse')]).toEqual([false, true])
    expect(useAppStore.getState().settings.film.paramKeys).toMatchObject([{ param: 'speed', value: 1 }])
    expect(lanes()).toEqual(['Plans', 'Vitesse', 'Textes', 'Médias', 'Musique'])
    expect(host.querySelectorAll('[role="group"][aria-label="Vitesse"]  [data-testid="timeline-key"]')).toHaveLength(1)

    // a keyed parameter gets a lane of its own, which goes with its last key
    await act(async () => addParamKeyHere('exposure'))
    await act(async () => addParamKeyHere('warmth'))
    expect(lanes()).toEqual(['Plans', 'Vitesse', 'Exposition', 'Température', 'Textes', 'Médias', 'Musique'])
    expect(host.querySelectorAll('[role="group"][aria-label="Exposition"]  [data-testid="timeline-key"]')).toHaveLength(1)
    const exposure = useAppStore.getState().settings.film.paramKeys.find((k) => k.param === 'exposure')!
    await act(async () => useAppStore.getState().setSetting('film', removeFilmItem(useAppStore.getState().settings.film, exposure.id)))
    expect(lanes()).toEqual(['Plans', 'Vitesse', 'Température', 'Textes', 'Médias', 'Musique'])

    await act(async () => addMarkerKeyHere())
    expect(lanes()).toEqual(['Plans', 'Vitesse', 'Température', 'Marqueur', 'Textes', 'Médias', 'Musique'])
    expect(host.querySelectorAll('[role="group"][aria-label="Marqueur"] [data-testid="timeline-key"]')).toHaveLength(1)
    expect(lanes()).not.toContain('Réglages')

    // the dot shows the colour of the marker from that key on, and its title lists the look
    const dot = () => host.querySelector<HTMLElement>('[role="group"][aria-label="Marqueur"] [data-testid="timeline-key"]')!
    expect(dot().style.getPropertyValue('--key-color')).toBe('#FFFFFF')
    expect(dot().title).toContain('couleur #FFFFFF, taille ×1')
    const marker = useAppStore.getState().settings.film.markerKeys[0]
    await act(async () =>
      useAppStore.getState().setSetting('film', updateMarkerKey(useAppStore.getState().settings.film, marker.id, { color: '#FF0000', size: 1.5 })),
    )
    expect(dot().style.getPropertyValue('--key-color')).toBe('#FF0000')
    expect(dot().getAttribute('aria-label')).toContain('couleur #FF0000, taille ×1,5')
    act(() => root.unmount())
  })

  it("shows the colours and size of a selected marker key in the inspector, with what stays the panel's", async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () =>
      root.render(
        <>
          <Timeline />
          <FilmInspector />
        </>,
      ),
    )
    await act(async () => useAppStore.getState().setSetting('film', DEFAULT_FILM))
    await act(async () => addMarkerKeyHere())
    const keys = () => useAppStore.getState().settings.film.markerKeys
    const button = (label: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === label)!
    // the colour is read in the panel its button opens
    const colour = async () => {
      await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Couleur"]')!.click())
      const value = document.querySelector<HTMLInputElement>('input[aria-label="Code couleur (hexadécimal)"]')!.value
      await act(
        async () =>
          void document.querySelector('[role="dialog"][aria-label="Couleur"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
      )
      return value.toLowerCase()
    }
    // a new key follows the panel's colours and size until it is given its own
    expect(keys()[0].color).toBeUndefined()
    expect(keys()[0].size).toBeUndefined()
    expect(await colour()).toBe('#ffffff')
    expect(host.textContent).toContain('Restent ceux du panneau : texte (aucun), tige (non)')
    expect(button('Reprendre l’aspect de l’onglet Trace').disabled).toBe(true)

    // « Celle de la trace » stores '' (the track's colour), the reset goes back to the panel's values
    await act(async () => button('Celle de la trace').click())
    expect(keys()[0].color).toBe('')
    expect(button('Celle de la trace').disabled).toBe(true)
    await act(async () => button('Reprendre l’aspect de l’onglet Trace').click())
    expect(keys()[0].color).toBeUndefined()
    expect(keys()[0].size).toBeUndefined()
    expect(button('Reprendre l’aspect de l’onglet Trace').disabled).toBe(true)
    act(() => root.unmount())
  })

  describe('opening title and closing card', () => {
    const setup = async () => {
      ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
      globalThis.ResizeObserver ??= class {
        observe() {}
        disconnect() {}
        unobserve() {}
      } as unknown as typeof ResizeObserver
      const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
      useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })], filmSelection: null })
      useExportStore.setState({ phase: 'idle' })
      const setOverlay = (patch: Partial<typeof DEFAULT_OVERLAY>) =>
        useAppStore.getState().setSetting('overlay', { ...useAppStore.getState().settings.overlay, ...patch })
      await act(async () => useAppStore.getState().setSetting('overlay', DEFAULT_OVERLAY))
      const host = document.body.appendChild(document.createElement('div'))
      const root = createRoot(host)
      await act(async () =>
        root.render(
          <>
            <Timeline />
            <FilmInspector />
          </>,
        ),
      )
      const cards = () =>
        Array.from(host.querySelectorAll<HTMLElement>('[role="group"][aria-label="Textes"] [data-item^="card-"]')).map(
          (b) => b.getAttribute('aria-label')?.split(',')[0],
        )
      const card = (label: string) => host.querySelector<HTMLElement>(`[role="group"][aria-label="Textes"] [aria-label^="${label}"]`)!
      const press = (el: HTMLElement, key: string) =>
        act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
      return { host, root, setOverlay, cards, card, press }
    }

    it('a multi-day track with « Cartes de jour » shows a block per day in « Textes », opening the shared day card panel', async () => {
      const { host, root } = await setup()
      const ride = (fromH: number, toH: number, lon0: number) =>
        Array.from({ length: (toH - fromH) * 2 + 1 }, (_, k) => ({
          lon: lon0 + k / 77.35,
          lat: 45.92,
          time: Date.UTC(2026, 5, 1) + (fromH + k / 2) * 3_600_000,
        }))
      const day1 = ride(8, 18, 6.8)
      const days = {
        ...buildTrack({ name: 'Deux jours', source: 'gpx', segments: [{ points: day1 }, { points: ride(30, 34, day1[day1.length - 1].lon) }] }),
        utcOffsetMin: 120,
      }
      await act(async () => useAppStore.setState({ tracks: [days] }))
      await act(async () => useAppStore.getState().setSetting('film', { ...DEFAULT_FILM, autoStops: false, dayCards: { ...DEFAULT_DAY_CARDS, enabled: true } }))
      const blocks = () => [...host.querySelectorAll<HTMLElement>('[role="group"][aria-label="Textes"] [data-item^="card-day-"]')]
      expect(blocks().map((b) => b.getAttribute('aria-label')?.split(',')[0])).toEqual(['Carte : Jour 1', 'Carte : Jour 2'])
      await act(async () => useAppStore.getState().setFilmSelection(blocks()[1].getAttribute('data-item')!))
      const inspector = host.querySelector('[data-testid="film-inspector"]')!
      expect(inspector.querySelector('h2')?.textContent).toBe('Carte du jour 2')
      expect(inspector.textContent).toContain('Vue haute pendant la nuit')
      act(() => root.unmount())
    })

    it('the nights of a multi-day track are blocks of « Nuits » (under « Plans »), without grips, removed by Delete (and restored from « Jours et nuits »)', async () => {
      const { host, root, press } = await setup()
      const ride = (fromH: number, toH: number, lon0: number) =>
        Array.from({ length: (toH - fromH) * 2 + 1 }, (_, k) => ({
          lon: lon0 + k / 77.35,
          lat: 45.92,
          time: Date.UTC(2026, 5, 1) + (fromH + k / 2) * 3_600_000,
        }))
      const day1 = ride(8, 18, 6.8)
      const days = buildTrack({ name: 'Deux jours', source: 'gpx', segments: [{ points: day1 }, { points: ride(30, 34, day1[day1.length - 1].lon) }] })
      await act(async () => useAppStore.setState({ tracks: [days] }))
      await act(async () => useAppStore.getState().setSetting('film', { ...DEFAULT_FILM, autoStops: false }))
      const blocks = () => [...host.querySelectorAll<HTMLElement>('[role="group"][aria-label="Nuits"] [data-item^="night-"]')]
      expect(blocks().map((b) => b.getAttribute('aria-label')?.split(',')[0])).toEqual(['Nuit : Nuit 1'])
      expect(blocks()[0].querySelector('span[class*="cursor-ew-resize"]')).toBeNull()
      await act(async () => blocks()[0].focus())
      expect(useAppStore.getState().filmSelection).toBe('night-2026-06-01')
      expect(host.querySelector('[data-testid="film-inspector"] h2')?.textContent).toBe('Nuit 1')
      await press(blocks()[0], 'Delete')
      expect(blocks()).toEqual([])
      expect(useAppStore.getState().settings.film.nights.skipped).toEqual(['2026-06-01'])
      expect(useAppStore.getState().filmSelection).toBeNull()
      act(() => root.unmount())
    })

    it('the film options offer « Aussi aux lieux traversés » under « Arrêts automatiques », only while those are on', async () => {
      const { host, root } = await setup()
      await act(async () => useAppStore.getState().setSetting('film', { ...DEFAULT_FILM, autoStops: true }))
      await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Options du film"]')!.click())
      const box = (label: string) => [...document.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!.querySelector('input')!
      expect(box('Arrêts automatiques').checked).toBe(true)
      expect(box('Aussi aux lieux traversés').checked).toBe(false)
      expect(box('Aussi aux lieux traversés').disabled).toBe(false)
      await act(async () => box('Aussi aux lieux traversés').click())
      expect(useAppStore.getState().settings.film.autoStopsPlaces).toBe(true)
      await act(async () => box('Aussi aux lieux traversés').click())
      expect(useAppStore.getState().settings.film.autoStopsPlaces).toBeUndefined()
      await act(async () => useAppStore.getState().setSetting('film', { ...DEFAULT_FILM, autoStops: false }))
      expect(box('Aussi aux lieux traversés').disabled).toBe(true)
      // the reset of the whole film is a named button, only while there is something to reset
      const reset = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Remettre tout le film à zéro')
      expect(reset()).toBeUndefined()
      await act(async () => useAppStore.getState().setSetting('film', { ...DEFAULT_FILM, stops: [{ id: 'stop-1', atM: 500, durationS: 3, camera: 'fixe' }] }))
      await act(async () => reset()!.click())
      expect(useAppStore.getState().settings.film.stops).toEqual([])
      act(() => root.unmount())
    })

    it('« Arrêts automatiques » replaces the stops made by hand and says so, with « Annuler » while nothing else has changed', async () => {
      const { host, root } = await setup()
      const film = { ...DEFAULT_FILM, autoStops: false, stops: [{ id: 's', atM: 500, durationS: 4, camera: 'fixe' as const }] }
      await act(async () => useAppStore.getState().setSetting('film', film))
      getSettingsHistory().clear()
      await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Options du film"]')!.click())
      const box = [...document.querySelectorAll('label')].find((l) => l.textContent?.trim() === 'Arrêts automatiques')!.querySelector('input')!
      await act(async () => box.click())
      expect(useAppStore.getState().settings.film.stops).toEqual([])
      const toast = useToastStore.getState().toasts.at(-1)!
      expect(toast.text).toBe('1 arrêt fait à la main remplacé par les arrêts automatiques.')
      expect(toast.action?.label).toBe('Annuler')
      await act(async () => toast.action!.run())
      expect(useAppStore.getState().settings.film).toEqual(film)
      act(() => root.unmount())
    })

    it('are blocks of the « Textes » lane while their card is on, overlay on or off, and keep the « Plans » shots', async () => {
      const { host, root, setOverlay, cards } = await setup()
      expect(cards()).toEqual([])
      await act(async () => setOverlay({ enabled: false, ...TITLES }))
      expect(cards()).toEqual(["Titre d'ouverture", 'Carte de clôture'])
      // the shots of the « Plans » lane are untouched
      expect(host.querySelector('[role="group"][aria-label="Plans"] [aria-label^="Ouverture"]')).not.toBeNull()
      await act(async () => setOverlay({ end: { ...DEFAULT_OVERLAY.end, enabled: false } }))
      expect(cards()).toEqual(["Titre d'ouverture"])
      // the rest of the overlay switched on or off changes nothing to them
      await act(async () => setOverlay({ enabled: true }))
      expect(cards()).toEqual(["Titre d'ouverture"])
      await act(async () => setOverlay({ title: { ...DEFAULT_OVERLAY.title, enabled: false } }))
      expect(cards()).toEqual([])
      act(() => root.unmount())
    })

    it('select with the focus, move whole with the arrows and are deleted by switching the card off', async () => {
      const { root, setOverlay, cards, card, press } = await setup()
      await act(async () => setOverlay({ enabled: true, ...TITLES }))
      const title = card("Titre d'ouverture")
      await act(async () => title.focus())
      expect(useAppStore.getState().filmSelection).toBe(TITLE_CARD_ID)
      // the arrows place the card: from a window of the first frame to the end of the card
      const before = useAppStore.getState().settings.overlay.title.window
      expect(before).toBeUndefined()
      await press(title, 'ArrowRight')
      const moved = useAppStore.getState().settings.overlay.title.window
      expect(moved?.startS).toBeGreaterThan(0)
      await press(card("Titre d'ouverture"), 'ArrowLeft')
      expect(useAppStore.getState().settings.overlay.title.window?.startS ?? 0).toBeCloseTo(0, 2)

      const closing = card('Carte de clôture')
      await act(async () => closing.focus())
      expect(useAppStore.getState().filmSelection).toBe(END_CARD_ID)
      await press(closing, 'ArrowLeft')
      const closingWindow = useAppStore.getState().settings.overlay.end.window
      expect(closingWindow).toBeDefined()

      await press(card('Carte de clôture'), 'Delete')
      expect(useAppStore.getState().settings.overlay.end).toMatchObject({ enabled: false, start: expect.any(Number) })
      expect(useAppStore.getState().filmSelection).toBeNull()
      expect(cards()).toEqual(["Titre d'ouverture"])
      // the block goes with the card, not with its settings: switched back on, it comes back where it was
      await act(async () => setOverlay({ end: { ...useAppStore.getState().settings.overlay.end, enabled: true } }))
      expect(cards()).toEqual(["Titre d'ouverture", 'Carte de clôture'])
      expect(useAppStore.getState().settings.overlay.end.window).toEqual(closingWindow)
      act(() => root.unmount())
    })

    it('drag from their body: the card is placed, the shots and the other settings stay', async () => {
      HTMLElement.prototype.setPointerCapture ??= () => {}
      const { root, setOverlay, card } = await setup()
      await act(async () => setOverlay({ enabled: true, ...TITLES }))
      const pointer = (type: string, clientX: number) =>
        Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX }), { pointerId: 1, isPrimary: true, pointerType: 'mouse' })
      const opening = useAppStore.getState().settings.film.opening.durationS
      const titleEnd = useAppStore.getState().settings.overlay.title.end
      const title = card("Titre d'ouverture")
      await act(async () => void title.dispatchEvent(pointer('pointerdown', 10)))
      await act(async () => void title.dispatchEvent(pointer('pointermove', 200)))
      await act(async () => void title.dispatchEvent(pointer('pointerup', 200)))
      const { title: placed } = useAppStore.getState().settings.overlay
      expect(placed.window?.startS).toBeGreaterThan(0)
      // the shot, the old fraction and the selection are not touched by the drag
      expect(useAppStore.getState().settings.film.opening.durationS).toBe(opening)
      expect(placed.end).toBe(titleEnd)
      expect(useAppStore.getState().filmSelection).toBe(TITLE_CARD_ID)
      act(() => root.unmount())
    })

    it('the work area shows as a band with its two ends on the ruler, and a button clears it', async () => {
      const { host, root } = await setup()
      expect(host.querySelector('[data-testid="work-area-in"]')).toBeNull()
      await act(async () => useAppStore.getState().setWorkArea({ inS: 0.5, outS: 1.5 }))
      expect(host.querySelector('[data-testid="work-area-in"]')).not.toBeNull()
      expect(host.querySelector('[data-testid="work-area-out"]')).not.toBeNull()
      const clear = host.querySelector<HTMLElement>('[aria-label="Retirer la zone de lecture"]')
      expect(clear).not.toBeNull()
      await act(async () => clear!.click())
      expect(useAppStore.getState().workArea).toBeNull()
      expect(host.querySelector('[data-testid="work-area-in"]')).toBeNull()
      act(() => root.unmount())
    })

    it('a lane folds to a strip and locks against edits, each from the buttons of its head, and the choice is kept for the device', async () => {
      localStorage.removeItem('openflyover.lanes.v1')
      const { host, root } = await setup()
      // a lane with nothing on it has no fold nor lock button: it is already a strip
      await act(async () => useAppStore.getState().setSetting('film', addText(useAppStore.getState().settings.film, 1).film))
      const lane = () => host.querySelector<HTMLElement>('[role="group"][aria-label="Textes"]')!
      const tool = (label: string) => host.querySelector<HTMLElement>(`button[aria-label="${label}"]`)
      expect(lane().hasAttribute('inert')).toBe(false)
      await act(async () => tool('Verrouiller la piste « Textes » (ses blocs ne bougent plus)')!.click())
      expect(lane().hasAttribute('inert')).toBe(true)
      expect(lane().className).toContain('h-7')
      expect(tool('Déverrouiller la piste « Textes »')!.getAttribute('aria-pressed')).toBe('true')
      // the tooltip is the app's (`Tip`), not the browser's
      expect(tool('Déverrouiller la piste « Textes »')!.hasAttribute('title')).toBe(false)
      await act(async () => tool('Replier la piste « Textes »')!.click())
      expect(lane().className).toContain('h-4')
      expect(lane().className).not.toContain('h-7')
      // folded, the lock button is gone and the unfold button says so
      expect(tool('Déverrouiller la piste « Textes »')).toBeNull()
      expect(JSON.parse(localStorage.getItem('openflyover.lanes.v1')!)).toEqual({ folded: ['texts'], locked: ['texts'] })
      await act(async () => tool('Déplier la piste « Textes »')!.click())
      await act(async () => tool('Déverrouiller la piste « Textes »')!.click())
      expect(lane().hasAttribute('inert')).toBe(false)
      expect(JSON.parse(localStorage.getItem('openflyover.lanes.v1')!)).toEqual({ folded: [], locked: [] })
      // the other lanes are not touched, the blocks stay in the page when a lane is folded
      expect(host.querySelectorAll('[data-testid="timeline-lane"]').length).toBeGreaterThan(4)
      act(() => root.unmount())
    })

    it('the timecode of the bar counts frames when asked, and the button to zoom to the selection is there and harmless', async () => {
      const { host, root } = await setup()
      const time = () => host.querySelector('[data-testid="timeline-time"]')!.textContent
      expect(time()).toMatch(/^\d\d:\d\d\.\d$|^\d\d:\d\d,\d$|^\d+:\d\d[.,]\d$/)
      await act(async () => setPreferences({ timelineFrames: true }))
      expect(time()).toMatch(/^\d\d:\d\d:\d\d$/)
      await act(async () => setPreferences({ timelineFrames: false }))
      const zoom = host.querySelector<HTMLElement>('button[aria-label="Zoomer sur la sélection"]')
      expect(zoom).not.toBeNull()
      // nothing selected, no work area: the whole film in the view, as « Ajuster »
      await act(async () => zoom!.click())
      expect(host.querySelector('[data-testid="timeline-time"]')).not.toBeNull()
      act(() => root.unmount())
    })

    it('Ctrl + click picks texts together, one drag moves them all, Shift + Delete removes them and closes the gaps', async () => {
      HTMLElement.prototype.setPointerCapture ??= () => {}
      const { host, root } = await setup()
      const texts = [
        { id: 'text-1', startS: 1, durationS: 1, text: 'Un', anchor: 'bottom-center' as const, size: 1 },
        { id: 'text-2', startS: 3, durationS: 1, text: 'Deux', anchor: 'bottom-center' as const, size: 1 },
        { id: 'text-3', startS: 6, durationS: 1, text: 'Trois', anchor: 'bottom-center' as const, size: 1 },
      ]
      await act(async () => useAppStore.getState().setSetting('film', { ...useAppStore.getState().settings.film, texts }))
      const block = (id: string) => host.querySelector<HTMLElement>(`[data-item="${id}"]`)!
      const pointer = (type: string, init: Record<string, unknown> = {}) =>
        Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init }), { pointerId: 1, isPrimary: true, pointerType: 'mouse' })
      // Ctrl + click: the first alone is selected, the second joins it
      await act(async () => void block('text-1').dispatchEvent(pointer('pointerdown', { ctrlKey: true })))
      await act(async () => void block('text-1').dispatchEvent(pointer('pointerup', { ctrlKey: true })))
      expect(useAppStore.getState().filmSelection).toBe('text-1')
      await act(async () => void block('text-2').dispatchEvent(pointer('pointerdown', { ctrlKey: true })))
      await act(async () => void block('text-2').dispatchEvent(pointer('pointerup', { ctrlKey: true })))
      expect(useAppStore.getState().filmKeys).toEqual(['text-1', 'text-2'])
      expect(block('text-1').getAttribute('aria-pressed')).toBe('true')
      expect(block('text-2').getAttribute('aria-pressed')).toBe('true')
      expect(block('text-3').getAttribute('aria-pressed')).toBe('false')
      // Ctrl + click on a picked one takes it out
      await act(async () => void block('text-2').dispatchEvent(pointer('pointerdown', { ctrlKey: true })))
      await act(async () => void block('text-2').dispatchEvent(pointer('pointerup', { ctrlKey: true })))
      expect(useAppStore.getState().filmKeys).toEqual([])
      expect(useAppStore.getState().filmSelection).toBe('text-1')
      // two picked again, then Shift + Delete on one: both go and the third comes back by their lengths
      await act(async () => useAppStore.getState().setFilmKeys(['text-1', 'text-2']))
      await act(
        async () => void block('text-1').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', shiftKey: true, bubbles: true, cancelable: true })),
      )
      const left = useAppStore.getState().settings.film.texts
      expect(left.map((t) => [t.id, t.startS])).toEqual([['text-3', 4]])
      expect(useAppStore.getState().filmKeys).toEqual([])
      act(() => root.unmount())
    })

    it('have a right-click menu of their own that acts where it is made, never the browser menu', async () => {
      HTMLElement.prototype.setPointerCapture ??= () => {}
      const { host, root, setOverlay, card } = await setup()
      await act(async () => setOverlay({ enabled: true, ...TITLES }))
      await act(async () => useAppStore.getState().setWorkArea(null))
      await act(async () => useAppStore.getState().setSetting('film', { ...useAppStore.getState().settings.film, texts: [] }))
      // no layout in jsdom: a pixel is a second of film, the lanes start 10 px in (clientX 40 is 30 s)
      const rightClick = async (el: Element, clientX = 40) => {
        const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX, clientY: 10 })
        await act(async () => void el.dispatchEvent(event))
        return event
      }
      const menuItems = () => Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      const pick = (label: string) =>
        act(async () =>
          menuItems()
            .find((i) => i.textContent === label)!
            .click(),
        )
      const film = () => useAppStore.getState().settings.film

      // on a block: the browser menu is replaced by what the block can do (here the card: zoom on it, or switch it off)
      const blocked = await rightClick(card("Titre d'ouverture"))
      expect(blocked.defaultPrevented).toBe(true)
      expect(menuItems().map((i) => i.textContent)).toEqual(['Zoomer sur ce bloc', 'Supprimer'])
      await pick('Supprimer')
      expect(useAppStore.getState().settings.overlay.title.enabled).toBe(false)

      // on the empty part of a lane that holds keys: a key added there, and what can be added anywhere
      const speedLane = host.querySelector('[data-lane="param:speed"]')!
      expect(film().paramKeys.filter((k) => k.param === 'speed')).toHaveLength(0)
      const lane = await rightClick(speedLane)
      expect(lane.defaultPrevented).toBe(true)
      expect(menuItems().map((i) => i.textContent)).toEqual([
        'Ajouter une image clé ici',
        'Ajouter un arrêt ici',
        'Ajouter un texte ici',
        'Ajouter des photos ou des vidéos ici…',
        'Début de la zone de lecture ici',
        'Fin de la zone de lecture ici',
      ])
      await pick('Ajouter une image clé ici')
      expect(film().paramKeys.filter((k) => k.param === 'speed')).toHaveLength(1)

      // a lane without keys (the texts), at 30 s: a text, a stop where the marker is at that time, the work area from there
      const texts = host.querySelector('[role="group"][aria-label="Textes"]')!
      await rightClick(texts)
      expect(menuItems().map((i) => i.textContent)).not.toContain('Ajouter une image clé ici')
      await pick('Ajouter un texte ici')
      expect(film().texts.map((x) => x.startS)).toEqual([30])
      const clock = filmClockFor(getFilmSource())
      const stops = film().stops.length
      await rightClick(texts)
      await pick('Ajouter un arrêt ici')
      expect(film().stops).toHaveLength(stops + 1)
      expect(film().stops[stops].atM).toBe(Math.round(clock.progressAtTime(30) * getFilmSource().track!.stats.distanceM))
      await rightClick(texts)
      await pick('Début de la zone de lecture ici')
      expect(useAppStore.getState().workArea).toEqual({ inS: 30, outS: clock.totalTime() })

      // on the text, at 32 s: cut it there, then copy a half and paste it at 40 s
      const text = host.querySelector<HTMLElement>(`[data-item="${film().texts[0].id}"]`)!
      // the stop added before it slowed the marker down there: the text follows its place in the film
      const startS = film().texts[0].startS
      await rightClick(text, 10 + startS + 2)
      expect(menuItems().map((i) => i.textContent)).toEqual([
        'Couper ici',
        'Dupliquer',
        'Copier',
        'Zoomer sur ce bloc',
        'Supprimer',
        'Supprimer et fermer l’espace',
      ])
      await pick('Couper ici')
      expect(film().texts.map((x) => [x.startS, x.durationS])).toEqual([
        [startS, 2],
        [startS + 2, 2],
      ])
      await rightClick(host.querySelector<HTMLElement>(`[data-item="${film().texts[0].id}"]`)!, 10 + startS + 1)
      await pick('Copier')
      await rightClick(texts, 60)
      await pick('Coller ici')
      expect(film().texts.map((x) => x.startS)).toEqual([startS, startS + 2, 50])
      expect(useAppStore.getState().filmSelection).toBe(film().texts[2].id)
      act(() => root.unmount())
      await act(async () => useAppStore.setState({ workArea: null, filmKeys: [], filmSelection: null }))
    })

    it('show where the mouse is: a line with the film time, the distance, the elevation and the place the track passes', async () => {
      const { host, root } = await setup()
      const track = useAppStore.getState().tracks[0]
      const pass = {
        id: 'node/1',
        kind: 'pass' as const,
        name: 'Col du Test',
        lon: 6.81,
        lat: 45.9,
        distanceM: 0,
        alongM: track.stats.distanceM / 2,
        priority: 1,
        text: 'Col du Test',
      }
      await act(async () => useLandmarkStore.setState({ landmarks: { [track.id]: [pass] } }))
      const clock = filmClockFor(getFilmSource())
      const passS = clock.timeAtProgress(0.5)

      // the pass on the ruler, at its film time: a press goes there
      const place = host.querySelector<HTMLElement>('[data-testid="timeline-place"]')!
      expect(place.title).toContain('Col du Test')
      expect(parseFloat(place.style.left)).toBeCloseTo(10 + passS - 3, 5)
      // in a row of its own under the times, the head of the lanes as tall as the ruler
      const ruler = place.closest<HTMLElement>('[role="slider"]')!
      expect(ruler.className).toContain('h-9')
      expect(host.querySelector('[data-testid="timeline-head"]')!.className).toContain('h-9')
      await act(
        async () =>
          void place.dispatchEvent(
            Object.assign(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }), { pointerId: 1, isPrimary: true }),
          ),
      )
      const { playback } = useAppStore.getState()
      expect(playback.timeS ?? clock.timeAtProgress(playback.progress)).toBeCloseTo(passS, 5)

      // the mouse over the lanes, at the pass: the guide names it; it goes when the mouse leaves, and a touch never shows it
      const content = host.querySelector('[data-testid="timeline-scroller"] > div')!
      const move = (clientX: number, pointerType = 'mouse') =>
        act(async () => void content.dispatchEvent(Object.assign(new MouseEvent('pointermove', { bubbles: true, clientX }), { pointerId: 1, pointerType })))
      const guide = () => host.querySelector('[data-testid="timeline-hover"]')
      await move(10 + passS)
      expect(guide()?.textContent).toMatch(/^\d+:\d\d,\d · .+ m · .+ m · Col du Test$/)
      await act(async () => void content.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: null })))
      expect(guide()).toBeNull()
      await move(10 + passS, 'touch')
      expect(guide()).toBeNull()
      await act(async () => useLandmarkStore.setState({ landmarks: {} }))
      act(() => root.unmount())
    })

    it('open the inspector of the start or end of the film, which edits the overlay settings and deletes by switching the card off', async () => {
      const { host, root, setOverlay } = await setup()
      await act(async () => setOverlay({ enabled: true, ...TITLES }))
      await act(async () => useAppStore.getState().setFilmSelection(TITLE_CARD_ID))
      const inspector = host.querySelector('[data-testid="film-inspector"]')!
      expect(inspector.querySelector('h2')?.textContent).toBe('Ouverture')
      const field = Array.from(inspector.querySelectorAll<HTMLInputElement>('input[type="text"]')).find((i) => i.labels?.[0]?.textContent === 'Titre')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Col du Galibier')
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(useAppStore.getState().settings.overlay.title.title).toBe('Col du Galibier')
      // the opening card has no figures until one is ticked
      const figure = (label: string) =>
        Array.from(inspector.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find((i) => i.closest('label')?.textContent === label)!
      await act(async () => figure('Distance').click())
      expect(useAppStore.getState().settings.overlay.title.figures).toEqual(['distance'])
      // a track without times: no date nor speed to offer, and the subtitle is the only line under the title
      expect(figure('Date')).toBeUndefined()
      expect(figure('Vitesse max')).toBeUndefined()
      expect(inspector.textContent).not.toContain('Ligne libre')
      // the position, the size and the colours of the card are in the inspector too
      expect(inspector.textContent).toContain('Position')
      expect(inspector.textContent).toContain('Taille')
      expect(inspector.textContent).toContain('Couleurs et polices')

      // the camera shot of the opening is in the same inspector, and its block opens the same one
      expect(inspector.textContent).toContain('Plan de caméra')
      await act(async () => useAppStore.getState().setFilmSelection('opening'))
      expect(
        Array.from(host.querySelectorAll<HTMLInputElement>('[data-testid="film-inspector"] input[type="text"]')).some((i) => i.value === 'Col du Galibier'),
      ).toBe(true)

      await act(async () => useAppStore.getState().setFilmSelection(END_CARD_ID))
      expect(host.querySelector('[data-testid="film-inspector"] h2')?.textContent).toBe('Clôture')
      expect(host.querySelector('[data-testid="film-inspector"]')?.textContent).toContain('Générique')
      // what the closing card shows: a figure chip and the profile
      const box = (label: string) =>
        Array.from(host.querySelectorAll<HTMLInputElement>('[data-testid="film-inspector"] input[type="checkbox"]')).find(
          (i) => i.closest('label')?.textContent === label,
        )!
      await act(async () => box('Dénivelé −').click())
      expect(useAppStore.getState().settings.overlay.end.figures).toEqual(['distance', 'ascent', 'descent', 'maxAltitude', 'time', 'maxSpeed'])
      await act(async () => box('Titre').click())
      expect(useAppStore.getState().settings.overlay.end.hideTitle).toBe(true)
      await act(async () => box('Profil d’altitude').click())
      expect(useAppStore.getState().settings.overlay.end.showProfile).toBe(true)

      const remove = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="film-inspector"] button')).find((b) => b.textContent === 'Retirer')!
      await act(async () => remove.click())
      expect(useAppStore.getState().settings.overlay.end.enabled).toBe(false)
      expect(useAppStore.getState().filmSelection).toBeNull()
      expect(host.querySelector('[data-testid="film-inspector"]')).toBeNull()
      act(() => root.unmount())
    })

    it('« Début du film » replaces the opening card: only the settings that act on it, one undo step, off with the reason', async () => {
      const { host, root, setOverlay, cards } = await setup()
      const { film } = useAppStore.getState().settings
      await act(async () => useAppStore.getState().setSetting('film', { ...DEFAULT_FILM, opening: { style: 'saut', durationS: 3 } }))
      await act(async () => setOverlay({ enabled: true, ...TITLES }))
      await act(async () => useAppStore.getState().setFilmSelection(TITLE_CARD_ID))
      const inspector = () => host.querySelector('[data-testid="film-inspector"]')!
      const radio = (name: string) => inspector().querySelector<HTMLInputElement>(`input[type="radio"][value="${name}"]`)!
      expect(radio('carte').checked).toBe(true)
      expect(inspector().textContent).toContain('Sous-titre')
      getSettingsHistory().clear()

      await act(async () => radio('horizon').click())
      expect(radio('horizon').checked).toBe(true)
      expect(useAppStore.getState().settings.film.opening.durationS).toBe(7)
      expect(cards()).not.toContain("Titre d'ouverture")
      expect(inspector().textContent).toContain('Titre')
      for (const gone of ['Sous-titre', 'Informations', 'Apparence', 'Cadrage']) expect(inspector().textContent).not.toContain(gone)
      await act(async () => getSettingsHistory().undo())
      expect(radio('carte').checked).toBe(true)
      expect(useAppStore.getState().settings.film.opening.durationS).toBe(3)

      // flat country, chosen before: the settings of the card, which the film plays
      await act(async () => radio('horizon').click())
      await act(async () => useOpeningStore.setState({ horizon: { key: 'x', plan: null, obstacle: 'flat' } }))
      expect(radio('horizon').disabled).toBe(true)
      expect(inspector().textContent).toContain('Horizon : terrain trop plat.')
      expect(inspector().textContent).toContain('Sous-titre')
      act(() => root.unmount())
      useOpeningStore.setState({ horizon: { key: '', plan: null, obstacle: null } })
      useAppStore.getState().setSetting('film', film)
    })

    it('« Fin du film » replaces the closing card by the profile: its own block, only the settings that act on it, and back', async () => {
      const { host, root, setOverlay, cards } = await setup()
      await act(async () => setOverlay({ enabled: true, ...TITLES }))
      await act(async () => useAppStore.getState().setFilmSelection(END_CARD_ID))
      const inspector = () => host.querySelector('[data-testid="film-inspector"]')!
      const radio = (name: string) => inspector().querySelector<HTMLInputElement>(`input[type="radio"][value="${name}"]`)!
      expect(radio('carte').checked).toBe(true)
      const card = useAppStore.getState().settings.overlay.end
      getSettingsHistory().clear()

      await act(async () => radio('profil').click())
      expect(radio('profil').checked).toBe(true)
      expect(cards()).toEqual(["Titre d'ouverture", 'Profil'])
      for (const kept of ['Titre', 'Sous-titre', 'Informations', 'Couleurs et polices']) expect(inspector().textContent).toContain(kept)
      for (const gone of ['Éléments', 'Générique', 'Apparence', 'Durée (s)']) expect(inspector().textContent).not.toContain(gone)

      // one step of the history, and the settings of the card are kept
      await act(async () => getSettingsHistory().undo())
      expect(useAppStore.getState().settings.overlay.end).toEqual(card)
      await act(async () => radio('profil').click())
      await act(async () => radio('carte').click())
      expect(useAppStore.getState().settings.overlay.end).toEqual(card)

      // a closing shot too short for the line to move: the card, and why
      await act(async () => useAppStore.getState().setSetting('film', { ...DEFAULT_FILM, closing: { ...DEFAULT_FILM.closing, durationS: 2 } }))
      expect(radio('profil').disabled).toBe(true)
      expect(inspector().textContent).toContain('Clôture trop courte : 3 s minimum.')
      act(() => root.unmount())
    })

    it('one « Date » turns off both dates of a saved opening card, and its second line can still be edited', async () => {
      const { host, root, setOverlay } = await setup()
      const { tracks } = useAppStore.getState()
      await act(async () => useAppStore.setState({ tracks: [{ ...tracks[0], stats: { ...tracks[0].stats, startTime: Date.UTC(2026, 5, 1) } }] }))
      const title = { ...DEFAULT_OVERLAY.title, enabled: true, showDate: true, figures: ['distance' as const, 'date' as const], line: 'Avec le club' }
      await act(async () => setOverlay({ title }))
      await act(async () => useAppStore.getState().setFilmSelection(TITLE_CARD_ID))
      const inspector = host.querySelector('[data-testid="film-inspector"]')!
      expect(inspector.textContent).toContain('Ligne libre')
      const dates = Array.from(inspector.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).filter((i) => i.closest('label')?.textContent === 'Date')
      expect(dates).toHaveLength(1)
      await act(async () => dates[0].click())
      expect(useAppStore.getState().settings.overlay.title).toEqual({ ...title, showDate: false, figures: ['distance'] })
      act(() => root.unmount())
    })

    it('keep only their switch, a hint and « Modifier » in the Habillage panel', async () => {
      const { host, root, setOverlay } = await setup()
      await act(async () => setOverlay({ enabled: true, ...TITLES }))
      const panel = document.body.appendChild(document.createElement('div'))
      const panelRoot = createRoot(panel)
      await act(async () => panelRoot.render(<OverlayPanel />))
      const groups = Array.from(panel.querySelectorAll<HTMLElement>('[role="group"]')).filter((g) =>
        /Titre d'ouverture|Carte de clôture/.test(g.textContent ?? ''),
      )
      expect(groups).toHaveLength(2)
      for (const g of groups) {
        expect(g.textContent).toContain('Texte, durée et style : bouton « Modifier », ou le bloc dans la timeline.')
        // no field left: the switch and the button
        expect(g.querySelectorAll('input, textarea, select, button')).toHaveLength(2)
      }
      const edit = panel.querySelector<HTMLButtonElement>('button[aria-label="Modifier : Carte de clôture"]')!
      await act(async () => edit.click())
      expect(useAppStore.getState().filmSelection).toBe(END_CARD_ID)
      expect(host.querySelector('[data-testid="film-inspector"] h2')?.textContent).toBe('Clôture')
      // switched off: no « Modifier »
      await act(async () => setOverlay({ end: { ...useAppStore.getState().settings.overlay.end, enabled: false } }))
      expect(panel.querySelector('button[aria-label="Modifier : Carte de clôture"]')).toBeNull()
      act(() => panelRoot.unmount())
      act(() => root.unmount())
    })
  })
})

describe('Timeline — stages « À la suite »', () => {
  const setup = async (stages: number, sequence = true) => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const tracks = Array.from({ length: stages }, (_, k) =>
      buildTrack({
        name: `Jour ${k + 1}`,
        source: 'gpx',
        segments: [{ points: [0, 1, 2, 3].map((i) => ({ lon: 6.8 + i * 0.01, lat: 45.9 + k * 0.1, ele: 1000 + i * 10 })) }],
      }),
    )
    useExportStore.setState({ phase: 'idle' })
    useAppStore.setState({ tracks, filmSelection: null })
    const { settings, setSetting } = useAppStore.getState()
    await act(async () => setSetting('film', DEFAULT_FILM))
    await act(async () => setSetting('race', { ...settings.race, enabled: false, sequence }))
    await act(async () => setSetting('overlay', { ...DEFAULT_OVERLAY, enabled: false }))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () =>
      root.render(
        <>
          <Timeline />
          <FilmInspector />
        </>,
      ),
    )
    const lane = (name: string) => host.querySelector(`[role="group"][aria-label="${name}"]`)
    const blocks = (name: string, selector: string) => Array.from(lane(name)?.querySelectorAll<HTMLElement>(selector) ?? [])
    const press = (el: HTMLElement, key: string) =>
      act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
    return { host, root, tracks, lane, blocks, press }
  }

  it('an « Étapes » lane above « Plans »: a block per stage and a block per junction between them', async () => {
    const { host, root, lane, blocks } = await setup(3)
    expect(Array.from(host.querySelectorAll('[data-testid="timeline-lane"]')).map((l) => l.getAttribute('aria-label'))[0]).toBe('Étapes')
    expect(Array.from(host.querySelectorAll('[data-testid="timeline-head"]')).map((h) => h.textContent)[1]).toBe('Étapes')
    expect(blocks('Étapes', '[data-item^="stage-"]').map((b) => b.getAttribute('aria-label')?.split(', de ')[0])).toEqual([
      'Étape 1 : Jour 1',
      'Étape 2 : Jour 2',
      'Étape 3 : Jour 3',
    ])
    expect(blocks('Étapes', '[data-item^="junction-"]').map((b) => b.getAttribute('aria-label')?.split(', de ')[0])).toEqual([
      'Transition 1 : Fondu au noir · 1,5 s (par défaut)',
      'Transition 2 : Fondu au noir · 1,5 s (par défaut)',
    ])
    // the card of each stage is a block of « Textes »: the first with the flight, the others inside their junction
    expect(blocks('Textes', '[data-item^="card-"]').map((b) => b.getAttribute('aria-label')?.split(', de ')[0])).toEqual([
      'Carte : Étape 1 · Jour 1',
      'Carte : Étape 2 · Jour 2',
      'Carte : Étape 3 · Jour 3',
    ])
    expect(lane('Plans')).not.toBeNull()
    act(() => root.unmount())
  })

  it('no lane for one track, nor for the first track alone', async () => {
    const one = await setup(1)
    expect(one.lane('Étapes')).toBeNull()
    act(() => one.root.unmount())
    const alone = await setup(3, false)
    expect(alone.lane('Étapes')).toBeNull()
    expect(alone.blocks('Textes', '[data-item^="card-"]')).toEqual([])
    act(() => alone.root.unmount())
  })

  it('selecting a junction opens its inspector; its hold is stretched from the keyboard and the film gets longer by as much', async () => {
    const { host, root, blocks, press, tracks } = await setup(2)
    const total = () => Number(host.querySelector('[role="slider"][aria-label="Position dans le film"]')?.getAttribute('aria-valuemax'))
    const before = total()
    const junction = () => blocks('Étapes', '[data-item^="junction-"]')[0]
    await act(async () => junction().focus())
    expect(useAppStore.getState().filmSelection).toBe(`junction-${tracks[0].id}`)
    expect(host.querySelector('[data-testid="film-inspector"] h2')?.textContent).toBe('Transition 1')
    expect(host.querySelector('[data-testid="film-inspector"]')?.textContent).toContain('Entre « Jour 1 » et « Jour 2 »')
    // a nudge by one second: the junction is now the film's own, held 1 s longer
    await press(junction(), 'ArrowRight')
    expect(useAppStore.getState().settings.film.junctions).toEqual([
      { id: `junction-${tracks[0].id}`, afterTrackId: tracks[0].id, kind: 'fondu-noir', holdS: expect.closeTo(2.5, 1), night: true, recap: false },
    ])
    expect(total()).toBeGreaterThanOrEqual(before + 1)
    expect(junction().getAttribute('aria-label')).toContain('Fondu au noir · 2,5 s')
    expect(junction().getAttribute('aria-label')).not.toContain('par défaut')
    // back to the common transition from the inspector (the selection stays)
    expect(host.querySelector('[data-testid="film-inspector"]')?.textContent).toContain('Réglage propre à cette transition.')
    const reset = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="film-inspector"] button')).find(
      (b) => b.textContent === 'Reprendre le réglage commun',
    )!
    await act(async () => reset.click())
    expect(useAppStore.getState().settings.film.junctions).toEqual([])
    expect(useAppStore.getState().filmSelection).toBe(`junction-${tracks[0].id}`)
    act(() => root.unmount())
  })

  it('a stage takes the duration set from the keyboard, the inspector shows it and « Durée automatique » takes it back; the film follows', async () => {
    const { host, root, blocks, press, tracks } = await setup(2)
    const total = () => filmClockFor(getFilmSource()).totalTime()
    const before = total()
    const stage = () => blocks('Étapes', '[data-item^="stage-"]')[0]
    await act(async () => stage().focus())
    expect(host.querySelector('[data-testid="film-inspector"] h2')?.textContent).toBe('Étape 1')
    expect(useAppStore.getState().settings.film.stageDurations).toBeUndefined()
    // one second more than its share: the stage is set, the film is longer by as much
    await press(stage(), 'ArrowRight')
    expect(useAppStore.getState().settings.film.stageDurations).toEqual({ [tracks[0].id]: expect.any(Number) })
    expect(total()).toBeGreaterThanOrEqual(before + 0.9)
    expect(host.querySelector('[data-testid="film-inspector"]')?.textContent).toContain('Durée fixée')
    const auto = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="film-inspector"] button')).find(
      (b) => b.textContent === 'Durée automatique',
    )!
    await act(async () => auto.click())
    expect(useAppStore.getState().settings.film.stageDurations).toBeUndefined()
    expect(total()).toBeCloseTo(before, 1)
    act(() => root.unmount())
  })

  it('a cut is a thin block that holds nothing; the transition is changed from the inspector, « Utiliser pour toutes » reaches every junction', async () => {
    const { host, root, blocks, tracks } = await setup(3)
    await act(async () => useAppStore.getState().setFilmSelection(`junction-${tracks[0].id}`))
    const kind = host.querySelector<HTMLButtonElement>('[data-testid="film-inspector"] button[aria-haspopup="listbox"]')!
    await act(async () => kind.click())
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === 'Coupe')!.click())
    expect(blocks('Étapes', '[data-item^="junction-"][aria-label*=": Coupe"]')).toHaveLength(1)
    expect(host.querySelector('[data-testid="film-inspector"] input[type="range"]')).toBeNull()
    const all = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="film-inspector"] button')).find(
      (b) => b.textContent === 'Utiliser pour toutes les transitions',
    )!
    await act(async () => all.click())
    expect(blocks('Étapes', '[data-item^="junction-"][aria-label*=": Coupe"]')).toHaveLength(2)
    // the common transition is now a cut, and no junction keeps its own
    expect(useAppStore.getState().settings.film.junctionDefault).toMatchObject({ kind: 'coupe', holdS: 0 })
    expect(useAppStore.getState().settings.film.junctions ?? []).toEqual([])
    act(() => root.unmount())
  })

  it('a stage card is hidden by Delete, and comes back from the button of its transition', async () => {
    const { host, root, blocks, press, tracks } = await setup(2)
    const second = () => blocks('Textes', '[data-item^="card-"]')[1]
    await act(async () => second().focus())
    expect(useAppStore.getState().filmSelection).toBe(`card-stage-${tracks[0].id}`)
    expect(host.querySelector('[data-testid="film-inspector"] h2')?.textContent).toBe('Carte de l’étape 2')
    await press(second(), 'Delete')
    expect(blocks('Textes', '[data-item^="card-"]')).toHaveLength(1)
    expect(useAppStore.getState().settings.film.junctions).toEqual([{ id: `junction-${tracks[0].id}`, afterTrackId: tracks[0].id, card: { enabled: false } }])
    await act(async () => useAppStore.getState().setFilmSelection(`junction-${tracks[0].id}`))
    const button = (text: string) =>
      Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="film-inspector"] button')).find((b) => b.textContent === text)!
    await act(async () => button('Régler la carte de l’étape 2').click())
    expect(host.querySelector('[data-testid="film-inspector"]')?.textContent).toContain('Cette carte est masquée.')
    await act(async () => button('Afficher la carte').click())
    expect(blocks('Textes', '[data-item^="card-"]')).toHaveLength(2)
    expect(useAppStore.getState().settings.film.junctions ?? []).toEqual([])
    act(() => root.unmount())
  })

  it('the first stage card gives way to the opening title when it is on', async () => {
    const { root, blocks } = await setup(2)
    await act(async () => useAppStore.getState().setSetting('overlay', { ...DEFAULT_OVERLAY, enabled: true, ...TITLES }))
    expect(blocks('Textes', '[data-item^="card-"]').map((b) => b.getAttribute('aria-label')?.split(', de ')[0])).toEqual([
      "Titre d'ouverture",
      'Carte de clôture',
      'Carte : Étape 2 · Jour 2',
    ])
    act(() => root.unmount())
  })

  describe('reordering the stages', () => {
    const labels = (blocks: (name: string, selector: string) => HTMLElement[]) =>
      blocks('Étapes', '[data-item^="stage-"]').map((b) => b.getAttribute('aria-label')?.split(', de ')[0])
    const order = () => {
      const { tracks, settings } = useAppStore.getState()
      return filmSequenceOf(tracks, settings.race)!.stages.map((s) => s.track.name)
    }
    const pointer = (type: string, clientX: number) =>
      Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX }), { pointerId: 1, isPrimary: true, pointerType: 'mouse' })

    it('Alt + → moves a stage one place later, says so, and the lane, the cards and the order follow', async () => {
      const { host, root, blocks, press } = await setup(3)
      const first = () => blocks('Étapes', '[data-item^="stage-"]')[0]
      await act(async () => first().focus())
      await act(async () => void first().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true })))
      expect(order()).toEqual(['Jour 2', 'Jour 1', 'Jour 3'])
      expect(labels(blocks)).toEqual(['Étape 1 : Jour 2', 'Étape 2 : Jour 1', 'Étape 3 : Jour 3'])
      expect(host.querySelector('[data-testid="timeline"] [role="status"]')!.textContent).toBe('Étape « Jour 1 » déplacée en position 2 sur 3')
      // the block that moved keeps the focus, and Alt + ← brings it back
      expect(document.activeElement).toBe(blocks('Étapes', '[data-item^="stage-"]')[1])
      await press(document.activeElement as HTMLElement, 'ArrowLeft')
      expect(order()).toEqual(['Jour 2', 'Jour 1', 'Jour 3'])
      await act(
        async () =>
          void (document.activeElement as HTMLElement).dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }),
          ),
      )
      expect(order()).toEqual(['Jour 1', 'Jour 2', 'Jour 3'])
      act(() => root.unmount())
    })

    it('a stage dragged past the others lands after them: one undo step, the insertion line shown meanwhile, Escape cancels', async () => {
      HTMLElement.prototype.setPointerCapture ??= () => {}
      getSettingsHistory().clear()
      const { host, root, blocks } = await setup(3)
      getSettingsHistory().clear()
      const first = () => blocks('Étapes', '[data-item^="stage-"]')[0]
      await act(async () => void first().dispatchEvent(pointer('pointerdown', 0)))
      await act(async () => void first().dispatchEvent(pointer('pointermove', 1e6)))
      expect(first().dataset.lifted).toBeDefined()
      expect(host.querySelector('[data-testid="timeline-guide-tag"]')!.textContent).toBe('Étape 3')
      // Escape: nothing moves
      await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
      expect(host.querySelector('[data-testid="timeline-block"][data-lifted]')).toBeNull()
      await act(async () => void first().dispatchEvent(pointer('pointerup', 1e6)))
      expect(order()).toEqual(['Jour 1', 'Jour 2', 'Jour 3'])
      // again, released: Jour 1 last
      await act(async () => void first().dispatchEvent(pointer('pointerdown', 0)))
      await act(async () => void first().dispatchEvent(pointer('pointermove', 1e6)))
      await act(async () => void first().dispatchEvent(pointer('pointerup', 1e6)))
      expect(order()).toEqual(['Jour 2', 'Jour 3', 'Jour 1'])
      expect(host.querySelector('[data-testid="timeline-block"][data-lifted]')).toBeNull()
      await act(async () => getSettingsHistory().undo())
      expect(order()).toEqual(['Jour 1', 'Jour 2', 'Jour 3'])
      expect(getSettingsHistory().getState().canUndo).toBe(false)
      act(() => root.unmount())
    })

    it('a press on a stage without a drag only selects it', async () => {
      const { root, blocks, tracks } = await setup(3)
      const block = () => blocks('Étapes', '[data-item^="stage-"]')[1]
      await act(async () => void block().dispatchEvent(pointer('pointerdown', 10)))
      await act(async () => void block().dispatchEvent(pointer('pointerup', 10)))
      expect(useAppStore.getState().filmSelection).toBe(`stage-${tracks[1].id}`)
      expect(order()).toEqual(['Jour 1', 'Jour 2', 'Jour 3'])
      act(() => root.unmount())
    })
  })
})

describe('Timeline — several keys at once', () => {
  const setup = async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    HTMLElement.prototype.setPointerCapture ??= () => {}
    useExportStore.setState({ phase: 'idle' })
    useAppStore.getState().setProgress(0)
    const segments = [{ points: [0, 1, 2, 3].map((i) => ({ lon: 6.8 + i * 0.01, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })], filmSelection: null, filmKeys: [] })
    const camera = addCameraKey(DEFAULT_FILM, 200, { distance: 1, pitchDeg: 30, headingOffsetDeg: 0 })
    const param = addParamKey(camera.film, 600, 'exposure', 0.5)
    const marker = addMarkerKey(param.film, 1000, { kind: DEFAULT_SETTINGS.marker.kind, figure: DEFAULT_SETTINGS.marker.figure })
    await act(async () => useAppStore.getState().setSetting('film', marker.film))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline />))
    const keys = () => Array.from(host.querySelectorAll<HTMLElement>('[data-testid="timeline-key"]'))
    const content = keys()[0].closest('[data-testid="timeline-lane"]')!.parentElement!
    // jsdom lays nothing out: the keys sit side by side, one lane under the other
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON() {} }) as DOMRect
    content.getBoundingClientRect = () => rect(0, 0, 1000, 300)
    keys().forEach((k, i) => (k.getBoundingClientRect = () => rect(10 + i * 100, 20 + i * 30, 10, 10)))
    const pointer = (type: string, clientX: number, clientY = 0, init: MouseEventInit = {}) =>
      Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY, ...init }), {
        pointerId: 1,
        isPrimary: true,
        pointerType: 'mouse',
      })
    const fire = (el: Element, event: Event) => act(async () => void el.dispatchEvent(event))
    const film = () => useAppStore.getState().settings.film
    return { host, root, keys, content, pointer, fire, film, ids: [camera.id, param.id, marker.id], original: marker.film }
  }

  it('a held key is a square, and the name of a key says its type unless it is the default one', async () => {
    const { root, keys, film } = await setup()
    const looks = () => keys().map((k) => k.classList.contains('rotate-45'))
    expect(looks()).toEqual([true, true, false])
    for (const k of keys()) expect(`${k.title}${k.getAttribute('aria-label')}`).not.toContain('·')
    const { cameraKeys, paramKeys, markerKeys } = film()
    await act(async () =>
      useAppStore.getState().setSetting('film', {
        ...film(),
        cameraKeys: [{ ...cameraKeys[0], ease: 'fixe' }],
        paramKeys: [{ ...paramKeys[0], ease: 'reguliere' }],
        markerKeys: [{ ...markerKeys[0], cut: true }],
      }),
    )
    expect(looks()).toEqual([false, true, false])
    keys().forEach((k, i) => {
      const type = ['· Maintien', '· Linéaire', '· Coupe franche'][i]
      expect(k.title).toContain(type)
      expect(k.getAttribute('aria-label')).toContain(type)
    })
    act(() => root.unmount())
  })

  it('a Ctrl + drag rectangle on the background selects the keys it touches, Delete removes them in one undo step', async () => {
    const { root, keys, content, pointer, fire, film, ids, original, host } = await setup()
    const ctrl = { ctrlKey: true }
    await fire(content, pointer('pointerdown', 0, 0, ctrl))
    // the playhead did not move: this press draws a rectangle
    expect(useAppStore.getState().playback.progress).toBe(0)
    await fire(content, pointer('pointermove', 150, 100, ctrl))
    expect(host.querySelector('[data-testid="timeline-marquee"]')).not.toBeNull()
    expect(keys().map((k) => k.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false'])
    await fire(content, pointer('pointerup', 150, 100, ctrl))
    expect(host.querySelector('[data-testid="timeline-marquee"]')).toBeNull()
    expect(useAppStore.getState().filmKeys).toEqual([ids[0], ids[1]])
    expect(useAppStore.getState().filmSelection).toBeNull()
    expect(keys().map((k) => k.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false'])
    expect(document.activeElement).toBe(keys()[0])

    await fire(keys()[0], new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
    expect([film().cameraKeys.length, film().paramKeys.length, film().markerKeys.length]).toEqual([0, 0, 1])
    expect(useAppStore.getState().filmKeys).toEqual([])
    await act(async () => getSettingsHistory().undo())
    expect(film().cameraKeys).toEqual(original.cameraKeys)
    expect(film().paramKeys).toEqual(original.paramKeys)
    act(() => root.unmount())
  })

  it('a plain press on the background still moves the playhead, a rectangle that touches nothing selects nothing', async () => {
    const { root, content, pointer, fire, ids } = await setup()
    await fire(content, pointer('pointerdown', 40, 5))
    expect(useAppStore.getState().playback.progress).toBeGreaterThan(0)
    await fire(content, pointer('pointerup', 40, 5))
    await act(async () => useAppStore.getState().setFilmKeys([ids[0], ids[1]]))
    await fire(content, pointer('pointerdown', 500, 200, { ctrlKey: true }))
    await fire(content, pointer('pointermove', 600, 250, { ctrlKey: true }))
    await fire(content, pointer('pointerup', 600, 250, { ctrlKey: true }))
    expect(useAppStore.getState().filmKeys).toEqual([])
    expect(useAppStore.getState().filmSelection).toBeNull()
    act(() => root.unmount())
  })

  it('dragging a key of the selection moves the whole selection in one undo step, a press without moving selects the key alone', async () => {
    const { root, keys, content, pointer, fire, film, ids, original } = await setup()
    await act(async () => useAppStore.getState().setFilmKeys([ids[0], ids[1]]))
    await fire(keys()[0], pointer('pointerdown', 0))
    // pressing a key of the group keeps the group
    expect(useAppStore.getState().filmKeys).toEqual([ids[0], ids[1]])
    await fire(keys()[0], pointer('pointermove', 20))
    await fire(keys()[0], pointer('pointerup', 20))
    expect(film().cameraKeys[0].atM).toBeGreaterThan(original.cameraKeys[0].atM)
    expect(film().paramKeys[0].atM).toBeGreaterThan(original.paramKeys[0].atM)
    expect(film().markerKeys).toEqual(original.markerKeys)
    expect(useAppStore.getState().filmKeys).toEqual([ids[0], ids[1]])
    await act(async () => getSettingsHistory().undo())
    expect(film().cameraKeys).toEqual(original.cameraKeys)
    expect(film().paramKeys).toEqual(original.paramKeys)

    await fire(keys()[1], pointer('pointerdown', 0))
    await fire(content, pointer('pointerup', 0))
    expect(useAppStore.getState().filmKeys).toEqual([])
    expect(useAppStore.getState().filmSelection).toBe(ids[1])
    act(() => root.unmount())
  })

  it('Ctrl + click adds a key to the selection or removes it; so do Ctrl + Enter and the arrows move the group from the keyboard', async () => {
    const { root, keys, content, pointer, fire, film, ids } = await setup()
    await act(async () => useAppStore.getState().setFilmSelection(ids[0]))
    await fire(keys()[2], pointer('pointerdown', 0, 0, { ctrlKey: true }))
    await fire(content, pointer('pointerup', 0, 0, { ctrlKey: true }))
    expect(useAppStore.getState().filmKeys).toEqual([ids[0], ids[2]])
    await fire(keys()[1], new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
    expect(useAppStore.getState().filmKeys).toEqual([ids[0], ids[2], ids[1]])
    await fire(keys()[1], new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
    const before = [film().cameraKeys[0].atM, film().markerKeys[0].atM]
    await fire(keys()[0], new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    expect(film().cameraKeys[0].atM).toBeLessThan(before[0])
    expect(film().markerKeys[0].atM).toBeLessThan(before[1])
    // one key left in the selection: it is the block selected, the inspector's
    await fire(keys()[0], pointer('pointerdown', 0, 0, { ctrlKey: true }))
    await fire(content, pointer('pointerup', 0, 0, { ctrlKey: true }))
    expect(useAppStore.getState().filmKeys).toEqual([])
    expect(useAppStore.getState().filmSelection).toBe(ids[2])
    // a block selected on its own replaces a group
    await act(async () => useAppStore.getState().setFilmKeys([ids[0], ids[1]]))
    await act(async () => useAppStore.getState().setFilmSelection('opening'))
    expect(useAppStore.getState().filmKeys).toEqual([])
    act(() => root.unmount())
  })
})

describe('Timeline of a phone that is turned', () => {
  it('shows its lanes once centred, and starts as a strip each time it is on its side', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const matchMedia = window.matchMedia
    // a phone on its side: the timeline starts folded into a strip
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline />))
    expect(host.querySelector('[data-testid="timeline"]')!.hasAttribute('data-folded')).toBe(true)
    expect(host.querySelector('[data-testid="timeline-scroller"]')).toBeNull()
    // turned upright: the same timeline, centred
    await act(async () => root.render(<Timeline centred />))
    expect(host.querySelector('[data-testid="timeline"]')!.hasAttribute('data-folded')).toBe(false)
    expect(host.querySelector('[data-testid="timeline-scroller"]')).not.toBeNull()
    // unfolded in landscape, then turned upright and back: a strip again
    await act(async () => root.render(<Timeline />))
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Déplier les pistes"]')!.click())
    expect(host.querySelector('[data-testid="timeline"]')!.hasAttribute('data-folded')).toBe(false)
    await act(async () => root.render(<Timeline centred />))
    await act(async () => root.render(<Timeline />))
    expect(host.querySelector('[data-testid="timeline"]')!.hasAttribute('data-folded')).toBe(true)
    window.matchMedia = matchMedia
    act(() => root.unmount())
  })
})

describe('Inspector of a marker key with a 3D model', () => {
  it('offers « Couleur du modèle » only with « De la trace »; « Naturelles » keeps the colours of the model', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const { settings, setSetting, setFilmSelection } = useAppStore.getState()
    const added = addMarkerKey(DEFAULT_FILM, 100, { kind: 'figurine' } as never)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => {
      setSetting('film', added.film)
      setSetting('marker', { ...settings.marker, kind: 'figurine', model3d: true, modelColors: 'natural' })
      setFilmSelection(added.id)
    })
    await act(async () => root.render(<FilmInspector />))
    const modelColour = () => host.querySelector('button[aria-label="Couleur du modèle"]')
    expect(modelColour()).toBeNull()
    await act(async () => setSetting('marker', { ...useAppStore.getState().settings.marker, modelColors: 'track' }))
    expect(modelColour()).not.toBeNull()
    act(() => root.unmount())
    await act(async () => {
      setFilmSelection(null)
      setSetting('marker', settings.marker)
      setSetting('film', settings.film)
    })
  })
})

describe('Inspector of a « Vue du sommet » stop', () => {
  it('« Tour d’horizon »: a drag of a handle or of the sector is one undo step, the arrows move a handle, a double click gives the full turn', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const segments = [{ points: [45.9, 45.91, 45.92].map((lat, i) => ({ lon: 6.8, lat, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const { settings, setSetting, setFilmSelection } = useAppStore.getState()
    const history = getSettingsHistory()
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => {
      setSetting('film', { ...DEFAULT_FILM, stops: [{ id: 's', atM: 1000, durationS: 30, camera: 'sommet', fromDeg: 0, turnDeg: 90 }] })
      setFilmSelection('s')
    })
    await act(async () => root.render(<FilmInspector />))
    const sweep = () => {
      const { fromDeg, turnDeg } = useAppStore.getState().settings.film.stops[0]
      return [fromDeg, turnDeg]
    }
    const dial = host.querySelector('[data-testid="summit-dial"]')!
    dial.getBoundingClientRect = () => new DOMRect(0, 0, 192, 192)
    dial.setPointerCapture = () => {}
    /** drags through these bearings, on a circle of `radius` px around the centre of the dial */
    const drag = (bearings: number[], radius: number) =>
      act(async () => {
        const event = (type: string, deg: number) => {
          const a = (deg * Math.PI) / 180
          dial.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, clientX: 96 + radius * Math.sin(a), clientY: 96 - radius * Math.cos(a) }))
        }
        event('pointerdown', bearings[0])
        for (const deg of bearings.slice(1)) event('pointermove', deg)
        event('pointerup', bearings.at(-1)!)
      })
    history.clear()
    await drag([90, 120, 140], 76)
    expect(sweep()).toEqual([0, 140])
    await drag([70, 50, 30], 30)
    expect(sweep()).toEqual([320, 140])
    expect(host.textContent).toContain('140° · du nord-ouest à l’est')
    // two drags, two steps
    await act(async () => history.undo())
    expect(sweep()).toEqual([0, 140])
    await act(async () => history.undo())
    expect(sweep()).toEqual([0, 90])
    expect(history.getState().canUndo).toBe(false)
    const [start, end] = host.querySelectorAll('[role="slider"][aria-valuetext*="·"]')
    const press = (handle: Element, key: string, shiftKey = false) =>
      act(async () => void handle.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true })))
    await press(end, 'ArrowRight')
    await press(start, 'ArrowLeft', true)
    expect(sweep()).toEqual([359, 96])
    expect(start.getAttribute('aria-valuetext')).toBe('359° · au nord')
    await act(async () => void dial.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    expect(sweep()).toEqual([undefined, undefined])
    act(() => root.unmount())
    await act(async () => {
      setFilmSelection(null)
      setSetting('film', settings.film)
    })
  })
})

describe('Inspector of a marker keyframe', () => {
  it('« Transition »: a cross-fade, not written, or a cut', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const { settings, setSetting, setFilmSelection } = useAppStore.getState()
    const added = addMarkerKey(DEFAULT_FILM, 100, { kind: 'boule', figure: 'auto' })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => {
      setSetting('film', added.film)
      setFilmSelection(added.id)
    })
    await act(async () => root.render(<FilmInspector />))
    expect(host.textContent).toContain('Image clé : Marqueur')
    const pick = (value: string) => act(async () => host.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!.click())
    const cut = () => useAppStore.getState().settings.film.markerKeys[0].cut
    await pick('cut')
    expect(cut()).toBe(true)
    expect(host.textContent).toContain('L’aspect change d’un coup')
    await pick('fade')
    expect(cut()).toBeUndefined()
    act(() => root.unmount())
    await act(async () => {
      setFilmSelection(null)
      setSetting('film', settings.film)
    })
  })
})

describe('Inspector of a camera or parameter keyframe', () => {
  it('« Interpolation » off on the last key, with the reason; the default choice is not written', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const { settings, setSetting, setFilmSelection } = useAppStore.getState()
    const key = (id: string, atM: number) => ({ id, atM, distance: 1, pitchDeg: 30, headingOffsetDeg: 0 })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => {
      setSetting('film', { ...DEFAULT_FILM, cameraKeys: [key('camera-1', 200), key('camera-2', 900)] })
      setFilmSelection('camera-1')
    })
    await act(async () => root.render(<FilmInspector />))
    const choice = () => host.querySelector<HTMLElement>('[id$="-ease"]')
    expect(choice()?.textContent).toContain('Lissage')
    const eases = () => useAppStore.getState().settings.film.cameraKeys.map((k) => k.ease)
    const pick = async (label: string) => {
      await act(async () => choice()!.click())
      await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.startsWith(label))!.click())
    }
    const hint = () => host.querySelector('[id$="-ease-hint"]')!.textContent
    const disabled = () => choice()!.matches(':disabled, [data-disabled]') || choice()!.querySelector(':disabled') !== null
    expect(disabled()).toBe(false)
    await pick('Linéaire')
    expect(hint()).toContain('vitesse constante')
    expect(eases()).toEqual(['reguliere', undefined])
    await pick('Lissage')
    expect(eases()).toEqual([undefined, undefined])
    // the last key leads to no other one
    await act(async () => setFilmSelection('camera-2'))
    expect(disabled()).toBe(true)
    expect(hint()).toContain('Dernière image clé')
    // a parameter key: the same choice, up to the last key of its own parameter
    const paramKeys = [
      { id: 'param-1', atM: 200, param: 'exposure' as const, value: 0 },
      { id: 'param-2', atM: 600, param: 'exposure' as const, value: 1 },
      { id: 'param-3', atM: 900, param: 'warmth' as const, value: 0 },
    ]
    await act(async () => {
      setSetting('film', { ...DEFAULT_FILM, paramKeys })
      setFilmSelection('param-1')
    })
    await pick('Maintien')
    expect(useAppStore.getState().settings.film.paramKeys.map((k) => k.ease)).toEqual(['fixe', undefined, undefined])
    await pick('Lissage')
    expect(useAppStore.getState().settings.film.paramKeys[0].ease).toBeUndefined()
    await act(async () => setFilmSelection('param-2'))
    expect(disabled()).toBe(true)
    act(() => root.unmount())
    await act(async () => {
      setFilmSelection(null)
      setSetting('film', settings.film)
    })
  })
})

describe('Film options of the timeline', () => {
  it('offers « Baisser toutes les musiques sous les vidéos » only with a music and a video with its sound', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const { settings, setSetting } = useAppStore.getState()
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline />))
    await act(async () => setSetting('film', DEFAULT_FILM))
    const duck = async () => {
      await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Options du film"]')!.click())
      const shown = (document.body.textContent ?? '').includes('Baisser toutes les musiques sous les vidéos')
      await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
      await act(async () => void document.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
      return shown
    }
    expect(await duck()).toBe(false)
    const music = { id: 'audio-1', src: 'music-1', startS: 0, durationS: 10, inS: 0, volume: 1, fadeInS: 0, fadeOutS: 0 }
    const video = { id: 'media-1', src: 'video-1', kind: 'video', startS: 2, durationS: 4, muted: false, volume: 1 }
    await act(async () => setSetting('film', { ...DEFAULT_FILM, audio: [music], media: [video] } as never))
    expect(await duck()).toBe(true)
    act(() => root.unmount())
    await act(async () => setSetting('film', settings.film))
  })
})

describe('Timeline: the modes of the interface', () => {
  it('shows Plans, Vitesse, Textes, Médias and Musique from Confirmé on, the stops on the flight bar of Plans', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })], settings: DEFAULT_SETTINGS })
    useExportStore.setState({ phase: 'idle' })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline />))
    const lanes = () => Array.from(host.querySelectorAll('[data-testid="timeline-lane"]')).map((l) => l.getAttribute('aria-label'))
    await act(async () => setPreferences({ uiMode: 'confirme' }))
    expect(lanes()).toEqual(['Plans', 'Vitesse', 'Textes', 'Médias', 'Musique'])
    await act(async () => setPreferences({ uiMode: 'expert' }))
    expect(lanes()).toEqual(['Plans', 'Vitesse', 'Textes', 'Médias', 'Musique'])
    act(() => root.unmount())
  })

  it('draws the name of a stop too short for it beside the block, whole, and puts it back inside once zoomed in', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    const track = buildTrack({ name: 'Sortie', source: 'gpx', segments })
    useAppStore.setState({ tracks: [track], filmSelection: null })
    const settings = useAppStore.getState().settings
    const stop = { id: 'stop-court', atM: track.stats.distanceM / 2, durationS: 3, camera: 'orbite' as const, label: 'Col du Grand Saint-Florent' }
    await act(async () => useAppStore.getState().setSetting('film', { ...DEFAULT_FILM, autoStops: false, stops: [stop] }))
    useExportStore.setState({ phase: 'idle' })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline />))
    const block = () => host.querySelector<HTMLElement>('[data-item="stop-court"]')!
    const names = () => Array.from(host.querySelectorAll('[data-testid="timeline-block-label"]')).map((n) => n.textContent)
    // too narrow for its name: no cut text in the block, the whole name on a flag over it, hidden from the accessibility tree
    expect(block().textContent).toBe('')
    expect(names()).toContain('Col du Grand Saint-Florent')
    expect(host.querySelector('[data-testid="timeline-block-label"]')?.getAttribute('aria-hidden')).toBe('true')
    expect(block().getAttribute('title')).toBe('Col du Grand Saint-Florent')
    // the lane leaves the room for its row of flags
    expect(block().closest<HTMLElement>('[data-testid="timeline-lane"]')!.style.marginTop).not.toBe('')
    // zoomed in, the block is wide enough: the name goes back inside
    const zoomIn = host.querySelector<HTMLElement>('button[aria-label="Zoom avant"]')!
    for (let i = 0; i < 12; i++) await act(async () => zoomIn.click())
    expect(block().textContent).toBe('Col du Grand Saint-Florent')
    expect(names()).not.toContain('Col du Grand Saint-Florent')
    expect(block().closest<HTMLElement>('[data-testid="timeline-lane"]')!.style.marginTop).toBe('')
    act(() => root.unmount())
    useAppStore.getState().setSetting('film', settings.film)
  })
})

describe('Timeline: photos added', () => {
  it('a photo taken along the track goes where the marker passes there, and « Annuler » puts it back at the playhead', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon, i) => ({ lon, lat: 45.9, ele: 1000 + i * 10 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })], settings: DEFAULT_SETTINGS })
    useExportStore.setState({ phase: 'idle' })
    useToastStore.setState({ toasts: [] })
    photo.exif = { lon: 6.81, lat: 45.9 }
    useAppStore.getState().setProgress(0, 0)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Timeline />))
    const drop = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [new File(['x'], 'col.jpg', { type: 'image/jpeg' })], types: ['Files'] } })
    await act(async () => {
      host.querySelector('[data-timeline]')!.dispatchEvent(drop)
      await new Promise((done) => setTimeout(done, 0))
    })
    const startS = () => useAppStore.getState().settings.film.media.map((m) => m.startS)
    // half way along the track: half way through the flight, not at the playhead (the start of the film)
    const clock = filmClockFor(getFilmSource())
    expect(startS()).toHaveLength(1)
    expect(startS()[0]).toBeCloseTo(clock.flightTimeAtProgress(0.5), 0)
    const toast = useToastStore.getState().toasts.at(-1)!
    expect(toast.text).toContain('elle est placée')
    expect(toast.action?.label).toBe('Annuler')
    await act(async () => toast.action!.run())
    expect(startS()).toEqual([0])
    act(() => root.unmount())
    useAppStore.setState({ settings: DEFAULT_SETTINGS })
  })
})
