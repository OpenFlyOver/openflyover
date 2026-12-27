// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTrack } from './import/stats'
import { getPlatform } from './platform'

/** renders of the mocked heavy parts, by name; each leaves a mark to find which tab holds it */
const renders = vi.hoisted(() => new Map<string, number>())
const counted = (name: string) => () => {
  renders.set(name, (renders.get(name) ?? 0) + 1)
  return <i data-mock={name} />
}
vi.mock('./ui/Stage', () => ({ Stage: counted('Stage') }))
vi.mock('./ui/Timeline', () => ({ Timeline: counted('Timeline') }))
vi.mock('./ui/TrackList', () => ({ TrackList: counted('TrackList') }))
vi.mock('./ui/SettingsPanel', () => ({
  MapSettings: counted('MapSettings'),
  WeatherSettings: counted('WeatherSettings'),
  LightSettings: counted('LightSettings'),
}))
vi.mock('./ui/TrackMarkerSection', () => ({ TrackStyleSection: counted('TrackStyleSection'), MarkerSection: counted('MarkerSection') }))
vi.mock('./ui/LandmarkPanel', async () => {
  const { SectionLink } = await import('./ui/PanelSection')
  const mark = counted('LandmarkPanel')
  // a link to a section that the shell draws itself (the other panels are mocked)
  return {
    LandmarkPanel: () => (
      <>
        {mark()}
        <SectionLink title="shell.section.offline" />
      </>
    ),
  }
})
vi.mock('./ui/LabelSettings', () => ({ LabelSection: counted('LabelSection') }))
vi.mock('./ui/WeatherPanel', () => ({ WeatherPanel: counted('WeatherPanel'), WeatherSection: counted('WeatherPanel') }))
vi.mock('./ui/GradingPanel', () => ({ GradingPanel: counted('GradingPanel') }))
vi.mock('./ui/CameraPanel', () => ({ CameraPanel: counted('CameraPanel') }))
vi.mock('./ui/LensPanel', () => ({ LensPanel: counted('LensPanel') }))
vi.mock('./ui/OverlayPanel', () => ({ OverlayPanel: counted('OverlayPanel') }))
vi.mock('./ui/ProjectPanel', () => ({ ProjectPanel: counted('ProjectPanel') }))
vi.mock('./ui/OfflinePanel', () => ({ OfflinePanel: counted('OfflinePanel') }))
vi.mock('./ui/PreferencesPanel', () => ({ PreferencesPanel: counted('PreferencesPanel') }))

const { default: App } = await import('./App')
const { useAppStore } = await import('./state/store')
const { PREFERENCES_KEY, setPreferences, usePreferences } = await import('./ui/preferences')
const { useTour } = await import('./ui/tourSteps')

// a tour started by a slower test before (its 1.5 s delay) stays open in its store: every test starts without it
beforeEach(() => useTour.setState({ open: false, step: 0, steps: [] }))

/** names of the mocked parts shown in tab `tab` */
const mocksIn = (tab: string) => [...document.querySelectorAll(`[data-testid="tab-panel-${tab}"] [data-mock]`)].map((el) => el.getAttribute('data-mock'))

/** the tab panel shown, by tab */
const shownTab = () => document.querySelector('[data-testid^="tab-panel-"]:not([data-inert="true"])')?.getAttribute('data-testid')?.replace('tab-panel-', '')
const railTab = (group: string) => document.querySelector<HTMLElement>(`[role="tab"][data-testid="tab-${group}"]`)!
/** opens the group (a click on the open one folds the panel: left alone) */
const openGroup = (group: string) => act(async () => (railTab(group).getAttribute('aria-selected') === 'true' ? undefined : railTab(group).click()))
const groupSwitch = () => [...document.querySelectorAll<HTMLElement>('[data-testid="tab-group-switch"] button')]
/** every tab the rail leads to: each group, and the buttons of its switch */
async function reachableTabs() {
  const tabs: (string | undefined)[] = []
  for (const group of [...document.querySelectorAll('[role="tab"]')].map((el) => el.getAttribute('data-testid')!.replace('tab-', ''))) {
    await openGroup(group)
    const buttons = groupSwitch().length
    if (buttons === 0) tabs.push(shownTab())
    for (let i = 0; i < buttons; i++) {
      await act(async () => groupSwitch()[i].click())
      tabs.push(shownTab())
    }
  }
  return tabs
}

describe('App shell', () => {
  it('switches tabs without rendering the panels, the stage or the timeline again', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollIntoView = () => {} // not in jsdom
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon) => ({ lon, lat: 45.9 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<App />))
    const before = new Map(renders)
    expect(before.get('CameraPanel')).toBeGreaterThan(0)

    // a group of the rail, then the button of its switch (the last tab of the group that is shown)
    for (const [group, button, tab] of [
      ['decor', 0, 'carte'],
      ['camera', 0, 'survol'],
      ['projet', 0, 'projet'],
      ['reglages', 0, 'reglages'],
    ] as const) {
      await openGroup(group)
      if (groupSwitch().length > 0) await act(async () => groupSwitch()[button].click())
      // the shown panel is the only tab panel; the other nine stay mounted, inert
      expect([...document.querySelectorAll('[role="tabpanel"]')].map((el) => el.getAttribute('data-testid'))).toEqual([`tab-panel-${tab}`])
      expect(document.querySelectorAll('[data-testid^="tab-panel-"][data-inert="true"]')).toHaveLength(9)
      expect(railTab(group).getAttribute('aria-selected')).toBe('true')
    }
    expect(renders).toEqual(before)

    // the track, its line and its marker settings in « Trace »; the map, its landmarks and the 3D labels in « Carte »
    expect(mocksIn('trace')).toEqual(['TrackList', 'TrackStyleSection', 'MarkerSection'])
    expect(mocksIn('carte')).toEqual(['MapSettings', 'LandmarkPanel', 'LabelSection'])
    expect(mocksIn('reglages')).toEqual(['PreferencesPanel'])
    act(() => root.unmount())
  })

  it('leaves out the tabs a mode hides, unless one of their settings is modified, and moves off a tab that goes', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollIntoView = () => {}
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon) => ({ lon, lat: 45.9 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<App />))
    const selected = () => document.querySelector('[role="tab"][aria-selected="true"]')!.getAttribute('data-testid')
    // Expert is the app as it was: every tab
    expect(await reachableTabs()).toEqual(['trace', 'carte', 'meteo', 'lumiere', 'survol', 'objectif', 'habillage', 'projet', 'reglages'])

    await act(async () => setPreferences({ uiMode: 'confirme' }))
    expect(await reachableTabs()).toEqual(['trace', 'carte', 'meteo', 'lumiere', 'survol', 'habillage', 'projet', 'reglages'])
    // a modified setting of a hidden tab brings it back, and only while it is modified
    const { settings, setSetting } = useAppStore.getState()
    await act(async () => setSetting('lens', { ...settings.lens, flare: 0.5 }))
    expect(await reachableTabs()).toContain('objectif')
    await act(async () => setSetting('lens', settings.lens))
    expect(await reachableTabs()).not.toContain('objectif')

    // the express mode: its own tab for the film in place of the editor's, whatever is modified
    await act(async () => setSetting('lens', { ...settings.lens, flare: 0.5 }))
    await act(async () => setPreferences({ uiMode: 'debutant' }))
    expect(await reachableTabs()).toEqual(['film', 'projet', 'reglages'])
    await act(async () => setSetting('lens', settings.lens))
    // the tab that was open is gone: the first one takes its place, here and back in the editor
    await openGroup('film')
    await act(async () => setPreferences({ uiMode: 'expert' }))
    expect(selected()).toBe('tab-trace')
    act(() => root.unmount())
    document.body.innerHTML = ''
  })
})

describe('App shell: the tabs in five groups', () => {
  it('groups the tabs in five on a computer; a group opens the tab of it last shown, the panel switches between its tabs', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollIntoView = () => {}
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon) => ({ lon, lat: 45.9 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<App />))
    const rail = () => [...document.querySelectorAll('[role="tab"]')].map((el) => el.textContent)
    const switches = () => groupSwitch().map((b) => b.textContent)
    // « Réglages » is the gear at the foot of the rail on a computer
    expect(rail()).toEqual(['Trace', 'Scène', 'Caméra', 'Habillage', 'Projet', 'Réglages'])

    await openGroup('decor')
    expect(shownTab()).toBe('carte')
    expect(switches()).toEqual(['Carte', 'Météo', 'Lumière'])
    await act(async () => groupSwitch()[1].click())
    expect(shownTab()).toBe('meteo')
    // another group, then back: Météo again
    await openGroup('camera')
    expect(shownTab()).toBe('survol')
    expect(switches()).toEqual(['Survol', 'Objectif'])
    await openGroup('decor')
    expect(shownTab()).toBe('meteo')
    // a group of one tab has no switch
    await openGroup('habillage')
    expect(switches()).toEqual([])
    act(() => root.unmount())
    document.body.innerHTML = ''
  })

  it('opens the group and the tab of a section found with Ctrl+K', async () => {
    getPlatform().storage.set(PREFERENCES_KEY, JSON.stringify({ language: 'fr' }))
    // the tab a test before left open is remembered: start from the first one
    getPlatform().storage.remove('openflyover.shell.v1')
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollIntoView = () => {}
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon) => ({ lon, lat: 45.9 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<App />))
    expect(shownTab()).toBe('trace')
    // no question about the number of settings in front of the search
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })))
    const results = () => [...document.querySelectorAll<HTMLElement>('[data-testid="settings-search-results"] [role="option"]')]
    // the field tells a screen reader which result the arrows are on
    const field = document.querySelector<HTMLInputElement>('[role="combobox"]')!
    expect(field.getAttribute('aria-activedescendant')).toBe(results()[0].id)
    await act(async () => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
    expect(field.getAttribute('aria-activedescendant')).toBe(results()[1].id)
    expect(results()[1].getAttribute('aria-selected')).toBe('true')
    await act(async () =>
      results()
        .find((b) => b.textContent?.startsWith('Soleil'))!
        .click(),
    )
    expect(shownTab()).toBe('lumiere')
    expect(railTab('decor').getAttribute('aria-selected')).toBe('true')
    act(() => root.unmount())
    document.body.innerHTML = ''
    getPlatform().storage.remove(PREFERENCES_KEY)
  })

  it('opens the tab and the section that a link of a panel names, unfolded', async () => {
    getPlatform().storage.set(PREFERENCES_KEY, JSON.stringify({ language: 'fr' }))
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollIntoView = () => {}
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon) => ({ lon, lat: 45.9 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<App />))
    await openGroup('decor')
    await act(async () => groupSwitch()[0].click())
    expect(shownTab()).toBe('carte')
    const section = document.querySelector<HTMLDetailsElement>('details[data-panel-section="Hors ligne"]')!
    section.open = false
    const link = document.querySelector<HTMLButtonElement>('[data-testid="tab-panel-carte"] [data-testid="section-link"]')!
    expect(link.textContent).toBe('Hors ligne')
    await act(async () => link.click())
    // the section opens on the frame after the tab is drawn
    await act(() => new Promise((done) => requestAnimationFrame(done)))
    expect(shownTab()).toBe('projet')
    expect(section.open).toBe(true)
    act(() => root.unmount())
    document.body.innerHTML = ''
    getPlatform().storage.remove(PREFERENCES_KEY)
  })

  it('shows « Projet » alone on the home screen, without a switch', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollIntoView = () => {}
    useAppStore.setState({ tracks: [] })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<App />))
    expect([...document.querySelectorAll('[role="tab"]')].map((el) => el.textContent)).toEqual(['Projet'])
    expect(groupSwitch()).toHaveLength(0)
    act(() => root.unmount())
    document.body.innerHTML = ''
  })
})

describe('App shell: the bar of a selected block on a phone', () => {
  it('offers « Couper » and « Dupliquer » for a text, not for a stop', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollIntoView = () => {}
    const matchMedia = window.matchMedia
    // a phone upright: the bottom sheets and the block bar
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 699px'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia
    const segments = [{ points: [6.8, 6.81, 6.82].map((lon) => ({ lon, lat: 45.9 })) }]
    useAppStore.setState({ tracks: [buildTrack({ name: 'Sortie', source: 'gpx', segments })] })
    const { addStop, addText } = await import('./film/timeline')
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<App />))
    const bar = () => [...document.querySelectorAll('[role="toolbar"][aria-label="Élément sélectionné"] button')].map((b) => b.textContent)
    const { settings, setSetting, setFilmSelection } = useAppStore.getState()
    const text = addText(settings.film, 0)
    await act(async () => {
      setSetting('film', text.film)
      setFilmSelection(text.id)
    })
    expect(bar()).toEqual(['Terminé', 'Modifier', 'Couper', 'Dupliquer', 'Supprimer'])
    const stop = addStop(useAppStore.getState().settings.film, 100)
    await act(async () => {
      setSetting('film', stop.film)
      setFilmSelection(stop.id)
    })
    expect(bar()).toEqual(['Terminé', 'Modifier', 'Supprimer'])
    await act(async () => {
      setFilmSelection(null)
      setSetting('film', settings.film)
    })
    window.matchMedia = matchMedia
    act(() => root.unmount())
    document.body.innerHTML = ''
  })
})

describe('First launch: « Combien de réglages voulez-vous voir ? »', () => {
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
  const launch = async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollIntoView = () => {}
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<App />))
    return root
  }
  const clean = async (root: ReturnType<typeof createRoot>) => {
    await act(async () => root.unmount())
    document.body.innerHTML = ''
    getPlatform().storage.remove(PREFERENCES_KEY)
    usePreferences.setState({ uiMode: 'expert' })
  }

  it('is asked on a device that stored nothing; Débutant is preselected and Continuer keeps the choice', async () => {
    getPlatform().storage.remove(PREFERENCES_KEY)
    const root = await launch()
    expect(dialog()!.textContent).toContain('Combien de réglages voulez-vous voir\u00a0?')
    const radios = [...dialog()!.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    expect(radios.map((r) => r.labels?.[0]?.textContent)).toEqual([
      'DébutantUne trace, un film automatique, un bouton pour exporter.',
      'ConfirméMétéo, lumière, caméra, habillage complet et timeline avec plans.',
      'ExpertTous les réglages, images clés et encodage.',
    ])
    expect(radios.map((r) => r.checked)).toEqual([true, false, false])
    await act(async () => radios[1].click())
    await act(async () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Continuer')!.click())
    expect(usePreferences.getState().uiMode).toBe('confirme')
    expect(JSON.parse(getPlatform().storage.get(PREFERENCES_KEY)!).uiMode).toBe('confirme')
    await clean(root)
  })

  it('is not asked on a device that stored preferences before the modes: it stays in Expert', async () => {
    getPlatform().storage.set(PREFERENCES_KEY, JSON.stringify({ language: 'fr', timelineClock: true }))
    usePreferences.setState({ uiMode: 'expert' })
    const root = await launch()
    expect(dialog()).toBeNull()
    expect(usePreferences.getState().uiMode).toBe('expert')
    await clean(root)
  })
})
