// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getLanguage, setLanguage } from '../i18n'
import { getPlatform } from '../platform'
import { LanguageMenu } from './LanguageMenu'
import { key } from './primitives/__fixtures__/events'
import { PREFERENCES_KEY, installLanguage, usePreferences } from './preferences'
import { DEFAULT_PREFERENCES } from './shell'

let host: HTMLElement
let root: Root
let stop: () => void

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(async () => {
  usePreferences.setState(DEFAULT_PREFERENCES)
  // a stored choice: the language of the browser does not count
  getPlatform().storage.set(PREFERENCES_KEY, JSON.stringify({ language: 'fr' }))
  stop = installLanguage()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(<LanguageMenu />))
})

afterEach(async () => {
  await act(async () => root.unmount())
  stop()
  document.body.innerHTML = ''
  getPlatform().storage.remove(PREFERENCES_KEY)
  setLanguage('fr')
  document.documentElement.removeAttribute('lang')
})

const button = () => host.querySelector<HTMLButtonElement>('[data-testid="language-button"]')!
// the list is portalled out of the bar
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
const open = () => act(async () => button().click())

describe('LanguageMenu', () => {
  it('shows the flag and the code of the language, named for a screen reader', () => {
    expect(button().textContent).toContain('FR')
    expect(button().getAttribute('aria-label')).toBe('Langue : Français')
    expect(button().getAttribute('aria-expanded')).toBe('false')
    expect(items()).toHaveLength(0)
  })

  it('lists the languages by their own names, each in its language, the current one checked', async () => {
    await open()
    expect(button().getAttribute('aria-expanded')).toBe('true')
    expect(items().map((i) => i.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Français'), expect.stringContaining('English')]))
    expect(items().map((i) => i.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false', 'false'])
    expect(items().map((i) => i.lang)).toEqual(['fr', 'en', 'es', 'it', 'de'])
  })

  it('moves with the arrows and closes on Escape, as the other menus do', async () => {
    button().focus()
    await key(button(), 'ArrowDown')
    expect(document.activeElement).toBe(items()[0])
    await key(document.activeElement!, 'ArrowDown')
    expect(document.activeElement).toBe(items()[1])
    await key(document.activeElement!, 'Escape')
    expect(items()).toHaveLength(0)
  })

  it('switches the interface, the page language and the preference when a language is picked', async () => {
    await open()
    await act(async () => items()[1].click())
    expect(getLanguage()).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(usePreferences.getState().language).toBe('en')
    expect(JSON.parse(getPlatform().storage.get(PREFERENCES_KEY) ?? 'null')).toMatchObject({ language: 'en' })
    // the button follows, and speaks English now
    expect(button().textContent).toContain('EN')
    expect(button().getAttribute('aria-label')).toBe('Language: English')
    expect(items()).toHaveLength(0)
  })
})
