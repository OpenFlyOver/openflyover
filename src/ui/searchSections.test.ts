// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SHELL_TABS } from './shell'
import { foldText, isSectionShown, revealSection, searchSections, sectionSettings } from './searchSections'

describe('foldText', () => {
  it('drops the accents and the case', () => {
    expect(foldText('Météo Lumière')).toBe('meteo lumiere')
  })
})

describe('searchSections', () => {
  it('lists every section of the tabs given for an empty query, in the order of the panels', () => {
    const all = searchSections('', SHELL_TABS)
    expect(all[0].tab).toBe('trace')
    expect(all.at(-1)?.tab).toBe('reglages')
    expect(searchSections('  ', ['projet']).map((m) => m.title)).toEqual(['Versions', 'Préréglages', 'Hors ligne'])
  })

  it('finds a section without the accents or the case, best match first', () => {
    const found = searchSections('NUAGES', SHELL_TABS)
    expect(found[0]).toMatchObject({ tab: 'meteo', title: 'Nuages' })
    expect(searchSections('meteo', SHELL_TABS)[0].title).toBe('Météo de la sortie')
  })

  it('needs every word, in the title or in the name of the tab', () => {
    expect(searchSections('pluie brume', SHELL_TABS).map((m) => m.title)).toEqual(['Pluie et brume'])
    expect(searchSections('soleil lumiere', SHELL_TABS).map((m) => m.title)).toContain('Soleil')
    expect(searchSections('nuages zzz', SHELL_TABS)).toEqual([])
  })

  it('finds a section by the names of the settings it shows on the screen', () => {
    expect(searchSections('halo', SHELL_TABS)).toEqual([])
    document.body.innerHTML =
      '<details data-panel-section="Style de la trace"><label><span>Halo de la trace</span></label><span class="type-label">Intensité du halo</span></details>'
    expect(searchSections('halo', SHELL_TABS, 'expert', sectionSettings).map((m) => m.title)).toEqual(['Style de la trace'])
    document.body.innerHTML = ''
  })

  it('finds a section by the settings it holds', () => {
    expect(searchSections('verdure', SHELL_TABS)[0]).toMatchObject({ tab: 'carte', title: 'Fond de carte' })
  })

  it('finds « Caméra » by « mouvement » and « hauteur », and by the older words', () => {
    for (const word of ['mouvement', 'hauteur', 'distance', 'inclinaison']) {
      expect(searchSections(word, SHELL_TABS)[0], word).toMatchObject({ tab: 'survol', title: 'Caméra' })
    }
    // « style » also names « Style de la trace », found first by its title: « Caméra » is among the answers
    expect(searchSections('style', SHELL_TABS)).toContainEqual(expect.objectContaining({ tab: 'survol', title: 'Caméra' }))
  })

  it('finds the preferences, the versions, the presets, the automatic film and several tracks by their usual names', () => {
    const first = (query: string) => searchSections(query, SHELL_TABS)[0]
    expect(first('langue')).toMatchObject({ tab: 'reglages', title: 'Langue' })
    for (const word of ['débutant', 'mode']) expect(first(word), word).toMatchObject({ tab: 'reglages', title: 'Mode de l’interface' })
    expect(first('version')).toMatchObject({ tab: 'projet', title: 'Versions' })
    expect(first('préréglage')).toMatchObject({ tab: 'projet', title: 'Préréglages' })
    expect(first('plusieurs traces')).toMatchObject({ tab: 'trace' })
    expect(first('film automatique')).toMatchObject({ tab: 'survol', title: 'Film automatique' })
    expect(first('image clé')).toMatchObject({ tab: 'survol', title: 'Caméra' })
  })

  it('finds the settings of the export drawer, which the home screen does not have', () => {
    expect(searchSections('étendue', SHELL_TABS)[0]).toMatchObject({ tab: 'export', title: 'Étendue', tabLabel: 'Exporter' })
    expect(searchSections('résolution', SHELL_TABS)[0]).toMatchObject({ tab: 'export', title: 'Image' })
    expect(searchSections('codec', SHELL_TABS, 'confirme')[0]).toMatchObject({ tab: 'export', needs: 'expert' })
    expect(searchSections('étendue', ['projet'])).toEqual([])
  })

  it('skips the tabs that are not shown', () => {
    expect(searchSections('nuages', ['projet'])).toEqual([])
  })

  it('finds the sections a mode hides, and tells the mode that has them', () => {
    expect(searchSections('pluie', SHELL_TABS, 'debutant')[0]).toMatchObject({ title: 'Pluie et brume', needs: 'expert' })
    expect(searchSections('nuages', SHELL_TABS, 'debutant')[0]).toMatchObject({ title: 'Nuages', needs: 'confirme' })
    expect(searchSections('nuages', SHELL_TABS, 'confirme')[0].needs).toBeUndefined()
    expect(searchSections('pluie', SHELL_TABS, 'confirme')[0].needs).toBe('expert')
    expect(searchSections('pluie', SHELL_TABS)[0].needs).toBeUndefined()
    // a section every mode of the editor shows: the express mode has none of the editor's tabs
    expect(searchSections('Fond de carte', SHELL_TABS, 'debutant')[0].needs).toBe('confirme')
    expect(searchSections('Fond de carte', SHELL_TABS, 'confirme')[0].needs).toBeUndefined()
  })
})

describe('revealSection', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('opens the section, outlines it for a moment, and reports a missing one', () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<details data-panel-section="Nuages"><summary>Nuages</summary></details>'
    const section = document.querySelector('details') as HTMLDetailsElement
    expect(revealSection('Nuages')).toBe(true)
    expect(section.open).toBe(true)
    expect(section.classList.contains('section-found')).toBe(true)
    vi.advanceTimersByTime(2000)
    expect(section.classList.contains('section-found')).toBe(false)
    expect(revealSection('Absente')).toBe(false)
  })
})

describe('isSectionShown', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('is true for a section drawn, false for one that a mode leaves out', () => {
    document.body.innerHTML = '<details data-panel-section="Nuages"><summary>Nuages</summary></details>'
    expect(isSectionShown('Nuages')).toBe(true)
    expect(isSectionShown('Pluie et brume')).toBe(false)
  })
})
