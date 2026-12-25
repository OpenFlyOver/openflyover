/**
 * Search of the settings (Ctrl+K), pure logic: the sections of the panels that the search can open, and the matching of what the
 * person types against their titles (no accents, no case, every word must be found). The section titles are the ones of
 * `PanelSection` (or of a plain section of « Projet »), which carries them in `data-panel-section` so that `revealSection` can find the section on the screen.
 */
import { createContext } from 'react'
import { t } from '../i18n'
import type { MessageKey } from '../i18n'
import type { ShellTab, UiMode } from './shell'
import { EXPRESS_TABS, modeAtLeast } from './uiMode'

/** Where a section is: a tab of the panels, or the export drawer (which has no sections to unfold: it only opens). */
type SearchTab = ShellTab | 'export'

interface SectionEntry {
  tab: SearchTab
  title: MessageKey
  /** the lowest mode that shows the section (the `min` of its `PanelSection`); none: every mode */
  min?: UiMode
  /** titles of settings of the section that the search finds it by too (they are not sections of their own) */
  also?: readonly MessageKey[]
}

/** The sections, in the order of the tabs and of the panels, the export drawer before « Projet » (the order of an empty search). */
const SECTIONS: readonly SectionEntry[] = [
  { tab: 'trace', title: 'track.race.title' },
  { tab: 'trace', title: 'marker.track.title' },
  { tab: 'trace', title: 'marker.section.title' },
  { tab: 'carte', title: 'light.map.background', also: ['light.map.imageryColours', 'light.map.greenery'] },
  { tab: 'carte', title: 'light.map.terrain' },
  { tab: 'carte', title: 'landmarks.title', also: ['landmarks.boundary.open'] },
  { tab: 'carte', title: 'overlay.panel.labels3d' },
  { tab: 'meteo', title: 'shell.section.weather' },
  { tab: 'meteo', title: 'light.weather.clouds' },
  { tab: 'meteo', title: 'light.weather.rainMist', min: 'expert' },
  { tab: 'meteo', title: 'light.weather.snow' },
  { tab: 'lumiere', title: 'light.looks.title' },
  { tab: 'lumiere', title: 'light.atmosphere.title', min: 'expert' },
  { tab: 'lumiere', title: 'light.atmosphere.sun' },
  { tab: 'lumiere', title: 'light.nights.title' },
  { tab: 'lumiere', title: 'light.grading.title' },
  { tab: 'survol', title: 'film.auto.title' },
  // « Mouvement » and « Hauteur » are the two questions of « Caméra »; the older words (style, distance, tilt) still lead there
  {
    tab: 'survol',
    title: 'camera.panel.camera',
    also: ['camera.panel.motion', 'camera.panel.height', 'camera.panel.style', 'camera.slider.distance', 'camera.slider.pitch', 'keys.camera.group'],
  },
  { tab: 'survol', title: 'camera.panel.durationSection' },
  { tab: 'objectif', title: 'lens.title', min: 'expert' },
  { tab: 'habillage', title: 'overlay.panel.title', also: ['overlay.harmony.title'] },
  { tab: 'habillage', title: 'overlay.panel.titles' },
  { tab: 'habillage', title: 'overlay.panel.counters' },
  { tab: 'habillage', title: 'overlay.panel.profileMinimap' },
  { tab: 'habillage', title: 'overlay.panel.weatherLogoText' },
  { tab: 'habillage', title: 'overlay.panel.credits', min: 'expert' },
  { tab: 'export', title: 'export.panel.extent' },
  {
    tab: 'export',
    title: 'export.panel.formatGroup',
    also: ['export.panel.resolution', 'export.panel.fps', 'export.panel.proportions', 'export.panel.margins'],
  },
  {
    tab: 'export',
    title: 'export.panel.encodingGroup',
    min: 'expert',
    also: [
      'export.panel.codec',
      'export.panel.bitrate',
      'export.panel.sound',
      'export.panel.loudness',
      'export.history.row.output',
      'export.panel.nameTemplate',
    ],
  },
  { tab: 'export', title: 'export.panel.renderGroup', also: ['export.panel.renderQuality'] },
  { tab: 'projet', title: 'project.versions.title' },
  { tab: 'projet', title: 'project.panel.presets' },
  { tab: 'projet', title: 'shell.section.offline' },
  { tab: 'reglages', title: 'topbar.language.label' },
  { tab: 'reglages', title: 'shell.mode.title', also: ['shell.mode.debutant', 'shell.mode.confirme', 'shell.mode.expert'] },
  { tab: 'reglages', title: 'settings.preferences.appearance.title' },
  { tab: 'reglages', title: 'settings.preferences.timeline.title' },
  { tab: 'reglages', title: 'settings.preferences.preview.title' },
]

export interface SectionMatch {
  tab: SearchTab
  /** the title of the section, as shown by `PanelSection` */
  title: string
  /** the name of its tab */
  tabLabel: string
  /** the mode that shows it, when the current mode does not */
  needs?: UiMode
}

/** Lower case without accents: « Météo » and « meteo » are the same word. */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** How well `word` matches `title`: 0 title starts with it, 1 a word of the title starts with it, 2 it is inside, null absent. */
function rank(title: string, word: string): number | null {
  if (title.startsWith(word)) return 0
  if (title.includes(` ${word}`)) return 1
  return title.includes(word) ? 2 : null
}

function toMatch(entry: SectionEntry, mode: UiMode): SectionMatch {
  // a section of the editor's tabs, which the express mode leaves out, needs the first mode of the editor at least
  const min = entry.min ?? (entry.tab !== 'export' && EXPRESS_TABS.includes(entry.tab) ? undefined : 'confirme')
  const tabLabel = entry.tab === 'export' ? t('export.panel.title') : t(`shell.tab.${entry.tab}`)
  return { tab: entry.tab, title: t(entry.title), tabLabel, needs: min && !modeAtLeast(mode, min) ? min : undefined }
}

/** The section titled `title`, as the search offers it (a panel's link to another section, `SectionLink`). */
export function sectionMatch(title: MessageKey, mode: UiMode): SectionMatch | undefined {
  const entry = SECTIONS.find((e) => e.title === title)
  return entry && toMatch(entry, mode)
}

/**
 * The sections of the `tabs` that match `query`: every word of the query must be in the title, in the name of the tab or in
 * the name of one of the settings; best
 * matches first, then the order of the panels. An empty query lists every section, the ones the `mode` hides too.
 * `settingsOf` gives the names of the settings of a section (`sectionSettings`): « halo » finds « Style de la trace ».
 */
export function searchSections(
  query: string,
  tabs: readonly ShellTab[],
  mode: UiMode = 'expert',
  settingsOf: (title: string) => string = () => '',
): SectionMatch[] {
  const words = foldText(query).split(/\s+/).filter(Boolean)
  const found: { match: SectionMatch; score: number; order: number }[] = []
  SECTIONS.forEach((entry, order) => {
    // the export drawer comes with the tabs of the editor: the home screen has neither
    if (!tabs.includes(entry.tab === 'export' ? 'trace' : entry.tab)) return
    const match = toMatch(entry, mode)
    const folded = foldText(match.title)
    const foldedTab = foldText(match.tabLabel)
    const foldedAlso = foldText(`${(entry.also ?? []).map((key) => t(key)).join(' ')} ${settingsOf(match.title)}`.trim())
    let score = 0
    for (const word of words) {
      const own = rank(folded, word)
      const inTab = rank(foldedTab, word)
      const inAlso = foldedAlso ? rank(foldedAlso, word) : null
      // the title weighs more than the name of the tab and the settings
      const other = Math.min(inTab ?? Infinity, inAlso ?? Infinity) + 3
      const best = own ?? (Number.isFinite(other) ? other : null)
      if (best === null) return
      score += best
    }
    found.push({ match, score, order })
  })
  return found.sort((a, b) => a.score - b.score || a.order - b.order).map((f) => f.match)
}

/**
 * The names of the settings that the section titled `title` shows, read from the screen: every panel is mounted, so the
 * search follows the panels without a list to keep up to date. Empty for a section that the mode hides.
 */
export function sectionSettings(title: string): string {
  const section = Array.from(document.querySelectorAll<HTMLElement>('[data-panel-section]')).find((d) => d.dataset.panelSection === title)
  return section ? Array.from(section.querySelectorAll('label, .type-label'), (label) => label.textContent ?? '').join(' ') : ''
}

/** The section titled `title` is on the screen: a section a mode hides is not drawn (unless one of its settings is modified). */
export function isSectionShown(title: string): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-panel-section]')).some((d) => d.dataset.panelSection === title)
}

/** Opens a section as the search does, for a panel's `SectionLink` (given by the shell, `App`). */
export const SectionOpener = createContext<((match: SectionMatch) => void) | null>(null)

/** How long the section found stays outlined (ms). */
const FOUND_MS = 1600

/**
 * Opens the section titled `title` on the screen, scrolls it into view and outlines it for a moment. False when it is not
 * there (a section that its panel shows only in some cases).
 */
export function revealSection(title: string): boolean {
  const section = Array.from(document.querySelectorAll<HTMLElement>('[data-panel-section]')).find((d) => d.dataset.panelSection === title)
  if (!section) return false
  // a section of « Projet » does not fold
  if (section instanceof HTMLDetailsElement) section.open = true
  const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  section.scrollIntoView?.({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
  section.classList.add('section-found')
  window.setTimeout(() => section.classList.remove('section-found'), FOUND_MS)
  return true
}
