// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, useAppStore } from '../state/store'
import { PosterPanel } from './PosterPanel'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('PosterPanel', () => {
  it('hides the « Vue 3D » options with « Carte à plat », which ignores them', async () => {
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, poster: { ...DEFAULT_SETTINGS.poster, flat: false } } })
    const host = document.body.appendChild(document.createElement('div'))
    await act(async () => createRoot(host).render(<PosterPanel modes={null} hidden={false} />))
    const view3d = () => host.querySelector('[role="radiogroup"][aria-label="Vue 3D"]')
    expect(view3d()).not.toBeNull()
    await act(async () => useAppStore.getState().setSetting('poster', { ...DEFAULT_SETTINGS.poster, flat: true }))
    expect(view3d()).toBeNull()
  })

  it('offers « Journée entière » on the 3D view of a day with a sun, and says why not elsewhere', async () => {
    const show = async (settings: Partial<typeof DEFAULT_SETTINGS>, lat = 45) => {
      document.body.innerHTML = ''
      useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, sunDate: '2026-12-21', ...settings }, frameOrigin: { lon: 6, lat } as never })
      const host = document.body.appendChild(document.createElement('div'))
      await act(async () => createRoot(host).render(<PosterPanel modes={null} hidden={false} />))
      const label = [...host.querySelectorAll('label')].find((el) => el.textContent === 'Journée entière')
      return { box: label?.querySelector('input'), text: host.textContent }
    }
    const day = { ...DEFAULT_SETTINGS.poster, fullDay: true }
    const usual = await show({ poster: day })
    expect(usual.box).toMatchObject({ checked: true, disabled: false })
    expect(usual.text).toContain('Aube à gauche, soir à droite, ciel dégagé.')
    for (const [reason, settings, lat] of [
      ['Vue 3D uniquement', { poster: { ...day, flat: true } }, 45],
      ['Nuit polaire', { poster: day }, 78],
      ['Activez l’atmosphère', { poster: day, atmosphere: false }, 45],
    ] as const) {
      const { box, text } = await show(settings, lat)
      expect(box, reason).toMatchObject({ checked: false, disabled: true })
      expect(text).toContain(reason)
    }
  })
})
