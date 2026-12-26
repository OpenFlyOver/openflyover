import { describe, expect, it } from 'vitest'
import { isValidSetting, sanitizeSettings } from '../project/document'
import { DEFAULT_POSTER } from '../poster/settings'
import {
  DEFAULT_LOGO,
  DEFAULT_OVERLAY,
  LABEL_KINDS,
  LOGOS_MAX,
  OFFSET_MAX,
  WIDGET_SIZE_MIN,
  OVERLAY_STYLES,
  OVERLAY_STYLE_LABELS,
  STYLE_LAYOUTS,
  inStyleSlot,
  isValidOverlay,
  widgetOverrides,
  withLabelColor,
  withOverlayDefaults,
  withOverrides,
  withStyleLayout,
  withWidgetOffset,
  withWidgetOverrides,
} from './settings'
import type { OverlaySettings } from './settings'
import { LABEL_KIND_ACCENTS } from '../scene/labelModel'
import { GLASS_SHEEN, GLASS_SPREAD, OVERLAY_FONT_FAMILIES, OVERLAY_THEMES, parseColor, resolveLabelStyle, resolveOverlayTheme, toHex } from './themes'

const withPatch = (patch: (o: OverlaySettings) => void): OverlaySettings => {
  const copy = structuredClone(DEFAULT_OVERLAY)
  patch(copy)
  return copy
}

describe('overlay settings', () => {
  it('accepts the defaults', () => {
    expect(isValidOverlay(DEFAULT_OVERLAY)).toBe(true)
    expect(isValidSetting('overlay', DEFAULT_OVERLAY)).toBe(true)
  })

  it('rejects unknown styles and anchors, out-of-range values and foreign logos', () => {
    expect(isValidOverlay(withPatch((o) => (o.style = 'nope' as OverlaySettings['style'])))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.counters.anchor = 'nowhere' as OverlaySettings['counters']['anchor'])))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.title.end = 0.9)))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.end.start = 0.1)))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.title.end = 0.01)))).toBe(true)
    expect(isValidOverlay(withPatch((o) => (o.title.end = 0.005)))).toBe(false)
    // a card placed on the timeline: a window of film seconds, forward, within the film
    expect(isValidOverlay(withPatch((o) => (o.title.window = { startS: 0, endS: 8 })))).toBe(true)
    expect(isValidOverlay(withPatch((o) => (o.end.window = { startS: 60.5, endS: 71 })))).toBe(true)
    expect(isValidOverlay(withPatch((o) => (o.title.window = { startS: 5, endS: 5 })))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.title.window = { startS: -1, endS: 5 })))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.end.window = { startS: 10, endS: 99_999 })))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.end.window = { startS: 'a' as never, endS: 9 })))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.end.start = 0.99)))).toBe(true)
    expect(isValidOverlay(withPatch((o) => (o.end.start = 0.995)))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.text.size = 5)))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.profile.width = 1)))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.logos[0].image = 'https://example.org/logo.png')))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.logos[0].image = 'data:image/png;base64,iVBORw0KGgo=')))).toBe(true)
  })

  it('is restored from a project, or replaced by the default when a widget is malformed', () => {
    const custom = withPatch((o) => {
      o.enabled = true
      o.style = 'broadcast'
      o.counters.fields.heartRate = true
    })
    expect(sanitizeSettings({ overlay: custom }).settings.overlay).toEqual(custom)
    const broken = { ...custom, counters: { ...custom.counters, fields: { distance: true } } }
    const { settings, invalid } = sanitizeSettings({ overlay: broken })
    expect(settings.overlay).toEqual(DEFAULT_OVERLAY)
    expect(invalid).toEqual(['overlay'])
  })

  it('loads an overlay saved before the mini-map, credits and leaderboard with their defaults', () => {
    const custom = withPatch((o) => {
      o.enabled = true
      o.style = 'app'
    })
    const { minimap: _minimap, credits: _credits, leaderboard: _leaderboard, ...old } = custom
    const { settings, invalid } = sanitizeSettings({ overlay: old })
    expect(invalid).toEqual([])
    expect(settings.overlay).toEqual({
      ...custom,
      minimap: DEFAULT_OVERLAY.minimap,
      credits: DEFAULT_OVERLAY.credits,
      leaderboard: DEFAULT_OVERLAY.leaderboard,
    })
    expect(settings.overlay.minimap.enabled).toBe(false)
    expect(settings.overlay.credits).toEqual({ mode: 'short', position: 'bottom-right' })
    expect(settings.overlay.leaderboard).toEqual({ enabled: false, anchor: 'middle-right', size: 1 })
    // only the widgets added since are filled in
    expect(withOverlayDefaults(custom)).toBe(custom)
    expect(withOverlayDefaults('x')).toBe('x')
    const { counters: _counters, ...missingCounters } = old
    expect(sanitizeSettings({ overlay: missingCounters }).invalid).toEqual(['overlay'])
  })

  it('loads the counters of an overlay saved before pace, slope, power, temperature and the clock with them off', () => {
    const { slope: _s, clock: _c, pace: _p, power: _w, temperature: _t, ...oldFields } = DEFAULT_OVERLAY.counters.fields
    const old = { ...DEFAULT_OVERLAY, counters: { ...DEFAULT_OVERLAY.counters, fields: { ...oldFields, speed: true } } }
    const { settings, invalid } = sanitizeSettings({ overlay: old })
    expect(invalid).toEqual([])
    expect(settings.overlay.counters.fields).toEqual({ ...DEFAULT_OVERLAY.counters.fields, speed: true })
    expect(withOverlayDefaults(DEFAULT_OVERLAY)).toBe(DEFAULT_OVERLAY)
  })

  it('keeps the fade of the texts of an older film, a new one slides them in; an unknown animation is rejected', () => {
    const { textAnimation, ...old } = DEFAULT_OVERLAY
    expect(textAnimation).toBe('fondu-glissement')
    expect(sanitizeSettings({ overlay: old }).settings.overlay.textAnimation).toBe('fondu')
    expect(sanitizeSettings({ overlay: { ...old, textAnimation: 'rebond' } }).invalid).toEqual(['overlay'])
  })

  it('keeps the closing card of an older film; a new one ends on the profile; an unknown ending is rejected', () => {
    const { ending, ...end } = DEFAULT_OVERLAY.end
    expect(ending).toBe('profil')
    const { settings, invalid } = sanitizeSettings({ overlay: { ...DEFAULT_OVERLAY, end } })
    expect(invalid).toEqual([])
    expect(settings.overlay.end).toEqual({ ...end, ending: 'carte' })
    expect(sanitizeSettings({ overlay: { ...DEFAULT_OVERLAY, end: { ...end, ending: 'autre' } } }).invalid).toEqual(['overlay'])
  })

  it('starts a new or an older film with its card, keeps another start and rejects an unknown one', () => {
    expect(DEFAULT_OVERLAY.title.opening).toBeUndefined()
    const starting = (opening: string) => sanitizeSettings({ overlay: { ...DEFAULT_OVERLAY, title: { ...DEFAULT_OVERLAY.title, opening } } })
    expect(starting('relief').settings.overlay.title.opening).toBe('relief')
    expect(starting('autre').invalid).toEqual(['overlay'])
  })

  it('validates the credits', () => {
    expect(isValidOverlay(withPatch((o) => (o.credits.position = 'top-left')))).toBe(true)
    expect(isValidOverlay(withPatch((o) => (o.credits.position = 'center' as OverlaySettings['credits']['position'])))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.credits.mode = 'never' as OverlaySettings['credits']['mode'])))).toBe(false)
    expect(sanitizeSettings({ overlay: { ...DEFAULT_OVERLAY, credits: { enabled: 'yes', position: 'top-left' } } }).invalid).toEqual(['overlay'])
  })

  it('opens the credits switch of before: on is « Discrets », off is « À la fin seulement »', () => {
    const before = (enabled: boolean) => ({ ...DEFAULT_OVERLAY, credits: { enabled, position: 'top-left' } })
    for (const [enabled, mode] of [
      [true, 'short'],
      [false, 'end'],
    ] as const) {
      const { settings, invalid } = sanitizeSettings({ overlay: before(enabled) })
      expect(invalid).toEqual([])
      expect(settings.overlay.credits).toEqual({ mode, position: 'top-left' })
    }
    // an overlay saved with the new setting is left as it is
    const full = { ...DEFAULT_OVERLAY, credits: { mode: 'full', position: 'top-left' } }
    expect(withOverlayDefaults(full)).toBe(full)
  })

  it('validates what the closing card shows besides its title (all absent in older projects)', () => {
    const end = (patch: object) => ({ ...DEFAULT_OVERLAY, end: { ...DEFAULT_OVERLAY.end, ...patch } }) as OverlaySettings
    expect(
      isValidOverlay(end({ figures: ['date', 'descent'], line: 'Sommet', image: 'data:image/png;base64,AA', showProfile: true, showMinimap: false })),
    ).toBe(true)
    expect(isValidOverlay(end({ figures: [] }))).toBe(true)
    expect(isValidOverlay(end({ figures: ['distance', 'distance'] }))).toBe(false)
    expect(isValidOverlay(end({ figures: ['heartRate'] }))).toBe(false)
    expect(isValidOverlay(end({ line: 'x'.repeat(121) }))).toBe(false)
    expect(isValidOverlay(end({ image: 'https://example.com/a.png' }))).toBe(false)
    expect(isValidOverlay(end({ showProfile: 'yes' }))).toBe(false)
    expect(isValidOverlay(end({ hideTitle: true }))).toBe(true)
    expect(isValidOverlay(end({ hideTitle: 'yes' }))).toBe(false)
  })

  it('validates what the opening card shows besides its title the same way', () => {
    const title = (patch: object) => ({ ...DEFAULT_OVERLAY, title: { ...DEFAULT_OVERLAY.title, ...patch } }) as OverlaySettings
    expect(isValidOverlay(title({ figures: ['distance'], line: 'Avec Marie', showMinimap: true }))).toBe(true)
    expect(isValidOverlay(title({ figures: ['speed'] }))).toBe(false)
    expect(isValidOverlay(title({ image: 'data:text/html;base64,AA' }))).toBe(false)
  })

  it('validates the mini-map', () => {
    expect(isValidOverlay(withPatch((o) => (o.minimap.anchor = 'nowhere' as OverlaySettings['minimap']['anchor'])))).toBe(false)
    expect(isValidOverlay(withPatch((o) => (o.minimap.size = 3)))).toBe(false)
    const broken = { ...DEFAULT_OVERLAY, minimap: { enabled: true, anchor: 'top-left', size: 1 } }
    expect(sanitizeSettings({ overlay: broken }).invalid).toEqual(['overlay'])
  })

  it('validates the leaderboard', () => {
    expect(isValidOverlay(withPatch((o) => (o.leaderboard.size = 9)))).toBe(false)
  })

  it('validates the logo opacity', () => {
    expect(DEFAULT_OVERLAY.logos[0].opacity).toBe(1)
    expect(isValidOverlay(withPatch((o) => (o.logos[0].opacity = 0)))).toBe(true)
    expect(isValidOverlay(withPatch((o) => (o.logos[0].opacity = 1.2)))).toBe(false)
  })

  it('validates each of the logos, one to LOGOS_MAX of them', () => {
    const several = (n: number) => withPatch((o) => (o.logos = Array.from({ length: n }, () => ({ ...DEFAULT_LOGO }))))
    expect(isValidOverlay(several(LOGOS_MAX))).toBe(true)
    expect(isValidOverlay(several(LOGOS_MAX + 1))).toBe(false)
    expect(isValidOverlay(several(0))).toBe(false)
    expect(isValidOverlay(withPatch((o) => o.logos.push({ ...DEFAULT_LOGO, image: 'https://example.org/logo.png' })))).toBe(false)
    expect(isValidOverlay(withPatch((o) => o.logos.push({ ...DEFAULT_LOGO, anchor: 'nowhere' as never })))).toBe(false)
    expect(isValidOverlay(withPatch((o) => o.logos.push({ ...DEFAULT_LOGO, opacity: 2 })))).toBe(false)
    expect(isValidOverlay(withPatch((o) => o.logos.push({ ...DEFAULT_LOGO, free: { x: 1e9, y: 0 } })))).toBe(false)
    expect(sanitizeSettings({ overlay: several(2) }).invalid).toEqual([])
  })

  it('makes the single logo of an older project the first of the list, with its opacity when it had none', () => {
    const { logos, ...rest } = withPatch((o) => (o.logos[0] = { ...DEFAULT_LOGO, enabled: true, size: 1.5, image: 'data:image/png;base64,AAAA', opacity: 0.4 }))
    const old = { ...rest, logo: logos[0] }
    const migrated = sanitizeSettings({ overlay: old })
    expect(migrated.invalid).toEqual([])
    expect(migrated.settings.overlay).toEqual({ ...rest, logos })
    expect('logo' in migrated.settings.overlay).toBe(false)
    // saved before the opacity existed
    const { opacity: _opacity, ...noOpacity } = logos[0]
    expect(sanitizeSettings({ overlay: { ...rest, logo: noOpacity } }).settings.overlay.logos).toEqual([{ ...logos[0], opacity: 1 }])
    // a project already saved with the list keeps it
    expect(sanitizeSettings({ overlay: { ...rest, logos: [logos[0], DEFAULT_LOGO] } }).settings.overlay.logos).toHaveLength(2)
  })
})

describe('free position of a widget', () => {
  it('is absent by default, set and dropped by withWidgetOffset', () => {
    expect(DEFAULT_OVERLAY.counters.free).toBeUndefined()
    const moved = withWidgetOffset(DEFAULT_OVERLAY, 'logo', { x: 0.12, y: -0.08 })
    expect(moved.logos[0]).toEqual({ ...DEFAULT_LOGO, free: { x: 0.12, y: -0.08 } })
    expect(moved.counters).toBe(DEFAULT_OVERLAY.counters)
    const back = withWidgetOffset(moved, 'logo', null)
    expect(back).toEqual(DEFAULT_OVERLAY)
    expect('free' in back.logos[0]).toBe(false)
    // each logo has its own
    const two = { ...DEFAULT_OVERLAY, logos: [DEFAULT_LOGO, DEFAULT_LOGO] }
    expect(withWidgetOffset(two, 'logo', { x: 0.05, y: 0.06 }, 1).logos.map((l) => l.free)).toEqual([undefined, { x: 0.05, y: 0.06 }])
  })

  it('is read from a preset of before, in pixels of a 1080p film in 16:9, as a share of its safe area', () => {
    const { offset: _offset, ...counters } = { ...DEFAULT_OVERLAY.counters, offset: { x: 172.8, y: 97.2 } }
    const old = { ...DEFAULT_OVERLAY, counters: { ...DEFAULT_OVERLAY.counters, offset: { x: 172.8, y: 97.2 } } }
    const { settings, invalid } = sanitizeSettings({ overlay: old })
    expect(invalid).toEqual([])
    expect(settings.overlay.counters).toEqual({ ...counters, free: { x: expect.closeTo(0.1, 12), y: expect.closeTo(0.1, 12) } })
    // a free position already in shares stays as it is
    const shares = withWidgetOffset(DEFAULT_OVERLAY, 'counters', { x: 0.3, y: 0.2 })
    expect(withOverlayDefaults(shares)).toBe(shares)
  })

  it('is restored from a project when valid, and rejects the overlay when not', () => {
    const custom = withWidgetOffset(withWidgetOffset(DEFAULT_OVERLAY, 'title', { x: 0, y: 0.4 }), 'profile', { x: -OFFSET_MAX, y: 0.35 })
    expect(sanitizeSettings({ overlay: custom }).settings.overlay).toEqual(custom)
    for (const bad of [null, [], { x: 1 }, { x: 1, y: '2' }, { x: 1, y: OFFSET_MAX + 1 }, { x: 1, y: 2, z: 3 }]) {
      const overlay = { ...DEFAULT_OVERLAY, text: { ...DEFAULT_OVERLAY.text, free: bad } }
      expect(isValidOverlay(overlay as OverlaySettings)).toBe(false)
      expect(sanitizeSettings({ overlay }).invalid).toEqual(['overlay'])
    }
  })
})

describe('overlay overrides', () => {
  const withOverridesRaw = (overrides: unknown) => ({ ...DEFAULT_OVERLAY, overrides })

  it('are absent by default and restored from a project when valid', () => {
    expect(DEFAULT_OVERLAY.overrides).toBeUndefined()
    const custom = withOverridesRaw({ accent: '#12ab9C', text: '#000000', panel: '#ffffff', panelOpacity: 0.5, titleFont: 'georgia', numberFont: 'mono' })
    expect(sanitizeSettings({ overlay: custom }).settings.overlay).toEqual(custom)
  })

  it('reject malformed colours, opacities, fonts and unknown fields', () => {
    for (const bad of [
      null,
      [],
      'red',
      { accent: 'red' },
      { text: '#fff' },
      { panelOpacity: 1.5 },
      { titleFont: 'Comic Sans' },
      { shadow: '#000000' },
      { toString: '#000000' },
    ]) {
      const { settings, invalid } = sanitizeSettings({ overlay: withOverridesRaw(bad) })
      expect(invalid).toEqual(['overlay'])
      expect(settings.overlay).toEqual(DEFAULT_OVERLAY)
    }
  })

  it('are patched field by field, and dropped once empty so the overlay equals the defaults again', () => {
    const accent = withOverrides(DEFAULT_OVERLAY, { accent: '#00ff00' })
    expect(accent.overrides).toEqual({ accent: '#00ff00' })
    const both = withOverrides(accent, { titleFont: 'plex' })
    expect(both.overrides).toEqual({ accent: '#00ff00', titleFont: 'plex' })
    expect(withOverrides(both, { titleFont: undefined }).overrides).toEqual({ accent: '#00ff00' })
    expect(withOverrides(both, null)).toEqual(DEFAULT_OVERLAY)
    expect('overrides' in withOverrides(accent, { accent: undefined })).toBe(false)
  })
})

describe('widget overrides', () => {
  it("are patched on one widget, merged over the overlay's, dropped once empty", () => {
    const base = withOverrides(DEFAULT_OVERLAY, { accent: '#00ff00', titleFont: 'plex' })
    const counters = withWidgetOverrides(base, 'counters', { accent: '#0000ff' })
    expect(counters.counters.overrides).toEqual({ accent: '#0000ff' })
    expect(widgetOverrides(counters, 'counters')).toEqual({ accent: '#0000ff', titleFont: 'plex' })
    expect(widgetOverrides(counters, 'profile')).toEqual(base.overrides)
    expect(withWidgetOverrides(counters, 'counters', null)).toEqual(base)
    expect('overrides' in withWidgetOverrides(counters, 'counters', { accent: undefined }).counters).toBe(false)
  })

  it('are restored from a project when valid, and reject the overlay when not', () => {
    const custom = withWidgetOverrides(DEFAULT_OVERLAY, 'minimap', { text: '#123456', numberFont: 'mono' })
    expect(sanitizeSettings({ overlay: custom }).settings.overlay).toEqual(custom)
    const bad = { ...DEFAULT_OVERLAY, minimap: { ...DEFAULT_OVERLAY.minimap, overrides: { accent: 'red' } } }
    expect(isValidOverlay(bad as OverlaySettings)).toBe(false)
    expect(sanitizeSettings({ overlay: bad }).invalid).toEqual(['overlay'])
  })
})

describe('resolveOverlayTheme', () => {
  it('is the style itself without overrides', () => {
    expect(resolveOverlayTheme('broadcast', undefined)).toBe(OVERLAY_THEMES.broadcast)
    expect(resolveOverlayTheme('app', {})).toBe(OVERLAY_THEMES.app)
  })

  it('recolours the accent and what the style drew in it', () => {
    const theme = resolveOverlayTheme('broadcast', { accent: '#00ff00' })
    expect(theme.accent).toBe('#00ff00')
    expect(theme.profile.played).toBe('#00ff00')
    expect(theme.profile.marker).toBe('#00ff00')
    expect(theme.minimap.covered).toBe('#00ff00')
    // what was not the accent is kept
    expect(theme.profile.line).toBe(OVERLAY_THEMES.broadcast.profile.line)
    // the style itself is untouched
    expect(OVERLAY_THEMES.broadcast.accent).not.toBe('#00ff00')
  })

  it('gives the neon its colour: the edge and the glow of the panels and of the photo mats follow the accent', () => {
    const neon = OVERLAY_THEMES.neon
    const theme = resolveOverlayTheme('neon', { accent: '#ff8800' })
    expect(parseColor(theme.panel?.stroke ?? '')).toEqual({ r: 255, g: 136, b: 0, a: parseColor(neon.panel?.stroke ?? '')?.a })
    expect(parseColor(theme.panel?.shadow?.color ?? '')).toEqual({ r: 255, g: 136, b: 0, a: parseColor(neon.panel?.shadow?.color ?? '')?.a })
    expect(theme.panel?.shadow?.blur).toBe(neon.panel?.shadow?.blur)
    expect(toHex(theme.photo.stroke ?? '')).toBe('#ff8800')
    expect(toHex(theme.photo.shadow?.color ?? '')).toBe('#ff8800')
    expect(toHex(theme.profile.area)).toBe('#ff8800')
    // the glow stays with a panel colour of the user's
    expect(toHex(resolveOverlayTheme('neon', { accent: '#ff8800', panel: '#000000' }).panel?.stroke ?? '')).toBe('#ff8800')
    // a style whose shadow is not its accent keeps it
    expect(resolveOverlayTheme('broadcast', { accent: '#ff8800' }).panel).toEqual(OVERLAY_THEMES.broadcast.panel)
    expect(neon.panel?.stroke).toBe('rgba(94, 240, 255, 0.75)')
  })

  it('derives the secondary text from the text colour', () => {
    const theme = resolveOverlayTheme('app', { text: '#102030' })
    expect(theme.text).toBe('#102030')
    expect(parseColor(theme.textSoft)).toEqual({ r: 16, g: 32, b: 48, a: 0.8 })
  })

  it('changes the colour or the opacity of the panel, and the photo mat with it', () => {
    const broadcast = OVERLAY_THEMES.broadcast
    const colour = resolveOverlayTheme('broadcast', { panel: '#ffffff' })
    expect(parseColor(colour.panel?.fill ?? '')).toEqual({ r: 255, g: 255, b: 255, a: parseColor(broadcast.panel?.fill ?? '')?.a })
    expect(colour.panel?.radius).toBe(broadcast.panel?.radius)
    expect(colour.photo.mat).toBe(colour.panel?.fill)
    const opacity = resolveOverlayTheme('broadcast', { panelOpacity: 0.3 })
    expect(toHex(opacity.panel?.fill ?? '')).toBe(toHex(broadcast.panel?.fill ?? ''))
    expect(parseColor(opacity.panel?.fill ?? '')?.a).toBe(0.3)
    // a style without panel keeps its look
    const editorial = resolveOverlayTheme('editorial', { panel: '#ffffff', panelOpacity: 1 })
    expect(editorial.panel).toBeNull()
    expect(editorial.photo).toEqual(OVERLAY_THEMES.editorial.photo)
  })

  it('keeps the text of a glass panel legible over snow and over dark forest, at the clearest point of the glass', () => {
    const lum = (c: { r: number; g: number; b: number }) => {
      const [r, g, b] = [c.r, c.g, c.b].map((v) => (v / 255) ** 2.2)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const over = (panel: { r: number; g: number; b: number }, a: number, behind: { r: number; g: number; b: number }) => ({
      r: panel.r * a + behind.r * (1 - a),
      g: panel.g * a + behind.g * (1 - a),
      b: panel.b * a + behind.b * (1 - a),
    })
    const snow = { r: 218, g: 226, b: 232 }
    const forest = { r: 22, g: 38, b: 26 }
    for (const [id, theme] of Object.entries(OVERLAY_THEMES)) {
      if (!theme.panel?.glass) continue
      const fill = parseColor(theme.panel.fill)
      const text = parseColor(theme.text)
      if (!fill || !text) throw new Error(id)
      for (const behind of [snow, forest]) {
        // the clearest point of the glass: the top edge, with the sheen over it
        const bg = lum(over({ r: 255, g: 255, b: 255 }, GLASS_SHEEN, over(fill, fill.a - GLASS_SPREAD, behind)))
        const fg = lum(text)
        expect((Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05), `${id} over ${behind.r}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('swaps the title and number fonts only', () => {
    const theme = resolveOverlayTheme('editorial', { titleFont: 'plex-condensed', numberFont: 'mono' })
    expect(theme.titleFamily).toBe(OVERLAY_FONT_FAMILIES['plex-condensed'])
    expect(theme.numberFamily).toBe(OVERLAY_FONT_FAMILIES.mono)
    expect(theme.bodyFamily).toBe(OVERLAY_THEMES.editorial.bodyFamily)
  })

  it('reads the colours of the themes', () => {
    expect(toHex('#FFFFFF')).toBe('#ffffff')
    expect(toHex('rgba(16, 25, 31, 0.78)')).toBe('#10191f')
    expect(parseColor('rgb(1, 2, 3)')).toEqual({ r: 1, g: 2, b: 3, a: 1 })
    expect(parseColor('red')).toBeNull()
  })
})

describe('overlay styles, text backing and label colours', () => {
  it.each(OVERLAY_STYLES)('style %s: a theme with every label kind, and a valid setting', (style) => {
    expect(isValidOverlay({ ...DEFAULT_OVERLAY, style })).toBe(true)
    const { label } = OVERLAY_THEMES[style]
    for (const kind of LABEL_KINDS) expect(label.accents[kind]).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('keeps the labels of the default style as they always were', () => {
    expect(resolveLabelStyle('editorial', undefined).accents).toEqual(LABEL_KIND_ACCENTS)
  })

  it('validates the text backing and the label colours, and an old project without them', () => {
    expect(isValidOverlay({ ...DEFAULT_OVERLAY, overrides: { textBacking: 'outline' } })).toBe(true)
    expect(isValidOverlay({ ...DEFAULT_OVERLAY, overrides: { textBacking: 'glow' as 'blur' } })).toBe(false)
    expect(isValidOverlay({ ...DEFAULT_OVERLAY, cinemaEdges: 'fade' })).toBe(true)
    expect(isValidOverlay({ ...DEFAULT_OVERLAY, cinemaEdges: 'glow' as never })).toBe(false)
    expect(isValidOverlay({ ...DEFAULT_OVERLAY, labelColors: { climb: '#112233' } })).toBe(true)
    expect(isValidOverlay({ ...DEFAULT_OVERLAY, labelColors: { climb: 'red' } })).toBe(false)
    // position dot of the profile and the mini-map: absent, '' (the marker's) or '#rrggbb'
    expect(
      isValidOverlay({
        ...DEFAULT_OVERLAY,
        profile: { ...DEFAULT_OVERLAY.profile, markerColor: '#112233' },
        minimap: { ...DEFAULT_OVERLAY.minimap, markerColor: '' },
      }),
    ).toBe(true)
    expect(isValidOverlay({ ...DEFAULT_OVERLAY, minimap: { ...DEFAULT_OVERLAY.minimap, markerColor: 'blue' } })).toBe(false)
    expect(isValidOverlay({ ...DEFAULT_OVERLAY, profile: { ...DEFAULT_OVERLAY.profile, markerColor: 7 as never } })).toBe(false)
    expect(isValidOverlay({ ...DEFAULT_OVERLAY, labelColors: { dragon: '#112233' } as never })).toBe(false)
    expect(isValidSetting('overlay', DEFAULT_OVERLAY)).toBe(true)
  })

  it('sets and drops the colour of a label kind, the key going with the last one', () => {
    const one = withLabelColor(DEFAULT_OVERLAY, 'peak', '#112233')
    expect(one.labelColors).toEqual({ peak: '#112233' })
    expect(resolveLabelStyle('app', one.labelColors).accents.peak).toBe('#112233')
    expect(resolveLabelStyle('app', one.labelColors).accents.climb).toBe(OVERLAY_THEMES.app.label.accents.climb)
    expect(withLabelColor(one, 'peak', null)).toEqual(DEFAULT_OVERLAY)
  })

  it('takes the text backing from the overrides', () => {
    expect(resolveOverlayTheme('editorial', { textBacking: 'shadow' }).textBacking).toBe('shadow')
    expect(resolveOverlayTheme('editorial', undefined).textBacking).toBeUndefined()
  })
})

describe('styles with a structure', () => {
  it('has the seven styles, three of them laid out by the style itself', () => {
    expect([...OVERLAY_STYLES]).toEqual(['editorial', 'broadcast', 'app', 'neon', 'cinema', 'journal', 'tableau'])
    expect(OVERLAY_STYLE_LABELS).toMatchObject({ neon: 'Néon nuit', cinema: 'Cinéma', journal: 'Journal de bord', tableau: 'Tableau sportif' })
    expect(Object.keys(STYLE_LAYOUTS)).toEqual(['cinema', 'journal', 'tableau'])
  })

  it('applies the anchors and sizes of a style when it is chosen', () => {
    const cinema = withStyleLayout(DEFAULT_OVERLAY, 'cinema')
    expect(cinema.style).toBe('cinema')
    expect(cinema.counters).toMatchObject({ anchor: 'bottom-center', size: 1 })
    expect(cinema.profile).toMatchObject({ anchor: 'bottom-center', height: 0.05 })
    expect(cinema.minimap).toMatchObject({ anchor: 'top-right', size: 0.5 })
    expect(cinema.weather.anchor).toBe('top-left')
    expect(cinema.title.anchor).toBe('center')
    const journal = withStyleLayout(DEFAULT_OVERLAY, 'journal')
    for (const key of ['title', 'end', 'counters', 'profile', 'minimap', 'weather'] as const) expect(journal[key].anchor.endsWith('-left')).toBe(true)
    const tableau = withStyleLayout(DEFAULT_OVERLAY, 'tableau')
    expect(tableau.title.anchor).toBe('top-left')
    expect(tableau.counters.anchor).toBe('bottom-center')
    expect(tableau.minimap.anchor).toBe('top-right')
    // every result is a valid setting
    for (const o of [cinema, journal, tableau]) expect(isValidOverlay(o)).toBe(true)
  })

  it.each(['cinema', 'journal', 'tableau'] as const)('%s: idempotent, and the user keeps their own positions while the style stays', (style) => {
    const once = withStyleLayout(DEFAULT_OVERLAY, style)
    expect(withStyleLayout(once, style)).toBe(once)
    const moved = { ...once, counters: { ...once.counters, anchor: 'top-center' as const } }
    expect(withStyleLayout(moved, style)).toBe(moved)
  })

  it('keeps what is not a placement, drops the free offsets, and gives the widgets back to the free styles', () => {
    const custom: OverlaySettings = {
      ...withWidgetOffset(DEFAULT_OVERLAY, 'counters', { x: 0.1, y: 0.2 }),
      enabled: true,
      overrides: { accent: '#112233' },
      labelColors: { peak: '#445566' },
      counters: {
        ...DEFAULT_OVERLAY.counters,
        overrides: { text: '#ffffff' },
        free: { x: 0.1, y: 0.2 },
        fields: { ...DEFAULT_OVERLAY.counters.fields, speed: true },
      },
    }
    const tableau = withStyleLayout(custom, 'tableau')
    expect(tableau.enabled).toBe(true)
    expect(tableau.overrides).toEqual({ accent: '#112233' })
    expect(tableau.labelColors).toEqual({ peak: '#445566' })
    expect(tableau.counters.overrides).toEqual({ text: '#ffffff' })
    expect(tableau.counters.fields.speed).toBe(true)
    expect(tableau.counters.free).toBeUndefined()
    // a style without a structure takes nothing from a style that had none...
    expect(withStyleLayout(DEFAULT_OVERLAY, 'neon')).toEqual({ ...DEFAULT_OVERLAY, style: 'neon' })
    expect(withStyleLayout(custom, 'broadcast').counters).toBe(custom.counters)
    // ...and puts the widgets back where a new project has them when it comes after one that had
    const back = withStyleLayout(withStyleLayout(DEFAULT_OVERLAY, 'journal'), 'editorial')
    expect(back).toEqual({ ...DEFAULT_OVERLAY, style: 'editorial' })
  })

  it('draws a widget in the structure only at a slot of its style, with no free offset', () => {
    const cinema = withStyleLayout(DEFAULT_OVERLAY, 'cinema')
    expect(inStyleSlot(cinema, 'counters')).toBe(true)
    expect(inStyleSlot(cinema, 'minimap')).toBe(true)
    // the opening card of the cinema is an ordinary card
    expect(inStyleSlot(cinema, 'title')).toBe(false)
    expect(inStyleSlot({ ...cinema, counters: { ...cinema.counters, anchor: 'top-left' } }, 'counters')).toBe(false)
    expect(inStyleSlot(withWidgetOffset(cinema, 'counters', { x: 0.05, y: 0.05 }), 'counters')).toBe(false)
    const journal = withStyleLayout(DEFAULT_OVERLAY, 'journal')
    expect(inStyleSlot({ ...journal, profile: { ...journal.profile, anchor: 'top-left' } }, 'profile')).toBe(true)
    expect(inStyleSlot({ ...journal, profile: { ...journal.profile, anchor: 'top-right' } }, 'profile')).toBe(false)
    for (const key of ['title', 'counters', 'profile'] as const) expect(inStyleSlot(DEFAULT_OVERLAY, key)).toBe(false)
  })

  it('has a theme and labels for each of them, dark for the cinema and the scoreboard, paper for the logbook', () => {
    expect(OVERLAY_THEMES.cinema.label.panel).toMatch(/^#0/)
    expect(OVERLAY_THEMES.journal.label).toMatchObject({ text: OVERLAY_THEMES.journal.text })
    expect(OVERLAY_THEMES.journal.label.panel).toBe('#F4EDDA')
    expect(OVERLAY_THEMES.tableau.label.accents.climb).toBe(OVERLAY_THEMES.tableau.accent)
    expect(OVERLAY_THEMES.cinema.titleUppercase).toBe(true)
    expect(OVERLAY_THEMES.cinema.titleTracking).toBeGreaterThan(0.2)
  })
})

describe('styles that were dropped', () => {
  const successors = { sport: 'broadcast', mono: 'editorial', topo: 'editorial', magazine: 'editorial' } as const

  it.each(Object.entries(successors))('opens a project saved with the style %s in %s, overlay and poster', (removed, successor) => {
    const custom = withWidgetOverrides(
      withLabelColor(withOverrides({ ...DEFAULT_OVERLAY, enabled: true }, { accent: '#112233' }), 'peak', '#445566'),
      'counters',
      { text: '#ffffff' },
    )
    const { settings, invalid } = sanitizeSettings({ overlay: { ...custom, style: removed }, poster: { ...DEFAULT_POSTER, style: removed, title: 'Tour' } })
    expect(invalid).toEqual([])
    expect(settings.overlay).toEqual({ ...custom, style: successor })
    expect(settings.poster).toEqual({ ...DEFAULT_POSTER, style: successor, title: 'Tour' })
  })

  it('still refuses a style it never knew', () => {
    expect(sanitizeSettings({ overlay: { ...DEFAULT_OVERLAY, style: 'nope' } }).invalid).toEqual(['overlay'])
    expect(sanitizeSettings({ poster: { ...DEFAULT_POSTER, style: 'hasOwnProperty' } }).invalid).toEqual(['poster'])
  })

  it('leaves the styles that are still there as they are', () => {
    for (const style of OVERLAY_STYLES) {
      expect(sanitizeSettings({ overlay: { ...DEFAULT_OVERLAY, style }, poster: { ...DEFAULT_POSTER, style } }).settings).toMatchObject({
        overlay: { style },
        poster: { style },
      })
    }
  })
})

describe('widget size range', () => {
  it('lets the opening title and the closing card shrink to a fifth, not further', () => {
    const sized = (size: number) => ({ ...DEFAULT_OVERLAY, title: { ...DEFAULT_OVERLAY.title, size }, end: { ...DEFAULT_OVERLAY.end, size } })
    expect(isValidOverlay(sized(WIDGET_SIZE_MIN))).toBe(true)
    expect(WIDGET_SIZE_MIN).toBe(0.2)
    expect(isValidOverlay(sized(WIDGET_SIZE_MIN - 0.05))).toBe(false)
  })
})
