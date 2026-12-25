// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { LOGOS_MAX, OFFSET_MAX, withWidgetOffset } from '../overlay/settings'
import { getSettingsHistory } from '../project/history'
import { DEFAULT_SETTINGS, useAppStore } from '../state/store'
import { OverlayPanel, WidgetPosition, WidgetStyleOverrides } from './OverlayPanel'
import { usePreferences } from './preferences'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null

/** « Position libre » of the logo at (10 %, 20 %); the first number field is x. */
async function mount() {
  const overlay = withWidgetOffset(DEFAULT_SETTINGS.overlay, 'logo', { x: 0.1, y: 0.2 })
  useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, overlay } })
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root!.render(<WidgetPosition widget="logo" />))
  const x = host.querySelector<HTMLInputElement>('input[aria-roledescription="Number field"]')!
  const offsetX = () => Math.round(100 * useAppStore.getState().settings.overlay.logos[0].free!.x)
  return { x, offsetX }
}

/** What the browser does when the user edits a number field: set the text, fire `input`. */
async function type(input: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const focus = (input: HTMLInputElement) => act(async () => input.focus())
const blur = (input: HTMLInputElement) => act(async () => input.blur())
const key = (input: HTMLInputElement, k: string) => act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })))

describe('WidgetPosition: free position typed in percent', () => {
  afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    document.body.innerHTML = ''
  })

  it('shows the stored free position', async () => {
    const { x } = await mount()
    expect(x.value).toBe('10')
  })

  it('lets the field be cleared, then a negative number be typed digit by digit', async () => {
    const { x, offsetX } = await mount()
    await focus(x)
    await type(x, '')
    expect(x.value).toBe('')
    expect(offsetX()).toBe(10)
    await type(x, '-') // a lone « - » is kept in the text, not applied
    expect(x.value).toBe('-')
    expect(offsetX()).toBe(10)
    await type(x, '-5')
    expect(x.value).toBe('-5')
    expect(offsetX()).toBe(-5)
  })

  it('clears the field then types 12', async () => {
    const { x, offsetX } = await mount()
    await focus(x)
    await type(x, '')
    await type(x, '1')
    expect(offsetX()).toBe(1)
    await type(x, '12')
    expect(x.value).toBe('12')
    expect(offsetX()).toBe(12)
  })

  it('clamps an out-of-range entry when leaving the field', async () => {
    const { x, offsetX } = await mount()
    await focus(x)
    await type(x, '99999')
    expect(offsetX()).toBe(10) // not applied while typing
    await blur(x)
    expect(offsetX()).toBe(100 * OFFSET_MAX)
    expect(x.value).toBe(String(100 * OFFSET_MAX))
  })

  it('puts the stored value back when the field is left empty', async () => {
    const { x, offsetX } = await mount()
    await focus(x)
    await type(x, '')
    await blur(x)
    expect(offsetX()).toBe(10)
    expect(x.value).toBe('10')
  })

  it('rounds on Enter and keeps the result in the field', async () => {
    const { x, offsetX } = await mount()
    await focus(x)
    await type(x, '3.6')
    await key(x, 'Enter')
    expect(offsetX()).toBe(4)
    expect(x.value).toBe('4')
  })

  it('puts the stored value back on Escape', async () => {
    const { x, offsetX } = await mount()
    await focus(x)
    await type(x, '99999')
    await key(x, 'Escape')
    expect(x.value).toBe('10')
    await blur(x)
    expect(offsetX()).toBe(10)
  })

  it('follows a change made elsewhere while the field is not focused', async () => {
    const { x } = await mount()
    await act(async () =>
      useAppStore.setState((s) => ({ settings: { ...s.settings, overlay: withWidgetOffset(s.settings.overlay, 'logo', { x: 0.77, y: 0.2 }) } })),
    )
    expect(x.value).toBe('77')
  })

  it('makes one undo step of a whole edit', async () => {
    const { x, offsetX } = await mount()
    const history = getSettingsHistory()
    history.clear()
    await focus(x)
    await type(x, '')
    await type(x, '1')
    await type(x, '12')
    await type(x, '45')
    await blur(x)
    expect(offsetX()).toBe(45)
    history.undo()
    expect(offsetX()).toBe(10)
    expect(history.getState().canUndo).toBe(false)
  })
})

describe('several logos', () => {
  afterEach(() => {
    act(() => root?.unmount())
    root = null
    document.body.innerHTML = ''
  })

  it('adds a logo, removes it, and stops at the most allowed', async () => {
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, overlay: { ...DEFAULT_SETTINGS.overlay, enabled: true } } })
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root!.render(<OverlayPanel />))
    const logos = () => useAppStore.getState().settings.overlay.logos
    const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!
    const click = (text: string) => act(async () => button(text).click())

    // the first logo has no remove button
    expect(host.textContent).not.toContain('Supprimer ce logo')
    await click('Ajouter un logo')
    expect(logos()).toHaveLength(2)
    expect(logos()[1]).toMatchObject({ enabled: true, anchor: 'top-left', image: '' })
    expect(host.textContent).toContain('Logo 2')
    for (let i = logos().length; i < LOGOS_MAX; i++) await click('Ajouter un logo')
    expect(logos()).toHaveLength(LOGOS_MAX)
    expect(button('Ajouter un logo').disabled).toBe(true)

    await click('Supprimer ce logo')
    expect(logos()).toHaveLength(LOGOS_MAX - 1)
    expect(button('Ajouter un logo').disabled).toBe(false)
  })
})

describe('OverlayPanel: the modes of the interface', () => {
  afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    usePreferences.setState({ uiMode: 'expert' })
    useAppStore.setState({ settings: DEFAULT_SETTINGS })
    document.body.innerHTML = ''
  })

  it('shows the overlay, the titles and the widgets in Confirmé, the credits from Expert; a modified setting stays', async () => {
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, overlay: { ...DEFAULT_SETTINGS.overlay, enabled: true } } })
    usePreferences.setState({ uiMode: 'confirme' })
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root!.render(<OverlayPanel />))
    const sections = () => [...host.querySelectorAll('details[data-panel-section]')].map((d) => d.getAttribute('data-panel-section'))
    expect(sections()).toEqual(['Habillage', 'Titres', 'Compteurs', 'Profil et mini-carte', 'Météo, logo et texte'])
    await act(async () => usePreferences.setState({ uiMode: 'expert' }))
    expect(sections()).toContain('Crédits des sources')
    // the colours of the style, changed: still in sight in Confirmé
    await act(async () => useAppStore.getState().setSetting('overlay', { ...useAppStore.getState().settings.overlay, overrides: { accent: '#ff0000' } }))
    await act(async () => usePreferences.setState({ uiMode: 'confirme' }))
    expect(host.textContent).toContain('Couleurs et polices')
    expect(host.textContent).not.toContain('Crédits des sources')
  })

  it('offers « Couleur du néon » with the neon style, in every mode, in place of « Accent »', async () => {
    useAppStore.setState({ settings: DEFAULT_SETTINGS })
    usePreferences.setState({ uiMode: 'confirme' })
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root!.render(<OverlayPanel />))
    expect(host.textContent).not.toContain('Couleur du néon')
    await act(async () => useAppStore.getState().setSetting('overlay', { ...useAppStore.getState().settings.overlay, style: 'neon' }))
    expect(host.textContent).toContain('Couleur du néon')
    await act(async () => usePreferences.setState({ uiMode: 'expert' }))
    expect(host.textContent).toContain('Couleurs et polices')
    expect(host.textContent).not.toContain('Accent')
  })

  it('offers « Bords de l’image » with the cinema style: the value in effect in the format, then the one chosen in every format', async () => {
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, overlay: { ...DEFAULT_SETTINGS.overlay, style: 'cinema' } } })
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root!.render(<OverlayPanel />))
    const radio = (value: string) => host.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!
    const format = (aspect: '16:9' | '9:16') =>
      act(async () => useAppStore.getState().setSetting('video', { ...useAppStore.getState().settings.video, aspect }))
    await format('16:9')
    expect(radio('bars').checked).toBe(true)
    await format('9:16')
    expect(radio('fade').checked).toBe(true)
    expect(useAppStore.getState().settings.overlay.cinemaEdges).toBeUndefined()
    await format('16:9')
    await act(async () => radio('fade').click())
    expect(useAppStore.getState().settings.overlay.cinemaEdges).toBe('fade')
    expect(radio('fade').checked).toBe(true)
    await act(async () => radio('bars').click())
    await format('9:16')
    expect(radio('bars').checked).toBe(true)
  })
})

describe('WidgetStyleOverrides: the fonts a widget reads', () => {
  it('offers the title and number fonts for a card, the number font for the counters, none for the free text', async () => {
    useAppStore.setState({ settings: DEFAULT_SETTINGS })
    const labels = async (widget: 'title' | 'counters' | 'text') => {
      const host = document.body.appendChild(document.createElement('div'))
      const root = createRoot(host)
      await act(async () => root.render(<WidgetStyleOverrides widget={widget} />))
      const text = host.textContent ?? ''
      act(() => root.unmount())
      host.remove()
      return { title: text.includes('Police des titres'), number: text.includes('Police des chiffres') }
    }
    expect(await labels('title')).toEqual({ title: true, number: true })
    expect(await labels('counters')).toEqual({ title: false, number: true })
    expect(await labels('text')).toEqual({ title: false, number: false })
  })
})

describe('« Harmonie de couleurs »', () => {
  it('shows the harmony of the film, applies the one chosen, and says « Personnalisée » after a colour changed by hand', async () => {
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS } })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<OverlayPanel />))
    const group = host.querySelector('[data-testid="harmony"]')!
    const name = () => group.querySelector('legend')!.textContent
    const radio = (id: string) => group.querySelector<HTMLInputElement>(`input[value="${id}"]`)!
    expect(name()).toBe('Harmonie de couleurs · Origine')
    await act(async () => radio('glacier').click())
    expect(name()).toBe('Harmonie de couleurs · Glacier')
    expect(radio('glacier').checked).toBe(true)
    const { settings, setSetting } = useAppStore.getState()
    await act(async () => setSetting('marker', { ...settings.marker, color: '#123456' }))
    expect(name()).toBe('Harmonie de couleurs · Personnalisée')
    expect(group.querySelector('input:checked')).toBeNull()
    act(() => root.unmount())
    host.remove()
  })
})
