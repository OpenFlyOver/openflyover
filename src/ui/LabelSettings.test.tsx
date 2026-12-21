// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { t } from '../i18n'
import { resetAppStore, useAppStore } from '../state/store'
import { LabelSection, LabelSettings } from './LabelSettings'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

async function show(panel = <LabelSettings />) {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () => root.render(panel))
  return { text: () => host.textContent ?? '', stop: () => act(() => root.unmount()) }
}

describe('LabelSettings', () => {
  afterEach(() => {
    resetAppStore()
    document.body.innerHTML = ''
  })

  it('does not offer the labels of photos nor of named points when there are none to label', async () => {
    const view = await show()
    expect(view.text()).not.toContain(t('track.labels.photos' as never))
    expect(view.text()).not.toContain(t('track.labels.photoPins' as never))
    expect(view.text()).not.toContain(t('track.labels.waypoints' as never))
    // the end points and the kilometres have something to label
    expect(view.text()).toContain(t('track.labels.endpoints' as never))
    await view.stop()
  })

  it('has every setting of the 3D labels in one section: what shows, kilometres, size, range and colours, even with the overlay off', async () => {
    const view = await show(<LabelSection />)
    for (const text of ['Étiquettes 3D', 'Étiquettes dans la vue', 'Bornes kilométriques', 'Taille', 'Portée', 'Couleurs des étiquettes'])
      expect(view.text()).toContain(text)
    await view.stop()
  })

  it('shows the size on screen: the stored size in a landscape film, enlarged in a vertical one', async () => {
    const withFilm = (aspect: '16:9' | '9:16') =>
      useAppStore.setState((s) => ({ settings: { ...s.settings, video: { ...s.settings.video, aspect }, labels: { ...s.settings.labels, size: 1.58 } } }))
    withFilm('16:9')
    const landscape = await show(<LabelSection />)
    expect(landscape.text()).toContain('×1,58')
    await landscape.stop()
    withFilm('9:16')
    const vertical = await show(<LabelSection />)
    expect(vertical.text()).toContain('×2,4')
    expect(vertical.text()).not.toContain('×1,58')
    await vertical.stop()
  })

  it('offers the labels of the photos once the timeline has one', async () => {
    useAppStore.setState((s) => ({ settings: { ...s.settings, film: { ...s.settings.film, media: [{ id: 'p1' } as never] } } }))
    const view = await show()
    expect(view.text()).toContain(t('track.labels.photos' as never))
    await view.stop()
  })
})
