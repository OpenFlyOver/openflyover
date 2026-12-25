import { beforeEach, describe, expect, it } from 'vitest'
import { HARMONIES, linesOf } from '../core/harmonies'
import type { Track } from '../core/types'
import { splitStages, stageRanges } from '../import/tools/splitStages'
import { OVERLAY_STYLES, withStyleLayout } from '../overlay/settings'
import { OVERLAY_THEMES, panelColorOf, resolveLabelStyle, resolveOverlayTheme, toHex } from '../overlay/themes'
import { luminance } from '../scene/markerBadge'
import { CASING_SHADE } from '../scene/trackLineStyle'
import { DEFAULT_SETTINGS, useAppStore } from '../state/store'
import { contrastRatio, mixHex } from '../ui/appearance'
import { applyHarmony, harmonyOf } from './harmony'
import { getSettingsHistory } from './history'
import { computeBounds, computeStats } from '../import/stats'

const byId = (id: string) => HARMONIES.find((h) => h.id === id)!
const [origine] = HARMONIES
const glacier = byId('glacier')

function track(id: string, color: string): Track {
  const segments = [{ points: [0, 1, 2, 3, 4].map((i) => ({ lon: 6 + i / 100, lat: 45, ele: 1000 })) }]
  return { id, name: id, source: 'gpx', color, segments, stats: computeStats(segments), bounds: computeBounds(segments) }
}

const state = () => useAppStore.getState()
const colors = () => state().tracks.map((t) => t.color)

beforeEach(() => {
  useAppStore.setState({ settings: { ...DEFAULT_SETTINGS }, tracks: [] })
  state().replaceTracks([track('a', '#FF5A36'), track('b', '#FFC53D')])
  getSettingsHistory().clear()
})

describe('the table of the harmonies', () => {
  /** estimates of dark rock and forest on the aerial photos, and of fresh snow and the paper of the maps */
  const DARK_GROUNDS = { rock: '#454240', forest: '#33402A' }
  const LIGHT_GROUNDS = { snow: '#F4F7FA', map: '#F2EFE9' }

  it.each(HARMONIES)('$id: its lines read on every ground, on snow and on a map by their dark edging', ({ lines }) => {
    expect(lines).toHaveLength(origine.lines.length)
    for (const line of lines) {
      for (const ground of Object.values(DARK_GROUNDS)) expect(contrastRatio(line, ground)).toBeGreaterThanOrEqual(3)
      const edging = CASING_SHADE * luminance(line) + 0.05
      expect((luminance(line) + 0.05) / edging).toBeGreaterThanOrEqual(3)
      for (const ground of Object.values(LIGHT_GROUNDS)) expect((luminance(ground) + 0.05) / edging).toBeGreaterThanOrEqual(3)
    }
  })

  it.each(HARMONIES.filter((h) => h.overlay))('$id: text and accent read on the panel of every style, whatever is behind it', (harmony) => {
    for (const style of OVERLAY_STYLES) {
      applyHarmony(harmony)
      const { overrides, labelColors } = withStyleLayout(state().settings.overlay, style)
      const theme = resolveOverlayTheme(style, overrides)
      const text = toHex(theme.text)
      // a style without panel writes in white on the picture, darkened behind the text
      const panel = panelColorOf(theme) ?? { color: harmony.overlay!.background, opacity: 1 }
      expect(contrastRatio(text, panel.color)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(toHex(theme.accent), panel.color)).toBeGreaterThanOrEqual(4.5)
      // the panel lets the picture through: the worst one, of the tone of the text
      const worst = luminance(text) > 0.5 ? '#FFFFFF' : '#000000'
      expect(contrastRatio(text, mixHex(worst, panel.color, panel.opacity))).toBeGreaterThanOrEqual(4.5)
      const label = resolveLabelStyle(style, labelColors)
      expect(contrastRatio(label.accents.pass, label.panel)).toBeGreaterThanOrEqual(4.5)
      expect(label.accents.water).toBe(OVERLAY_THEMES[style].label.accents.water)
    }
  })

  it('a line colour belongs to one harmony', () => {
    const all = HARMONIES.flatMap((h) => h.lines)
    expect(new Set(all).size).toBe(all.length)
    expect(linesOf('#3fc1f2')).toBe(glacier.lines)
    expect(linesOf('#123456')).toBe(origine.lines)
    expect(linesOf(undefined)).toBe(origine.lines)
  })
})

describe('applyHarmony / harmonyOf', () => {
  it('a new project is in « Origine »', () => {
    expect(harmonyOf(state())).toBe(origine)
  })

  it.each(HARMONIES)('$id: is found again, and one undo step puts every colour back', (harmony) => {
    applyHarmony(glacier)
    const { settings } = state()
    const before = colors()
    getSettingsHistory().clear()
    applyHarmony(harmony)
    expect(harmonyOf(state())).toBe(harmony)
    expect(colors()).toEqual(harmony.lines.slice(0, 2))
    getSettingsHistory().undo()
    expect(state().settings).toEqual(settings)
    expect(colors()).toEqual(before)
    expect(getSettingsHistory().getState().canUndo).toBe(false)
    if (harmony === glacier) return
    getSettingsHistory().redo()
    expect(harmonyOf(state())).toBe(harmony)
  })

  it('« Origine » gives a film its first colours back, the fonts and the opacity of the panel stay', () => {
    const { overlay } = DEFAULT_SETTINGS
    const overrides = { titleFont: 'georgia', panelOpacity: 0.5 } as const
    state().setSetting('overlay', { ...overlay, overrides })
    applyHarmony(glacier)
    applyHarmony(origine)
    expect(state().settings).toEqual({ ...DEFAULT_SETTINGS, overlay: { ...overlay, overrides } })
  })

  it('a colour changed by hand: no harmony any more', () => {
    const { setSetting, setTrackColor } = state()
    const changes = [
      () => setTrackColor('b', '#123456'),
      () => setSetting('trackStyle', { ...state().settings.trackStyle, glowColor: '#123456' }),
      () => setSetting('marker', { ...state().settings.marker, color: '' }),
      () => setSetting('overlay', { ...state().settings.overlay, overrides: { accent: '#123456' } }),
      () => setSetting('overlay', { ...state().settings.overlay, labelColors: { water: '#123456' } }),
    ]
    for (const change of changes) {
      applyHarmony(glacier)
      change()
      expect(harmonyOf(state())).toBeUndefined()
    }
  })

  it('the lines start again after the last one', () => {
    state().replaceTracks(Array.from({ length: 8 }, (_, i) => track(String(i), '#FF5A36')))
    applyHarmony(glacier)
    expect(colors()).toEqual([...glacier.lines, glacier.lines[0], glacier.lines[1]])
  })

  it('tracks moved or split in stages stay in the harmony', () => {
    applyHarmony(glacier)
    state().moveTrack('b', 0)
    expect(harmonyOf(state())).toBe(glacier)
    const { segments } = state().tracks[0]
    const stages = splitStages(state().tracks[0], stageRanges(segments, [{ endsAt: 2, startsAt: 2 }]), ['1', '2'])
    expect(stages.map((stage) => stage.color)).toEqual(glacier.lines.slice(1, 3))
    state().replaceTracks([...stages, state().tracks[1]])
    expect(harmonyOf(state())).toBe(glacier)
  })

  it('another style takes the colours of the harmony for its panel, light or dark', () => {
    applyHarmony(glacier)
    const { accent, accentOnLight, text, background } = glacier.overlay!
    const journal = withStyleLayout(state().settings.overlay, 'journal')
    expect(journal.overrides).toEqual({ accent: accentOnLight, text: background, panel: text })
    expect(withStyleLayout(journal, 'broadcast').overrides).toEqual({ accent, text, panel: background })
    // a colour of the user's own is kept as it is
    const own = { ...journal, overrides: { accent: '#123456' } }
    expect(withStyleLayout(own, 'broadcast').overrides).toEqual({ accent: '#123456' })
  })
})

describe('the colour of a track in the undo history', () => {
  it('is a step; the tracks added or removed are not', () => {
    const history = getSettingsHistory()
    state().setTrackColor('a', '#123456')
    state().replaceTracks([...state().tracks, track('c', '#5BC0EB')])
    history.undo()
    expect(colors()).toEqual(['#FF5A36', '#FFC53D', '#5BC0EB'])
    expect(history.getState().canUndo).toBe(false)
  })

  it('a change of the tracks that is not a colour is not a step, and keeps what can be redone', () => {
    const history = getSettingsHistory()
    state().setTrackColor('a', '#123456')
    history.undo()
    state().setTrackStatsOverride('a', { distanceM: 1 })
    expect(history.getState()).toEqual({ canUndo: false, canRedo: true })
    history.redo()
    expect(colors()).toEqual(['#123456', '#FFC53D'])
    expect(state().tracks[0].statsOverride).toEqual({ distanceM: 1 })
  })
})
