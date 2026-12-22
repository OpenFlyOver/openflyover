// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPlatform } from '../platform'
import { DEFAULT_APPEARANCE } from './appearance'
import { PreferencesPanel } from './PreferencesPanel'
import { DEFAULT_PREFERENCES } from './shell'
import { PREFERENCES_KEY, installAppearance, usePreferences } from './preferences'

let host: HTMLElement
let root: Root
let stop: () => void

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(async () => {
  usePreferences.setState(DEFAULT_PREFERENCES)
  stop = installAppearance()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(<PreferencesPanel />))
})

afterEach(async () => {
  await act(async () => root.unmount())
  stop()
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('style')
  getPlatform().storage.remove(PREFERENCES_KEY)
})

const radio = (label: string) => [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((i) => i.labels?.[0]?.textContent === label)!
const swatch = (label: string) => host.querySelector<HTMLElement>(`[role="option"][aria-label="${label}"]`)!
const reset = () => [...host.querySelectorAll('button')].find((b) => b.textContent === "Rétablir l'apparence par défaut")!
const stored = () => JSON.parse(getPlatform().storage.get(PREFERENCES_KEY)!).appearance

describe('PreferencesPanel, « Apparence »', () => {
  it('shows the defaults and has nothing to reset', () => {
    expect(host.textContent).toContain('Apparence')
    expect(radio('Clair').checked).toBe(true)
    expect(host.textContent).not.toContain('Densité')
    expect(swatch("Couleur d'accentuation : Bleu glacier").getAttribute('aria-selected')).toBe('true')
    expect(swatch('Couleur de la barre et du rail : Encre').getAttribute('aria-selected')).toBe('true')
    expect(reset().hasAttribute('disabled')).toBe(true)
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('leaves out what does nothing on a phone: the theme, and upright the recorded time of the timeline', async () => {
    expect(host.textContent).toContain('enregistrée')
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
    await act(async () => root.unmount())
    root = createRoot(host)
    await act(async () => root.render(<PreferencesPanel />))
    vi.unstubAllGlobals()
    expect(radio('Clair')).toBeUndefined()
    expect(host.textContent).not.toContain('enregistrée')
    // the colours do apply there
    expect(reset()).toBeDefined()
  })

  it('has no « Mises à jour » section on the website', () => {
    expect(host.textContent).not.toContain('Mises à jour')
    expect(host.textContent).not.toContain('Rechercher une mise à jour')
  })

  it('applies the theme at once to the page and remembers it', async () => {
    await act(async () => radio('Sombre').click())
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(usePreferences.getState().appearance.theme).toBe('dark')
    expect(stored().theme).toBe('dark')
    await act(async () => radio('Clair').click())
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('applies the accent and the bar colour', async () => {
    await act(async () => swatch("Couleur d'accentuation : Indigo").click())
    expect(document.documentElement.style.getPropertyValue('--color-accent')).toBe('#4a55b8')
    await act(async () => swatch('Couleur de la barre et du rail : Bleu nuit').click())
    expect(document.documentElement.style.getPropertyValue('--surface-chrome')).toBe('#20384a')
    expect(stored()).toMatchObject({ accent: '#4a55b8', chrome: '#20384a' })
  })

  it('tells when a free colour is darkened to keep the text readable', async () => {
    expect(host.textContent).not.toContain('Couleur assombrie')
    await act(async () => usePreferences.setState({ appearance: { ...DEFAULT_APPEARANCE, accent: '#ffee00' } }))
    expect(host.textContent).toContain('Couleur assombrie pour que le texte blanc')
    await act(async () => usePreferences.setState({ appearance: { ...DEFAULT_APPEARANCE, chrome: '#ffffff' } }))
    expect(host.textContent).toContain('Couleur assombrie pour que le texte de la barre')
  })

  it('restores the default appearance', async () => {
    await act(async () => radio('Sombre').click())
    await act(async () => swatch("Couleur d'accentuation : Mousse").click())
    expect(reset().hasAttribute('disabled')).toBe(false)
    await act(async () => reset().click())
    expect(usePreferences.getState().appearance).toEqual(DEFAULT_APPEARANCE)
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.getAttribute('style') ?? '').toBe('')
    expect(radio('Clair').checked).toBe(true)
    expect(reset().hasAttribute('disabled')).toBe(true)
  })
})

describe('PreferencesPanel, « Mode de l’interface »', () => {
  it('names the three modes, says what the chosen one shows, and keeps the choice on this device', async () => {
    expect(host.textContent).toContain('Mode de l’interface')
    expect(radio('Expert').checked).toBe(true)
    expect(host.textContent).toContain('Tous les réglages, images clés et encodage.')
    await act(async () => radio('Débutant').click())
    expect(usePreferences.getState().uiMode).toBe('debutant')
    expect(JSON.parse(getPlatform().storage.get(PREFERENCES_KEY)!).uiMode).toBe('debutant')
    expect(host.textContent).toContain('Une trace, un film automatique, un bouton pour exporter.')
    // the preference is not part of the project
    expect(host.textContent).toContain('Un réglage modifié reste visible.')
  })
})

describe('PreferencesPanel, « Langue »', () => {
  it('lists the languages, the current one chosen, and a choice is kept on this device (a phone has no flag in its top bar)', async () => {
    expect(radio('Français').checked).toBe(true)
    await act(async () => radio('English').click())
    expect(usePreferences.getState().language).toBe('en')
    expect(JSON.parse(getPlatform().storage.get(PREFERENCES_KEY)!).language).toBe('en')
    await act(async () => usePreferences.setState({ language: 'fr' }))
  })
})
