// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTrack } from '../import/stats'
import { getPlatform } from '../platform'
import { getSettingsHistory } from '../project/history'
import { useAppStore } from '../state/store'
import { findImageryDates } from '../terrain/imageryDates'
import { GradingPanel } from './GradingPanel'
import { usePreferences } from './preferences'
import { LightSettings, MapSettings, WeatherSettings } from './SettingsPanel'
import { FOLDS_KEY } from './shell'

vi.mock('../terrain/imageryDates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../terrain/imageryDates')>()),
  findImageryDates: vi.fn(),
}))

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

describe('« Date des photos »', () => {
  afterEach(() => {
    useAppStore.getState().replaceTracks([])
    document.body.innerHTML = ''
  })

  it('an Esri date chosen before its list was found shows its day once found again, never the number of its release', async () => {
    const points = [
      { lon: 6.86, lat: 45.92 },
      { lon: 6.87, lat: 45.93 },
    ]
    useAppStore.getState().replaceTracks([{ ...buildTrack({ name: 't', source: 'gpx', segments: [{ points }] }), color: '#ff5a36' }])
    const { settings, setSetting } = useAppStore.getState()
    setSetting('imagerySourceId', 'arcgis-world-imagery')
    setSetting('imageryDate', 'esri:13968')
    let resolve: (dates: Awaited<ReturnType<typeof findImageryDates>>) => void = () => {}
    vi.mocked(findImageryDates).mockReturnValueOnce(new Promise((r) => (resolve = r)))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<MapSettings />))
    expect(host.textContent).not.toContain('13968')
    expect(host.textContent).toContain('Photos plus anciennes')
    expect(findImageryDates).toHaveBeenCalledTimes(1)
    const date = { value: 'esri:13968', timeMs: Date.UTC(2021, 0, 12), taken: true, kind: 'esri' as const }
    await act(async () => resolve({ latest: { ...date, value: '' }, dates: [date] }))
    expect(host.textContent).toContain('12 janvier 2021')
    act(() => root.unmount())
    setSetting('imagerySourceId', settings.imagerySourceId)
    setSetting('imageryDate', '')
  })
})

describe('« Ombres des nuages »', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('greyed out, with the reason, when there are no clouds in volume', async () => {
    const { settings, setSetting } = useAppStore.getState()
    setSetting('atmosphere', true)
    setSetting('clouds', { ...settings.clouds, mode: 'aucun' })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<LightSettings />))
    const box = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((i) =>
      i.closest('label')?.textContent?.includes('Ombres des nuages'),
    )!
    expect(box.disabled).toBe(true)
    expect(host.textContent).toContain('pas de nuages en volume')
    await act(async () => setSetting('clouds', { ...settings.clouds, mode: 'manuel' }))
    expect(box.disabled).toBe(false)
    act(() => root.unmount())
    setSetting('clouds', settings.clouds)
    setSetting('atmosphere', settings.atmosphere)
  })
})

describe('« Couleurs »: a grading preset with keys', () => {
  afterEach(() => {
    useAppStore.getState().replaceTracks([])
    document.body.innerHTML = ''
  })

  it('a value driven by keys gets the preset’s on its key at the marker, the others the setting', async () => {
    const points = [
      { lon: 6.86, lat: 45.92 },
      { lon: 6.87, lat: 45.93 },
    ]
    useAppStore.getState().replaceTracks([{ ...buildTrack({ name: 't', source: 'gpx', segments: [{ points }] }), color: '#ff5a36' }])
    const { settings, setSetting } = useAppStore.getState()
    setSetting('film', { ...settings.film, paramKeys: [{ id: 'param-1', param: 'contrast', atM: 0, value: -0.5 }] })
    useAppStore.getState().setProgress(0, null)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<GradingPanel />))
    const chip = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((i) => i.closest('label')?.textContent === 'Contrasté')!
    await act(async () => chip.click())
    const after = useAppStore.getState().settings
    expect(after.film.paramKeys.find((k) => k.param === 'contrast')?.value).toBe(0.2)
    expect(after.grading).toMatchObject({ preset: 'contraste', saturation: 0.05, vignette: 0.25 })
    act(() => root.unmount())
    setSetting('film', settings.film)
    setSetting('grading', settings.grading)
  })
})

describe('« Ambiance »', () => {
  const initial = useAppStore.getState().settings
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>
  const section = () => host.querySelector<HTMLElement>('details[data-panel-section="Ambiance"]')!
  const choose = (name: string) =>
    act(async () => [...section().querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((i) => i.closest('label')?.textContent === name)!.click())
  const chosen = () => section().querySelector('input[type="radio"]:checked')?.closest('label')?.textContent
  const settings = () => useAppStore.getState().settings

  beforeEach(async () => {
    getSettingsHistory().clear()
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root.render(<LightSettings />))
  })
  afterEach(() => {
    act(() => root.unmount())
    useAppStore.getState().replaceTracks([])
    useAppStore.setState({ settings: initial })
    getSettingsHistory().clear()
    document.body.innerHTML = ''
  })

  it('a look is one undo step, and undoing it puts every setting back', async () => {
    expect(chosen()).toBe('Naturel')
    const before = settings()
    await choose('Heure dorée')
    expect(chosen()).toBe('Heure dorée')
    expect(settings()).toMatchObject({ sunFromTrack: false, exposureEv: 1, weatherScene: { enabled: false } })
    await act(async () => getSettingsHistory().undo())
    expect(settings()).toEqual(before)
    expect(chosen()).toBe('Naturel')
    expect(getSettingsHistory().getState().canUndo).toBe(false)
  })

  it('reads « Personnalisé » once one of its settings is changed by hand', async () => {
    await choose('Hiver')
    expect(section().querySelector('legend')!.textContent).toBe('Ambiance du film')
    await act(async () => useAppStore.getState().setSetting('exposureEv', 0.5))
    expect(chosen()).toBeUndefined()
    expect(section().querySelector('legend')!.textContent).toBe('Ambiance du film · Personnalisé')
    expect(section().querySelector('[data-testid="section-summary"]')!.textContent).toBe('Personnalisé')
  })

  it('a value that keys drive gets the look’s on its key at the marker', async () => {
    const points = [
      { lon: 6.86, lat: 45.92 },
      { lon: 6.87, lat: 45.93 },
    ]
    const film = {
      ...settings().film,
      paramKeys: [
        { id: 'param-1', param: 'sunHour' as const, atM: 0, value: 10 },
        { id: 'param-2', param: 'warmth' as const, atM: 0, value: 0 },
      ],
    }
    await act(async () => {
      useAppStore.getState().replaceTracks([{ ...buildTrack({ name: 't', source: 'gpx', segments: [{ points }] }), color: '#ff5a36' }])
      useAppStore.getState().setSetting('film', film)
      useAppStore.getState().setProgress(0, null)
    })
    const keyOf = (param: string) => settings().film.paramKeys.find((k) => k.param === param)?.value
    await choose('Heure dorée')
    expect(keyOf('sunHour')).toBe(settings().sunHour)
    expect(keyOf('warmth')).toBe(0.18)
    const hour = keyOf('sunHour')
    // « Heure de la trace » has no hour to put on the key
    await choose('Naturel')
    expect(keyOf('sunHour')).toBe(hour)
    expect(keyOf('warmth')).toBe(0)
  })
})

describe('« Couleurs de l’imagerie » and the new colour sliders', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('five sliders centred on 0 in the map panel, a rail for the temperature and the tint, the reset of « Fond de carte »', async () => {
    const { settings, setSetting } = useAppStore.getState()
    setSetting('imageryGrading', { ...settings.imageryGrading, warmth: -0.4 })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<MapSettings />))
    const section = host.querySelector('[data-testid="imagery-colours"]')!
    for (const label of ['Luminosité', 'Contraste', 'Saturation', 'Température', 'Teinte']) expect(section.textContent).toContain(label)
    expect(section.textContent).toContain('pas le ciel, la trace ni les photos importées')
    expect(section.querySelectorAll('.slider__origin')).toHaveLength(5)
    expect(section.querySelectorAll('.slider--warmth')).toHaveLength(1)
    expect(section.querySelectorAll('.slider--tint')).toHaveLength(1)
    expect(section.textContent).toContain('−40')
    const reset = host.querySelector<HTMLButtonElement>('details[data-panel-section="Fond de carte"] button[aria-label^="Rétablir les réglages par défaut"]')!
    await act(async () => reset.click())
    expect(useAppStore.getState().settings.imageryGrading).toEqual(settings.imageryGrading)
    act(() => root.unmount())
  })

  it('« Couleurs » of the film shows vibrance, tint, shadows and highlights, the tint on its own rail', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<GradingPanel />))
    for (const label of ['Vibrance', 'Teinte', 'Ombres', 'Hautes lumières']) expect(host.textContent).toContain(label)
    expect(host.querySelectorAll('.slider--tint')).toHaveLength(1)
    // every signed slider is centred on 0, the exposure too (the vignette goes from 0 to 1)
    expect(host.querySelectorAll('.slider__origin')).toHaveLength(8)
    act(() => root.unmount())
  })
})

describe('Modes of the interface', () => {
  const sections = (host: HTMLElement) => [...host.querySelectorAll('details[data-panel-section]')].map((d) => d.getAttribute('data-panel-section'))
  const mount = async (panel: React.ReactElement) => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(panel))
    return { host, unmount: () => act(() => root.unmount()) }
  }
  const points = [
    { lon: 6.86, lat: 45.92 },
    { lon: 6.87, lat: 45.93 },
  ]
  const initial = useAppStore.getState().settings

  afterEach(() => {
    usePreferences.setState({ uiMode: 'expert' })
    useAppStore.getState().replaceTracks([])
    for (const key of Object.keys(initial) as (keyof typeof initial)[]) useAppStore.getState().setSetting(key, initial[key])
    document.body.innerHTML = ''
  })

  it('« Carte » shows the choice of images, water and forest in Confirmé, the rest in Expert', async () => {
    useAppStore.getState().replaceTracks([{ ...buildTrack({ name: 't', source: 'gpx', segments: [{ points }] }), color: '#ff5a36' }])
    usePreferences.setState({ uiMode: 'confirme' })
    const { host, unmount } = await mount(<MapSettings />)
    expect(sections(host)).toEqual(['Fond de carte', 'Relief'])
    expect(host.textContent).toContain('Imagerie')
    expect(host.textContent).toContain('Forêts')
    expect(host.textContent).not.toContain('Date des photos')
    expect(host.textContent).not.toContain('Source du relief')
    expect(host.textContent).not.toContain('Nettoyer le relief')

    await act(async () => usePreferences.setState({ uiMode: 'expert' }))
    expect(host.textContent).toContain('Source du relief')
    expect(host.textContent).toContain('Détail de l’imagerie')
    expect(host.textContent).toContain('Nettoyer le relief')
    await unmount()
  })

  it('a setting that is not at its default value stays in sight in a mode that hides it, and goes back when reset', async () => {
    usePreferences.setState({ uiMode: 'confirme' })
    const { host, unmount } = await mount(<MapSettings />)
    expect(host.textContent).not.toContain('Source du relief')
    await act(async () => useAppStore.getState().setSetting('terrainSourceId', 'aws-terrarium'))
    expect(host.textContent).toContain('Source du relief')
    // the value stays: the film is the same whatever the mode
    expect(useAppStore.getState().settings.terrainSourceId).toBe('aws-terrarium')
    await act(async () => useAppStore.getState().setSetting('terrainSourceId', initial.terrainSourceId))
    expect(host.textContent).not.toContain('Source du relief')
    await unmount()
  })

  it('« Météo » and « Lumière » keep the sections of the mode and show the rest as the mode grows', async () => {
    usePreferences.setState({ uiMode: 'confirme' })
    const { host, unmount } = await mount(
      <>
        <WeatherSettings />
        <LightSettings />
      </>,
    )
    expect(sections(host)).toEqual(['Nuages', 'Neige', 'Ambiance', 'Soleil', 'Jours et nuits'])
    await act(async () => usePreferences.setState({ uiMode: 'expert' }))
    expect(sections(host)).toEqual(['Nuages', 'Pluie et brume', 'Neige', 'Ambiance', 'Atmosphère', 'Soleil', 'Jours et nuits'])
    await act(async () => usePreferences.setState({ uiMode: 'confirme' }))
    // the atmosphere switched off is a modified setting: its section stays
    await act(async () => useAppStore.getState().setSetting('atmosphere', false))
    expect(sections(host)).toContain('Atmosphère')
    await unmount()
  })
})

describe('Folded sections', () => {
  beforeEach(() => getPlatform().storage.remove(FOLDS_KEY))
  afterEach(() => {
    getPlatform().storage.remove(FOLDS_KEY)
    document.body.innerHTML = ''
  })
  const states = (host: HTMLElement) =>
    Object.fromEntries([...host.querySelectorAll<HTMLDetailsElement>('details[data-panel-section]')].map((d) => [d.dataset.panelSection, d.open]))

  it('a tab opens on its first section only, the others show a summary; what the person left wins', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () =>
      root.render(
        <div className="tabpanel-frame">
          <MapSettings />
        </div>,
      ),
    )
    expect(states(host)).toMatchObject({ 'Fond de carte': true, Relief: false })
    expect(host.querySelector('[data-panel-section="Relief"] [data-testid="section-summary"]')!.textContent).toMatch(/^Exagération du relief ×/)
    act(() => root.unmount())

    getPlatform().storage.set(FOLDS_KEY, JSON.stringify({ Relief: true, 'Fond de carte': false }))
    const again = document.body.appendChild(document.createElement('div'))
    const root2 = createRoot(again)
    await act(async () =>
      root2.render(
        <div className="tabpanel-frame">
          <MapSettings />
        </div>,
      ),
    )
    expect(states(again)).toMatchObject({ 'Fond de carte': false, Relief: true })
    act(() => root2.unmount())
  })

  it('the default fold of a computer is not remembered as a choice; a fold by the person is', async () => {
    const stored = () => JSON.parse(getPlatform().storage.get(FOLDS_KEY) ?? '{}') as Record<string, boolean>
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () =>
      root.render(
        <div className="tabpanel-frame">
          <MapSettings />
        </div>,
      ),
    )
    expect(states(host)).toMatchObject({ Relief: false })
    // the toggle event of the default fold comes after it, as a task: let it pass
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(stored()).toEqual({})
    // the person opens « Relief »: that one is kept
    const relief = host.querySelector<HTMLDetailsElement>('details[data-panel-section="Relief"]')!
    await act(async () => {
      relief.open = true
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(stored()).toEqual({ Relief: true })
    act(() => root.unmount())
  })
})
