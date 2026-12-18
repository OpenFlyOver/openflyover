import { describe, expect, it } from 'vitest'
import { DEFAULT_FILM } from '../film/model'
import { DEFAULT_SETTINGS } from '../state/store'
import { DRAGGABLE_ID, placementOf, withPlacementPatch, type PlacementEdit } from './placements'

const settings = {
  ...DEFAULT_SETTINGS,
  film: {
    ...DEFAULT_FILM,
    texts: [{ id: 'text-1', startS: 0, durationS: 4, text: 'Col', anchor: 'top-left' as const, size: 1 }],
    media: [],
  },
}
const apply = (edit: PlacementEdit) => ('film' in edit ? edit.film(settings.film) : edit.settings)

describe('DRAGGABLE_ID', () => {
  it('names the cards, texts, logos, day cards, legend and placed widgets only', () => {
    for (const id of ['media:a', 'text:b', 'logo0', 'logo12', 'day', 'legend', 'counters', 'weather', 'minimap', 'title'])
      expect(DRAGGABLE_ID.test(id), id).toBe(true)
    for (const id of ['logo', 'dayx', 'texts', 'stage']) expect(DRAGGABLE_ID.test(id), id).toBe(false)
  })
})

describe('placementOf', () => {
  it('a text of the timeline: its film is edited', () => {
    const placement = placementOf('text:text-1', settings)!
    expect(placement.anchor).toBe('top-left')
    expect(placement.size).toBe(1)
    const film = apply(placement.edit({ free: { x: 0.1, y: 0.2 }, size: 1.5 })) as typeof settings.film
    expect(film.texts[0]).toMatchObject({ free: { x: 0.1, y: 0.2 }, size: 1.5 })
  })

  it('a placed widget: its free position and size in the overlay settings', () => {
    const { overlay } = apply(placementOf('counters', settings)!.edit({ free: { x: 0.3, y: 0 }, size: 1.2 })) as Pick<typeof settings, 'overlay'>
    expect(overlay.counters).toMatchObject({ free: { x: 0.3, y: 0 }, size: 1.2 })
    expect(overlay.weather).toEqual(settings.overlay.weather)
  })

  it('a logo by its number, and none beyond the logos there are', () => {
    const withLogo = {
      ...settings,
      overlay: {
        ...settings.overlay,
        logos: [{ ...(DEFAULT_SETTINGS.overlay.logos[0] ?? { enabled: true, anchor: 'top-right', size: 1, opacity: 1, image: '' }) }],
      },
    } as typeof settings
    const { overlay } = apply(placementOf('logo0', withLogo)!.edit({ size: 0.5 })) as Pick<typeof settings, 'overlay'>
    expect(overlay.logos[0].size).toBe(0.5)
    expect(placementOf('logo5', withLogo)).toBeNull()
  })

  it('the day cards: in the film, with the default cards when there are none yet', () => {
    const film = apply(placementOf('day', settings)!.edit({ free: { x: 0, y: 0.1 } })) as typeof settings.film
    expect(film.dayCards?.free).toEqual({ x: 0, y: 0.1 })
  })

  it('the track legend moves but has no size', () => {
    const placement = placementOf('legend', settings)!
    expect(placement.size).toBeUndefined()
    expect(apply(placement.edit({ free: { x: 0.05, y: 0.05 } }))).toEqual({ trackLegendFree: { x: 0.05, y: 0.05 } })
  })

  it('knows nothing of a box that is not in the settings (a Bilan stamp)', () => {
    expect(placementOf('text:nope', settings)).toBeNull()
    expect(placementOf('stage', settings)).toBeNull()
  })
})

describe('withPlacementPatch', () => {
  const extras = { texts: settings.film.texts, media: [], trackLegend: { free: undefined } as never }
  it('without a gesture, the draw inputs as they are', () => {
    expect(withPlacementPatch(null, settings.overlay, extras)).toEqual({ overlay: settings.overlay, extras })
  })
  it('patches the one text, widget or legend and leaves the settings themselves alone', () => {
    const free = { x: 0.2, y: 0.1 }
    expect(withPlacementPatch({ id: 'text:text-1', patch: { free, size: 2 } }, settings.overlay, extras).extras.texts?.[0]).toMatchObject({ free, size: 2 })
    expect(withPlacementPatch({ id: 'minimap', patch: { free } }, settings.overlay, extras).overlay.minimap.free).toEqual(free)
    expect(withPlacementPatch({ id: 'legend', patch: { free } }, settings.overlay, extras).extras.trackLegend?.free).toEqual(free)
    expect((settings.film.texts[0] as { free?: unknown }).free).toBeUndefined()
    expect(settings.overlay.minimap.free).toBeUndefined()
  })
  it('the profile moves but keeps no size', () => {
    expect(placementOf('profile', settings)?.size).toBeUndefined()
    expect(withPlacementPatch({ id: 'profile', patch: { size: 2 } }, settings.overlay, extras).overlay.profile).toEqual(settings.overlay.profile)
  })
})
